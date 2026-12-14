@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
if errorlevel 1 goto folder_error

set "TOPSIDE_NODE="
for /f "delims=" %%N in ('where.exe node.exe 2^>nul') do if not defined TOPSIDE_NODE set "TOPSIDE_NODE=%%N"
if defined TOPSIDE_NODE goto node_found
if exist "%ProgramFiles%
odejs
ode.exe" set "TOPSIDE_NODE=%ProgramFiles%
odejs
ode.exe"
if defined TOPSIDE_NODE goto node_found

echo Node.js 20.3 or newer is required.
echo Install Node.js from https://nodejs.org/ and reopen this window.
pause
exit /b 1

:node_found
"%TOPSIDE_NODE%" -e "const [major,minor]=process.versions.node.split('.').map(Number);process.exit(major>20 || (major===20 && minor>=3) ? 0 : 1)"
if errorlevel 1 goto version_error
if /i "%~1"=="--check" goto check_only
"%TOPSIDE_NODE%" "%~dp0server.mjs" --open
if errorlevel 1 goto run_error
exit /b 0

:check_only
"%TOPSIDE_NODE%" --check "%~dp0server.mjs"
exit /b %errorlevel%

:version_error
echo Node.js 20.3 or newer is required. Please update Node.js.
pause
exit /b 1

:folder_error
echo Could not open the TOPSIDE folder.
pause
exit /b 1

:run_error
echo TOPSIDE could not start. See the error above.
pause
exit /b 1
