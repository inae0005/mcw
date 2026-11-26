. "$PSScriptRoot\common.ps1"
$username = (Read-Host 'Login username (optional, press Enter to skip)').Trim()
$secure = Read-Host 'New login password (8-128 characters)' -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    $payload = if ($username) { @{ username = $username; password = $plain } | ConvertTo-Json -Compress } else { $plain }
    $OutputEncoding = New-Object Text.UTF8Encoding($false)
    $payload | & (Find-ConnectionNode) (Join-Path $ProjectRoot 'agent\main.mjs') set-password
    if ($LASTEXITCODE -ne 0) { throw 'Credentials were not saved. See the error above.' }
} finally {
    $plain = $null
    $payload = $null
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $secure.Dispose()
}
