@echo off
rem Crea sul Desktop il collegamento "SpikeLabs" (con l'icona) che avvia SpikeLabs.bat.
set "BAT=%~dp0..\SpikeLabs.bat"
for %%I in ("%BAT%") do set "BAT=%%~fI"
for %%I in ("%~dp0..") do set "DIR=%%~fI"
powershell -NoProfile -Command "$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'SpikeLabs.lnk')); $s.TargetPath='%BAT%'; $s.WorkingDirectory='%DIR%'; $s.IconLocation='%DIR%\dv4-studio\web\spikelabs.ico'; $s.WindowStyle=7; $s.Description='SpikeLabs'; $s.Save(); Write-Host ('Collegamento creato: ' + (Join-Path $d 'SpikeLabs.lnk'))"
