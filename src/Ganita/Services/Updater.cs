using System.Reflection;
using System.Text.Json.Nodes;
using Velopack;
using Velopack.Sources;

namespace Ganita.Services;

/// <summary>
/// Auto-update through GitHub Releases (Velopack). Works in the installed (Setup.exe) and the Velopack
/// portable build; a plain `dotnet publish` folder reports "unavailable" and never touches the network.
/// The only network contact is GitHub's public releases API, and only when the user has updates enabled.
/// </summary>
internal sealed class Updater
{
    public const string RepoUrl = "https://github.com/WavierPigeon261/Ganita";

    private readonly UpdateManager? _mgr;
    private UpdateInfo? _pending;
    private string _state = "idle";       // idle | checking | downloading | ready | uptodate | error | unavailable
    private string? _newVersion, _error;
    private int _progress;
    private Task<JsonObject>? _running;

    public Updater()
    {
        try
        {
            // GANITA_UPDATE_SOURCE (a local folder or URL) lets the updater be tested without publishing to GitHub.
            var src = Environment.GetEnvironmentVariable("GANITA_UPDATE_SOURCE");
            _mgr = string.IsNullOrWhiteSpace(src)
                ? new UpdateManager(new GithubSource(RepoUrl, null, false))
                : new UpdateManager(src);
            if (!_mgr.IsInstalled) _state = "unavailable";
            else if (_mgr.UpdatePendingRestart is { } p) { _state = "ready"; _newVersion = p.Version.ToString(); }
        }
        catch (Exception ex) { Log.Error("Updater.ctor", ex); _state = "unavailable"; }
    }

    public string Version =>
        (_mgr is { IsInstalled: true } ? _mgr.CurrentVersion?.ToString() : null)
        ?? Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "1.0.0";

    public JsonObject Status() => new()
    {
        ["version"] = Version,
        ["state"] = _state,
        ["newVersion"] = _newVersion,
        ["progress"] = _progress,
        ["error"] = _error,
        ["portable"] = _mgr is { IsInstalled: true, IsPortable: true }
    };

    /// <summary>Check GitHub and download the update in the background. Safe to call repeatedly.</summary>
    public Task<JsonObject> CheckAndDownload(Action<JsonObject> notify)
    {
        if (_mgr == null || !_mgr.IsInstalled) return Task.FromResult(Status());
        if (_state == "ready") return Task.FromResult(Status());
        if (_running is { IsCompleted: false }) return _running;
        return _running = Task.Run(async () =>
        {
            try
            {
                _error = null; _state = "checking"; notify(Status());
                var info = await _mgr.CheckForUpdatesAsync().ConfigureAwait(false);
                if (info == null) { _state = "uptodate"; notify(Status()); return Status(); }
                _newVersion = info.TargetFullRelease.Version.ToString();
                _state = "downloading"; _progress = 0; notify(Status());
                int last = -1;
                await _mgr.DownloadUpdatesAsync(info, p =>
                {
                    _progress = p;
                    if (p / 10 != last / 10) { last = p; notify(Status()); }
                }).ConfigureAwait(false);
                _pending = info;
                _state = "ready"; notify(Status());
            }
            catch (Exception ex)
            {
                Log.Error("Updater.check", ex);
                _state = "error";
                _error = ex is HttpRequestException or TaskCanceledException or IOException
                    ? "Couldn't reach GitHub to check for updates."
                    : "The update check failed. Ganita will try again later.";
                notify(Status());
            }
            return Status();
        });
    }

    /// <summary>Install the downloaded update now and restart Ganita.</summary>
    public bool ApplyAndRestart(Action beforeExit)
    {
        if (_mgr == null || _state != "ready") return false;
        var asset = _pending?.TargetFullRelease ?? _mgr.UpdatePendingRestart;
        if (asset == null) return false;
        beforeExit();
        _mgr.ApplyUpdatesAndRestart(asset);
        return true;
    }

    /// <summary>On normal quit: if an update is downloaded, install it after Ganita exits (no restart).</summary>
    public void ApplyOnExitIfReady()
    {
        try
        {
            if (_mgr == null || _state != "ready") return;
            var asset = _pending?.TargetFullRelease ?? _mgr.UpdatePendingRestart;
            if (asset != null) _mgr.WaitExitThenApplyUpdates(asset, silent: true, restart: false);
        }
        catch (Exception ex) { Log.Error("Updater.onExit", ex); }
    }
}
