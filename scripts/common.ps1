$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
function Find-ConnectionNode {
    foreach ($candidate in @(
        (Join-Path $ProjectRoot 'runtime\node.exe'),
        (Join-Path $ProjectRoot '.tools\node\node.exe')
    )) {
        if (Test-Path -LiteralPath $candidate) { return $candidate }
    }
    $installed = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($installed) { return $installed.Source }
    throw 'Node.js 22+ is required. Install Node.js, then run Install-Dependencies.cmd.'
}
function Write-Utf8Json($Path, $Value) {
    $parent = Split-Path -Parent $Path
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    [IO.File]::WriteAllText($Path, ($Value | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding($false)))
}
function Protect-ConnectionData {
    $data = Join-Path $ProjectRoot '.connection-data'
    New-Item -ItemType Directory -Force -Path $data | Out-Null
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
    foreach ($sid in @($identity, (New-Object Security.Principal.SecurityIdentifier('S-1-5-18')))) {
        $rule = New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $data -AclObject $acl
    return $data
}
