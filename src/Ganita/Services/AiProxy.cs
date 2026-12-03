using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;

namespace Ganita.Services;

/// <summary>
/// Streams AI provider requests for the UI. The key is added here (from DPAPI storage) so it never enters
/// the web page. Requests are only allowed to the base URL configured for that provider.
/// </summary>
internal sealed class AiProxy
{
    private static readonly HttpClient Http = new(new SocketsHttpHandler
    {
        AutomaticDecompression = DecompressionMethods.All,
        ConnectTimeout = TimeSpan.FromSeconds(15),
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        PooledConnectionIdleTimeout = TimeSpan.FromSeconds(60),
        MaxConnectionsPerServer = 4
    }) { Timeout = Timeout.InfiniteTimeSpan };

    public const string GeminiBase = "https://generativelanguage.googleapis.com/v1beta";
    private readonly SecretStore _keys;
    private readonly Database _db;
    private readonly ConcurrentDictionary<long, CancellationTokenSource> _active = new();
    public int ActiveCount => _active.Count;

    public AiProxy(SecretStore keys, Database db) { _keys = keys; _db = db; }

    public void Abort(long sid) { if (_active.TryRemove(sid, out var cts)) { try { cts.Cancel(); } catch { } } }

    /// <summary>post(obj) sends a JSON message to the page.</summary>
    public async Task Run(JsonObject a, Action<JsonObject> post)
    {
        long sid = (long?)a["sid"] ?? 0;
        var cts = new CancellationTokenSource();
        _active[sid] = cts;
        try
        {
            string providerId = (string?)a["providerId"] ?? "";
            string url = (string?)a["url"] ?? "";
            string method = (string?)a["method"] ?? "POST";
            string? body = (string?)a["body"];

            var (kind, baseUrl) = await ResolveProvider(providerId);
            if (baseUrl == null || !url.StartsWith(baseUrl.TrimEnd('/') + "/", StringComparison.OrdinalIgnoreCase) || !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                post(new JsonObject { ["sid"] = sid, ["t"] = "h", ["status"] = 400 });
                post(new JsonObject { ["sid"] = sid, ["t"] = "d", ["d"] = "{\"error\":{\"message\":\"Blocked: URL does not match the provider base URL\"}}" });
                post(new JsonObject { ["sid"] = sid, ["t"] = "end" });
                return;
            }
            using var req = new HttpRequestMessage(method == "GET" ? HttpMethod.Get : HttpMethod.Post, url);
            var key = _keys.Get(providerId);
            if (!string.IsNullOrEmpty(key))
            {
                if (kind == "gemini") req.Headers.TryAddWithoutValidation("x-goog-api-key", key);
                else req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
            }
            if (kind != "gemini") req.Headers.TryAddWithoutValidation("X-Title", "Ganita");
            req.Headers.Accept.ParseAdd("text/event-stream, application/json");
            if (body != null) req.Content = new StringContent(body, Encoding.UTF8, "application/json");

            using var res = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token);
            double? retryAfter = null;
            if (res.Headers.RetryAfter is { } ra)
                retryAfter = ra.Delta?.TotalSeconds ?? (ra.Date.HasValue ? Math.Max(0, (ra.Date.Value - DateTimeOffset.UtcNow).TotalSeconds) : null);
            post(new JsonObject { ["sid"] = sid, ["t"] = "h", ["status"] = (int)res.StatusCode, ["retryAfter"] = retryAfter });

            await using var stream = await res.Content.ReadAsStreamAsync(cts.Token);
            using var reader = new StreamReader(stream, Encoding.UTF8);
            var buf = new char[4096];
            int n;
            while ((n = await reader.ReadAsync(buf.AsMemory(), cts.Token)) > 0)
                post(new JsonObject { ["sid"] = sid, ["t"] = "d", ["d"] = new string(buf, 0, n) });
            post(new JsonObject { ["sid"] = sid, ["t"] = "end" });
        }
        catch (OperationCanceledException)
        {
            post(new JsonObject { ["sid"] = sid, ["t"] = "err", ["kind"] = "abort" });
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException)
        {
            post(new JsonObject { ["sid"] = sid, ["t"] = "err", ["kind"] = "network", ["message"] = "Network error" });
        }
        catch (Exception ex)
        {
            Log.Error("AiProxy", ex);
            post(new JsonObject { ["sid"] = sid, ["t"] = "err", ["kind"] = "network", ["message"] = "Request failed" });
        }
        finally
        {
            _active.TryRemove(sid, out _);
            cts.Dispose();
        }
    }

    private async Task<(string kind, string? baseUrl)> ResolveProvider(string id)
    {
        try
        {
            var json = await _db.KvGet("providers");
            if (json != null && JsonNode.Parse(json) is JsonArray arr)
            {
                foreach (var p in arr)
                {
                    if ((string?)p?["id"] != id) continue;
                    var kind = (string?)p!["kind"] ?? "openai";
                    var b = (string?)p["baseUrl"];
                    return (kind, kind == "gemini" ? (string.IsNullOrEmpty(b) ? GeminiBase : b) : b);
                }
            }
        }
        catch (Exception ex) { Log.Error("AiProxy.Resolve", ex); }
        return id switch
        {
            "gemini" => ("gemini", GeminiBase),
            "openrouter" => ("openai", "https://openrouter.ai/api/v1"),
            _ => ("openai", null)
        };
    }
}
