@echo off
setlocal
set "NODEBIN=%~dp0runtime\node.exe"
if exist "%~dp0portable\universal.json" (
  if /I not "%PROCESSOR_ARCHITECTURE%"=="AMD64" if /I not "%PROCESSOR_ARCHITEW6432%"=="AMD64" (
    echo Windows x64 required.
    exit /b 1
  )
  set "NODEBIN=%~dp0runtime\win\node.exe"
)
if not exist "%NODEBIN%" (
  echo Windows runtime missing. Extract the original ZIP again.
  exit /b 1
)
"%NODEBIN%" "%~dp0portable\start.mjs" %*
set "RC=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %RC%
