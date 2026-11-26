. "$PSScriptRoot\common.ps1"
Set-Location -LiteralPath $ProjectRoot
$node = Find-ConnectionNode
$data = Protect-ConnectionData
$process = Start-Process -FilePath $node -ArgumentList 'agent/main.mjs start' -WorkingDirectory $ProjectRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $data 'agent.log') -RedirectStandardError (Join-Path $data 'agent-error.log') -PassThru
Start-Sleep -Milliseconds 800
if ($process.HasExited) { throw 'Agent exited. Read .connection-data/agent-error.log.' }
Write-Host "Agent started in background. PID: $($process.Id)"
Write-Host 'Run Pair-Device.cmd to obtain a pairing code. Run Stop-Windows.cmd to stop it.'
