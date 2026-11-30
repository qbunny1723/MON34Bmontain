@echo off
chcp 65001 >nul
REM 瀏覽器驗收：以測試模式在背景啟動伺服器（5037 埠），依序用 Chrome、Edge 跑 Playwright
cd /d "%~dp0.."
if not exist ".venv\Scripts\python.exe" (
  echo 請先執行一次 start.cmd 建立 .venv
  exit /b 1
)
set "SUMMIT_TEST=1"
set "SUMMIT_PORT=5037"
set "SUMMIT_URL=http://127.0.0.1:5037/"
start "summit-test" /min ".venv\Scripts\python.exe" app.py
ping -n 4 127.0.0.1 >nul
set "RC=0"
set "BROWSER=chrome"
node tests\browser.cjs || set "RC=1"
set "BROWSER=edge"
node tests\browser.cjs || set "RC=1"
REM 藤蔓佈局：先自我檢查，再量遊戲頁的實際山路
node tests\vine_layout.cjs --self-test || set "RC=1"
node tests\vine_layout.cjs http://127.0.0.1:5037/ || set "RC=1"
taskkill /fi "WINDOWTITLE eq summit-test*" /t /f >nul 2>nul
exit /b %RC%
