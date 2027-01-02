# Architettura

## Cartelle
- `Aquila/` = radice (`percorsi.RADICE`). Dentro: `SpikeLabs.bat` e `SpikeLabs.sh` (avvio su Windows e Linux), `strumenti/` (installazione, distribuzione, verifica), `dv4-studio/` (app), `dv4-vision-tracker/` (motore: lettore .dvw `dvw.py`, analisi video, modello, `sincronizza.py`, `percorsi.py`), `spikelabs-camera/` (app Android).
- `%LOCALAPPDATA%\SpikeLabs` (Linux: `$XDG_DATA_HOME/SpikeLabs`, di norma `~/.local/share/SpikeLabs`) = `percorsi.LOCALE`, solo di questo PC, fuori da git/Drive: `venv`, `cache` (video convertiti, `codec.json`, `panchina/`, `live/hls`, `calibrazioni`), `pc.json` (`cartelle_video`), `telefono.json`, `overlay.json`, `condivisione.json`, `backup.json`, `aggiornamenti.json`, `cartelle_recenti.json`, `diario/`, `firma/` (chiave dell'APK, mai distribuita).

## Server (`studio.py`)
- `ThreadingHTTPServer` della libreria standard, porta 8765 (`--port`, `--no-window`, `--partita <nome>`). Apre Chrome in modalità `--app` (`chrome_exe()`: stabile → Beta → Dev → Canary → registro; Edge se manca, anche in `EdgeCore\<ver>`; su Linux `sistema.browser()`).
- Differenze fra Windows e Linux in `dv4-vision-tracker/sistema.py`, importato da tutti i moduli: niente chiamate dirette a API di Windows senza il ramo Linux. Percorsi salvati con `C:\…` letti su Linux con `sistema.nativo`.
- Nessun watchdog: si spegne solo con POST `/api/esci` (pulsante ⏻ in `nav()`); `azione:"stato"` elenca cosa si interrompe, rifiuta con registrazione in corso/programmata o salvataggio della registrazione. Chiusura nel `finally` di `main` (su Linux anche con SIGTERM): telefono, Panchina (`PANCHINA.ferma()`), anteprima, condivisione.
- All'avvio: `riordina.py` (cartella per partita), `video.chiudi_processi_orfani()` (ffmpeg/cloudflared orfani di un SpikeLabs morto), condivisione rete se attiva, `diario` (`avvio`).
- Origine: ogni GET e POST controlla `Host` (`_host_ok()`: solo localhost/127.0.0.1); i POST anche `Origin`. Altrimenti 403.
- Salvataggio su un file cambiato nel frattempo = 409 `{errore, conflitto, versione}` (vedi `formato-dvw.md`).
- Copia di sicurezza: `backup.avvia()` solo sulla porta 8765, più una copia all'uscita se serve.
- Gestione errori: JSON malformato = 400; ogni 500 finisce nel diario con traceback.
- Dopo modifiche ai `.py` il server va riavviato; HTML/JS/CSS bastano F5.
- Python: `percorsi.python_exe()` = venv di LOCALE se contiene `imageio_ffmpeg`, `lightgbm`, `cv2`, altrimenti `dv4-vision-tracker/.venv`. Stessa scelta in `SpikeLabs.bat`.

## Moduli Python
| modulo | ruolo |
|---|---|
| `studio.py` | server, rotte, logica di pagina (home, scout, correzione, motore, posizioni, foglio, salvati, versioni…) |
| `salvataggi.py` | lucchetto per partita, versione del file, scrittura atomica, versioni precedenti |
| `testo_dvw.py` | codifica cp1252 dei .dvw e sostituzione dei caratteri che non esistono in cp1252 |
| `backup.py` | copia di sicurezza giornaliera in uno zip |
| `bozza_partita.py` | scout automatico dal video: dati inseriti, proposta da uno scout, controlli (vedi bozza.md) |
| `impostazioni.py` | file di configurazione accanto a `studio.py` (tasti, impostazioni, preferenze, alias, grafica, conversioni); `studio.py` ne riesporta le funzioni |
| `aggiornamenti.py` | API di Preferenze → Aggiornamenti verso `strumenti/distro.py`; riesportate da `studio.py` |
| `paradox.py` | lettura tabelle Paradox di DV4 (`TSq.DB`, `TDSq.db`, `TTasti.DB`) |
| `stagioni.py` | stagioni, squadre, combinazioni/chiamate, `.sq`, clona/elimina, confronto tabelle |
| `dvw_scrivi.py` | composizione .dvw (`componi(p, base)`) |
| `propaga.py` | riporta modifiche dello scout in `- corretto` e `- sync` |
| `converti.py` | conversione delle combinazioni di un .dvw nella stagione |
| `montaggio.py` | azioni per filtri (`azioni`), esportazione montaggi (fila `_FILA`) |
| `tabellino.py` | tabellino (`calcola(Match, nomi)`) |
| `video.py` | unione video, cattura (`Cattura`, `CATTURA`), HLS |
| `telefono.py` | ricevitore telefono (SRT, cavo adb), orologio, comandi app |
| `panchina.py` | server pubblico in sola lettura + tunnel Cloudflare |
| `condivisione.py` | server rete locale per copiare partite fra PC |
| `squadra_partita.py` | modifica rosa/numeri in una partita (`applica`, `rinumera_righe`) |
| `riordina.py` | sposta i file nella struttura a cartella per partita |
| `calibra_web.py` | calibrazione del campo nel browser |
| `posizioni.py` | posizioni dei giocatori da `persone_*.npz` |
| `foglio_gara.py` + `foglio_gara.ps1` | immagini dell'Analisi dentro un Excel (Chrome headless + COM; solo Windows) |
| `diario.py` | log strutturato |
| `rete_telefono.ps1` | priorità di rete del tethering e regola firewall UDP 9710 |

## Pagine web (`web/`, JS puro, niente build)
`/` home · `/scout` Rilevazione · `/bozza` Scout automatico · `/correzione` Post-scout · `/revisione` → 302 a `/correzione?path=<scout>` · `/analisi` · `/montaggi` · `/tabellino` · `/posizioni` · `/video` · `/motore` · `/calibrazione` · `/squadre` · `/combinazioni` · `/preferenze` · `/overlay` · panchina (`panchina.html`, servita da `panchina.py`).
In comune: `comune.js` (api, toast, `nav()` con `MENU`, `dialog`, `scelta`, `confermaTema`, `Campo`, `FileStagione`, `Salvati`, `AliasSq`, `Pref`, `Diario`, `selettoreStagione`, `selettoreFile`, componenti video/telefono), `style.css` (token del tema), `tasti.js`, `regole.js`, `grafica.js`, `scout-engine.js` (gira anche in Node). Librerie locali in `web/lib/` (`hls.min.js` 1.5.17, `qrcode.js`): **nessun CDN**.

## Menu (`MENU` in `comune.js`)
Partite · Rilevazione (Rilevazione, Scout automatico, Video) · Post-scout (Correzione e tempi, Analisi video e modello `/motore`) · Analizza (Analisi, Montaggi, Tabellino, Posizioni) · Stagione (Stagioni e squadre, Combinazioni e chiamate). In fondo ⚑ segnala, ⚙ preferenze, ⏻ esci.

## Stato condiviso fra pagine (localStorage)
`dv4studio.stagione` (stagione unica per tutte le pagine), `partita.attiva`, `scelta.<stagione>` (file selezionati per Analisi/Montaggi), `scout.ultima`, `scout.sessione`. Le chiavi elencate in `PREF_SCHEMA` passano invece da `preferenze.json` (vedi interfaccia.md).

## File di configurazione accanto a `studio.py`
`tasti.json`, `impostazioni.json`, `preferenze.json`, `montaggi.json` (grafica), `conversioni.json`, `squadre-alias.json`. Scritti da `impostazioni.scrivi_json` (`.bak`, poi scrittura atomica). Variabili per prove isolate: `SPIKELABS_PREFERENZE`, `SPIKELABS_DIARIO`, `SPIKELABS_CONDIVISIONE`, `SPIKELABS_BACKUP`. `impostazioni.json` non ha variabile: una prova che lo scrive tocca il file vero.

## Diario (`diario.py`)
`%LOCALAPPDATA%\SpikeLabs\diario\diario-AAAA-MM-GG.jsonl` (eventi, 14 giorni) + `server-…log` (stdout/stderr). `diario.evento(tipo, fonte, **dati)`. Server: `avvio`, `richiesta-lenta` (≥1 s, esclusi video), `http-errore` (4xx su `/api/*`), `errore`, `salvataggio` / `salvataggio-concorrente` / `salvataggio-errore` / `salvataggio-conflitto`, `ripristino-versione`, `backup` / `backup-errore`, `stato` ogni 5 min (anche Panchina/HLS; `cpu_proc` dal `psutil.Process` tenuto in `_proc`, `cpu_pc` dall'ultimo campione), `uscita`, `carico-pc` (`carico_pc(motivo)`: CPU di tutti i processi su 1 s, i 6 più pesanti, al massimo uno al minuto; chiamato da POST `/api/diario` quando arriva un `input-lento` ≥ 500 ms o una `pagina-ferma`). Pagina (`Diario` in `comune.js`): errori JS, `blocco` (LoAF ≥200 ms), `input-lento`, `api-lenta`, `api-errore`, `salvataggio` / `salvataggio-concorrente` / `salvataggio-errore`, `uscita-pagina` / `uscita-errore`, `video-attesa`, `stato`; contesto da Rilevazione e Post-scout (`Diario.contesto`). API POST/GET `/api/diario`, GET `/api/diario/eventi` (`n`, `tipo`), POST `/api/diario/pacchetto` (zip in Download), `/api/diario/apri`.

## Priorità dei processi
Lavori in sottofondo a priorità sotto il normale (`SOTTOFONDO` = `NO_WINDOW` | `BELOW_NORMAL_PRIORITY_CLASS`, ereditata dai figli): conversione video e motore/addestramento (`studio.py`, `sincronizza.py`, analisi video lanciata da `pannello`, con `sistema.basso`/`staccato`; su Linux `nice`), esportazione dei montaggi (`montaggio._esegui`), unione delle parti a registrazione finita (`video.py`). Cattura, diretta HLS, telefono e Panchina restano a priorità normale. Con il PC carico Chrome (Rilevazione, Post-scout) e la registrazione vengono prima; senza contesa i lavori vanno alla stessa velocità.

## Copia di sicurezza (`backup.py`)
- Uno zip al giorno `SpikeLabs-<PC>-AAAA-MM-GG.zip`: stagioni (scout, corretti, sync, `.bak`, squadre, salvati; esclusi video, `versioni/`, temporanei, file oltre 50 MB), file di configurazione, `partite.json`, calibrazioni e `.dvw`/`.json` di addestramento. Dentro `LEGGIMI.txt` con il ripristino.
- Cartella predefinita: un altro disco fisico interno (`<disco>:\SpikeLabs-backup`), altrimenti OneDrive se in uso, altrimenti LOCALE (segnalato: stesso disco). Modificabile; rifiutata dentro le stagioni.
- Controllo un minuto dopo l'avvio, ogni 30 minuti e all'uscita; scrive solo se qualcosa è cambiato. Conservate le ultime 30 copie e una al mese per 12 mesi, solo di questo PC. Senza partite (stagioni non raggiungibili) non scrive e non cancella.
- API `/api/backup`: GET stato, POST `azione` esegui | attivo | cartella | apri. Pagina Preferenze → Copie di sicurezza; `avvisoBackup(s)` in `comune.js` (anche avviso all'apertura di Partite, uno per sessione).

## Prove
- Configurazioni del browser integrato in `Aquila/.claude/launch.json`: `dv4-studio` (8766), `dv4-studio-a1/a2/a3` (8771-8773). Il server dell'utente è sulla 8765.
- Prove solo su copie (stagione di prova o scratchpad), poi cancellate. Mai aprire nel browser di prova una partita su cui l'utente lavora: il suo salvataggio verrebbe sospeso per conflitto.
- All'avvio `riordina.py` sposta anche i file di una stagione di prova.
- Test: vedi `distribuzione.md` (`strumenti/verifica.py`).
