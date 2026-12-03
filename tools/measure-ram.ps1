# Measures Ganita's total memory: the Ganita.exe host plus all its WebView2 child processes.
# Usage: powershell -ExecutionPolicy Bypass -File tools\measure-ram.ps1
$host_ = Get-Process Ganita -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $host_) { Write-Output 'Ganita is not running.'; exit 1 }
$all = Get-CimInstance Win32_Process
$ids = New-Object System.Collections.Generic.List[int]
$ids.Add($host_.Id)
$queue = @($host_.Id)
while ($queue.Count -gt 0) {
  $next = @()
  foreach ($p in $queue) {
    foreach ($c in ($all | Where-Object { $_.ParentProcessId -eq $p })) {
      if (-not $ids.Contains([int]$c.ProcessId)) { $ids.Add([int]$c.ProcessId); $next += [int]$c.ProcessId }
    }
  }
  $queue = $next
}
$procs = Get-Process -Id $ids -ErrorAction SilentlyContinue
$rows = $procs | Sort-Object WorkingSet64 -Descending | ForEach-Object {
  [pscustomobject]@{ Process = $_.ProcessName; Id = $_.Id; 'WorkingSet MB' = [math]::Round($_.WorkingSet64 / 1MB, 1); 'Private MB' = [math]::Round($_.PrivateMemorySize64 / 1MB, 1) }
}
$rows | Format-Table -AutoSize | Out-String | Write-Output
$ws = ($procs | Measure-Object WorkingSet64 -Sum).Sum / 1MB
$pv = ($procs | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB
Write-Output ("TOTAL working set: {0:N0} MB   private: {1:N0} MB   processes: {2}" -f $ws, $pv, $procs.Count)
