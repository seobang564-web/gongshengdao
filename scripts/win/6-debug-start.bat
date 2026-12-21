@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist package.json cd /d "%~dp0..\.."
where node >nul 2>nul || (echo Node.js not found. Install Node.js 24 LTS first, then run this again. & pause & exit /b 1)
node scripts\win\debug-start.mjs %*
echo.
pause
