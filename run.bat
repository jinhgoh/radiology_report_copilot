@echo off
setlocal
if exist "%~dp0RadiologyReportCopilot.next.exe" (
    move /y "%~dp0RadiologyReportCopilot.next.exe" "%~dp0RadiologyReportCopilot.exe" >nul 2>&1
    if errorlevel 1 (
        rem Leave the update staged and activate the existing app below.
    )
)
if not exist "%~dp0RadiologyReportCopilot.exe" (
    call "%~dp0build.bat"
    if errorlevel 1 (
        pause
        exit /b 1
    )
)
start "" "%~dp0RadiologyReportCopilot.exe"
endlocal
