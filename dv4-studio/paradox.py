"""Lettura minima delle tabelle Paradox (.DB) usate da DataVolley 4 per l'archivio squadre di una Season.

Solo lettura, solo i tipi di campo che servono (testo, numeri, autoincremento, logico).
Struttura del file (Paradox 4-7):
  0x00 lunghezza record (2), 0x02 lunghezza intestazione (2), 0x05 dimensione blocco in KB (1),
  0x06 numero record (4), 0x21 numero campi (2), 0x78 (tipo, lunghezza) per campo,
  poi puntatori, nome tabella (79 byte) e nomi dei campi terminati da \\0.
  Blocchi dati: intestazione di 6 byte (successivo, precedente, offset ultimo record).

Le stringhe di DV4 sono spesso codificate come "2" + esadecimale del testo ANSI: `dv_text` le decodifica.
"""
import struct


def dv_text(s):
    """'2566F6C6C6579' → 'Volley' (formato con cui DV4 salva i testi); il resto resta com'è."""
    s = (s or "").strip().lstrip(chr(15))
    if s == "2":                       # testo vuoto codificato
        return ""
    if len(s) > 1 and s[0] == "2" and len(s) % 2 == 1:
        try:
            return bytes.fromhex(s[1:]).decode("cp1252").strip()
        except ValueError:
            pass
    return s


def read_table(path):
    with open(path, "rb") as f:
        data = f.read()
    rec_size, head_size = struct.unpack_from("<HH", data, 0)
    block_size = data[5] * 1024
    n_fields = struct.unpack_from("<H", data, 0x21)[0]
    fields = [(data[0x78 + 2 * i], data[0x79 + 2 * i]) for i in range(n_fields)]
    p = 0x78 + 2 * n_fields + 4 + 4 * n_fields + 79
    names = []
    for _ in range(n_fields):
        e = data.index(b"\0", p)
        names.append(data[p:e].decode("cp1252"))
        p = e + 1
    rows = []
    for b in range(head_size, len(data), block_size):
        if b + 6 > len(data):
            break
        add = struct.unpack_from("<h", data, b + 4)[0]
        if add < 0:
            continue
        n = add // rec_size + 1
        for k in range(n):
            r = b + 6 + k * rec_size
            if r + rec_size > len(data):
                break
            rec, o = {}, r
            for (ftype, flen), name in zip(fields, names):
                raw = data[o:o + flen]
                o += flen
                rec[name] = _value(ftype, raw)
            if any(v not in (None, "") for v in rec.values()):
                rows.append(rec)
    return rows


def _value(ftype, raw):
    if ftype == 0x01:                                     # testo
        return raw.split(b"\0", 1)[0].decode("cp1252", "replace")
    if not any(raw):
        return None
    if ftype in (0x04, 0x16, 0x02):                       # long / autoinc / date: big-endian con bit di segno invertito
        v = int.from_bytes(raw, "big") ^ (1 << (8 * len(raw) - 1))
        return v - (1 << (8 * len(raw))) if v >= 1 << (8 * len(raw) - 1) else v
    if ftype == 0x03:                                     # short
        v = int.from_bytes(raw, "big") ^ 0x8000
        return v - 0x10000 if v >= 0x8000 else v
    if ftype == 0x06:                                     # numero (double)
        b = bytearray(raw)
        if b[0] & 0x80:
            b[0] ^= 0x80
        else:
            b = bytearray(x ^ 0xFF for x in b)
        return struct.unpack(">d", bytes(b))[0]
    if ftype == 0x09:                                     # logico
        return raw[0] == 0x81
    return raw.hex()


if __name__ == "__main__":
    import sys
    for p in sys.argv[1:]:
        for r in read_table(p):
            print({k: dv_text(v) if isinstance(v, str) else v for k, v in r.items()})
