using System.Runtime.InteropServices;
using static Ganita.Native.Win32;

namespace Ganita.Native;

/// <summary>Minimal Shell_NotifyIcon wrapper (no WinForms dependency).</summary>
internal sealed class TrayIcon : IDisposable
{
    private readonly IntPtr _hwnd;
    private readonly IntPtr _icon;
    private bool _added;
    public uint CallbackMessage { get; }
    public uint TaskbarCreatedMessage { get; }

    /// <param name="iconPaths">Tried in order (an .ico file or an .exe with an embedded icon).</param>
    public TrayIcon(IntPtr hwnd, params string?[] iconPaths)
    {
        _hwnd = hwnd;
        CallbackMessage = RegisterWindowMessage("Ganita.Tray.Callback");
        TaskbarCreatedMessage = RegisterWindowMessage("TaskbarCreated");
        // Small-icon size for this window's DPI, so the logo is sharp at 125%/150% scaling.
        uint dpi = GetDpiForWindow(hwnd);
        if (dpi == 0) dpi = 96;
        int cx = GetSystemMetricsForDpi(49 /* SM_CXSMICON */, dpi), cy = GetSystemMetricsForDpi(50 /* SM_CYSMICON */, dpi);
        if (cx <= 0) { cx = GetSystemMetrics(49); cy = GetSystemMetrics(50); }
        foreach (var path in iconPaths)
        {
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) continue;
            var icons = new IntPtr[1];
            var ids = new uint[1];
            if (PrivateExtractIcons(path, 0, cx, cy, icons, ids, 1, 0) > 0 && icons[0] != IntPtr.Zero) { _icon = icons[0]; break; }
        }
    }

    public bool HasIcon => _icon != IntPtr.Zero;

    private NOTIFYICONDATA Data() => new()
    {
        cbSize = Marshal.SizeOf<NOTIFYICONDATA>(), hWnd = _hwnd, uID = 1,
        uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP, uCallbackMessage = CallbackMessage,
        hIcon = _icon, szTip = "Ganita – Your AI maths tutor", szInfo = "", szInfoTitle = ""
    };

    public void Add()
    {
        var d = Data();
        _added = Shell_NotifyIcon(NIM_ADD, ref d);
        d.uVersion = NOTIFYICON_VERSION_4;
        Shell_NotifyIcon(NIM_SETVERSION, ref d);
    }

    /// <summary>Show the context menu and return the chosen command id (0 = none).</summary>
    public static int ShowMenu(IntPtr hwnd, IEnumerable<(int id, string? text, bool check)> items)
    {
        var menu = CreatePopupMenu();
        try
        {
            foreach (var (id, text, check) in items)
            {
                if (text == null) AppendMenu(menu, MF_SEPARATOR, UIntPtr.Zero, null);
                else AppendMenu(menu, MF_STRING | (check ? MF_CHECKED : 0), (UIntPtr)id, text);
            }
            GetCursorPos(out var pt);
            SetForegroundWindow(hwnd);
            int cmd = TrackPopupMenuEx(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_BOTTOMALIGN, pt.X, pt.Y, hwnd, IntPtr.Zero);
            PostMessage(hwnd, WM_NULL, IntPtr.Zero, IntPtr.Zero);
            return cmd;
        }
        finally { DestroyMenu(menu); }
    }

    public void Dispose()
    {
        if (_added) { var d = Data(); Shell_NotifyIcon(NIM_DELETE, ref d); _added = false; }
        if (_icon != IntPtr.Zero) DestroyIcon(_icon);
    }
}
