param([string]$PublicUrl)
. "$PSScriptRoot\common.ps1"
Set-Location -LiteralPath $ProjectRoot
$node = Find-ConnectionNode
if (!(Test-Path -LiteralPath 'node_modules\node-pty\package.json')) { throw 'Dependencies are missing. Run Install-Dependencies.cmd first.' }
Protect-ConnectionData | Out-Null
$arguments = @('agent/main.mjs', 'start')
if ($PublicUrl) { $arguments += @('--public-url', $PublicUrl) }
& $node @arguments
exit $LASTEXITCODE
