"""Conversione dei modelli ONNX dei giocatori e della palla per ncnn (Vulkan), usati da inferenza.py.

Stessi pesi, in mezza precisione; si tolgono solo le uscite che il motore non legge: per i giocatori restano riquadro,
"persona" e "palla" (6 righe invece di 84), per la palla le 9 mappe di calore (via i raggi). Da rifare solo se cambia un
modello ONNX. Serve un ambiente a parte con `pip install onnx pnnx` (pnnx porta con sé torch: non va nel venv di SpikeLabs).

    python esporta_ncnn.py            scrive modelli/<nome>.ncnn.param e .ncnn.bin
"""
import os
import shutil
import subprocess
import sys
import tempfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MODELLI = os.path.join(HERE, "modelli")
YOLO = os.path.join(MODELLI, "yolo11s_1280.onnx")
PALLA = os.path.join(HERE, "esterni", "fast-volleyball-tracking-inference", "models",
                     "VballNetV4c_seq9_grayscale_20260908_213829.onnx")


def _giocatori():
    import onnx
    from onnx import TensorProto, helper, numpy_helper
    m = onnx.load(YOLO)
    g = m.graph
    ultimo = g.node[-1]                                # Concat(riquadri, 80 classi) -> output0
    riquadri, classi = ultimo.input
    g.node.remove(ultimo)

    def k(nome, v):
        g.initializer.append(numpy_helper.from_array(np.array(v, np.int64), nome))
        return nome
    asse = k("sl_asse", [1])
    for nome, c in (("sl_persona", 0), ("sl_palla", 32)):
        g.node.append(helper.make_node("Slice", [classi, k(nome + "_da", [c]), k(nome + "_a", [c + 1]), asse], [nome]))
    g.node.append(helper.make_node("Concat", [riquadri, "sl_persona", "sl_palla"], ["output0"], axis=1))
    n = g.output[0].type.tensor_type.shape.dim[2].dim_value
    del g.output[:]
    g.output.append(helper.make_tensor_value_info("output0", TensorProto.FLOAT, [1, 6, n]))
    return m


def _palla():
    import onnx
    from onnx import TensorProto, helper
    m = onnx.load(PALLA)
    g = m.graph
    mappe = g.node[-1].input[0]                        # Concat(sigmoide delle mappe, raggi) -> heatmaps
    g.node.remove(g.node[-1])
    serve, tieni = {mappe}, []
    for n in reversed(list(g.node)):
        if any(o in serve for o in n.output):
            serve.update(n.input)
            tieni.append(n)
    del g.node[:]
    g.node.extend(reversed(tieni))
    for n in g.node:
        for i, o in enumerate(n.output):
            if o == mappe:
                n.output[i] = "heatmaps"
    d = [x.dim_value or 1 for x in g.input[0].type.tensor_type.shape.dim]
    g.input[0].type.tensor_type.shape.dim[0].dim_value = 1
    del g.output[:]
    g.output.append(helper.make_tensor_value_info("heatmaps", TensorProto.FLOAT, d))
    return m


def _attenzione_gpu(testo):
    """Il blocco di attenzione (scala, MatMul, Softmax, MatMul) come strato SDPA: ncnn esegue MatMul solo sulla CPU, con
    due andate e ritorno dalla scheda video a ogni fotogramma. Stesso calcolo: softmax(Q K^T / radice(d)) V."""
    righe = [r.split() for r in testo.splitlines()]
    k = next(i for i, r in enumerate(righe) if r[0] == "MatMul")
    usa = lambda b: next(i for i, r in enumerate(righe) if len(r) > 4 and b in r[4 + int(r[2]):4 + int(r[2]) + int(r[3])])  # noqa: E731
    q_t, chiavi, attn = righe[k][4:7]
    perm = usa(q_t)
    scala = usa(righe[perm][4])
    soft = k + 1
    fine = k + 2
    taglio = next(r for r in righe if r[0] == "Slice" and chiavi in r)
    d = int(next(x for x in taglio if x.startswith("-23300=")).split(",")[1])
    atteso = (righe[perm][0], righe[scala][0], righe[soft][0], righe[fine][0], righe[fine][5])
    if atteso != ("Permute", "BinaryOp", "Softmax", "MatMul", righe[soft][5]) or righe[soft][4] != attn \
            or abs(float(righe[scala][-1].split("=")[1]) - d ** -0.5) > 1e-6:
        raise RuntimeError("attenzione: blocco diverso da quello atteso, conversione da rivedere")
    valori, uscita = righe[fine][4], righe[fine][6]
    righe[perm][4] = righe[scala][4]                                   # Q senza la scala: la mette SDPA
    nuovi = [["Permute", "sl_k", "1", "1", chiavi, "sl_kt", "0=1"], ["Permute", "sl_v", "1", "1", valori, "sl_vt", "0=1"],
             ["SDPA", "sl_sdpa", "3", "1", q_t, "sl_kt", "sl_vt", "sl_st"], ["Permute", "sl_s", "1", "1", "sl_st", uscita, "0=1"]]
    fuori = {scala, k, soft, fine}                                     # 4 strati tolti e 4 messi: i conteggi non cambiano
    out = []
    for i, r in enumerate(righe):
        if i == k:
            out += nuovi
        if i not in fuori:
            out.append(r)
    return "\n".join(" ".join(r) for r in out) + "\n"


def esporta():
    import onnx
    pnnx = shutil.which("pnnx") or os.path.join(os.path.dirname(sys.executable), "pnnx")
    for nome, fai in (("yolo11s_1280", _giocatori), ("vballnet_v4c", _palla)):
        m = fai()
        forma = [x.dim_value for x in m.graph.input[0].type.tensor_type.shape.dim]
        with tempfile.TemporaryDirectory() as d:
            onnx.save(m, os.path.join(d, nome + ".onnx"))
            r = subprocess.run([pnnx, nome + ".onnx", "inputshape=[" + ",".join(map(str, forma)) + "]", "fp16=1"],
                               cwd=d, capture_output=True, text=True, errors="replace")
            for est in (".ncnn.param", ".ncnn.bin"):
                src = os.path.join(d, nome + est)
                if not os.path.exists(src):
                    raise RuntimeError(f"pnnx: {nome} non convertito\n{(r.stdout + r.stderr)[-800:]}")
                if est.endswith("param") and nome.startswith("yolo"):
                    with open(src, encoding="utf-8") as f:
                        testo = _attenzione_gpu(f.read())
                    with open(src, "w", encoding="utf-8", newline="\n") as f:
                        f.write(testo)
                shutil.copyfile(src, os.path.join(MODELLI, nome + est))
        print("scritto", os.path.join(MODELLI, nome + ".ncnn.param"), flush=True)


if __name__ == "__main__":
    esporta()
