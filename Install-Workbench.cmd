@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Install-Workbench.ps1"
if errorlevel 1 echo Workbench setup failed. Please read the error above.
pause
