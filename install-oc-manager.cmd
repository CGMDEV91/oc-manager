@echo off
where node >nul 2>nul || (
  echo.
  echo   x Node.js 18 or newer is missing. Install it before running the installer:
  echo       winget install OpenJS.NodeJS.LTS
  echo       or download it from https://nodejs.org
  echo     Then open a new terminal and run this installer again.
  echo.
  exit /b 1
)
node "%~dp0scripts\install-oc-manager.mjs" %*
