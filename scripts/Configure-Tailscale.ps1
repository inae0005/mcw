param([int]$Port = 4318)
. "$PSScriptRoot\common.ps1"
if ($Port -lt 1 -or $Port -gt 65535) { throw 'Port must be 1-65535.' }
$ts = Get-Command tailscale.exe -ErrorAction SilentlyContinue
$exe = if ($ts) { $ts.Source } else { 'C:\Program Files\Tailscale\tailscale.exe' }
if (!(Test-Path -LiteralPath $exe)) { throw 'Install Tailscale on Windows and sign in first.' }
$statusJson = & $exe status --json
if ($LASTEXITCODE -ne 0) { throw 'Tailscale is not ready. Open the Tailscale app and sign in.' }
$state = $statusJson | ConvertFrom-Json
if ($state.BackendState -ne 'Running' -or !$state.Self.DNSName) { throw 'Sign in to Tailscale and enable MagicDNS first.' }
$dns = $state.Self.DNSName.TrimEnd('.')
$url = "https://$dns"
Write-Host 'Setting up Tailscale Serve. Follow its HTTPS approval link if one is shown.'
& $exe serve --bg "http://127.0.0.1:$Port"
if ($LASTEXITCODE -ne 0) { throw 'Tailscale Serve setup was not completed. Follow its instructions, then rerun this script.' }
$configPath = Join-Path $ProjectRoot '.connection-data\config.json'
$config = @{ port = $Port; publicUrl = $url }
if (Test-Path -LiteralPath $configPath) {
    $existing = Get-Content -Raw -LiteralPath $configPath | ConvertFrom-Json
    foreach ($property in $existing.PSObject.Properties) { if ($property.Name -notin @('port','publicUrl')) { $config[$property.Name] = $property.Value } }
}
Write-Utf8Json $configPath $config
Write-Host "Saved address: $url"
Write-Host 'Now restart the Windows Agent, and enter this HTTPS address on Android.'
Write-Host 'This uses private Tailscale Serve, not public Funnel.'
