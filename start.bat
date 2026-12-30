@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo First run setup.bat to install the required packages.
  pause
  exit /b 1
)
if not exist "node_modules\express" (
  echo Installing Node.js packages...
  call npm install
  if errorlevel 1 pause & exit /b 1
)
set "PYTHON_EXECUTABLE=%CD%\.venv\Scripts\python.exe"
echo Starting Smart Passport Studio...
echo Open http://localhost:3000 in your browser.
call npm start
pause
