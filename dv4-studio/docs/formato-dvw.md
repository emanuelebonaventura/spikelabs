# Formato .dvw, scrittura e versioni dei file

Riferimenti: manuale DV4 in `dv4-studio/Doc/` (testo e figure con `pypdf`, poppler non c'è), `C:\Data Project\Data Volley 4\Data\Default\*.cfg`, Season in `Seasons\<nome>\Data`. Nella cartella di DV4 non toccare `dvwin.ini`, `ghidra_*`, `patch_test.py`, `scan_hasps.py`. Niente decompilazione di DV4.

## File
- CR LF (ma alcuni file di colleghi sono LF: `componi` conserva il fine riga del file di partenza), cp1252. Testi esadecimali = `chr(15)+"2"+hex`.
- Caratteri fuori cp1252 (`testo_dvw.py`, gestore errori `"dvw"`): lettera più vicina (`ł` → `l`), `?` solo se non esiste; i byte cp1252 non definiti si conservano. `/api/scout/squadra` restituisce `adattati`, la pagina li segnala (`testoAdattati`).
- Nei percorsi (`Camera0=`) diventano sempre `?`: `percorsi.trova_video` tratta `?` come jolly (`_con_jolly`, `_jolly_in`).
- Video su questo PC: `dvw_video(path)` = percorso scritto, poi stesso nome nella cartella della partita (`cartella_partita`), poi nelle `cartelle_video`; la ricerca non scrive nel `.dvw`. `dvw_video_scritto(path)` = `Camera0=` com'è scritto.
- Sezioni principali: `[3MATCH]`, `[3TEAMS]`, `[3MORE]`, `[3SET]`, giocatori casa/ospite, `[3ATTACKCOMBINATION]`, `[3SETTERCALL]`, `[3VIDEO]` (`Camera0=<percorso assoluto>`), `[3SCOUT]`.
- Giocatori: campo 12 `L`/`C`; campi 3-7 posizione di partenza per set o `*` se entrato (libero `*` solo nei set in cui ha toccato palla); ruolo 1 libero, 2 schiacciatore, 3 opposto, 4 centrale, 5 palleggiatore; vuoto invece di 0.
- `[3MATCH]` nuova partita come DV4 4.03.22: campo 5 tipo, 7 numero, seconda riga con data in giorni dal 30/12/1899 e `52515`. Parziali del 5° set a 5/10/12.

## Riga di scout
Campi separati da `;`, in JS `{code, f: [26 campi]}` con `f[0] = code` (`scout-engine.js`): 1 p/s, 2 r/p/s (attacchi), 4/5/6 coordinate partenza/deviazione/arrivo (`-1-1` = nessuna deviazione), 7 orario `hh.mm.ss`, 8 set, 9-10 posizione palleggiatori casa/ospite, 11 = `"1"` quando c'è il timecode, 12 timecode video in secondi **interi**, 14-19 giocatori P1-P6 casa, 20-25 ospite.
Orario (f[7]) = istante in cui si comincia a scrivere il codice (non quello del punto); i codici aggiunti dal programma prendono quello del codice vicino, la riga del punto l'ora del punto. Serve ad allineare un video collegato dopo (`pianoOrario`).

- Campo 1 (p/s): solo sul primo codice decisivo di chi vince (# di S/A/B) e sul primo di chi perde (=, A/, B/), più le righe `$$&`. `p` se il punto è di chi batte.
- Campo 2 attacchi: `r` primo attacco di chi riceve, `p` di chi batte, `s` gli altri.
- Timecode: sempre interi, **troncati** (mai arrotondati, mai decimali in file paralleli: i .dvw si condividono con utenti DV4).

## Codice normalizzato (posizioni fisse)
squadra (`*` casa, `a` ospite) · giocatore (2) · fondamentale (S R A B D E F) · tipo · valutazione (= − ! + # /) · combinazione/chiamata (2) · attaccante servito · zona partenza · zona arrivo · sottozona · tipo esteso (H/P/T) · giocatori a muro/ricettori · speciale · caratteri personali. `~` nei vuoti, nessun `~` finale. Combinazione = posizioni 6-7.

Valutazioni per fondamentale: `VALUTAZIONI` / `valutazioniDi(sk)` / `descValutazione(sk, v)` in `comune.js` (tabella del manuale 4.1 + `datavolley` R `skill_evaluation_decoder`).

## Righe automatiche
- inizio set `*P20>LUp`, `*z6>LUp`, `aP..>LUp`, `az..>LUp`; punto `ap00:01`; rotazione al cambio palla `*z5` (mai sull'ultimo punto del set); cambio `*c20:01` (+ `*P..` `*z..` se esce il palleggiatore; nel doppio cambio dopo il secondo); time-out `*T`; fine set `**1set`; `*z` isolata = rotazione a mano.
- `$$&H#` / `$$&H=`: completano lo scambio se manca il codice vincente/perdente; timecode dell'ultimo codice.
- Commenti `>`: `>CARTELLINO <tipo> <sq><n|ALL|SQ>`, `>FALLO FORMAZIONE <*|a>` (scritti da SpikeLabs; DV4 accetta righe `>`).
- Campi 9-10 cambiano solo con righe z.

## Zone e coordinate
- Coordinate RRCC su griglia 100×100 della squadra che esegue: rete riga 50, proprio fondo ~10, fondo avversario ~90, colonne 10-90. Zone di alzata delle chiamate salvate ruotate di 180° (`Campo.xyArea` / `codeArea`).
- Soglie misurate: colonne ≤36 / 37-63 / ≥64; righe ≤63 / 64-76 / ≥77. Sottozone: vicino rete se riga < 58/70/83, sinistra se colonna < 24/51/77. Palla nel proprio campo (riga < 50): griglia specchiata, A/B sempre a destra della squadra nel cui campo cade la palla.
- Metà avversaria: rete 2-3-4, mezzo 9-8-7, fondo 1-6-5. Partenza battuta 5 7 6 9 1 (dal punto si ricavano solo 5 6 1; 7 e 9 scritte a mano non si sovrascrivono). Partenza attacco 4 3 2 / 7 8 9 (file dei colleghi: seconda linea 5/6/1 → 7/8/9).
- `ScoutEngine.puntoPartenza/puntoArrivo(zona, sub)`: centro zona se manca la sottozona (sottozona valida solo A-D).
- DV4 scrive coordinate solo su S, A (e R legata alla S).

## Codici composti
`CodComposti.cfg`: 3 righe (A/B, A/D, S/R) × 6 colonne (= − ! + # /) larghe 3. Muro dopo attacco = zona a rete di fronte alla partenza (4→2, 3→3, 2→4, 9→4, 8→3, 7→2). Difesa dopo attacco = zone/coordinate dell'attacco. Una cifra sola su B/R/D/E/F = zona di **arrivo**. Se entrambe le valutazioni sono scritte restano.

## Tabelle di stagione
`PesiVot` (7 righe × 8 campi, indice Ind), `EffPunti`, `CodComposti`, `Efficiency`. Colori TColor 0xBBGGRR.

## Dati della partita e colori
- `[3MATCH]` prima riga: data;ora;annata;competizione;fase;tipo;giornata;numero;… (`MATCH` in `dvw_scrivi.py`); competizione, fase, tipo anche in esadecimale (campi 13-15).
- `[3MORE]` prima riga: arbitri;spettatori;incasso;città;impianto;scoutman;poi in esadecimale arbitri, città, impianto, scoutman (`MORE`, `MORE_HEX`). Seconda riga `;0;0;`. In `leggi()` diventano `meta.arbitri/spettatori/incasso/citta/impianto/scoutman`.
- `[3TEAMS]` campo 6: colore della squadra per partita, TColor RGB qualsiasi. Nei file di DV4 visti: spesso bianco (16777215) o nero (0); le partite nuove senza scelta avevano 32896 (verde oliva).
- In `componi` con base: `[3MATCH]` e `[3MORE]` cambiano solo nei campi presenti in `meta` e diversi da `leggi(base)`; l'esadecimale si riscrive solo se il file lo usa. Colore cambiato → solo il campo 6.

## Scrittura (`dvw_scrivi.componi(p, base)`)
- Con `base` (file esistente) si parte dalle sue righe e si cambia solo: righe di scout, riga del set e posizioni giocatori dei set con righe cambiate, set vinti, video, dati partita/tabelle se cambiati. Il resto resta byte per byte (`tests/compatibilita_dv4.py`: 21/21 identici tolte `LASTCHANGE-DAY/NAM`).
- Rosa cambiata (`_rosa_cambiata`): sezione giocatori rifatta abbinando con `n0`.
- Senza base (`_da_zero`): partita nuova come sopra. Noti non replicati: `GENERATOR-NAM`, `R`/`L` in `[3MATCH]`. `[3MORE]` dai campi di `meta` (vuoti se assenti).
- Timecode modificati da Montaggi/Revisione: si riscrive solo quel campo.

## Salvataggio (`salvataggi.py`)
- `lock(path)`: un lucchetto per partita (scout, corretto e sync insieme), preso da ogni scrittura: Rilevazione, Post-scout, Montaggi, dati partita, squadra, conversione, importazioni.
- `versione(*path)`: impronta del contenuto, data dalle API di apertura e di salvataggio. La pagina la rimanda; `controlla()` la confronta sotto il lucchetto e, se il file è cambiato, solleva `Conflitto` (409) senza scrivere. `sovrascrivi: true` = scelta "Mantieni questa pagina". Nel Post-scout l'impronta comprende il registro.
- Pagina: `Conflitto` in `comune.js` (striscia in alto, non blocca). `sorveglia()` controlla al ritorno sulla finestra (GET `/api/partita/versione`, `tipo=correzione` per il Post-scout). "Ricarica dal file" con modifiche in sospeso le conserva prima con `/api/partita/scarta`. Finché la striscia è aperta i salvataggi restano sospesi.
- `scrivi_byte()`: file temporaneo, fsync, sostituzione. La sostituzione passa sempre da `percorsi.sostituisci()` (anche in `dvw.py`, `save()`): su Windows fallisce se un'altra lettura o l'antivirus tengono aperto il file, quindi ritenta per circa 0,75 s.
- `conserva()`: prima scrittura = `.bak` in `.spikelabs/` (originale, mai riscritto); poi `.spikelabs/versioni/<nome>.dvw.<data-ora>[.motivo].bak`, con il registro del Post-scout. Una ogni 10 minuti; sempre per conflitti, ripristini, conversioni e importazioni. Restano le ultime 20 e l'ultima di ogni giorno per 30 giorni. Il sync ha solo il `.bak`.
- Ripristino: Partite → ⋯ → Versioni precedenti (GET `/api/partita/versioni`, POST `/api/partita/ripristina`); prima conserva la versione attuale.

## Versioni di una partita
Cartella per partita: `stagioni/<s>/scout/[<sottocartella utente>/]<nome partita>/` (`percorsi.nome_partita` = nome scout senza `&`), dentro:
- `<nome>.dvw` = **Scout** (mai modificato in automatico);
- `<nome> - corretto.dvw` = **File corretto** (Post-scout; nasce al primo salvataggio come copia dello scout);
- `.spikelabs/` (nascosta): `<nome> - sync.dvw` (stima del motore, `percorsi.sync_di`), `.stime.json`, `.revisione.json`, `<nome> - corretto.correzione.json`, `.posizioni.json`, `.partita.json` (`{completata, quando}`), `.telefono.json`, tutti i `.bak` (`percorsi.bak`).
- `percorsi.accessorio(path, crea)`: in lettura vale anche il posto vecchio accanto al file; con `crea` lo sposta dentro. `percorsi.base_scout(path)` ricava lo scout da qualsiasi versione.
- `file_stagione(nome)` (studio.py): ricorsivo, salta `- sync`, `- corretto` e cartelle `.`; `posizione(path)` → stagione, sottocartella utente, file. Il sync non si mostra all'utente (`selettoreFile`, `FileStagione`), resta nell'API `/api/versioni`.

## Propagazione (`propaga.py`, `dopo_salvataggio`)
Chiamata dopo ogni salvataggio dello scout (Rilevazione `scout_salva`, Montaggi `montaggio_tempo`). Diff difflib delle righe vecchie/nuove dello scout, riportato in corretto e sync:
- riga modificata = solo i campi cambiati; nel codice solo i caratteri cambiati (posizioni fisse) → campi messi nel Post-scout sopravvivono;
- righe aggiunte/tolte nello stesso punto; righe solo del corretto (alzate aggiunte) restano;
- abbinamento per firma: punti/rotazioni = ancore, codici = squadra+fondamentale+set;
- registro del Post-scout riallineato (chiavi per ordine) e campi riportati segnati `c`; `firme` tolte (la pagina le rifà all'apertura);
- La destinazione passa da `conserva()`. Le modifiche fatte nel corretto non tornano nello scout.
- "Sposta tutta la partita" (`montaggio_sposta`) sposta anche corretto, sync, `t0` del registro e `scritto` in `.stime.json` (`_sposta_stime`).
- Messaggio: `testoPropagato` in `comune.js`.

## Riordino (`riordina.py`)
Gira a ogni avvio; `python riordina.py --prova [stagione]`. Sposta scout/sync/corretto/registri/bak nella cartella della partita e il video se stava nella stessa cartella (aggiorna `Camera0=`), aggiorna `dvw`/`dvw_verita`/`video` in `dati/partite.json`.
