@echo off
setlocal
set "PSModulePath="
powershell.exe -NoLogo -NoProfile -File "%~dp0tools\group_host\Open-Demo.ps1" -Mode Local %*
if errorlevel 1 (
  pause
  exit /b 1
)
exit /b 0
