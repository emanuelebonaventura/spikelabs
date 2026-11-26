@echo off
rem SpikeLabs: scout, revisione video e analisi della pallavolo. Si apre in una finestra di Chrome.
rem Python di questo PC: %LOCALAPPDATA%\SpikeLabs\venv (strumenti\Installa SpikeLabs.bat), oppure il vecchio .venv accanto al motore.
rem Il venv nuovo vale solo se l'installazione e' arrivata in fondo (2026-10-19: uno a meta' senza ffmpeg e
rem lightgbm bloccava le conversioni): si controllano i pacchetti piu' grandi, installati per ultimi.
set "PYW=%LOCALAPPDATA%\SpikeLabs\venv\Scripts\pythonw.exe"
set "SP=%LOCALAPPDATA%\SpikeLabs\venv\Lib\site-packages"
if not exist "%SP%\imageio_ffmpeg" set "PYW=%~dp0dv4-vision-tracker\.venv\Scripts\pythonw.exe"
if not exist "%SP%\lightgbm" set "PYW=%~dp0dv4-vision-tracker\.venv\Scripts\pythonw.exe"
if not exist "%SP%\cv2" set "PYW=%~dp0dv4-vision-tracker\.venv\Scripts\pythonw.exe"
if not exist "%PYW%" set "PYW=%LOCALAPPDATA%\SpikeLabs\venv\Scripts\pythonw.exe"
if not exist "%PYW%" (
  echo SpikeLabs non e' ancora installato su questo PC: avvio l'installazione.
  call "%~dp0strumenti\Installa SpikeLabs.bat" || exit /b 1
  set "PYW=%LOCALAPPDATA%\SpikeLabs\venv\Scripts\pythonw.exe"
)
rem Prima dell'avvio: versione nuova pubblicata dall'altro PC su Google Drive? (strumenti\distro.py, chiede solo se c'e')
rem Tutto su una riga: l'aggiornamento puo' sostituire anche questo file mentre e' in esecuzione.
if exist "%~dp0strumenti\distro.py" ( start "" /wait "%PYW%" "%~dp0strumenti\distro.py" avvio & start "" "%PYW%" "%~dp0dv4-studio\studio.py" & exit /b 0 )
start "" "%PYW%" "%~dp0dv4-studio\studio.py"
