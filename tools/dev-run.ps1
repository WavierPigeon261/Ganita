# Dev loop: stop a running Ganita, rebuild Debug, start it again.
param([switch]$NoStart)
Get-Process Ganita -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 800
$proj = Join-Path $PSScriptRoot '..\src\Ganita\Ganita.csproj'
dotnet build $proj -c Debug -v q -nologo 2>&1 | Select-String ' error |warn|Build succeeded'
if ($LASTEXITCODE -ne 0) { exit 1 }
if (-not $NoStart) { Start-Process (Join-Path $PSScriptRoot '..\src\Ganita\bin\Debug\net8.0-windows\Ganita.exe') }
