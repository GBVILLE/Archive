@echo off
cd /d "%~dp0"
call npm install
call npm run dist
echo.
echo Pronto: veja a pasta dist\
pause
