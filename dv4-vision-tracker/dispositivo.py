"""Scelta del dispositivo per i modelli ONNX: DirectML (GPU) o CPU, decisa misurando.

Su una GPU dedicata DirectML è molto più veloce; su una grafica integrata (es. la Radeon da 2 CU dei
Ryzen 9000) la CPU vince di 5-10 volte. La prima volta su un PC si misura il modello delle persone su
entrambi e si salva l'esito in %LOCALAPPDATA%\\SpikeLabs\\dispositivo_onnx.json, legato alle schede
video presenti: cambiando scheda si rimisura.

Variabile d'ambiente SPIKELABS_ONNX=cpu|dml: forza la scelta senza misurare.
"""
import json
import os
import time

import percorsi

DML, CPU = "DmlExecutionProvider", "CPUExecutionProvider"
FILE = os.path.join(percorsi.LOCALE, "dispositivo_onnx.json")
_scelta = None


def schede_video():
    """Nomi delle schede video presenti ora (Win32_VideoController), ordinati."""
    import subprocess
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-Command", "(Get-CimInstance Win32_VideoController).Name"],
            capture_output=True, text=True, timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
        return sorted({r.strip() for r in out.splitlines() if r.strip()})
    except Exception:
        return []


def _misura(ort, providers, n=5):
    import numpy as np
    import persone
    s = ort.InferenceSession(persone.MODEL_ONNX, providers=providers)
    x = np.random.rand(1, 3, *persone.IMGSZ).astype(np.float32)
    nome = s.get_inputs()[0].name
    for _ in range(2):
        s.run(None, {nome: x})
    t = time.perf_counter()
    for _ in range(n):
        s.run(None, {nome: x})
    return (time.perf_counter() - t) / n * 1000


def providers():
    """Lista dei provider da passare a InferenceSession, il preferito per primo."""
    global _scelta
    if _scelta:
        return _scelta
    import onnxruntime as ort
    disp = ort.get_available_providers()
    forza = os.environ.get("SPIKELABS_ONNX", "").strip().lower()
    if DML not in disp or forza == "cpu":
        _scelta = [CPU]
    elif forza == "dml":
        _scelta = [DML, CPU]
    else:
        chiave = {"schede": schede_video(), "onnxruntime": ort.__version__}
        try:
            with open(FILE, encoding="utf-8") as f:
                salvato = json.load(f)
            if {k: salvato.get(k) for k in chiave} == chiave and salvato.get("provider") in (DML, CPU):
                _scelta = [DML, CPU] if salvato["provider"] == DML else [CPU]
        except (OSError, ValueError):
            pass
        if not _scelta:
            try:
                ms_dml = _misura(ort, [DML, CPU])
                ms_cpu = _misura(ort, [CPU])
                scelto = DML if ms_dml < ms_cpu else CPU
                print(f"dispositivo: DirectML {ms_dml:.0f} ms, CPU {ms_cpu:.0f} ms per fotogramma -> {scelto}", flush=True)
                os.makedirs(os.path.dirname(FILE), exist_ok=True)
                tmp = FILE + ".tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(dict(chiave, provider=scelto, ms_dml=round(ms_dml, 1), ms_cpu=round(ms_cpu, 1)), f, indent=1)
                os.replace(tmp, FILE)
            except Exception as e:   # modello mancante o errore DirectML: si resta sul comportamento di prima
                print("dispositivo: misura non riuscita,", e, flush=True)
                scelto = DML
            _scelta = [DML, CPU] if scelto == DML else [CPU]
    return _scelta
