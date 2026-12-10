# Builds gozStudio.exe and the Windows installer into build\bin.
# Needs: Go, Node.js, Wails CLI (go install github.com/wailsapp/wails/v2/cmd/wails@v2.12.0)
#        and NSIS (winget install NSIS.NSIS).
$ErrorActionPreference = "Stop"
$env:Path += ";$env:USERPROFILE\go\bin;${env:ProgramFiles(x86)}\NSIS"
Set-Location $PSScriptRoot
wails build -clean -platform windows/amd64 -nsis -webview2 download
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
git checkout -- build/windows/installer/wails_tools.nsh 2>$null
Write-Host "`nSelesai: build\bin\gozStudio.exe dan build\bin\gozStudio-amd64-installer.exe"
