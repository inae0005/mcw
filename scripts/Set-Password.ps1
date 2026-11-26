. "$PSScriptRoot\common.ps1"
$secure = Read-Host 'New login password (8-128 characters)' -AsSecureString
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    $OutputEncoding = New-Object Text.UTF8Encoding($false)
    $plain | & (Find-ConnectionNode) (Join-Path $ProjectRoot 'agent\main.mjs') set-password
    if ($LASTEXITCODE -ne 0) { throw 'Password was not saved. See the error above.' }
} finally {
    $plain = $null
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $secure.Dispose()
}
