@echo off
setlocal
cd /d "%~dp0"
echo ==========================================
echo Smart Passport Studio - First Time Setup
echo ==========================================
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js is not installed or not in PATH.
  echo Install the LTS version from https://nodejs.org/ then reopen this window.
  pause
  exit /b 1
)
where py >nul 2>nul
if errorlevel 1 (
  echo ERROR: Python launcher not found.
  echo Install Python 3.11 or 3.12 and tick "Add Python to PATH".
  pause
  exit /b 1
)
if not exist ".venv\Scripts\python.exe" (
  py -3.11 -m venv .venv
  if errorlevel 1 py -3.12 -m venv .venv
  if errorlevel 1 (
    echo ERROR: Could not create Python environment. Install Python 3.11 or 3.12.
    pause
    exit /b 1
  )
)
".venv\Scripts\python.exe" -m pip install --upgrade pip
if errorlevel 1 goto python_error
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto python_error
call npm install
if errorlevel 1 goto node_error
if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo Created .env. Add your iLoveAPI public key before background removal.
)
echo.
echo SETUP COMPLETE. Double-click start.bat to run the app.
pause
exit /b 0
:python_error
echo ERROR: Python dependencies could not be installed. Check internet and Python version.
pause
exit /b 1
:node_error
echo ERROR: npm install failed. Check Node.js and internet connection.
pause
exit /b 1
