@echo off
setlocal
cd /d "D:\pithagoras"

set "PORT=4100"
set "URL=http://localhost:%PORT%"

rem --- Node.js must be there ---
node --version >nul 2>nul
if errorlevel 1 (
    echo Node.js was not found on PATH. Pithagoras needs Node 22.19 or newer.
    pause
    exit /b 1
)

rem --- Already running? Then just open the portal. ---
powershell -NoProfile -Command "$c=New-Object Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1',%PORT%); $c.Close(); exit 0 } catch { exit 1 }"
if not errorlevel 1 (
    echo Pithagoras is already running. Opening %URL% ...
    start "" "%URL%"
    exit /b 0
)

rem --- First start: install and build when needed. ---
if not exist "node_modules\" (
    echo Installing dependencies -- this can take a few minutes ...
    call npm install
    if errorlevel 1 (
        echo.
        echo npm install failed.
        pause
        exit /b 1
    )
)
if not exist "core\server\dist\index.js" (
    echo Building Pithagoras -- this can take a few minutes ...
    call npm run build
    if errorlevel 1 (
        echo.
        echo The build failed.
        pause
        exit /b 1
    )
)

rem --- Start the server in its own window, minimized to the taskbar. ---
start "Pithagoras server" /min cmd /k "node core\server\dist\index.js"

rem --- Wait for the port, then open the browser. ---
powershell -NoProfile -Command "for ($i = 0; $i -lt 120; $i++) { $c = New-Object Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1', %PORT%); $c.Close(); exit 0 } catch { $c.Dispose() }; Start-Sleep -Milliseconds 500 }; exit 1"
if errorlevel 1 (
    echo.
    echo The server did not come up within a minute. Check the "Pithagoras server" window.
    pause
    exit /b 1
)

start "" "%URL%"
exit /b 0