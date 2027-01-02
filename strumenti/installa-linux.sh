#!/usr/bin/env bash
# Installa SpikeLabs su questo PC Linux: Python e pacchetti in ~/.local/share/SpikeLabs/venv, voce nel menu delle
# applicazioni. Non serve l'amministratore. Serve Python 3.14 con venv e tkinter, e la connessione a internet.
set -euo pipefail
RADICE="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
DATI="${XDG_DATA_HOME:-$HOME/.local/share}"
DEST="$DATI/SpikeLabs/venv"
PY="$(command -v python3.14 || true)"
if [ -z "$PY" ]; then
  echo "Python 3.14 non trovato: installarlo con il gestore dei pacchetti e rilanciare questo file."
  exit 1
fi
"$PY" -c "import tkinter" 2>/dev/null || echo "Avviso: manca tkinter (pacchetto 'tk' o 'python3-tk'): le finestre di scelta dei file non si aprono."
[ -x "$DEST/bin/python3" ] || "$PY" -m venv "$DEST"
echo "Installo i pacchetti in $DEST ..."
"$DEST/bin/python3" -m pip install --quiet --upgrade pip
"$DEST/bin/python3" -m pip install -r "$RADICE/strumenti/requirements.txt"
"$DEST/bin/python3" -c "import numpy, cv2, onnxruntime, lightgbm, scipy, PIL, imageio_ffmpeg, psutil; print('Pacchetti a posto. Dispositivi per i modelli:', onnxruntime.get_available_providers())"
mkdir -p "$DATI/applications"
cat > "$DATI/applications/spikelabs.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=SpikeLabs
Comment=Scout, video e analisi della pallavolo
Exec=bash "$RADICE/SpikeLabs.sh"
Icon=$RADICE/dv4-studio/web/spikelabs.ico
Terminal=false
Categories=Sports;AudioVideo;
EOF
echo "Fatto. SpikeLabs è nel menu delle applicazioni (oppure: bash \"$RADICE/SpikeLabs.sh\")."
