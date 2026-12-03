using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace Ganita.Services;

/// <summary>
/// API keys encrypted with Windows DPAPI (CurrentUser scope). The plaintext only exists in memory and is
/// only ever placed into the auth header of a request to that provider. Never logged, never sent to the UI.
/// </summary>
internal sealed class SecretStore
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Ganita.Keys.v1");
    private readonly string _path;
    private readonly object _gate = new();
    private Dictionary<string, string>? _cache;

    public SecretStore(string path) { _path = path; }

    private Dictionary<string, string> Load()
    {
        if (_cache != null) return _cache;
        _cache = new Dictionary<string, string>();
        try
        {
            if (File.Exists(_path))
            {
                var plain = ProtectedData.Unprotect(File.ReadAllBytes(_path), Entropy, DataProtectionScope.CurrentUser);
                if (JsonNode.Parse(Encoding.UTF8.GetString(plain)) is JsonObject o)
                    foreach (var kv in o) if (kv.Value is JsonValue v && v.TryGetValue<string>(out var s)) _cache[kv.Key] = s;
                CryptographicOperations.ZeroMemory(plain);
            }
        }
        catch (Exception ex) { Log.Error("SecretStore.Load", ex); }
        return _cache;
    }

    public string? Get(string providerId)
    {
        lock (_gate) return Load().TryGetValue(providerId, out var k) ? k : null;
    }

    public Dictionary<string, bool> Status()
    {
        lock (_gate) return Load().ToDictionary(k => k.Key, k => !string.IsNullOrEmpty(k.Value));
    }

    public void Set(string providerId, string? key)
    {
        lock (_gate)
        {
            var d = Load();
            if (string.IsNullOrWhiteSpace(key)) d.Remove(providerId); else d[providerId] = key.Trim();
            var o = new JsonObject();
            foreach (var kv in d) o[kv.Key] = kv.Value;
            var plain = Encoding.UTF8.GetBytes(o.ToJsonString());
            var enc = ProtectedData.Protect(plain, Entropy, DataProtectionScope.CurrentUser);
            CryptographicOperations.ZeroMemory(plain);
            var tmp = _path + ".tmp";
            File.WriteAllBytes(tmp, enc);
            File.Move(tmp, _path, true);
        }
    }
}
