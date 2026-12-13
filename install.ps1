# Synapse Local one-command installer for Windows (PowerShell).
# Run standalone:  irm https://raw.githubusercontent.com/heisck/synapse-local/main/install.ps1 | iex
# Or from a clone: powershell -ExecutionPolicy Bypass -File .\install.ps1
# Installs uv, local TTS/STT/OCR models, asks which official AI CLI to install (Gemini/Codex/Claude),
# builds the GUI, adds `synapse-local.cmd` to your user PATH, and creates a Start Menu shortcut.
$ErrorActionPreference = "Stop"
function Say($text) { Write-Host "[install] $text" }

$here = $null
if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot "package.json"))) {
  $pkgText = Get-Content -Raw (Join-Path $PSScriptRoot "package.json")
  if ($pkgText -match '"name"\s*:\s*"synapse-local"') {
    $here = $PSScriptRoot
  }
}

if (-not $here) {
  $here = if ($env:SYNAPSE_INSTALL_DIR) { $env:SYNAPSE_INSTALL_DIR } else { Join-Path $HOME ".synapse-local" }
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Say "git is required for one-line install. Install git from https://git-scm.com, or run: npm install -g github:heisck/synapse-local"
    exit 1
  }
  if (Test-Path (Join-Path $here ".git")) {
    Say "updating existing checkout in $here"
    git -C $here pull --ff-only
  } else {
    Say "cloning Synapse Local into $here"
    git clone --depth 1 https://github.com/heisck/synapse-local.git $here
  }
}

Set-Location -LiteralPath $here

if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm -ErrorAction SilentlyContinue)) {
  Say "Node.js 20.9+ was not found. Install Node.js from https://nodejs.org, then re-run this script."
  exit 1
}
$nodeVersion = [version]((node --version).Trim().TrimStart('v') -replace '-.*$', '')
if ($nodeVersion -lt [version]'20.9.0') {
  Say "Node.js $(node --version) is too old. Install 20.9 or newer from https://nodejs.org, then re-run."
  exit 1
}

Say "installing Node packages..."
if (Test-Path "package-lock.json") {
  npm ci --no-audit --no-fund
} else {
  npm install --no-audit --no-fund
}
if ($LASTEXITCODE -ne 0) { Say "npm install failed; see the error above."; exit 1 }

Say "running full runtime setup (uv, TTS/STT/OCR models, AI CLI, GUI build)..."
node scripts/setup-synapse.mjs @args
if ($LASTEXITCODE -ne 0) { Say "setup failed; see the error above."; exit 1 }

# Keep node and uv folders on PATH for shortcuts started outside a developer shell.
$pathDirs = @((Split-Path (Get-Command node).Source))
$uvBin = Join-Path $HOME ".local\bin"
if (Test-Path $uvBin) { $pathDirs += $uvBin }
if (Get-Command uv -ErrorAction SilentlyContinue) { $pathDirs += (Split-Path (Get-Command uv).Source) }

$launcher = Join-Path $here "synapse-local.cmd"
$lines = @(
  "@echo off",
  "rem Starts Synapse Local (written by install.ps1).",
  "chcp 65001 >nul",
  "set ""PATH=$($pathDirs -join ';');%PATH%""",
  "node ""%~dp0bin\synapse-local.mjs"" %*"
)
[System.IO.File]::WriteAllLines($launcher, [string[]]$lines, (New-Object System.Text.UTF8Encoding $false))
Say "added $launcher"

# Add install folder to User PATH if not already present so `synapse-local` works from any terminal.
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $userPath -or -not ($userPath.Split(';') -contains $here)) {
  $nextPath = if ($userPath) { "$userPath;$here" } else { $here }
  [Environment]::SetEnvironmentVariable("Path", $nextPath, "User")
  Say "added $here to your User PATH (open a new terminal to run \`synapse-local\` anywhere)."
}

$programs = [Environment]::GetFolderPath("Programs")
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $programs "Synapse Local.lnk"))
$shortcut.TargetPath = $launcher
$shortcut.WorkingDirectory = $here
$shortcut.Description = "Local-first AI voice tutor and interactive study workspace"
$shortcut.Save()
Say "added Synapse Local to the Start Menu."
Say "done! Launch from the Start Menu or run: synapse-local   (update with: synapse-local update | check with: synapse-local doctor)"
