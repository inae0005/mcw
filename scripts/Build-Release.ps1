param(
    [switch]$SkipAndroid,
    [switch]$SkipTests
)
. "$PSScriptRoot\common.ps1"
Set-Location -LiteralPath $ProjectRoot

function Write-Utf8([string]$Path, [string]$Value) {
    $parent = Split-Path -Parent $Path
    if ($parent) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
    [IO.File]::WriteAllText($Path, $Value, (New-Object Text.UTF8Encoding($false)))
}

$node = Find-ConnectionNode
$pkg = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $ProjectRoot 'package.json') | ConvertFrom-Json
$version = [string]$pkg.version
if ($version -notmatch '^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$') {
    throw "Invalid SemVer version in package.json: $version"
}
$tag = "v$version"

# Ensure Android versionName stays in lockstep with package.json
$gradlePath = Join-Path $ProjectRoot 'android\app\build.gradle.kts'
$gradleText = Get-Content -Raw -Encoding UTF8 -LiteralPath $gradlePath
$gradleVersionMatch = [regex]::Match($gradleText, '(?m)^\s*versionName\s*=\s*"([^"]+)"\s*$')
$gradleCodeMatch = [regex]::Match($gradleText, '(?m)^\s*versionCode\s*=\s*(\d+)\s*$')
if (!$gradleVersionMatch.Success -or !$gradleCodeMatch.Success) {
    throw 'Cannot read versionName/versionCode from android/app/build.gradle.kts'
}
$androidVersion = $gradleVersionMatch.Groups[1].Value
$androidVersionCode = [int]$gradleCodeMatch.Groups[1].Value
if ($androidVersion -ne $version) {
    throw "Version mismatch: package.json is $version but android/app/build.gradle.kts is $androidVersion."
}

Write-Host "=== Building Connection Release $tag (Android versionCode $androidVersionCode) ==="

# 1. Pre-flight syntax checks and unit tests
& $node 'scripts/check.mjs'
if ($LASTEXITCODE -ne 0) { throw 'Syntax/asset check failed.' }
if (!$SkipTests) {
    & $node --test tests/ansi.test.mjs tests/auth.test.mjs tests/display.test.mjs tests/folders.test.mjs tests/input.test.mjs tests/preview.test.mjs tests/sessions.test.mjs tests/terminals.test.mjs tests/update.test.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Core unit tests failed.' }
}

# 2. Build Android APK (includes syncing web assets)
$apkDest = $null
$apkHash = $null
$apkBytes = 0
$releaseRoot = Join-Path $ProjectRoot "release\$tag"
if (Test-Path -LiteralPath $releaseRoot) { Remove-Item -LiteralPath $releaseRoot -Recurse -Force }
New-Item -ItemType Directory -Force -Path $releaseRoot | Out-Null

if (!$SkipAndroid) {
    Write-Host ''
    Write-Host '[1/3] Building Android APK...'
    & "$PSScriptRoot\Build-AndroidOffline.ps1"
    if ($LASTEXITCODE -ne 0) { throw 'Android offline APK build failed.' }
    $builtApk = Join-Path $ProjectRoot 'artifacts\Connection-debug.apk'
    $apkName = "Connection-Android-$tag.apk"
    $apkDest = Join-Path $releaseRoot $apkName
    Copy-Item -LiteralPath $builtApk -Destination $apkDest -Force
    $apkHash = (Get-FileHash -LiteralPath $apkDest -Algorithm SHA256).Hash.ToLowerInvariant()
    $apkBytes = (Get-Item -LiteralPath $apkDest).Length
}

# 3. Assemble self-contained portable Windows x64 package
Write-Host ''
Write-Host '[2/3] Building desktop Connection.exe & packaging portable Windows x64 release...'
$portableName = "Connection-Windows-$tag-portable"
$portableDir = Join-Path $releaseRoot $portableName
New-Item -ItemType Directory -Force -Path $portableDir | Out-Null

& "$PSScriptRoot\Build-Desktop.ps1" -OutputExe (Join-Path $portableDir 'Connection.exe')
if ($LASTEXITCODE -ne 0) { throw 'Windows desktop Connection.exe build failed.' }

# Bundle portable Node.js runtime so target Windows PCs need zero Node.js installation
$runtimeDir = Join-Path $portableDir 'runtime'
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
Copy-Item -LiteralPath $node -Destination (Join-Path $runtimeDir 'node.exe') -Force
$nodeVersion = (& $node -v).Trim()

# Copy application source & prebuilt web assets
foreach ($dir in @('agent', 'web', 'licenses', 'examples', 'docs')) {
    $src = Join-Path $ProjectRoot $dir
    if (Test-Path -LiteralPath $src) {
        Copy-Item -LiteralPath $src -Destination (Join-Path $portableDir $dir) -Recurse -Force
    }
}

# Copy runtime PowerShell scripts (excluding build/dev-only scripts)
$scriptsOut = Join-Path $portableDir 'scripts'
New-Item -ItemType Directory -Force -Path $scriptsOut | Out-Null
foreach ($scriptFile in @(
    'common.ps1',
    'Setup-And-Start.ps1',
    'Start-Windows.ps1',
    'Start-Background.ps1',
    'Set-Password.ps1',
    'Configure-Tailscale.ps1',
    'Manage.ps1',
    'Install-Autostart.ps1'
)) {
    $src = Join-Path $ProjectRoot "scripts\$scriptFile"
    if (Test-Path -LiteralPath $src) {
        Copy-Item -LiteralPath $src -Destination (Join-Path $scriptsOut $scriptFile) -Force
    }
}

# Copy minimal runtime-only node_modules required by agent/*.mjs
$runtimeModules = @(
    'node-pty',
    'ws',
    '@xterm\headless',
    '@xterm\addon-serialize',
    '@xterm\xterm'
)
foreach ($mod in $runtimeModules) {
    $src = Join-Path $ProjectRoot "node_modules\$mod"
    if (!(Test-Path -LiteralPath $src)) { throw "Missing runtime dependency: node_modules\$mod" }
    $dst = Join-Path $portableDir "node_modules\$mod"
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dst) | Out-Null
    Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force
}

# Copy top-level metadata and user launchers
foreach ($file in @(
    'package.json',
    'README.md',
    'CHANGELOG.md',
    'Setup-And-Start.cmd',
    'Start-Windows.cmd',
    'Stop-Windows.cmd',
    'Set-Password.cmd',
    'Configure-Tailscale.cmd',
    'Manage-Devices.cmd'
)) {
    $src = Join-Path $ProjectRoot $file
    if (Test-Path -LiteralPath $src) {
        Copy-Item -LiteralPath $src -Destination (Join-Path $portableDir $file) -Force
    }
}

# Write portable quickstart guide
$portableGuide = @"
Connection $tag - Windows Portable Edition (win64)
==================================================

This folder is completely self-contained (includes Node.js $nodeVersion and all runtime dependencies).
You do NOT need to install Node.js or run npm install on Windows.

Quick Start (Windows + Android over Tailscale):
1. Install and sign in to Tailscale on both your Windows PC and Android phone:
   https://tailscale.com/download
2. On Windows, double-click:
   Connection.exe
   - Set your login username (optional) and password (8-128 characters).
   - Click "配置 Tailscale" to set up private Tailscale HTTPS forwarding.
   - Click "启动服务" to start the Windows Agent (supports minimizing to system tray & device management).
   (Command-line launchers Setup-And-Start.cmd / Start-Windows.cmd are also included.)
3. On Android, install Connection-Android-$tag.apk, open Tailscale, then open Connection:
   - Enter the HTTPS address shown in Connection.exe (e.g. https://<pc-name>.<tailnet>.ts.net)
   - Enter your device name, username, and password.

Daily Launchers:
- Setup-And-Start.cmd     : Guided first-time setup & start
- Start-Windows.cmd       : Start the Windows Agent directly
- Stop-Windows.cmd        : Stop the running Windows Agent
- Set-Password.cmd        : Change your login password
- Configure-Tailscale.cmd : Configure or refresh Tailscale Serve HTTPS forwarding
- Manage-Devices.cmd      : View or revoke authorized phones

Note:
- Your password, authorized devices, and Tailscale URL are stored locally in .connection-data\
  (created automatically on first run). Do NOT share or commit .connection-data\ publicly.
"@
Write-Utf8 (Join-Path $portableDir 'README-Portable.txt') $portableGuide

# Safety audit: guarantee no secrets, personal data, or keystores leaked into portable package
foreach ($forbidden in @('.connection-data', '.connection-setup', '.tools', 'artifacts', '.git')) {
    if (Test-Path -LiteralPath (Join-Path $portableDir $forbidden)) {
        throw "Release safety check failed: forbidden directory found in portable bundle: $forbidden"
    }
}
$leakedKeys = @(Get-ChildItem -LiteralPath $portableDir -Recurse -File -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '(?i)\.(keystore|jks)$|^\.env$' })
if ($leakedKeys.Count -gt 0) {
    throw "Release safety check failed: key/env files found in portable bundle: $($leakedKeys.FullName -join ', ')"
}

# Create portable ZIP archive
Write-Host ''
Write-Host '[3/3] Creating ZIP archive, SHA-256 checksums, and release notes...'
$zipName = "Connection-Windows-$tag-win64-portable.zip"
$zipPath = Join-Path $releaseRoot $zipName
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($portableDir, $zipPath, [IO.Compression.CompressionLevel]::Optimal, $true)
$zipHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
$zipBytes = (Get-Item -LiteralPath $zipPath).Length

# Write SHA256SUMS.txt
$sums = @("$zipHash  $zipName")
if ($apkDest) { $sums += "$apkHash  $(Split-Path -Leaf $apkDest)" }
Write-Utf8 (Join-Path $releaseRoot 'SHA256SUMS.txt') (($sums -join "`n") + "`n")

# Write release-manifest.json
$manifest = [ordered]@{
    name = $pkg.name
    version = $version
    tag = $tag
    androidVersionCode = $androidVersionCode
    bundledNode = $nodeVersion
    builtAt = [DateTimeOffset]::Now.ToString('o')
    assets = @()
}
$manifest.assets += [ordered]@{ file = $zipName; platform = 'windows-x64-portable'; bytes = $zipBytes; sha256 = $zipHash }
if ($apkDest) {
    $manifest.assets += [ordered]@{ file = (Split-Path -Leaf $apkDest); platform = 'android-apk'; bytes = $apkBytes; sha256 = $apkHash }
}
Write-Utf8Json (Join-Path $releaseRoot 'release-manifest.json') $manifest

# Extract current version section from CHANGELOG.md for GitHub Release notes
$notes = "# Connection $tag`n`n"
$changelogPath = Join-Path $ProjectRoot 'CHANGELOG.md'
if (Test-Path -LiteralPath $changelogPath) {
    $changelog = Get-Content -Raw -Encoding UTF8 -LiteralPath $changelogPath
    $escaped = [regex]::Escape($version)
    $m = [regex]::Match($changelog, "(?ms)^## \[$escaped\][^\n]*\r?\n(.*?)(?=^## \[|\z)")
    if ($m.Success) { $notes += $m.Groups[1].Value.Trim() + "`n`n" }
}
$notes += "## Download Assets`n`n"
$notes += "- **$zipName** ($([math]::Round($zipBytes / 1MB, 2)) MB) — Portable Windows x64 Agent (bundled Node.js $nodeVersion, unzip & run ``Setup-And-Start.cmd``)`n"
if ($apkDest) {
    $notes += "- **$(Split-Path -Leaf $apkDest)** ($([math]::Round($apkBytes / 1MB, 2)) MB) — Android APK (versionCode $androidVersionCode, min Android 8.0 / API 26)`n"
}
$notes += "- **SHA256SUMS.txt** — SHA-256 verification checksums`n"
Write-Utf8 (Join-Path $releaseRoot 'RELEASE-NOTES.md') $notes
Write-Utf8 (Join-Path $ProjectRoot 'release\LATEST.txt') "$tag`n"

Write-Host ''
Write-Host "Release $tag ready at: $releaseRoot"
Write-Host "  Windows Portable ZIP : $zipName ($([math]::Round($zipBytes / 1MB, 2)) MB)"
if ($apkDest) {
    Write-Host "  Android APK          : $(Split-Path -Leaf $apkDest) ($([math]::Round($apkBytes / 1MB, 2)) MB)"
}
Write-Host "  Checksums            : SHA256SUMS.txt"
Write-Host "  GitHub Release Notes : RELEASE-NOTES.md"
