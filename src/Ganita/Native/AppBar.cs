using System.Runtime.InteropServices;
using static Ganita.Native.Win32;

namespace Ganita.Native;

/// <summary>
/// Windows AppBar (SHAppBarMessage) docking: reserves a strip at the left/right edge of a monitor so
/// other maximised windows resize around the panel. All coordinates are physical pixels.
/// </summary>
internal sealed class AppBar
{
    private readonly IntPtr _hwnd;
    public uint CallbackMessage { get; }
    public bool Registered { get; private set; }
    public uint Edge { get; private set; } = ABE_RIGHT;
    public IntPtr Monitor { get; private set; }
    public int WidthPx { get; private set; }

    public AppBar(IntPtr hwnd)
    {
        _hwnd = hwnd;
        CallbackMessage = RegisterWindowMessage("Ganita.AppBar.Callback");
    }

    private APPBARDATA Data() => new() { cbSize = Marshal.SizeOf<APPBARDATA>(), hWnd = _hwnd, uCallbackMessage = CallbackMessage };

    public void Register()
    {
        if (Registered) return;
        var abd = Data();
        Registered = SHAppBarMessage(ABM_NEW, ref abd) != UIntPtr.Zero;
    }

    public void Unregister()
    {
        if (!Registered) return;
        var abd = Data();
        SHAppBarMessage(ABM_REMOVE, ref abd);
        Registered = false;
    }

    /// <summary>Reserve the edge and move the window into the granted rectangle.</summary>
    public RECT Granted { get; private set; }
    private long _dockedAt;
    /// <summary>True for ~1 s after our own Dock call (ignore the echo notifications it causes).</summary>
    public bool JustDocked => Environment.TickCount64 - _dockedAt < 1000;

    public RECT Dock(uint edge, int widthPx, IntPtr monitor)
    {
        // Re-querying while registered makes the shell treat our previous reservation as another bar
        // and shift us inwards, so always start from a fresh registration.
        Unregister();
        Register();
        _dockedAt = Environment.TickCount64;
        Edge = edge; WidthPx = widthPx; Monitor = monitor;
        var mon = MonitorInfo(monitor).rcMonitor;
        var abd = Data();
        abd.uEdge = edge;
        abd.rc = mon;
        if (edge == ABE_LEFT) abd.rc.Right = mon.Left + widthPx; else abd.rc.Left = mon.Right - widthPx;
        SHAppBarMessage(ABM_QUERYPOS, ref abd);
        // The shell may have moved our proposed rect (e.g. another appbar on the same edge): keep the width.
        if (edge == ABE_LEFT) abd.rc.Right = abd.rc.Left + widthPx; else abd.rc.Left = abd.rc.Right - widthPx;
        SHAppBarMessage(ABM_SETPOS, ref abd);
        Granted = abd.rc;
        SetWindowPos(_hwnd, HWND_TOPMOST, abd.rc.Left, abd.rc.Top, abd.rc.Width, abd.rc.Height, SWP_NOACTIVATE); // visibility is owned by the window, never by docking
        return abd.rc;
    }

    /// <summary>Another bar or the taskbar changed: re-dock only if we are not where we should be.</summary>
    public void Redock()
    {
        if (!Registered || Monitor == IntPtr.Zero || JustDocked) return;
        var mon = MonitorInfo(Monitor).rcMonitor;
        GetWindowRect(_hwnd, out var cur);
        var g = Granted;
        bool atEdge = Edge == ABE_LEFT ? cur.Left == mon.Left : cur.Right == mon.Right;
        if (atEdge && cur.Top == g.Top && cur.Bottom == g.Bottom && cur.Width == WidthPx) return;
        Dock(Edge, WidthPx, Monitor);
    }

    public void Activated() { if (!Registered) return; var abd = Data(); SHAppBarMessage(ABM_ACTIVATE, ref abd); }
    public void WindowPosChanged() { if (!Registered) return; var abd = Data(); SHAppBarMessage(ABM_WINDOWPOSCHANGED, ref abd); }

    /// <summary>Handle the AppBar callback. Returns true when the bar should be re-docked.</summary>
    public bool HandleCallback(IntPtr wParam, IntPtr lParam, Action<bool> onFullscreen)
    {
        switch ((uint)wParam.ToInt64())
        {
            case ABN_POSCHANGED: return true;
            case ABN_FULLSCREENAPP: onFullscreen(lParam != IntPtr.Zero); return false;
            case ABN_STATECHANGE: return true;
        }
        return false;
    }
}
