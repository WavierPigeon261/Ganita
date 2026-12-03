# Prints JSON about Ganita's top-level window for a process: visibility, rect, work area and how much of
# the window's on-screen pixels are near-black (sampled on a grid). Used by show-hide.mjs.
param([int]$ProcessId = 0)
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class GProbe {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }
  public delegate bool EP(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EP p, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(int a, int b, ref R r, int c);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static int CountMenus() { int n = 0; EnumWindows((h, l) => { var c = new StringBuilder(64); GetClassName(h, c, 64); if (c.ToString() == "#32768" && IsWindowVisible(h)) n++; return true; }, IntPtr.Zero); return n; }
  public static IntPtr Find(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid) { var t = new StringBuilder(256); GetWindowText(h, t, 256); if (t.ToString().StartsWith("Ganita")) { found = h; return false; } } return true; }, IntPtr.Zero);
    return found;
  }
}
'@
[GProbe]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
$wa = New-Object GProbe+R; [GProbe]::SystemParametersInfo(0x30, 0, [ref]$wa, 0) | Out-Null
$res = [ordered]@{ visible = $false; rect = @(0, 0, 0, 0); workLeft = $wa.L; workRight = $wa.Ri; screenLeft = 0; screenRight = [GProbe]::GetSystemMetrics(0); dark = 0.0; menus = [GProbe]::CountMenus() }
if ($ProcessId -ne 0) {
  $h = [GProbe]::Find([uint32]$ProcessId)
  if ($h -ne [IntPtr]::Zero) {
    $r = New-Object GProbe+R; [GProbe]::GetWindowRect($h, [ref]$r) | Out-Null
    $res.rect = @($r.L, $r.T, $r.Ri, $r.B)
    $res.visible = [GProbe]::IsWindowVisible($h)
    if ($res.visible -and $r.Ri -gt $r.L) {
      $w = $r.Ri - $r.L; $hgt = $r.B - $r.T
      $bmp = New-Object System.Drawing.Bitmap $w, $hgt
      $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($r.L, $r.T, 0, 0, $bmp.Size); $g.Dispose()
      $n = 0; $darkN = 0
      for ($x = 10; $x -lt $w; $x += [Math]::Max(1, [int]($w / 12))) {
        for ($y = 10; $y -lt $hgt; $y += [Math]::Max(1, [int]($hgt / 20))) {
          $c = $bmp.GetPixel($x, $y); $n++
          if (($c.R + $c.G + $c.B) -lt 24) { $darkN++ }
        }
      }
      $bmp.Dispose()
      $res.dark = if ($n) { [math]::Round($darkN / $n, 3) } else { 0 }
    }
  }
}
$res | ConvertTo-Json -Compress
