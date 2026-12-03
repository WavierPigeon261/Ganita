# Builds a Ganita release with Velopack:
#   releases\GanitaApp-win-Setup.exe     one-click installer (no admin), auto-updates from GitHub Releases
#   releases\GanitaApp-win-Portable.zip  portable folder that can also self-update
#   releases\*.nupkg + releases.win.json update packages (full + delta) to upload to the GitHub Release
#
# Usage: powershell -ExecutionPolicy Bypass -File tools\release.ps1 -Version 1.0.0 [-OutDir releases]
# Needs: .NET SDK 8+, Node.js (tests), and the vpk tool: dotnet tool install -g vpk
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$OutDir = 'releases',
  [switch]$SkipTests
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
if (-not [IO.Path]::IsPathRooted($OutDir)) { $OutDir = Join-Path $root $OutDir }
$publish = Join-Path $root "build\publish-$Version"

if (-not $SkipTests) {
  Write-Host 'Running JS unit tests...'
  node --test tests\js\failover.test.js tests\js\greetings.test.js
  if ($LASTEXITCODE -ne 0) { throw 'JS tests failed' }
}

Write-Host "Publishing Ganita $Version (self-contained, ReadyToRun, trimmed)..."
if (Test-Path $publish) { Remove-Item $publish -Recurse -Force }
dotnet publish src\Ganita\Ganita.csproj -c Release -r win-x64 -o $publish -p:Version=$Version -nologo -v q
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed' }

Write-Host 'Packing with Velopack...'
vpk pack --packId GanitaApp --packVersion $Version --packDir $publish --mainExe Ganita.exe `
  --packTitle 'Ganita' --packAuthors 'Sourabh Shet' --icon src\Ganita\Assets\app.ico `
  --shortcuts 'Desktop,StartMenuRoot' --outputDir $OutDir
if ($LASTEXITCODE -ne 0) { throw 'vpk pack failed' }

Remove-Item $publish -Recurse -Force
Get-ChildItem $OutDir | Where-Object { $_.Name -like "*$Version*" -or $_.Name -like 'GanitaApp-win-*' -or $_.Name -like 'releases.*' -or $_.Name -eq 'RELEASES' } |
  Select-Object Name, @{ n = 'MB'; e = { [math]::Round($_.Length / 1MB, 1) } } | Format-Table -AutoSize
Write-Host "Done. Upload everything in $OutDir for this version to a GitHub Release tagged v$Version."
