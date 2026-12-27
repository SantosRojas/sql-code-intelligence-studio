@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\sql-studio.ps1" %*
exit /b %ERRORLEVEL%
