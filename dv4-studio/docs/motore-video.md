# Analisi video, sincronizzazione e modello (integrazione col motore)

Il motore sta in `../dv4-vision-tracker` (doc propria in quel `CLAUDE.md`). Qui solo come l'app lo usa.

## Partite del motore
- `dv4-vision-tracker/dati/partite.json`: una voce per partita. Chiave `sl_<file>_<hash>` per le partite delle stagioni (`motore_nome(path, crea)` / `tracker_name` / `tracker_per_file`), voci di addestramento con chiave libera. Campi: `dvw` (file della stagione o `dati/addestramento/<chiave>/`), `video`, `calibrazione` (relativa, `dati/calibrazioni/<video>.calibration.json`), `cambio_campo` (`null` regolamentare: ogni set e a 8 nel 5°; `false` nessuno/amichevole), `battute` (`null` automatico, `false` da scout, `true` ricerca nel video), `addestramento`, `dvw_verita`, `squadre_verita`, `scambi_verita`, `alzate_vere`.
- Percorsi risolti da `percorsi.risolvi(info)`: `trova_video(path, accanto=None)` (percorso, poi stesso nome nella cartella `accanto` se indicata, poi nelle `cartelle_video` di `pc.json`, indice ogni 20 s), `trova_calibrazione`, `relativo()`. Scrivere sempre relativo. Modifiche a `partite.json` con `.bak`.
- Il .dvw non si riscrive per un video spostato: il video si ritrova per nome.

## Stato e passi
- `motore_stato` (calibrazione e errore, passi con `pannello.step_status`, sync, lavoro), `analisi_breve`, `motore_avvia` (passi mancanti con `pannello.launch`, processi staccati: niente riavvio del server), `motore_sincronizza` (`start_sync`; tiene i tempi verificati/corretti), `motore_mancanti` (`start_sync(…, mancanti=True)`: solo la ricerca degli attacchi non scritti), `motore_prepara` (analisi + sincronizzazione in catena), `motore_insegna` (`verita_postscout()`: squadra con combinazioni confermate su ≥ metà degli attacchi, scambi con tutti i timecode validati).
- API: GET `/api/motore/stato|elenco|info-dvw`, POST `/api/motore/avvia|sincronizza|prepara|insegna|azione|aggiungi|calibra`, `/api/modello`, `/api/modello/addestra|ripristina`.
- `/api/motore/azione` `azione`: analizza, sincronizza, cambio_campo, battute, includi, escludi, set_veri, rimuovi.
- Passi: Giocatori (`persone.py`), Palla (`palla.py`, passo `round(fps/30)`), Movimento (`segnali.py`), poi `sincronizza.py`. Il sync si scrive in `.spikelabs/<nome> - sync.dvw` con `.stime.json` (`n`, `codice`, `entro1`, livello, `scritto`), `.mancanti.json` e `.palla.json` (punteggio palla alta/veloce per attacco). `tempi_motore` li unisce: `[tempo, livello, alta]` per attacco.
- `quota_battute(path)`: % ricezioni a > 1 s dalla battuta (soglia automatica `battute.QUOTA_NON_ALLINEATE` 20%).

## Pagine
- `/bozza` Scout automatico: scout ricostruito dal video con `bozza.py` del motore (vedi bozza.md).
- Partite → finestra "Analisi video" (`/?analisi=1` apre quella della partita attiva).
- `/motore` "Analisi video e modello" (`motore.html/js/css`): partite della stagione e di addestramento, dettaglio con calibrazione, analisi, sincronizzazione, timecode battute, addestramento; riquadro Modello (Riaddestra, versioni precedenti, `modello_copia_attuale` prima di riaddestrare); "+ Partita di addestramento" copia lo scout in `dati/addestramento/<chiave>/`.
- `/calibrazione?path=|chiave=&torna=` (`calibrazione.html/js/css`, `calibra_web.py`): punti sulle 7 linee (tasti 1-7, trascina, clic destro, rotellina zoom, F, Ctrl+Z, Ctrl+S), `court_calibration.solve`, file version 3 con `creato_da`, `.bak`, anteprima in `cache/calibrazioni`; il video si chiude dopo 60 s. API `/api/calibra/apri|calcola|salva|fotogramma|anteprima` (404 se il video non c'è). La finestra Tk `1_calibrate_court.py` non si usa più.

## Posizioni (`/posizioni`, `posizioni.py`)
- Usa `persone_<partita>.npz` + calibrazione: giocatori della metà vicina in un istante (mediana tracce ±0,2 s, X/D in cm nel sistema della squadra).
- Istante proposto: ricezione = S − 0,6 s; difesa = stima del motore + 0,7 s (altrimenti timecode + 1 s). L'utente sceglie l'istante con Invio.
- Assegnazione giocatori (`inCampo`, `assegna`, `attesa`, `tipoPos` in `posizioni.js`): formazione dalla riga, ruoli dalla rotazione, libero al posto del centrale di seconda linea; costo minimo verso posizioni medie delle azioni revisionate. Libero riconosciuto dalla tinta della maglia (`tinta_di`, appresa con un clic).
- Registro `.spikelabs/<nome>.posizioni.json` (`colori`, `azioni` con chiave `S|A:set:scambio:tocco`).
- API: `/api/posizioni/elenco|apri|campo|stime|salva`.
- Limiti: metà lontana inaffidabile; palleggiatore spesso non rilevato.

## Video convertiti
H.264/MP4 servito com'è; altri (XVID) convertiti una volta in `cache/video` (`-fps_mode passthrough`, `+faststart`). `codec_of` memorizza solo codec letti davvero; durata assente → "N min convertiti".
