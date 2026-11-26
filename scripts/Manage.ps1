param([ValidateSet('pair','devices','revoke','stop')][string]$Action = 'devices', [string]$DeviceId)
. "$PSScriptRoot\common.ps1"
Set-Location -LiteralPath $ProjectRoot
$node = Find-ConnectionNode
$arguments = @('agent/main.mjs', $Action)
if ($DeviceId) { $arguments += @('--device-id', $DeviceId) }
& $node @arguments
exit $LASTEXITCODE
