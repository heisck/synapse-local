# Synapse installer for Windows. Run it from the Synapse folder in PowerShell:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
# It checks Node.js and uv, installs the app's packages, builds it, and adds a Start menu shortcut. It installs
# nothing outside this folder except that shortcut, and never touches a provider CLI's sign-in.
$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot
function Say($text) { Write-Host "[install] $text" }

if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Say "Node.js was not found. Install Node.js 20.9 or newer from https://nodejs.org, then run install.ps1 again."
  exit 1
}
# Compared here, not in node -e: Windows PowerShell 5.1 drops the double quotes inside a script passed to a program.
$nodeVersion = [version]((node --version).Trim().TrimStart('v') -replace '-.*$', '')
if ($nodeVersion -lt [version]'20.9.0') {
  Say "Node.js $(node --version) is too old. Install 20.9 or newer from https://nodejs.org, then run install.ps1 again."
  exit 1
}
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  Say "uv was not found, so speech and document reading will be off. To turn them on, install uv with the command from"
  Say "https://docs.astral.sh/uv/getting-started/installation/ and run install.ps1 again."
}

Say "installing the app's packages"
npm ci --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { Say "npm ci failed; see the error above."; exit 1 }
Say "building the app"
npm run build
if ($LASTEXITCODE -ne 0) { Say "the build failed; see the error above."; exit 1 }

# The shortcut may start without the PATH this window has: keep node's and uv's folders.
$pathDirs = @((Split-Path (Get-Command node).Source))
if (Get-Command uv -ErrorAction SilentlyContinue) { $pathDirs += (Split-Path (Get-Command uv).Source) }
$launcher = Join-Path $PSScriptRoot "synapse-local.cmd"
$lines = @(
  "@echo off",
  "rem Starts Synapse (written by install.ps1).",
  "chcp 65001 >nul",
  "set ""PATH=$($pathDirs -join ';');%PATH%""",
  "cd /d ""%~dp0""",
  "npm run app -- %*"
)
# UTF-8 without a byte order mark, read as UTF-8 after chcp 65001, so a folder such as C:\Users\José survives.
# Set-Content -Encoding ASCII wrote ? for it, and 5.1's UTF8 adds a mark that breaks the first line.
[System.IO.File]::WriteAllLines($launcher, [string[]]$lines, (New-Object System.Text.UTF8Encoding $false))
Say "added $launcher"

$programs = [Environment]::GetFolderPath("Programs")
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $programs "Synapse.lnk"))
$shortcut.TargetPath = $launcher
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Description = "Learn with a tutor that talks and draws"
$shortcut.Save()
Say "added Synapse to the Start menu."
Say "done. Start it from the Start menu, or run synapse-local.cmd here (check the setup any time with: npm run doctor)"
