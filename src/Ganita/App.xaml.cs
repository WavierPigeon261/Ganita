using System.Diagnostics;
using System.Windows;
using System.Windows.Threading;
using Ganita.Services;
using Microsoft.Web.WebView2.Core;

namespace Ganita;

public partial class App : Application
{
    private Mutex? _single;
    private EventWaitHandle? _showSignal;
    internal static MainWindow? Panel;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
#if DEBUG
        // Tests run against a throw-away data folder.
        if (Environment.GetEnvironmentVariable("GANITA_DATA_DIR") is { Length: > 0 } dir) AppPaths.Root = dir;
#endif
        AppPaths.Ensure();

        // Single instance: a second launch just shows the running panel.
        _single = new Mutex(true, @"Local\Ganita.SingleInstance" + InstanceSuffix, out bool first);
        _showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\Ganita.Show" + InstanceSuffix);
        if (!first) { _showSignal.Set(); Shutdown(); return; }
        new Thread(() =>
        {
            while (_showSignal.WaitOne()) Dispatcher.BeginInvoke(() => Panel?.ShowPanel());
        }) { IsBackground = true, Name = "Ganita.ShowSignal" }.Start();

        // Crash safety: always give the screen work area back.
        DispatcherUnhandledException += OnDispatcherError;
        AppDomain.CurrentDomain.UnhandledException += (_, a) => { Log.Error("Unhandled", a.ExceptionObject as Exception); Panel?.ReleaseAppBar(); };
        AppDomain.CurrentDomain.ProcessExit += (_, _) => Panel?.ReleaseAppBar();
        TaskScheduler.UnobservedTaskException += (_, a) => { Log.Error("Task", a.Exception); a.SetObserved(); };

        if (!WebView2Available())
        {
            var r = MessageBox.Show(
                "Ganita needs the Microsoft Edge WebView2 Runtime, which is missing on this PC.\n\n" +
                "It is a free, small download from Microsoft (already built into Windows 11).\n\n" +
                "Open the download page now? After installing it, start Ganita again.",
                "Ganita – one more thing", MessageBoxButton.YesNo, MessageBoxImage.Information);
            if (r == MessageBoxResult.Yes)
                Process.Start(new ProcessStartInfo("https://developer.microsoft.com/microsoft-edge/webview2/#download") { UseShellExecute = true });
            Shutdown();
            return;
        }

        // The host window only paints a 5 px edge strip (WebView2 draws everything else in its own
        // processes), so skip creating a Direct3D device in this process: saves memory on low-end laptops.
        System.Windows.Media.RenderOptions.ProcessRenderMode = System.Windows.Interop.RenderMode.SoftwareOnly;

        bool startHidden = e.Args.Contains("--tray");
        Panel = new MainWindow();
        Panel.Start(startHidden);
    }

    private static string InstanceSuffix =>
#if DEBUG
        Environment.GetEnvironmentVariable("GANITA_DATA_DIR") is { Length: > 0 } ? ".test" : "";
#else
        "";
#endif

    private static bool WebView2Available()
    {
        try { return !string.IsNullOrEmpty(CoreWebView2Environment.GetAvailableBrowserVersionString()); }
        catch (WebView2RuntimeNotFoundException) { return false; }
        catch { return true; } // unknown error: let the WebView itself report
    }

    private void OnDispatcherError(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        Log.Error("Dispatcher", e.Exception);
        e.Handled = true; // keep running; the panel stays usable
    }

    protected override void OnExit(ExitEventArgs e)
    {
        Panel?.ReleaseAppBar();
        _single?.Dispose();
        base.OnExit(e);
    }
}
