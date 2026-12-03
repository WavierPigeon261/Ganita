using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;

namespace Ganita.Services;

/// <summary>
/// SQLite store (WAL, FTS5). All work runs on one dedicated background thread so the UI thread never
/// blocks; key/value writes are debounced (coalesced) for 300 ms.
/// </summary>
internal sealed class Database : IDisposable
{
    private readonly SqliteConnection _db;
    private readonly BlockingCollection<Action> _queue = new();
    private readonly Thread _worker;
    private readonly Dictionary<string, string?> _pendingKv = new();
    private readonly object _kvGate = new();
    private Timer? _kvTimer;

    public Database(string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        _db = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Cache = SqliteCacheMode.Private, Pooling = false }.ToString());
        _db.Open();
        Exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-2000; PRAGMA busy_timeout=3000;");
        Migrate();
        _worker = new Thread(() => { foreach (var a in _queue.GetConsumingEnumerable()) { try { a(); } catch (Exception ex) { Log.Error("Database.worker", ex); } } })
        { IsBackground = true, Name = "Ganita.Db" };
        _worker.Start();
    }

    private void Exec(string sql) { using var c = _db.CreateCommand(); c.CommandText = sql; c.ExecuteNonQuery(); }

    private void Migrate()
    {
        Exec("""
            CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE IF NOT EXISTS chats (
              id TEXT PRIMARY KEY, title TEXT NOT NULL, topic TEXT, mode TEXT, created INTEGER, updated INTEGER);
            CREATE INDEX IF NOT EXISTS ix_chats_updated ON chats(updated DESC);
            CREATE TABLE IF NOT EXISTS messages (
              id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
              role TEXT NOT NULL, content TEXT, images TEXT, model TEXT, provider TEXT, stopped INTEGER DEFAULT 0, created INTEGER);
            CREATE INDEX IF NOT EXISTS ix_messages_chat ON messages(chat_id, id);
            CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(content, content='messages', content_rowid='id', tokenize='unicode61');
            CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
              INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content); END;
            CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
              INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content); END;
            CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF content ON messages BEGIN
              INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
              INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content); END;
            """);
    }

    /// <summary>Run work on the DB thread.</summary>
    public Task<T> Run<T>(Func<T> f)
    {
        var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        _queue.Add(() => { try { tcs.SetResult(f()); } catch (Exception ex) { tcs.SetException(ex); } });
        return tcs.Task;
    }

    // ---------------- key/value (debounced writes) ----------------
    public Task<string?> KvGet(string key)
    {
        lock (_kvGate) if (_pendingKv.TryGetValue(key, out var p)) return Task.FromResult(p);
        return Run(() =>
        {
            using var c = _db.CreateCommand();
            c.CommandText = "SELECT value FROM kv WHERE key=$k";
            c.Parameters.AddWithValue("$k", key);
            return c.ExecuteScalar() as string;
        });
    }

    public void KvSet(string key, string? json)
    {
        lock (_kvGate)
        {
            _pendingKv[key] = json;
            _kvTimer ??= new Timer(_ => FlushKv(), null, Timeout.Infinite, Timeout.Infinite);
            _kvTimer.Change(300, Timeout.Infinite);
        }
    }

    public Task FlushKv()
    {
        KeyValuePair<string, string?>[] items;
        lock (_kvGate) { items = _pendingKv.ToArray(); }
        if (items.Length == 0) return Task.CompletedTask;
        return Run(() =>
        {
            using var tx = _db.BeginTransaction();
            foreach (var (k, v) in items)
            {
                using var c = _db.CreateCommand();
                c.Transaction = tx;
                c.CommandText = v == null ? "DELETE FROM kv WHERE key=$k" : "INSERT INTO kv(key,value) VALUES($k,$v) ON CONFLICT(key) DO UPDATE SET value=excluded.value";
                c.Parameters.AddWithValue("$k", k);
                if (v != null) c.Parameters.AddWithValue("$v", v);
                c.ExecuteNonQuery();
            }
            tx.Commit();
            lock (_kvGate) foreach (var (k, v) in items) if (_pendingKv.TryGetValue(k, out var cur) && cur == v) _pendingKv.Remove(k);
            return true;
        });
    }

    // ---------------- chats ----------------
    public Task<JsonArray> ListChats() => Run(() =>
    {
        var arr = new JsonArray();
        using var c = _db.CreateCommand();
        c.CommandText = "SELECT id,title,topic,mode,created,updated FROM chats ORDER BY updated DESC LIMIT 2000";
        using var r = c.ExecuteReader();
        while (r.Read()) arr.Add(ChatJson(r));
        return arr;
    });

    private static JsonObject ChatJson(SqliteDataReader r) => new()
    {
        ["id"] = r.GetString(0), ["title"] = r.GetString(1), ["topic"] = r.IsDBNull(2) ? null : r.GetString(2),
        ["mode"] = r.IsDBNull(3) ? null : r.GetString(3), ["created"] = r.GetInt64(4), ["updated"] = r.GetInt64(5)
    };

    public Task<bool> CreateChat(JsonObject chat) => Run(() =>
    {
        using var c = _db.CreateCommand();
        c.CommandText = "INSERT OR REPLACE INTO chats(id,title,topic,mode,created,updated) VALUES($id,$t,$tp,$m,$c,$u)";
        c.Parameters.AddWithValue("$id", (string?)chat["id"] ?? Guid.NewGuid().ToString("N"));
        c.Parameters.AddWithValue("$t", (string?)chat["title"] ?? "New chat");
        c.Parameters.AddWithValue("$tp", (object?)(string?)chat["topic"] ?? DBNull.Value);
        c.Parameters.AddWithValue("$m", (object?)(string?)chat["mode"] ?? DBNull.Value);
        c.Parameters.AddWithValue("$c", (long?)chat["created"] ?? Now());
        c.Parameters.AddWithValue("$u", (long?)chat["updated"] ?? Now());
        c.ExecuteNonQuery();
        return true;
    });

    public Task<bool> UpdateChat(string id, JsonObject fields) => Run(() =>
    {
        var allowed = new Dictionary<string, string> { ["title"] = "title", ["topic"] = "topic", ["mode"] = "mode", ["updated"] = "updated" };
        var sets = new List<string>();
        using var c = _db.CreateCommand();
        foreach (var (k, v) in fields)
        {
            if (!allowed.TryGetValue(k, out var col)) continue;
            sets.Add($"{col}=${col}");
            object val = v == null ? DBNull.Value : k == "updated" ? (object)(long)v : (string?)v ?? (object)DBNull.Value;
            c.Parameters.AddWithValue("$" + col, val);
        }
        if (sets.Count == 0) return false;
        c.CommandText = $"UPDATE chats SET {string.Join(",", sets)} WHERE id=$id";
        c.Parameters.AddWithValue("$id", id);
        return c.ExecuteNonQuery() > 0;
    });

    public Task<bool> DeleteChat(string id) => Run(() =>
    {
        using var tx = _db.BeginTransaction();
        using (var c = _db.CreateCommand()) { c.Transaction = tx; c.CommandText = "DELETE FROM messages WHERE chat_id=$id"; c.Parameters.AddWithValue("$id", id); c.ExecuteNonQuery(); }
        using (var c = _db.CreateCommand()) { c.Transaction = tx; c.CommandText = "DELETE FROM chats WHERE id=$id"; c.Parameters.AddWithValue("$id", id); c.ExecuteNonQuery(); }
        tx.Commit();
        return true;
    });

    // ---------------- messages ----------------
    /// <summary>Latest `limit` messages (ascending), optionally older than beforeId. limit 0 = all.</summary>
    public Task<JsonArray> GetMessages(string chatId, long? beforeId, int limit) => Run(() =>
    {
        var arr = new JsonArray();
        using var c = _db.CreateCommand();
        c.CommandText = "SELECT id,role,content,images,model,provider,stopped,created FROM messages WHERE chat_id=$c" +
                        (beforeId.HasValue ? " AND id<$b" : "") + " ORDER BY id DESC" + (limit > 0 ? " LIMIT $l" : "");
        c.Parameters.AddWithValue("$c", chatId);
        if (beforeId.HasValue) c.Parameters.AddWithValue("$b", beforeId.Value);
        if (limit > 0) c.Parameters.AddWithValue("$l", limit);
        using var r = c.ExecuteReader();
        var rows = new List<JsonObject>();
        while (r.Read())
        {
            var o = new JsonObject
            {
                ["id"] = r.GetInt64(0), ["chatId"] = chatId, ["role"] = r.GetString(1), ["content"] = r.IsDBNull(2) ? "" : r.GetString(2),
                ["model"] = r.IsDBNull(4) ? null : r.GetString(4), ["provider"] = r.IsDBNull(5) ? null : r.GetString(5),
                ["stopped"] = !r.IsDBNull(6) && r.GetInt64(6) != 0, ["created"] = r.IsDBNull(7) ? 0 : r.GetInt64(7)
            };
            if (!r.IsDBNull(3)) { try { o["images"] = JsonNode.Parse(r.GetString(3)); } catch { } }
            rows.Add(o);
        }
        for (int i = rows.Count - 1; i >= 0; i--) arr.Add(rows[i]);
        return arr;
    });

    public Task<long> AddMessage(JsonObject m) => Run(() =>
    {
        using var c = _db.CreateCommand();
        c.CommandText = "INSERT INTO messages(chat_id,role,content,images,model,provider,stopped,created) VALUES($c,$r,$t,$i,$m,$p,$s,$d); SELECT last_insert_rowid();";
        c.Parameters.AddWithValue("$c", (string?)m["chatId"] ?? "");
        c.Parameters.AddWithValue("$r", (string?)m["role"] ?? "user");
        c.Parameters.AddWithValue("$t", (string?)m["content"] ?? "");
        var imgs = m["images"] as JsonArray;
        c.Parameters.AddWithValue("$i", imgs is { Count: > 0 } ? imgs.ToJsonString() : DBNull.Value);
        c.Parameters.AddWithValue("$m", (object?)(string?)m["model"] ?? DBNull.Value);
        c.Parameters.AddWithValue("$p", (object?)(string?)m["provider"] ?? DBNull.Value);
        c.Parameters.AddWithValue("$s", m["stopped"] is JsonValue sv && sv.TryGetValue<bool>(out var b) && b ? 1 : 0);
        c.Parameters.AddWithValue("$d", (long?)m["created"] ?? Now());
        return (long)c.ExecuteScalar()!;
    });

    public Task<bool> UpdateMessage(long id, JsonObject fields) => Run(() =>
    {
        using var c = _db.CreateCommand();
        var sets = new List<string>();
        if (fields["content"] is JsonNode ct) { sets.Add("content=$t"); c.Parameters.AddWithValue("$t", (string?)ct ?? ""); }
        if (fields["model"] is JsonNode md) { sets.Add("model=$m"); c.Parameters.AddWithValue("$m", (string?)md ?? ""); }
        if (sets.Count == 0) return false;
        c.CommandText = $"UPDATE messages SET {string.Join(",", sets)} WHERE id=$id";
        c.Parameters.AddWithValue("$id", id);
        return c.ExecuteNonQuery() > 0;
    });

    public Task<bool> DeleteMessage(long id) => Run(() =>
    {
        using var c = _db.CreateCommand();
        c.CommandText = "DELETE FROM messages WHERE id=$id";
        c.Parameters.AddWithValue("$id", id);
        return c.ExecuteNonQuery() > 0;
    });

    // ---------------- search ----------------
    /// <summary>Full-text search over message text (FTS5, prefix match) plus chat titles.</summary>
    public Task<JsonArray> Search(string q) => Run(() =>
    {
        var arr = new JsonArray();
        var terms = q.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)
                     .Select(t => new string(t.Where(ch => char.IsLetterOrDigit(ch) || ch == '_').ToArray()))
                     .Where(t => t.Length > 0).Take(8).ToList();
        var seen = new HashSet<string>();
        using (var c = _db.CreateCommand())
        {
            c.CommandText = "SELECT id,title,updated FROM chats WHERE title LIKE $q ESCAPE '\\' ORDER BY updated DESC LIMIT 20";
            c.Parameters.AddWithValue("$q", "%" + q.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%");
            using var r = c.ExecuteReader();
            while (r.Read()) { var id = r.GetString(0); seen.Add(id); arr.Add(new JsonObject { ["chatId"] = id, ["title"] = r.GetString(1), ["snippet"] = "", ["updated"] = r.GetInt64(2) }); }
        }
        if (terms.Count == 0) return arr;
        var match = string.Join(" ", terms.Select(t => "\"" + t + "\"*"));
        using (var c = _db.CreateCommand())
        {
            c.CommandText = """
                SELECT m.chat_id, ch.title, snippet(messages_fts, 0, '', '', '…', 10), ch.updated
                FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid JOIN chats ch ON ch.id = m.chat_id
                WHERE messages_fts MATCH $q ORDER BY rank LIMIT 200
                """;
            c.Parameters.AddWithValue("$q", match);
            using var r = c.ExecuteReader();
            while (r.Read() && arr.Count < 50)
            {
                var id = r.GetString(0);
                if (!seen.Add(id)) continue;
                arr.Add(new JsonObject { ["chatId"] = id, ["title"] = r.GetString(1), ["snippet"] = r.GetString(2), ["updated"] = r.GetInt64(3) });
            }
        }
        return arr;
    });

    private static long Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public void Dispose()
    {
        try { FlushKv().Wait(2000); } catch { }
        _queue.CompleteAdding();
        _worker.Join(2000);
        try { Exec("PRAGMA wal_checkpoint(TRUNCATE);"); } catch { }
        _db.Dispose();
        _kvTimer?.Dispose();
    }
}
