# install.ps1 — FeatherMD Windows installer (PowerShell)
#
# Designed to work both as a local script AND piped from irm:
#
#   irm https://raw.githubusercontent.com/emilianomsilva/feather-md/main/scripts/install.ps1 | iex
#
# What it does:
#   Downloads the latest pre-built .msi from GitHub Releases and installs it
#   via msiexec. Requires an elevated (Administrator) PowerShell session.
#
# Flags:
#   -PurgeData   Wipe user data (preferences + saved session) before install
#   -Help        Show this help and exit
#
# Requirements:
#   - PowerShell 5.1+ (Windows 10 1809+)
#   - Administrator privileges for the msiexec install
#
# Examples:
#   irm https://raw.githubusercontent.com/emilianomsilva/feather-md/main/scripts/install.ps1 | iex
#   irm https://raw.githubusercontent.com/emilianomsilva/feather-md/main/scripts/install.ps1 | iex -Args "-PurgeData"

param(
    [switch]$PurgeData,
    [switch]$Help
)

$ErrorActionPreference = 'Stop'

# ─────────────────────────────────────────────────────────────────────────────
# Configuration — update these two lines if you fork the repo.
# ─────────────────────────────────────────────────────────────────────────────
$GithubOwner = 'emilianomsilva'
$GithubRepo = 'feather-md'
$AppIdentifier = 'com.feathermd.app'   # used to locate the user-data dir for -PurgeData

function Show-Help {
    Get-Content $PSCommandPath | Select-Object -First 30 | ForEach-Object {
        if ($_ -match '^#') { $_ -replace '^# ?', '' }
    }
    exit 0
}

if ($Help) { Show-Help }

# ─────────────────────────────────────────────────────────────────────────────
# Privilege check — msiexec /i requires an elevated session.
# ─────────────────────────────────────────────────────────────────────────────
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
    Write-Host "ERROR: This installer requires an elevated (Administrator) PowerShell session." -ForegroundColor Red
    Write-Host "Re-run as Administrator, or use: winget install artyfex.FeatherMD" -ForegroundColor Yellow
    exit 1
}

# ─────────────────────────────────────────────────────────────────────────────
# Stop any running FeatherMD instance before installing.
# ─────────────────────────────────────────────────────────────────────────────
function Stop-RunningInstance {
    $procs = Get-Process -Name 'feathermd' -ErrorAction SilentlyContinue
    if ($procs) {
        Write-Host "==> Stopping running FeatherMD instance..."
        $procs | Stop-Process -Force
        Start-Sleep -Seconds 1
        Write-Host "    Done."
    }
}

# ─────────────────────────────────────────────────────────────────────────────
# User data purge — used by -PurgeData.
# ─────────────────────────────────────────────────────────────────────────────
function Remove-UserData {
    $dir = Join-Path $env:APPDATA $AppIdentifier
    if (Test-Path $dir) {
        Write-Host "==> Purging user data (-PurgeData)..."
        Remove-Item -Recurse -Force $dir
        Write-Host "    Removed: $dir"
        Write-Host "    Done."
    }
}

# ─────────────────────────────────────────────────────────────────────────────
# Resolve the latest .msi asset URL via the GitHub Releases API.
# ─────────────────────────────────────────────────────────────────────────────
function Get-MsiUrl {
    $apiUrl = "https://api.github.com/repos/$GithubOwner/$GithubRepo/releases/latest"
    try {
        $release = Invoke-RestMethod -Uri $apiUrl -Headers @{ 'User-Agent' = 'FeatherMD-installer' }
        $arch = if ([Environment]::Is64BitOperatingSystem) { 'x64' } else { 'x86' }
        $asset = $release.assets | Where-Object { $_.name -match "\.msi$" -and $_.name -match $arch } | Select-Object -First 1
        if (-not $asset) {
            $asset = $release.assets | Where-Object { $_.name -match "\.msi$" } | Select-Object -First 1
        }
        if ($asset) { return $asset.browser_download_url }
    } catch {
        # API call failed (rate limit, no release, etc.) — fall through to a guess.
    }

    # Fallback: guess the URL with a few common naming patterns.
    $base = "https://github.com/$GithubOwner/$GithubRepo/releases/latest/download"
    $patterns = @(
        "$base/FeatherMD_latest_x64_en-US.msi",
        "$base/FeatherMD_x64_en-US.msi",
        "$base/feathermd_x64_en-US.msi"
    )
    foreach ($p in $patterns) {
        try {
            $resp = Invoke-WebRequest -Uri $p -Method Head -UseBasicParsing
            if ($resp.StatusCode -eq 200) { return $p }
        } catch { }
    }
    return $null
}

# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "FeatherMD installer"
Write-Host "OS:   Windows"
Write-Host "Arch: $([Environment]::Is64BitOperatingSystem ? 'x64' : 'x86')"
Write-Host ""

$url = Get-MsiUrl
if (-not $url) {
    Write-Host "ERROR: No .msi found in the latest release." -ForegroundColor Red
    Write-Host "Download it manually from https://github.com/$GithubOwner/$GithubRepo/releases" -ForegroundColor Yellow
    exit 1
}

Write-Host "==> Downloading: $url"
$tmp = Join-Path $env:TEMP "FeatherMD-$([guid]::NewGuid().ToString('N')).msi"
try {
    Invoke-WebRequest -Uri $url -OutFile $tmp -UseBasicParsing
    $size = (Get-Item $tmp).Length
    Write-Host "    Size: $([math]::Round($size / 1MB, 2)) MB"
} catch {
    Write-Host "ERROR: Failed to download the installer: $_" -ForegroundColor Red
    exit 1
}

Stop-RunningInstance
if ($PurgeData) { Remove-UserData }

Write-Host "==> Installing via msiexec..."
$msiArgs = @('/i', $tmp, '/qn', '/norestart')
$proc = Start-Process -FilePath 'msiexec.exe' -ArgumentList $msiArgs -Wait -PassThru
if ($proc.ExitCode -ne 0) {
    Write-Host "ERROR: msiexec failed with exit code $($proc.ExitCode)." -ForegroundColor Red
    Remove-Item -Force $tmp -ErrorAction SilentlyContinue
    exit $proc.ExitCode
}
Remove-Item -Force $tmp -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "==> Install complete!"
Write-Host "    Find FeatherMD in the Start menu."
if ($PurgeData) {
    Write-Host "    User data was PURGED — the app will start with defaults."
} else {
    Write-Host "    User data preserved. To wipe: re-run with -PurgeData"
}
Write-Host ""
