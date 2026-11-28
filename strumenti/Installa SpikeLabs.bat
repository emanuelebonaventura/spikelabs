@echo off
rem Installa SpikeLabs su questo PC: prepara Python e i pacchetti in %LOCALAPPDATA%\SpikeLabs\venv
rem (fuori dalla cartella condivisa su Drive). Serve Python 3.14 (python.org) e la connessione a internet.
setlocal
set "DEST=%LOCALAPPDATA%\SpikeLabs\venv"
echo SpikeLabs - installazione su %COMPUTERNAME%
echo.

set "PY="
py -3.14 -c "import sys" >nul 2>&1 && set "PY=py -3.14"
if not defined PY (
  python -c "import sys; sys.exit(0 if sys.version_info[:2]==(3,14) else 1)" >nul 2>&1 && set "PY=python"
)
if not defined PY (
  echo Python 3.14 non trovato su questo PC.
  echo Installalo da https://www.python.org/downloads/ ^(spunta "Add python.exe to PATH"^)
  echo oppure con:  winget install Python.Python.3.14
  echo poi rilancia questo file.
  pause
  exit /b 1
)

if not exist "%DEST%\Scripts\python.exe" (
  echo Creo l'ambiente in %DEST% ...
  %PY% -m venv "%DEST%" || goto errore
)
echo Installo i pacchetti ...
"%DEST%\Scripts\python.exe" -m pip install --upgrade pip || goto errore
"%DEST%\Scripts\python.exe" -m pip install -r "%~dp0requirements.txt" || goto errore
"%DEST%\Scripts\python.exe" -c "import numpy, cv2, onnxruntime, lightgbm, scipy, PIL, imageio_ffmpeg, psutil, tkinter; print('Pacchetti a posto. Provider video:', onnxruntime.get_available_providers())" || goto errore
echo.
call "%~dp0Collegamento sul Desktop.bat"
echo Fatto. Avvia SpikeLabs dal collegamento sul Desktop (o con SpikeLabs.bat), poi in Partite imposta "Cartelle dei video" di questo PC.
pause
exit /b 0

:errore
echo.
echo Installazione non riuscita: guarda il messaggio sopra.
pause
exit /b 1
