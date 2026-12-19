@echo off
cd /d "%~dp0"

REM 1. Lokale virtuelle Umgebung (.venv) im Projektordner bevorzugen (falls in PyCharm angelegt)
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" start_planer.py
    goto :done
)

REM 2. Python 3.14 über Windows Python Launcher (py.exe)
py -3.14 -V >nul 2>&1
if not errorlevel 1 (
    py -3.14 start_planer.py
    goto :done
)

REM 3. Python 3.14 im typischen Windows-Benutzerpfad (auch ohne PATH-Eintrag)
if exist "%LOCALAPPDATA%\Programs\Python\Python314\python.exe" (
    "%LOCALAPPDATA%\Programs\Python\Python314\python.exe" start_planer.py
    goto :done
)

REM 4. Neuestes verfügbares Python 3 über Launcher
py -3 -V >nul 2>&1
if not errorlevel 1 (
    py -3 start_planer.py
    goto :done
)

REM 5. Fallback auf Standard-python im PATH
python start_planer.py

:done
if errorlevel 1 (
    echo.
    echo [FEHLER] Server konnte nicht gestartet werden. Taste druecken zum Schliessen...
    pause >nul
)
