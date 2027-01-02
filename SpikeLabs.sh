#!/usr/bin/env bash
# SpikeLabs su Linux: scout, revisione video e analisi della pallavolo. Si apre in una finestra di Chrome.
# Python di questo PC: ~/.local/share/SpikeLabs/venv (strumenti/installa-linux.sh, avviato da solo se manca).
QUI="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
VENV="${XDG_DATA_HOME:-$HOME/.local/share}/SpikeLabs/venv"
PY="$VENV/bin/python3"
if ! "$PY" -c "import imageio_ffmpeg, lightgbm, cv2, onnxruntime" >/dev/null 2>&1; then
  echo "SpikeLabs non è ancora installato su questo PC: avvio l'installazione."
  bash "$QUI/strumenti/installa-linux.sh" || exit 1
fi
# versione nuova pubblicata dall'altro PC? (chiede solo se c'è)
# tutto in un blocco: l'aggiornamento può sostituire anche questo file mentre è in esecuzione
{
  [ -f "$QUI/strumenti/distro.py" ] && "$PY" "$QUI/strumenti/distro.py" avvio
  setsid nohup "$PY" "$QUI/dv4-studio/studio.py" "$@" >/dev/null 2>&1 &
  exit 0
}
