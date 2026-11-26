$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"
Set-Location -LiteralPath $ProjectRoot
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (!$npm) { throw 'Install Node.js with npm, reopen this terminal, and try again.' }
# Use the versions already recorded in package.json/package-lock.json.
# This upgrade helper preserves the existing native terminal installation.
& $npm.Source install --ignore-scripts --no-audit --no-fund --fetch-retries=0 --fetch-timeout=30000 --cache .tools/npm-cache
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed. Run this script from a normal network-enabled terminal; do not change Windows security permissions.' }
& (Find-ConnectionNode) scripts/build-web.mjs
if ($LASTEXITCODE -ne 0) { throw 'Frontend bundle build failed.' }
& (Find-ConnectionNode) scripts/check.mjs
if ($LASTEXITCODE -ne 0) { throw 'Frontend checks failed.' }
Write-Host 'Editor, Markdown and PDF assets are ready. The Android APK still needs rebuilding.'
