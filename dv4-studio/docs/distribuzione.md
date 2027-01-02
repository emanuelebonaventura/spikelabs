# Distribuzione, installazione, verifica

## Repository
Git nella cartella `Aquila`, remoto GitHub privato `emanuelebonaventura/spikelabs`. `.gitignore` esclude `.dvw`, video, `.npz`, venv, cache, `stagioni/`, `Doc/`, configurazioni personali, `.jks`, binari pesanti (`.exe`, `.onnx`, `.apk`).

## Verifica (`strumenti/verifica.py`)
Sintassi di tutti i `.py` e `.js`, nessun riferimento CDN, test Node (`parse.js`, `arrivo_base.js`, `colpo_muro.js`, `annulla.js`, `orario_codici.js`, `replay.js`, `riprendi.js`, `analisi_gioco.js`, `lettore.js`, `bozza.js`), Python (`tests/live_e_distro.py`, `distro_delta.py`, `sicurezza_rete.py`, `salva_e_versioni.py` (conflitti, versioni, caratteri, `Host`), `montaggio_video.py` (proporzioni di export e unione delle parti), `copie_sicurezza.py`, `panchina_stabilita.py` (Ferma/Avvia, `/hls` 404, riavvio automatico del tunnel, pagina in Chrome headless: PIN, squadra, filtro azioni, Solo dati ricordato, Tabellino caricato e tolto), `motore_e_dvw.py`, `bozza_server.py`, `tabellino.py`, `compatibilita_dv4.py`, `smoke_web.py`: server su porta effimera, API, asset, 13 pagine in Chrome headless). Gira prima di ogni pubblicazione e la blocca se fallisce.

I test sono processi indipendenti (porte e cartelle proprie) e girano quattro alla volta (`IN_PARALLELO`): un test nuovo non usa porte fisse né file dell'installazione, e non ha il nome di un modulo.

## Aggiornamenti (`strumenti/distro.py`)
- Release `v<AAAA.MM.GG-HHMM>`: `manifest.json` + `codice.zip` con **solo i file leggeri cambiati**; un file invariato ha `pack: "codice@<tag>"` (release dove è cambiato l'ultima volta; `zip_di`). Pesanti (> 2 MB: cloudflared, ONNX, modelli) nella release fissa `assets-pesanti` come `h_<sha256>.bin`. **Le release vecchie non si cancellano.**
- **Windows e Linux**: una release sola per tutti e due. `SISTEMI` elenca i file di un solo sistema (Windows: `.bat`, `.cmd`, `.ps1`, `.exe`, `.dll`; Linux: `.sh`, `*.ncnn.*`, `esporta_ncnn.py`), gli altri sono comuni (`sistema_di`). Nel manifest quelli di Linux stanno in `file_linux`, tutti gli altri in `file` (campo `os` per quelli di Windows): un `distro.py` che conosce solo `file` non scarica quelli di Linux.
  - Chi riceve passa da `per_questo_pc(man, inst)`: comuni + suoi. Un file dell'altro sistema si aggiorna solo se c'è già e non si toglie mai (`_altri`): una cartella può servire Windows e Linux sullo stesso PC.
  - Chi pubblica da un PC senza i file dell'altro sistema li lascia nella release com'erano (`_dell_altro_sistema`). Per togliere un file di un solo sistema si pubblica da quel sistema.
- Pacchetti completi nella release fissa `installazione` (`PACCHETTI`: `SpikeLabs-installazione.zip` per Windows, `SpikeLabs-installazione-Linux.zip`, ognuno con il suo LEGGIMI; `_pacchetto_installazione`): si rifà quello del sistema a cui cambia un file pesante (tutti e due se il file è comune), quello che manca, o tutti con `--completo`; se qui mancano i file di un sistema il suo pacchetto resta quello di prima. `_gh_ultima_release` salta questa release.
- `elenco_programma`: codice, web, predefiniti, `bin`, modelli (ONNX e ncnn), `stagioni/<n>/stagione.json`, `tasti.json`, `impostazioni.json`, `preferenze.json`. Mai: partite, video, `partite.json`, dati del motore, salvati. APK escluso.
- `da_installare` / `_applica_piano`: file dati cambiati in locale → tenuto il locale e unite solo le voci mancanti (`_unisci_dati`: squadre, giocatori per numero, combinazioni/chiamate per codice, tasti per azione, chiavi); `stagione.json` mai in `togli`; crea `scout/` per stagioni nuove. Backup in `%LOCALAPPDATA%\SpikeLabs\aggiornamenti\prima di <v>` (ultime 3), `ripristina`. `requirements.txt` cambiato o moduli mancanti → pip con finestra (`ripara_pacchetti`); le righe con `sys_platform` dell'altro sistema non contano (`_moduli_richiesti`).
- Confronto file locale ↔ release: `uguale_a(path, x)` (usato da `da_installare` e `file_mancanti`). Per i file di testo (`_TESTO`, ≤ `SOGLIA_PESANTE`, senza byte nulli) vale anche con l'altro fine riga (tutto LF o tutto CRLF), quindi un sorgente riscritto da git in CRLF non è un aggiornamento da proporre. Un file con fine riga misti è uguale solo byte per byte.
- Fine riga nel repository: `.gitattributes` (radice `Aquila`) tiene i sorgenti in LF anche sul disco (`* text=auto eol=lf`), `.bat`/`.cmd` in CRLF; serve perché `core.autocrlf=true` riscriveva i file in CRLF a ogni checkout.
- Sul PC che pubblica, ogni file modificato e non ancora pubblicato fa proporre l'aggiornamento all'avvio (che riporterebbe la versione della release): si pubblica la release, o si rifiuta.
- Richieste a GitHub (`_gh_api`): errori di rete (URLError, timeout, connessione chiusa, TLS) e HTTP 502/503/504 si riprovano (3 tentativi, 2 all'avvio; POST mai, per non creare due volte la stessa release). `_gh_download_asset`: 3 tentativi, 2 all'avvio. `github_token`: `gh auth token` con timeout 15 s; se gh non risponde non si memorizza "assente", la richiesta successiva lo richiede.
- Avvio (`SpikeLabs.bat` o `SpikeLabs.sh` → `distro.py avvio`): controllo rapido (`_RAPIDO`, timeout 6/8 s), `file_mancanti`, finestra tkinter (`Domande.progresso`), richiesta token se manca. Token in `aggiornamenti.json` o `gh auth token`. `trova_installazione(arg)`: con cartella indicata vale solo quella.
- Pubblicazione: `strumenti/Pubblica aggiornamento.bat` o Preferenze → Aggiornamenti → Verifica e pubblica (`/api/aggiornamenti/*`). Le release le pubblica l'agente su richiesta.
- **Vincolo test**: un test di `distro.py` non chiama mai `aggiorna` senza bloccare `trova_installazione` alla cartella del test (`tests/distro_delta.py` lo fa e controlla che l'installazione vera resti intatta).

## Installazione
- `strumenti/Installa SpikeLabs.bat`: Python 3.14 (`py -3.14`), venv in `%LOCALAPPDATA%\SpikeLabs\venv`, `requirements.txt` (versioni di questo PC, senza torch/ultralytics), controllo pacchetti.
- Linux: `strumenti/installa-linux.sh` (senza amministratore: venv in `~/.local/share/SpikeLabs/venv`, `requirements.txt`, voce SpikeLabs nel menu delle applicazioni), poi `SpikeLabs.sh` (installa se manca, `distro.py avvio`, server e Chrome). Serve Python 3.14 con venv e tkinter.
- `requirements.txt`: pacchetti diversi per sistema con `sys_platform` (onnxruntime-directml su Windows; onnxruntime-webgpu e ncnn su Linux; opencv-python 5.0.0 / 5.1.0).
- `strumenti/Collegamento sul Desktop.bat` (icona `web/spikelabs.ico`).
- `strumenti/prepara_copia.py`: copia pulita (codice, stagioni senza partite, modelli, APK più recente in `App telefono`, `partite.json` vuoto). Estratta sopra un'installazione la sovrascrive.

## Licenze da tenere presenti
Palla `esterni/fast-volleyball-tracking-inference` MIT; YOLO Ultralytics AGPL-3.0 (per vendere serve licenza o altro rilevatore); ffmpeg GPL (programma separato); manuali DV4 non distribuibili.
