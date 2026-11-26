// A session-local Out-Default proxy changes only the final interactive display.
// ls/Get-ChildItem aliases, parameters, returned objects and explicit Format-*
// pipelines remain untouched. No profile, format file or execution-policy change.
export const powershellStartup = String.raw`
& {
    $metadata = [System.Management.Automation.CommandMetadata](Get-Command Microsoft.PowerShell.Core\Out-Default -CommandType Cmdlet)
    $proxy = [System.Management.Automation.ProxyCommand]::Create($metadata)
    $original = '$steppablePipeline.Process($_)'
    if (-not $proxy.Contains($original)) { throw 'Connection: unsupported Out-Default proxy template.' }
    $display = @'
        if ($_ -is [System.IO.FileSystemInfo] -and $Host.UI.RawUI.WindowSize.Width -lt 80) {
            $parent = if ($_ -is [System.IO.DirectoryInfo]) { if ($_.Parent) { $_.Parent.FullName } } else { $_.DirectoryName }
            if ($parent -and $parent -ne $connectionLastParent) {
                $steppablePipeline.Process('')
                $steppablePipeline.Process('Directory: ' + $parent)
                $steppablePipeline.Process('')
                $connectionLastParent = $parent
            }
            $name = $_.Name
            if ($_ -is [System.IO.DirectoryInfo]) { $name += '/' }
            $steppablePipeline.Process($name)
            $details = '  ' + $_.Mode + '  ' + $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm')
            if ($_ -is [System.IO.FileInfo]) { $details += '  ' + $_.Length.ToString() + ' B' }
            $steppablePipeline.Process($details)
        } else {
            $steppablePipeline.Process($_)
        }
'@
    $proxy = $proxy.Replace('$steppablePipeline.Begin($PSCmdlet)', '$connectionLastParent = $null; $steppablePipeline.Begin($PSCmdlet)')
    $proxy = $proxy.Replace($original, $display)
    Set-Item -Path Function:\global:Out-Default -Value ([scriptblock]::Create($proxy))
}
`;

export const powershellArgs = () => ['-NoLogo', '-NoProfile', '-NoExit', '-EncodedCommand', Buffer.from(powershellStartup, 'utf16le').toString('base64')];
