# Builds the portable, self-contained Ganita folder in .\dist\Ganita (copy that folder to any Windows 10/11 x64 PC).
# Usage: powershell -ExecutionPolicy Bypass -File tools\build.ps1 [-Arch x64|x86]
param([ValidateSet('x64', 'x86')][string]$Arch = 'x64')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root "dist\Ganita"
Get-Process Ganita -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$out*" } | Stop-Process -Force
if (Test-Path $out) { Remove-Item $out -Recurse -Force }

Write-Host 'Running JS unit tests...'
node --test (Join-Path $root 'tests\js\failover.test.js') (Join-Path $root 'tests\js\greetings.test.js')
if ($LASTEXITCODE -ne 0) { throw 'JS tests failed' }

Write-Host "Publishing win-$Arch (self-contained, ReadyToRun, trimmed)..."
dotnet publish (Join-Path $root 'src\Ganita\Ganita.csproj') -c Release -r "win-$Arch" -o $out -nologo
if ($LASTEXITCODE -ne 0) { throw 'publish failed' }

$mb = [math]::Round((Get-ChildItem $out -Recurse -File | Measure-Object Length -Sum).Sum / 1MB, 1)
Write-Host "Done: $out ($mb MB). Copy this whole folder to the target PC and run Ganita.exe."
