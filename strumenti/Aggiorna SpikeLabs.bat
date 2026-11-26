@echo off
rem Installa l'ultima versione di SpikeLabs pubblicata nella cartella degli aggiornamenti (Google Drive).
rem Tocca solo il programma: stagioni, partite, video, tasti, impostazioni e preferenze restano come sono.
rem Funziona sia da Aquila\strumenti sia dalla cartella "SpikeLabs aggiornamenti" su Drive (primo aggiornamento).
setlocal
set "PY="
py -3.14 -c "import sys" >nul 2>&1 && set "PY=py -3.14"
if not defined PY python -c "import sys" >nul 2>&1 && set "PY=python"
if not defined PY (
  echo Python non trovato: eseguire prima strumenti\Installa SpikeLabs.bat
  pause
  exit /b 1
)
set "ARG="
if exist "%~dp0ultima.json" set ARG=--cartella "%~dp0."
%PY% "%~dp0distro.py" aggiorna %ARG% %*
pause
