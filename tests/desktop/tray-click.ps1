# Clicks Ganita's tray icon with the real mouse (left or right), the way a user does.
# Finds the icon with UI Automation, either on the taskbar or inside the "^" hidden-icons flyout.
param([ValidateSet('left', 'right')][string]$Button = 'left', [string]$Name = 'Ganita – Your AI maths tutor')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class TC {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte v, byte s, uint f, UIntPtr e);
  public static void Click(int x, int y, bool right) { SetCursorPos(x, y); System.Threading.Thread.Sleep(120);
    mouse_event(right ? 8u : 2u, 0, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(60); mouse_event(right ? 16u : 4u, 0, 0, 0, UIntPtr.Zero); }
  public static void Key(byte k) { keybd_event(k, 0, 0, UIntPtr.Zero); keybd_event(k, 0, 2, UIntPtr.Zero); }
}
'@
[TC]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = [System.Windows.Automation.Condition]::TrueCondition
function Find-Button([string]$pattern, [string]$class) {
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants,
    (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)))
  foreach ($e in $all) {
    try { if ($e.Current.Name -like $pattern -and $e.Current.ClassName -like $class -and $e.Current.BoundingRectangle.Width -gt 0) { return $e } } catch { }
  }
  return $null
}
function Click-Element($e, [bool]$right) {
  $r = $e.Current.BoundingRectangle
  $x = [int]($r.X + $r.Width / 2); $y = [int]($r.Y + $r.Height / 2)
  [TC]::Click($x, $y, $right); return "$x,$y"
}
# Is the icon pinned on the taskbar itself (not in the hidden-icons flyout)?
Start-Sleep -Milliseconds 700   # let a flyout from a previous click finish closing
$chevron = Find-Button '*hidden icons*' 'SystemTray.*'
$icon = Find-Button "$Name*" 'SystemTray.*'
$onTaskbar = $icon -and $chevron -and [math]::Abs($icon.Current.BoundingRectangle.Y - $chevron.Current.BoundingRectangle.Y) -lt 20
if (-not $onTaskbar) {
  if (-not $chevron) { Write-Output '{"clicked":false,"why":"no chevron"}'; exit 1 }
  # Start from a known state: Esc closes any flyout left open, then the chevron opens it.
  [TC]::Key(0x1B); Start-Sleep -Milliseconds 800
  Click-Element $chevron $false | Out-Null
  Start-Sleep -Milliseconds 1000
  $icon = Find-Button "$Name*" 'SystemTray.*'
}
if (-not $icon) { Write-Output '{"clicked":false}'; exit 1 }
$at = Click-Element $icon ($Button -eq 'right')
Write-Output ('{"clicked":true,"at":"' + $at + '"}')
