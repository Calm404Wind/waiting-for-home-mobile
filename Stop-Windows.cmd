@echo off
setlocal
set "PSModulePath="
powershell.exe -NoLogo -NoProfile -File "%~dp0tools\Start-Lite.ps1" -Stop %*
if errorlevel 1 (
  if "%~1"=="" pause
  exit /b 1
)
exit /b 0
