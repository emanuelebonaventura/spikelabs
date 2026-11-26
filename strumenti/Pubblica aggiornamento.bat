@echo off
rem Pubblica la versione attuale di SpikeLabs su GitHub Releases (predefinito) o nella cartella configurata:
rem prima esegue la verifica automatica (sintassi e test), poi carica solo i file cambiati.
setlocal
set "PY=%LOCALAPPDATA%\SpikeLabs\venv\Scripts\python.exe"
if not exist "%PY%" set "PY=%~dp0..\dv4-vision-tracker\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
set "NOTA="
set /p "NOTA=Nota per l'altro PC (facoltativa): "
"%PY%" "%~dp0distro.py" crea -m "%NOTA%" %*
pause
