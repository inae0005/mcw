. "$PSScriptRoot\common.ps1"
Set-Location -LiteralPath $ProjectRoot
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (!$npm) { throw 'Install the official Node.js 22 LTS (including npm), reopen this window, then retry.' }
& $npm.Source install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'npm install failed. See docs/development.md for native build prerequisites.' }
& (Find-ConnectionNode) scripts/build-web.mjs
if ($LASTEXITCODE -ne 0) { throw 'Frontend bundle build failed. See docs/development.md.' }
& (Find-ConnectionNode) scripts/check.mjs
exit $LASTEXITCODE
