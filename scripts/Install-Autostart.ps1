param([switch]$Remove)
. "$PSScriptRoot\common.ps1"
$startup = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startup 'Connection Terminal.lnk'
if ($Remove) {
    if (Test-Path -LiteralPath $shortcutPath) { Remove-Item -LiteralPath $shortcutPath }
    Write-Host 'Connection logon startup removed.'
    exit
}
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$script = Join-Path $PSScriptRoot 'Start-Background.ps1'
$shortcut.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$shortcut.WorkingDirectory = $ProjectRoot
$shortcut.WindowStyle = 7
$shortcut.Description = 'Connection remote terminal agent'
$shortcut.Save()
Write-Host 'Connection will start after this Windows user signs in. No administrator privileges requested.'
