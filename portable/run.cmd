@echo off
"%~dp0runtime\node.exe" "%~dp0portable\start.mjs" %*
set "RC=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %RC%
