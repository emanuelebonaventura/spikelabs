"""Copia di sicurezza (../backup.py) su una stagione finta in una cartella temporanea: cosa entra nello zip, riscrittura
solo se qualcosa è cambiato, copie conservate, disco scollegato, stagioni vuote."""
import datetime
import os
import shutil
import sys
import tempfile
import zipfile

STUDIO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, STUDIO)
sys.path.insert(0, os.path.join(os.path.dirname(STUDIO), "dv4-vision-tracker"))
tmp = tempfile.mkdtemp(prefix="sl_test_backup_")
os.environ["SPIKELABS_BACKUP"] = os.path.join(tmp, "conf", "backup.json")
import backup as B  # noqa: E402
import percorsi  # noqa: E402
import stagioni  # noqa: E402

stagioni.ROOT = os.path.join(tmp, "stagioni")
percorsi.DATI = os.path.join(tmp, "dati")


def scrivi(rel, testo="x"):
    p = os.path.join(tmp, *rel.split("/"))
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        f.write(testo)
    return p


def main():
    dest = os.path.join(tmp, "copie")
    B.configura(cartella=dest)
    assert B.esegui() is None and not os.path.exists(dest), "copia scritta senza partite"
    m = "stagioni/S/scout/01-01-2026 A vs B/"
    dvw = scrivi(m + "&01-01-2026 A vs B.dvw", "scout")
    for r in (m + "&01-01-2026 A vs B - corretto.dvw", m + ".spikelabs/&01-01-2026 A vs B - sync.dvw", m + ".spikelabs/&01-01-2026 A vs B.dvw.bak",
              m + ".spikelabs/versioni/x.dvw.20260101-000000-000000.bak", m + "video.mp4", m + "copia.tmp", "stagioni/S/stagione.json",
              "dati/partite.json", "dati/calibrazioni/c.json", "dati/addestramento/p/p.dvw", "dati/addestramento/p/pesi.npz"):
        scrivi(r)
    r = B.esegui()
    assert r["partite"] == 2, r                                      # scout e corretto, non il sync nascosto
    with zipfile.ZipFile(r["file"]) as z:
        nomi = set(z.namelist())
        assert z.read("stagioni/S/scout/01-01-2026 A vs B/&01-01-2026 A vs B.dvw") == b"scout"
    assert not [n for n in nomi if n.endswith((".mp4", ".tmp", ".npz")) or "/versioni/" in n], nomi
    assert {"stagioni/S/stagione.json", "motore/partite.json", "motore/calibrazioni/c.json", "motore/addestramento/p/p.dvw", "LEGGIMI.txt",
            m + ".spikelabs/&01-01-2026 A vs B.dvw.bak"} <= nomi, nomi
    assert B.esegui(solo_se_serve=True) is None, "riscritta senza modifiche"
    with open(dvw, "w", encoding="utf-8") as f:
        f.write("scout cambiato")
    assert B.esegui(solo_se_serve=True)["partite"] == 2
    B.configura(attivo=False)
    scrivi("stagioni/S/stagione.json", "altro")
    assert B.esegui(solo_se_serve=True) is None, "copia automatica spenta ma eseguita"
    B.configura(attivo=True)
    # 500 giorni di copie: restano le ultime 30 e l'ultima di ogni mese per 12 mesi
    oggi = datetime.date.today()
    for k in range(1, 500):
        shutil.copyfile(r["file"], os.path.join(dest, f"{B._prefisso()}{(oggi - datetime.timedelta(days=k)).isoformat()}.zip"))
    altro = scrivi("copie/SpikeLabs-ALTRO_PC-2020-01-01.zip")
    B.esegui()
    L = [g for g, _ in B.copie(dest)]
    assert L[:30] == [oggi - datetime.timedelta(days=k) for k in range(30)] and len({(g.year, g.month) for g in L}) == 12 and len(L) <= 41, L
    assert os.path.exists(altro), "tolta la copia di un altro PC"
    # stagioni non raggiungibili: le copie buone non si toccano
    prima = os.path.getmtime(r["file"])
    os.rename(stagioni.ROOT, stagioni.ROOT + "_")
    assert B.esegui() is None and os.path.getmtime(r["file"]) == prima
    os.rename(stagioni.ROOT + "_", stagioni.ROOT)
    libera = next((c for c in "QRTUVWXYZ" if not os.path.exists(c + ":\\")), None)
    if os.name == "nt" and libera:
        B.configura(cartella=libera + ":\\copie")
        assert "non collegato" in B.esegui(solo_se_serve=True)["errore"] and "non collegato" in B.stato()["errore"]
    try:
        B.configura(cartella=os.path.join(stagioni.ROOT, "S"))
        raise AssertionError("cartella dentro le stagioni accettata")
    except ValueError:
        pass
    print("OK  copie_sicurezza (contenuto, solo se cambiato, 30 giorni + 12 mesi, disco scollegato, stagioni vuote)")


if __name__ == "__main__":
    try:
        main()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
