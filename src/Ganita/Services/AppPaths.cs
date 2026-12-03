using System.Text.Json;
using System.Text.Json.Nodes;

namespace Ganita.Services;

internal static class AppPaths
{
    public static string Root { get; set; } = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Ganita");
    public static string Database => Path.Combine(Root, "ganita.db");
    public static string Keys => Path.Combine(Root, "keys.dat");
    public static string WindowState => Path.Combine(Root, "window.json");
    public static string WebViewData => Path.Combine(Root, "WebView2");
    public static string Log => Path.Combine(Root, "ganita.log");
    public static string WebRoot => Path.Combine(AppContext.BaseDirectory, "web");
    public static void Ensure() => Directory.CreateDirectory(Root);
}

/// <summary>Error-only local log. Never contains keys or chat content. No telemetry.</summary>
internal static class Log
{
    private static readonly object Gate = new();
    public static void Error(string where, Exception? ex)
    {
        try
        {
            lock (Gate)
            {
                var fi = new FileInfo(AppPaths.Log);
                if (fi.Exists && fi.Length > 256 * 1024) fi.Delete();
                File.AppendAllText(AppPaths.Log, $"{DateTime.Now:u} [{where}] {ex?.GetType().Name}: {ex?.Message}\n");
            }
        }
        catch { /* logging must never crash the app */ }
    }
}

/// <summary>Window/panel placement, read synchronously at startup (tiny JSON file).</summary>
internal sealed class PanelState
{
    public string Mode { get; set; } = "right";   // right | left | float
    public double DockWidth { get; set; } = 400;  // DIPs
    public string? Monitor { get; set; }
    public double FloatLeft { get; set; } = double.NaN;
    public double FloatTop { get; set; } = double.NaN;
    public double FloatWidth { get; set; } = 420;
    public double FloatHeight { get; set; } = 680;
    public bool Startup { get; set; }
    public string? LastSide { get; set; }
    /// <summary>Disables the GPU process (saves ~30-60 MB on low-RAM laptops).</summary>
    public bool LowMemory { get; set; } = true;

    public static PanelState Load()
    {
        try
        {
            if (!File.Exists(AppPaths.WindowState)) return new PanelState();
            var n = JsonNode.Parse(File.ReadAllText(AppPaths.WindowState)) as JsonObject;
            if (n == null) return new PanelState();
            var s = new PanelState
            {
                Mode = (string?)n["mode"] ?? "right",
                DockWidth = (double?)n["dockWidth"] ?? 400,
                Monitor = (string?)n["monitor"],
                FloatLeft = (double?)n["floatLeft"] ?? double.NaN,
                FloatTop = (double?)n["floatTop"] ?? double.NaN,
                FloatWidth = (double?)n["floatWidth"] ?? 420,
                FloatHeight = (double?)n["floatHeight"] ?? 680,
                Startup = (bool?)n["startup"] ?? false,
                LastSide = (string?)n["lastSide"],
                LowMemory = (bool?)n["lowMemory"] ?? true
            };
            if (s.Mode is not ("right" or "left" or "float")) s.Mode = "right";
            s.DockWidth = Math.Clamp(s.DockWidth, 320, 1600);
            return s;
        }
        catch { return new PanelState(); }
    }

    public void Save()
    {
        try
        {
            var o = new JsonObject
            {
                ["mode"] = Mode, ["dockWidth"] = DockWidth, ["monitor"] = Monitor,
                ["floatLeft"] = double.IsNaN(FloatLeft) ? null : FloatLeft, ["floatTop"] = double.IsNaN(FloatTop) ? null : FloatTop,
                ["floatWidth"] = FloatWidth, ["floatHeight"] = FloatHeight, ["startup"] = Startup,
                ["lastSide"] = LastSide, ["lowMemory"] = LowMemory
            };
            File.WriteAllText(AppPaths.WindowState, o.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
        }
        catch (Exception ex) { Log.Error("PanelState.Save", ex); }
    }
}
