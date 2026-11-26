param([int]$Port = 4318)
. "$PSScriptRoot\common.ps1"
Set-Location -LiteralPath $ProjectRoot
$node = Find-ConnectionNode
if (!(Test-Path -LiteralPath 'node_modules\node-pty\package.json')) {
    throw 'Missing runtime dependencies. Run Install-Dependencies.cmd first or use the portable release archive.'
}

Write-Host '=== Connection Portable Launcher ==='
$dataDir = Protect-ConnectionData

# 1. Ensure login password is configured on first launch
$passwordFile = Join-Path $dataDir 'password.json'
if (!(Test-Path -LiteralPath $passwordFile)) {
    Write-Host ''
    Write-Host '[1/3] First-time setup: please set your login password (8-128 characters).'
    & "$PSScriptRoot\Set-Password.ps1"
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $passwordFile)) {
        throw 'Login password setup was not completed.'
    }
}

# 2. Check Tailscale Serve configuration
$configPath = Join-Path $dataDir 'config.json'
$hasPublicUrl = $false
if (Test-Path -LiteralPath $configPath) {
    try {
        $cfg = Get-Content -Raw -LiteralPath $configPath | ConvertFrom-Json
        if ($cfg.publicUrl) { $hasPublicUrl = $true }
    } catch {}
}
if (!$hasPublicUrl) {
    $ts = Get-Command tailscale.exe -ErrorAction SilentlyContinue
    $tsExe = if ($ts) { $ts.Source } else { 'C:\Program Files\Tailscale\tailscale.exe' }
    Write-Host ''
    if (Test-Path -LiteralPath $tsExe) {
        Write-Host '[2/3] Configuring Tailscale HTTPS forwarding (private Tailscale Serve)...'
        try {
            & "$PSScriptRoot\Configure-Tailscale.ps1" -Port $Port
        } catch {
            Write-Warning "Tailscale auto-configuration skipped: $($_.Exception.Message)"
            Write-Host 'You can sign in to Tailscale later and run Configure-Tailscale.cmd.'
        }
    } else {
        Write-Host '[2/3] Tailscale is not installed yet.'
        Write-Host '      Install Tailscale on both Windows and Android: https://tailscale.com/download'
        Write-Host '      After signing in, run Configure-Tailscale.cmd once for phone HTTPS access.'
        Write-Host '      Starting in local-only mode (http://127.0.0.1:4318) for now...'
    }
}

# 3. Start Windows Agent
Write-Host ''
Write-Host '[3/3] Starting Connection Windows Agent...'
& $node 'agent/main.mjs' 'start'
exit $LASTEXITCODE
