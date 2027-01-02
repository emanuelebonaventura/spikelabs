"""Scelta del dispositivo per i modelli dei giocatori e della palla, decisa misurando.

Candidati, a seconda di quello che c'è sul PC:
  vulkan   ncnn su Vulkan: qualunque scheda video recente (modelli/*.ncnn.*, mezza precisione); ncnn e i suoi modelli si
           installano solo su Linux
  dml      onnxruntime su DirectML (Windows)
  webgpu   onnxruntime su WebGPU (Linux)
  cpu      onnxruntime sul processore
La prima volta su un PC ognuno fa girare il modello dei giocatori: vince il più veloce fra quelli che danno gli stessi
risultati della CPU (un driver difettoso può restituire numeri sbagliati senza errori). L'esito resta in
LOCALE/dispositivo_onnx.json, legato alle schede video e alle versioni dei pacchetti: se cambiano, si rimisura.

Su una grafica integrata (es. la Radeon da 2 CU dei Ryzen 9000) può vincere la CPU: per questo non si sceglie a priori.
SPIKELABS_ONNX=cpu|dml|webgpu|vulkan forza la scelta senza misurare.
"""
import json
import os
import time

import numpy as np

import percorsi
import sistema

DML, WEBGPU, CPU = "DmlExecutionProvider", "WebGpuExecutionProvider", "CPUExecutionProvider"
PROVIDER = {"dml": DML, "webgpu": WEBGPU, "cpu": CPU}
FILE = os.path.join(percorsi.LOCALE, "dispositivo_onnx.json")
NCNN = {"yolo11s_1280.onnx": "yolo11s_1280",       # modello ONNX -> modelli/<nome>.ncnn.param (esporta_ncnn.py)
        "VballNetV4c_seq9_grayscale_20260908_213829.onnx": "vballnet_v4c"}
MODELLI = os.path.join(percorsi.HERE, "modelli")
SCARTO_MAX = 0.03                                  # differenza di confidenza dalla CPU oltre cui un dispositivo è scartato
_scelta = None


# ------------------------------------------------------------------ ncnn (Vulkan)
def _gpu_ncnn(ncnn):
    """Indice della scheda video da usare, la dedicata se c'è (type 0); None se non ce ne sono."""
    schede = [ncnn.get_gpu_info(i).type() for i in range(ncnn.get_gpu_count())]
    veri = [i for i, t in enumerate(schede) if t in (0, 1, 2)]        # 3 = Vulkan emulato dalla CPU
    return min(veri, key=lambda i: schede[i]) if veri else None


class _Info:
    def __init__(self, name, shape):
        self.name, self.shape = name, shape


class SessioneNcnn:
    """Un modello ncnn con la stessa interfaccia, per quello che serve al motore, di onnxruntime.InferenceSession."""

    def __init__(self, nome, forma):
        import ncnn
        self._ncnn = ncnn
        gpu = _gpu_ncnn(ncnn)
        if gpu is None:
            raise RuntimeError("nessuna scheda video con Vulkan")
        self.net = ncnn.Net()
        self.net.opt.use_vulkan_compute = True
        # pesi in mezza precisione ma conti a 32 bit: con i conti in fp16 si perdeva l'1-3% dei giocatori
        # (confidenze più basse di 0,004), alla stessa velocità
        self.net.opt.use_fp16_arithmetic = False
        # il lavoro lo fa la scheda video: con più thread quelli di ncnn girano a vuoto contro decodifica e preparazione
        self.net.opt.num_threads = 1
        self.net.set_vulkan_device(gpu)
        base = os.path.join(MODELLI, nome + ".ncnn")
        if self.net.load_param(base + ".param") or self.net.load_model(base + ".bin"):
            raise RuntimeError(f"modello {nome} non caricato")
        self._in, self._out = self.net.input_names()[0], self.net.output_names()[0]
        self._forma = list(forma)
        self._uscita = None

    def get_inputs(self):
        return [_Info("in0", self._forma)]

    def get_outputs(self):
        if self._uscita is None:
            self._uscita = list(self.run(None, {"in0": np.zeros(self._forma, np.float32)})[0].shape)
        return [_Info("out0", self._uscita)]

    def get_providers(self):
        return ["ncnn Vulkan"]

    def run(self, _uscite, ingressi):
        x = np.ascontiguousarray(next(iter(ingressi.values()))[0], np.float32)
        ex = self.net.create_extractor()
        ex.input(self._in, self._ncnn.Mat(x))
        err, y = ex.extract(self._out)
        if err:
            raise RuntimeError(f"ncnn: errore {err} nel calcolo")
        return [np.array(y)[None]]


# ------------------------------------------------------------------ sessioni
def _apri(path, disp):
    if disp == "vulkan":
        forma = (1, 3, 736, 1280) if "yolo" in path else (1, 9, 288, 512)
        return SessioneNcnn(NCNN[os.path.basename(path)], forma)
    import onnxruntime as ort
    opz = ort.SessionOptions()
    opz.log_severity_level = 3
    return ort.InferenceSession(path, opz, providers=[PROVIDER[disp]] + ([CPU] if disp != "cpu" else []))


def _candidati():
    import onnxruntime as ort
    disp = ort.get_available_providers()
    out = [k for k in ("dml", "webgpu") if PROVIDER[k] in disp]
    try:
        import ncnn
        if _gpu_ncnn(ncnn) is not None and all(os.path.exists(os.path.join(MODELLI, n + ".ncnn.bin")) for n in NCNN.values()):
            out.insert(0, "vulkan")
    except (ImportError, OSError):
        pass
    return out


def _confidenze(y):
    """Le righe di confidenza (persona, palla) dall'uscita intera (84 righe) o ridotta (6) del modello dei giocatori."""
    return y[0][[4, 36 if y.shape[1] > 6 else 5]]


def _misura(disp, x, n=6):
    """(ms per fotogramma, confidenze) del modello dei giocatori su un dispositivo."""
    import persone
    s = _apri(persone.MODEL_ONNX, disp)
    nome = s.get_inputs()[0].name
    for _ in range(3):
        y = s.run(None, {nome: x})[0]
    t = time.perf_counter()
    for _ in range(n):
        y = s.run(None, {nome: x})[0]
    return (time.perf_counter() - t) / n * 1000, _confidenze(y)


def _versioni():
    import onnxruntime as ort
    v = {"onnxruntime": ort.__version__}
    try:
        import ncnn
        v["ncnn"] = ncnn.__version__
    except (ImportError, OSError):
        v["ncnn"] = None
    return v


def _scena():
    """Immagine di prova: sagome scure su fondo chiaro, sempre la stessa."""
    import persone
    r = np.random.default_rng(0)
    img = np.full((*persone.IMGSZ, 3), 170, np.float32) + r.normal(0, 6, (*persone.IMGSZ, 1))
    for cx, cy, h in zip(r.integers(80, 1200, 12), r.integers(200, 600, 12), r.integers(60, 200, 12)):
        w = h // 4
        img[max(cy - h, 0):cy, cx - w // 2:cx + w // 2] = r.integers(20, 120, 3)
        img[max(cy - h - w, 0):max(cy - h, 1), cx - w // 4:cx + w // 4] = (200, 160, 140)
    return (np.clip(img, 0, 255).transpose(2, 0, 1)[None] / 255.0).astype(np.float32)


def scegli():
    """Nome del dispositivo da usare: dalla variabile d'ambiente, dall'esito salvato o da una misura nuova."""
    global _scelta
    if _scelta:
        return _scelta
    forza = os.environ.get("SPIKELABS_ONNX", "").strip().lower()
    cand = _candidati()
    if forza == "cpu" or not cand:
        _scelta = "cpu"
        return _scelta
    if forza in cand:
        _scelta = forza
        return _scelta
    chiave = {"schede": sistema.schede_video(), **_versioni()}
    try:
        with open(FILE, encoding="utf-8") as f:
            salvato = json.load(f)
        if {k: salvato.get(k) for k in chiave} == chiave and salvato.get("dispositivo") in (*cand, "cpu"):
            _scelta = salvato["dispositivo"]
            return _scelta
    except (OSError, ValueError):
        pass
    x = _scena()
    ms, scartati = {}, {}
    ms["cpu"], rif = _misura("cpu", x)
    for d in cand:
        try:
            t, c = _misura(d, x)
            diff = float(np.abs(c - rif).max())
            if np.isfinite(diff) and diff <= SCARTO_MAX:
                ms[d] = t
            else:
                scartati[d] = f"risultati diversi dalla CPU ({diff:.3f})"
        except Exception as e:  # noqa: BLE001 — driver o pacchetto che non va: si prova il prossimo
            scartati[d] = str(e)[:200]
    _scelta = min(ms, key=ms.get)
    print("dispositivo: " + ", ".join(f"{k} {v:.0f} ms" for k, v in ms.items())
          + "".join(f", {k} scartato: {v}" for k, v in scartati.items()) + f" per fotogramma -> {_scelta}", flush=True)
    try:
        os.makedirs(os.path.dirname(FILE), exist_ok=True)
        with open(FILE + ".tmp", "w", encoding="utf-8") as f:
            json.dump(dict(chiave, dispositivo=_scelta, ms={k: round(v, 1) for k, v in ms.items()}, scartati=scartati), f, indent=1)
        os.replace(FILE + ".tmp", FILE)
    except OSError:
        pass
    return _scelta


def insieme():
    """Vero se più modelli possono lavorare contemporaneamente da thread diversi: su Vulkan sì (e la scheda video resta
    meno ferma), su DirectML si bloccano; sulla CPU si ruberebbero i processori."""
    return scegli() == "vulkan"


def sessione(path):
    """Il modello ONNX `path` sul dispositivo scelto; se lì non si apre (es. modello senza versione ncnn), il primo
    che ci riesce."""
    scelto = scegli()
    errore = None
    for d in dict.fromkeys([scelto, *_candidati(), "cpu"]):
        if d == "vulkan" and os.path.basename(path) not in NCNN:
            continue
        try:
            return _apri(path, d)
        except Exception as e:  # noqa: BLE001
            errore = e
            print(f"dispositivo: {os.path.basename(path)} non si apre su {d}: {str(e)[:200]}", flush=True)
    raise RuntimeError(f"modello {os.path.basename(path)} non caricato: {errore}")


if __name__ == "__main__":
    print(scegli())
