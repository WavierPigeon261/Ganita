using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shell;
using Ganita.Native;
using Ganita.Services;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;
using static Ganita.Native.Win32;

namespace Ganita;

public partial class MainWindow : Window
{
    private const string Origin = "https://ganita.local/";
    private const int HotkeyId = 1;
    private const int EdgeGrip = 5;

    private readonly PanelState _state = PanelState.Load();
    private IntPtr _hwnd;
    private AppBar? _appBar;
    private TrayIcon? _tray;
    private Database? _db;
    private SecretStore? _keys;
    private AiProxy? _ai;
    private Updater? _updater;
    private bool _webReady, _webStarting, _quitting, _uiBusy, _hotkeyOk, _inSizeMove;
    private CancellationTokenSource? _trimCts;
    private string _lastSide = "right";

    public MainWindow()
    {
        InitializeComponent();
        _lastSide = _state.Mode == "float" ? (_state.LastSide ?? "right") : _state.Mode;
        Closing += (_, e) => { if (!_quitting) { e.Cancel = true; HidePanel(); } };
        Activated += (_, _) => _appBar?.Activated();
    }

    // ------------------------------------------------------------------ lifecycle
    internal void Start(bool hidden)
    {
        _hwnd = new WindowInteropHelper(this).EnsureHandle();
        HwndSource.FromHwnd(_hwnd)!.AddHook(WndProc);
        _appBar = new AppBar(_hwnd);
        // The .ico is published to Assets\; fall back to the icon embedded in Ganita.exe so it is never blank.
        _tray = new TrayIcon(_hwnd,
            Path.Combine(AppContext.BaseDirectory, "Assets", "app.ico"),
            Path.Combine(AppContext.BaseDirectory, "app.ico"),
            Environment.ProcessPath);
        if (!_tray.HasIcon) Log.Error("Tray", new Exception("No tray icon could be loaded"));
        _tray.Add();
        _hotkeyOk = RegisterHotKey(_hwnd, HotkeyId, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, 0x4D /* M */);

        // Storage opens in the background; the window paints immediately.
        _ = Task.Run(() =>
        {
            try
            {
                _keys = new SecretStore(AppPaths.Keys);
                _db = new Database(AppPaths.Database);
                _ai = new AiProxy(_keys, _db);
                _updater = new Updater();
            }
            catch (Exception ex) { Log.Error("Storage", ex); }
        });

        if (!hidden) ShowPanel();
    }

    // _wantVisible is the single source of truth for "should the panel be on screen". Docking calls into the
    // shell (SHAppBarMessage), and while they wait Windows can deliver other messages to us (tray clicks,
    // hotkeys). Without this, a show interrupted by a hide left the window visible to Windows but hidden to
    // WPF, so it was never painted: the black panel of v1.0.0.
    private bool _wantVisible, _inTransition;
    private Action? _queuedVisibility;

    internal void ShowPanel()
    {
        if (_quitting) return;
        if (_inTransition) { _queuedVisibility = ShowPanel; return; }
        _inTransition = true;
        try
        {
            _wantVisible = true;
            _trimCts?.Cancel();
            if (!IsVisible) Show();
            Web.Visibility = Visibility.Visible;
            ApplyMode();
            if (!_wantVisible) return;
            Activate();
            if (!_webReady) _ = InitWebAsync();
            else
            {
                try { Web.CoreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal; } catch { }
                Post("shown", null);
                Web.Focus();
            }
        }
        finally { EndTransition(); }
    }

    internal void HidePanel()
    {
        if (_inTransition) { _queuedVisibility = HidePanel; return; }
        _inTransition = true;
        try
        {
            _wantVisible = false;
            _appBar?.Unregister();   // give the screen space back while hidden
            Hide();
            ScheduleTrim();
        }
        finally { EndTransition(); }
    }

    /// <summary>Run a show/hide that arrived while another one was in progress, once it has finished.</summary>
    private void EndTransition()
    {
        _inTransition = false;
        var next = _queuedVisibility;
        _queuedVisibility = null;
        if (next != null) Dispatcher.BeginInvoke(next, System.Windows.Threading.DispatcherPriority.Normal);
    }

    // One user action = one toggle: ignore repeats that arrive within 400 ms (tray icons can report a single
    // click more than once, and key auto-repeat can fire the hotkey twice).
    private long _lastToggle;
    private void TogglePanel()
    {
        long now = Environment.TickCount64;
        if (now - _lastToggle < 400) return;
        _lastToggle = now;
        if (_wantVisible) HidePanel(); else ShowPanel();
    }

    internal void Quit()
    {
        Cleanup();
        _updater?.ApplyOnExitIfReady();   // a downloaded update installs quietly after we exit
        Application.Current.Shutdown();
    }

    /// <summary>Give back the screen edge, remove the tray icon and close storage cleanly.</summary>
    private void Cleanup()
    {
        if (_quitting) return;
        _quitting = true;
        ReleaseAppBar();
        try { UnregisterHotKey(_hwnd, HotkeyId); } catch { }
        _tray?.Dispose();
        _state.Save();
        try { Web.Dispose(); } catch { }
        try { _db?.Dispose(); } catch { }
    }

    internal void ReleaseAppBar()
    {
        try { _appBar?.Unregister(); } catch { }
    }

    // ------------------------------------------------------------------ docking
    private bool Floating => _state.Mode == "float";

    private void ApplyMode()
    {
        if (_appBar == null) return;
        if (Floating)
        {
            _appBar.Unregister();
            Chrome.ResizeBorderThickness = new Thickness(6);
            Frame.Padding = new Thickness(EdgeGrip);
            var wa = SystemParameters.WorkArea;
            double w = Math.Max(320, _state.FloatWidth), h = Math.Max(400, _state.FloatHeight);
            double l = _state.FloatLeft, t = _state.FloatTop;
            if (double.IsNaN(l) || double.IsNaN(t) || !OnSomeScreen(l, t, w, h)) { l = wa.Right - w - 24; t = wa.Top + 24; }
            Left = l; Top = t; Width = w; Height = h;
            Topmost = true;
        }
        else
        {
            bool left = _state.Mode == "left";
            Chrome.ResizeBorderThickness = left ? new Thickness(0, 0, 6, 0) : new Thickness(6, 0, 0, 0);
            Frame.Padding = left ? new Thickness(0, 0, EdgeGrip, 0) : new Thickness(EdgeGrip, 0, 0, 0);
            var mon = FindMonitor(_state.Monitor);
            if (mon == IntPtr.Zero) mon = MonitorFromWindow(_hwnd, MONITOR_DEFAULTTOPRIMARY);
            _state.Monitor = MonitorInfo(mon).szDevice;
            int px = (int)Math.Round(_state.DockWidth * ScaleFor(mon));
            var monRect = MonitorInfo(mon).rcMonitor;
            px = Math.Min(px, monRect.Width / 2);
            _appBar.Dock(left ? ABE_LEFT : ABE_RIGHT, px, mon);
        }
        Post("panel", new JsonObject { ["floating"] = Floating, ["side"] = Floating ? null : _state.Mode });
    }

    /// <summary>For work queued earlier: only re-dock if the panel is still meant to be on screen.</summary>
    private void ApplyModeIfShown() { if (_wantVisible && !_inTransition && !_quitting) ApplyMode(); }

    private static bool OnSomeScreen(double l, double t, double w, double h)
    {
        var vs = new Rect(SystemParameters.VirtualScreenLeft, SystemParameters.VirtualScreenTop, SystemParameters.VirtualScreenWidth, SystemParameters.VirtualScreenHeight);
        return vs.IntersectsWith(new Rect(l + 40, t, Math.Max(1, w - 80), 40)); // title area must be reachable
    }

    private void SetMode(string mode)
    {
        if (mode is not ("left" or "right" or "float")) return;
        if (!Floating) SaveDockWidth();
        else SaveFloatRect();
        if (mode != "float")
        {
            // dock on the monitor the window is on now
            _state.Monitor = MonitorInfo(MonitorFromWindow(_hwnd, MONITOR_DEFAULTTONEAREST)).szDevice;
            _lastSide = mode;
        }
        _state.Mode = mode;
        _state.LastSide = _lastSide;
        _state.Save();
        if (_wantVisible) ApplyMode();
    }

    private void SaveDockWidth()
    {
        if (!GetWindowRect(_hwnd, out var r) || r.Width <= 0) return;
        var mon = MonitorFromWindow(_hwnd, MONITOR_DEFAULTTONEAREST);
        _state.DockWidth = Math.Clamp(r.Width / ScaleFor(mon), 320, 1600);
    }

    private void SaveFloatRect()
    {
        if (double.IsNaN(Left) || ActualWidth < 1) return;
        _state.FloatLeft = Left; _state.FloatTop = Top; _state.FloatWidth = ActualWidth; _state.FloatHeight = ActualHeight;
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (_appBar != null && msg == (int)_appBar.CallbackMessage)
        {
            if (_appBar.HandleCallback(wParam, lParam, full => Topmost = !full) && !Floating && _wantVisible)
                Dispatcher.BeginInvoke(() => { if (_wantVisible && !_inTransition) _appBar.Redock(); });
            handled = true;
            return IntPtr.Zero;
        }
        if (_tray != null && msg == (int)_tray.CallbackMessage)
        {
            int ev = (int)(lParam.ToInt64() & 0xFFFF);
            // NOTIFYICON_VERSION_4: a left click arrives as WM_LBUTTONUP *and* NIN_SELECT, a right click as
            // WM_RBUTTONUP *and* WM_CONTEXTMENU. React to one of each only (v1.0.0 toggled twice / opened
            // the menu twice). Dispatch later so we never show/hide inside the shell's notification call.
            if (ev == NIN_SELECT || ev == NIN_KEYSELECT) Dispatcher.BeginInvoke(TogglePanel);
            else if (ev == WM_CONTEXTMENU) Dispatcher.BeginInvoke(ShowTrayMenu);
            handled = true;
            return IntPtr.Zero;
        }
        if (_tray != null && msg == (int)_tray.TaskbarCreatedMessage)
        {
            // Explorer restarted: re-add the tray icon and re-reserve the edge.
            _tray.Add();
            _appBar?.Unregister();
            if (_wantVisible && !Floating) Dispatcher.BeginInvoke(ApplyModeIfShown);
            return IntPtr.Zero;
        }
        switch (msg)
        {
            case WM_HOTKEY when wParam.ToInt32() == HotkeyId:
                TogglePanel(); handled = true; break;
            case WM_WINDOWPOSCHANGING when !_wantVisible:
            {
                // Never let anything make the window visible while Ganita considers it hidden.
                var wph = Marshal.PtrToStructure<WINDOWPOS>(lParam);
                if ((wph.flags & SWP_SHOWWINDOW) != 0) { wph.flags &= ~SWP_SHOWWINDOW; Marshal.StructureToPtr(wph, lParam, false); }
                break;
            }
            case WM_WINDOWPOSCHANGING when !Floating && _appBar is { Registered: true } && !_inSizeMove:
            {
                // Windows tries to push windows out of the reserved strip when the work area changes;
                // keep the docked panel exactly on its granted rectangle.
                var wp = Marshal.PtrToStructure<WINDOWPOS>(lParam);
                var g = _appBar.Granted;
                if (g.Width > 0 && ((wp.flags & SWP_NOMOVE) == 0 || (wp.flags & SWP_NOSIZE) == 0))
                {
                    wp.x = g.Left; wp.y = g.Top; wp.cx = g.Width; wp.cy = g.Height;
                    wp.flags &= ~(SWP_NOMOVE | SWP_NOSIZE);
                    Marshal.StructureToPtr(wp, lParam, false);
                }
                break;
            }
            case WM_ENTERSIZEMOVE:
                _inSizeMove = true; break;
            case WM_WINDOWPOSCHANGED:
                _appBar?.WindowPosChanged(); break;
            case WM_EXITSIZEMOVE:
                _inSizeMove = false;
                if (Floating) { SaveFloatRect(); _state.Monitor = MonitorInfo(MonitorFromWindow(_hwnd, MONITOR_DEFAULTTONEAREST)).szDevice; }
                else { SaveDockWidth(); Dispatcher.BeginInvoke(ApplyModeIfShown); }
                _state.Save();
                break;
            case WM_DPICHANGED:
            case WM_DISPLAYCHANGE:
                if (!Floating && _wantVisible) Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Background, ApplyModeIfShown);
                break;
            case WM_QUERYENDSESSION:
            case WM_ENDSESSION:
                ReleaseAppBar(); _state.Save(); break;
        }
        return IntPtr.Zero;
    }

    private void ShowTrayMenu()
    {
        const int Show_ = 1, Dock = 2, DockLeft = 3, Float = 4, Settings = 5, Startup = 6, Quit_ = 9;
        int cmd = TrayIcon.ShowMenu(_hwnd, new (int, string?, bool)[]
        {
            (Show_, _wantVisible ? "Hide Ganita\tCtrl+Alt+M" : "Show Ganita\tCtrl+Alt+M", false),
            (0, null, false),
            (Dock, "Dock right", _state.Mode == "right"),
            (DockLeft, "Dock left", _state.Mode == "left"),
            (Float, "Floating (always on top)", Floating),
            (0, null, false),
            (Settings, "Settings…", false),
            (Startup, "Start with Windows", StartupEnabled()),
            (0, null, false),
            (Quit_, "Quit Ganita", false)
        });
        switch (cmd)
        {
            case Show_: TogglePanel(); break;
            case Dock: SetMode("right"); ShowPanel(); break;
            case DockLeft: SetMode("left"); ShowPanel(); break;
            case Float: SetMode("float"); ShowPanel(); break;
            case Settings: ShowPanel(); Post("open-settings", null); break;
            case Startup: SetStartup(!StartupEnabled()); break;
            case Quit_: Quit(); break;
        }
    }

    // ------------------------------------------------------------------ start with Windows
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private static bool StartupEnabled()
    {
        using var k = Registry.CurrentUser.OpenSubKey(RunKey);
        return k?.GetValue("Ganita") is string;
    }
    private void SetStartup(bool on)
    {
        try
        {
            using var k = Registry.CurrentUser.CreateSubKey(RunKey);
            if (on) k.SetValue("Ganita", $"\"{Environment.ProcessPath}\" --tray"); else k.DeleteValue("Ganita", false);
            _state.Startup = on; _state.Save();
        }
        catch (Exception ex) { Log.Error("Startup", ex); }
    }

    // ------------------------------------------------------------------ memory trimming while hidden
    private void ScheduleTrim()
    {
        _trimCts?.Cancel();
        var cts = _trimCts = new CancellationTokenSource();
        _ = Task.Delay(8000, cts.Token).ContinueWith(async t =>
        {
            if (t.IsCanceled || _wantVisible) return;
            try
            {
                if (_webReady && !_uiBusy && (_ai?.ActiveCount ?? 0) == 0)
                {
                    Web.CoreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low;
                    Web.Visibility = Visibility.Hidden;
                    await Web.CoreWebView2.TrySuspendAsync();
                }
            }
            catch (Exception ex) { Log.Error("Trim", ex); }
            TrimSelf();
        }, CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.FromCurrentSynchronizationContext());
    }

    private static void TrimSelf()
    {
        GC.Collect(2, GCCollectionMode.Forced, true, true);
        GC.WaitForPendingFinalizers();
        SetProcessWorkingSetSize(GetCurrentProcess(), new IntPtr(-1), new IntPtr(-1));
    }

    // ------------------------------------------------------------------ WebView2
    private async Task InitWebAsync()
    {
        if (_webStarting) return;
        _webStarting = true;
        try
        {
            var opts = new CoreWebView2EnvironmentOptions
            {
                AdditionalBrowserArguments = string.Join(' ',
                    "--disable-background-networking", "--disable-component-update", "--disable-sync",
                    "--no-first-run", "--disable-default-apps", "--disable-breakpad",
                    "--renderer-process-limit=1",
                    "--disable-features=msSmartScreenProtection,SpareRendererForSitePerProcess,Translate,OptimizationHints,MediaRouter,AutofillServerCommunication,msEdgeShoppingAssistant,msWebOOUI,msPdfOOUI,BackForwardCache",
                    "--js-flags=--max-old-space-size=128",
                    _state.LowMemory ? "--disable-gpu --disable-gpu-compositing" : "",
                    DebugPortArg()),
                AreBrowserExtensionsEnabled = false,
                Language = "en-GB"
            };
            var env = await CoreWebView2Environment.CreateAsync(null, AppPaths.WebViewData, opts);
            await Web.EnsureCoreWebView2Async(env);
            var core = Web.CoreWebView2;
            var s = core.Settings;
#if DEBUG
            s.AreDevToolsEnabled = true;
#else
            s.AreDevToolsEnabled = false;
#endif
            s.IsStatusBarEnabled = false;
            s.IsZoomControlEnabled = false;
            s.IsPinchZoomEnabled = false;
            s.IsSwipeNavigationEnabled = false;
            s.IsPasswordAutosaveEnabled = false;
            s.IsGeneralAutofillEnabled = false;
            s.AreHostObjectsAllowed = false;
            s.AreBrowserAcceleratorKeysEnabled = false;
            s.IsNonClientRegionSupportEnabled = true; // CSS app-region: drag in floating mode
            core.SetVirtualHostNameToFolderMapping("ganita.local", AppPaths.WebRoot, CoreWebView2HostResourceAccessKind.DenyCors);
            core.WebMessageReceived += OnWebMessage;
            core.NewWindowRequested += (_, e) => { e.Handled = true; OpenExternal(e.Uri); };
            core.NavigationStarting += (_, e) => { if (!e.Uri.StartsWith(Origin, StringComparison.OrdinalIgnoreCase)) { e.Cancel = true; OpenExternal(e.Uri); } };
            core.PermissionRequested += (_, e) =>
            {
                e.State = e.PermissionKind == CoreWebView2PermissionKind.ClipboardRead ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
            };
            core.ProcessFailed += (_, e) =>
            {
                Log.Error("WebView.ProcessFailed", new Exception(e.ProcessFailedKind.ToString()));
                if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.RenderProcessExited or CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
                    Dispatcher.BeginInvoke(() => { try { core.Reload(); } catch { } });
            };
            _webReady = true;
            core.Navigate(Origin + "index.html");
        }
        catch (Exception ex)
        {
            Log.Error("InitWeb", ex);
            MessageBox.Show("Ganita could not start its display engine (WebView2).\n\n" + ex.Message, "Ganita", MessageBoxButton.OK, MessageBoxImage.Error);
        }
        finally { _webStarting = false; }
    }

    /// <summary>Debug builds only: GANITA_DEBUG_PORT=9222 exposes DevTools for automated UI tests.</summary>
    private static string DebugPortArg()
    {
#if DEBUG
        var p = Environment.GetEnvironmentVariable("GANITA_DEBUG_PORT");
        if (int.TryParse(p, out var port)) return "--remote-debugging-port=" + port;
#endif
        return "";
    }

    private static void OpenExternal(string? uri)
    {
        if (uri == null) return;
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var u) || u.Scheme is not ("https" or "http" or "mailto")) return;
        try { Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); } catch (Exception ex) { Log.Error("OpenExternal", ex); }
    }

    private void Post(string ev, JsonNode? data)
    {
        if (!_webReady) return;
        PostJson(new JsonObject { ["ev"] = ev, ["d"] = data });
    }

    private void PostJson(JsonObject o)
    {
        var json = o.ToJsonString();
        if (Dispatcher.CheckAccess()) SafePost(json);
        else Dispatcher.BeginInvoke(() => SafePost(json));
    }
    private void SafePost(string json) { try { Web.CoreWebView2?.PostWebMessageAsJson(json); } catch { } }

    // ------------------------------------------------------------------ bridge
    private async void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(Origin, StringComparison.OrdinalIgnoreCase)) return;
        JsonObject? msg;
        try { msg = JsonNode.Parse(e.WebMessageAsJson) as JsonObject; } catch { return; }
        if (msg == null) return;
        var m = (string?)msg["m"];
        var a = msg["a"] as JsonObject ?? new JsonObject();
        var id = msg["id"]?.GetValue<long>();

        if (m == "http") { await WaitStorage(); _ = Task.Run(() => _ai!.Run(a, PostJson)); return; }
        if (m == "abort") { _ai?.Abort((long?)a["sid"] ?? 0); return; }

        JsonNode? result = null;
        string? error = null;
        try { result = await Handle(m ?? "", a); }
        catch (Exception ex) { error = "Internal error"; Log.Error("Bridge." + m, ex); }
        if (id == null) return;
        var reply = new JsonObject { ["id"] = id };
        if (error != null) reply["e"] = error; else reply["r"] = result;
        PostJson(reply);
    }

    private async Task WaitStorage()
    {
        for (int i = 0; i < 200 && (_db == null || _ai == null || _keys == null); i++) await Task.Delay(10);
        if (_db == null) throw new InvalidOperationException("Storage unavailable");
    }

    private async Task<JsonNode?> Handle(string m, JsonObject a)
    {
        switch (m)
        {
            case "ready": return new JsonObject { ["floating"] = Floating, ["side"] = Floating ? null : _state.Mode };
            case "panel":
                switch ((string?)a["action"])
                {
                    case "hide": HidePanel(); break;
                    case "toggleDock": SetMode(Floating ? _lastSide : "float"); break;
                    case "dock": SetMode((string?)a["side"] ?? "right"); break;
                }
                return new JsonObject { ["floating"] = Floating };
            case "theme":
            {
                var bg = (string?)a["bg"] ?? "#212121";
                var sb = (string?)a["sidebar"] ?? bg;
                try
                {
                    var c = (Color)ColorConverter.ConvertFromString(bg);
                    Background = new SolidColorBrush(c);
                    Frame.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString(bg));
                    Web.DefaultBackgroundColor = System.Drawing.Color.FromArgb(c.R, c.G, c.B);
                }
                catch { }
                _ = sb;
                return true;
            }
            case "setBusy": _uiBusy = (bool?)a["busy"] ?? false; return true;
            case "startup": SetStartup((bool?)a["enabled"] ?? false); return StartupEnabled();
            case "openExternal": OpenExternal((string?)a["url"]); return true;
            case "copy": Clipboard.SetText((string?)a["text"] ?? ""); return true;
            case "exportChat":
            {
                var dlg = new SaveFileDialog { FileName = (string?)a["name"] ?? "ganita-chat.md", Filter = "Markdown (*.md)|*.md|All files (*.*)|*.*", DefaultExt = ".md" };
                if (dlg.ShowDialog(this) != true) return false;
                await File.WriteAllTextAsync(dlg.FileName, (string?)a["markdown"] ?? "");
                return true;
            }
        }

        await WaitStorage();
        var db = _db!;
        switch (m)
        {
            case "kvGet":
            {
                var v = await db.KvGet((string?)a["key"] ?? "");
                if (v == null) return null;
                try { return JsonNode.Parse(v); } catch { return null; }
            }
            case "kvSet":
                db.KvSet((string?)a["key"] ?? "", a["value"]?.ToJsonString());
                return true;
            case "listChats": return await db.ListChats();
            case "createChat": return await db.CreateChat((a["chat"] as JsonObject)!);
            case "updateChat": return await db.UpdateChat((string?)a["id"] ?? "", a["fields"] as JsonObject ?? new JsonObject());
            case "deleteChat": return await db.DeleteChat((string?)a["id"] ?? "");
            case "getMessages":
                return await db.GetMessages((string?)a["chatId"] ?? "", (long?)a["beforeId"], (int?)a["limit"] ?? 0);
            case "addMessage": return await db.AddMessage((a["msg"] as JsonObject)!);
            case "updateMessage": return await db.UpdateMessage((long?)a["id"] ?? 0, a["fields"] as JsonObject ?? new JsonObject());
            case "deleteMessage": return await db.DeleteMessage((long?)a["id"] ?? 0);
            case "search": return await db.Search((string?)a["q"] ?? "");
            case "keyStatus":
            {
                var o = new JsonObject();
                foreach (var (k, v) in _keys!.Status()) o[k] = v;
                if (!_hotkeyOk) Post("toast", "Ctrl+Alt+M is used by another app, so the show/hide shortcut is off. Use the tray icon instead.");
                return o;
            }
            case "updateStatus":
                return _updater?.Status();
            case "updateCheck":
                if (_updater == null) return null;
                return await _updater.CheckAndDownload(s => Post("update", s));
            case "updateApply":
                if (_updater == null || (string?)_updater.Status()["state"] != "ready") return false;
                // Leave the WebView message handler first; the restart exits this process.
                _ = Dispatcher.BeginInvoke(() =>
                {
                    try { _updater.ApplyAndRestart(Cleanup); }
                    catch (Exception ex) { Log.Error("Update.apply", ex); }
                }, System.Windows.Threading.DispatcherPriority.Background);
                return true;
            case "setKey":
                await Task.Run(() => _keys!.Set((string?)a["providerId"] ?? "", (string?)a["key"]));
                return true;
        }
        throw new InvalidOperationException("Unknown method " + m);
    }
}
