# Stagioni, squadre, partite, combinazioni

## Regola di base
Ogni pagina lavora solo sui `.dvw` di `stagioni/<stagione>/scout/` e sottocartelle (`file_stagione`), stagione scelta in alto (`selettoreStagione()`, localStorage `dv4studio.stagione`). Mai altre cartelle del PC. File fuori stagione si portano dentro con Importa.

## Dati di una stagione
`stagioni/<nome>/stagione.json` (squadre, combinazioni, chiamate, tabelle, opzioni, `origine`), `scout/`, `cestino/`, `analisi.json`, `montaggi.json`, `fogli-gara.json`, `montaggi-ruoli.json` (salvati), `.spikelabs/` (bak). Nuova stagione senza base = `predefiniti/stagione.json` (40 combinazioni, 7 chiamate, tabelle); ripiego sulla cartella di DV4.

## `stagioni.py`
- Importa Season DV4 (Paradox `TSq.DB`, `TDSq.db`), squadre da .dvw o `.sq` (`squadre_da_file`, anteprima `/api/stagione/squadre-dvw`, applica `/api/stagione/importa-dvw` con `scelte`: aggiungi / aggiungi giocatori assenti / sostituisci / escludi).
- `.sq` DV4 (`leggi_sq`, `scrivi_sq`; formato descritto sopra `leggi_sq`: `DV-Team-2`, cp1252, TAB, 18 campi per giocatore, campi non usati in `sq_extra`). Export `/api/stagione/esporta-sq`.
- `clona()` (`/api/stagioni/clona`: squadre, partite, salvati; niente cestino né .bak), `elimina()` (`/api/stagioni/elimina`, senza `conferma` uguale al nome restituisce `contenuto()`; cartella nel Cestino di Windows con `SHFileOperationW` + `FOF_ALLOWUNDO`; su Linux `gio trash`).
- `confronta_tabelle` / `unisci_tabelle` (`/api/stagione/tabelle-dvw`, `/api/stagione/importa-tabelle` `modo` aggiungi|sostituisci; maiuscole/spazi ignorati). `riga_chiamata`.
- `rose_stagione()` per la proposta di alias.

## Combinazioni e chiamate (`/combinazioni`)
Editor con disegno (`Campo`): combinazione = punto di colpo, rincorsa L/C/R, tipo (colore automatico), servito, seconda linea, zona dal punto; chiamata = rincorsa del centrale (≤ 3 punti) + zona di alzata (poligono, salvata ruotata di 180°).

## Conversione di una partita (`converti.py`)
- Traduce i codici di un .dvw nelle combinazioni/chiamate della stagione (posizioni 6-7, opzionalmente tipo e partenza) e sostituisce le due sezioni tabella. Lavora sul testo.
- `converti.proposta`: abbinamento per significato (tipo, zona, servito, seconda linea, poi descrizione). Solo codici usati.
- `converti_piano` / `converti_fai` (`/api/stagione/converti-piano`, `/api/stagione/converti`): partita già nella stagione → sul posto con versione conservata, anche corretto e sync; fuori stagione → copia nuova.
- Mappe salvate in `conversioni.json` (`/api/conversioni`, `azione: elimina`).
- UI: `convertiDvw(…, opz)` e `tabelleDiverse(…, opz)` in `comune.js` (`opz.out`, `opz.fine`, `opz.sulPosto`); più partite in fila con le scelte riproposte.

## Squadre con più nomi
`squadre-alias.json` (`/api/alias-squadre`, GET dà anche `rose`). Proposte: nome simile o stessa rosa (≥ 70% numero+cognome, ≥ 6 giocatori); unione manuale. `AliasSq` in `comune.js` applicato in `FileStagione.carica` (`casa`/`ospite` uniti, `casaFile`/`ospiteFile` originali) e nelle azioni dei Montaggi. Dall'Analisi si vedono solo i nomi dei file selezionati (`nomiSelezione()`); il salvataggio conserva le unioni non visibili.

## Schermata Partite (`/`, `home.html/js/css`)
- `/api/home?stagione=` (`home_list`: info_dvw, video, sync, corretto, `post_confermati`, `completata`, `cartella`).
  - `info_dvw(path)` = `_info_dvw_file` (dati del .dvw: squadre, set, parziali, codici, con_tempo, camera) in cache per (percorso, `st_mtime_ns`, dimensione) + video, sync, corretto, tracker guardati a ogni chiamata.
  - `home_list` e `motore_elenco` girano sotto `@con_partite_condivise`: dentro, `load_partite()` legge e risolve `partite.json` una volta per richiesta e restituisce lo stesso dizionario (sola lettura); fuori ogni chiamata rilegge.
- Filtri permanenti per stagione (`FILTRI`, `passaFiltri`, `disegnaFiltri`, `partite.filtri.<stagione>`).
- Colonna Lavorazione (`lavorazione(x)`); pulsante del prossimo passo.
- Importa: file .dvw (anche in sottocartella), partite di addestramento (`/api/dv4sync/elenco`, `/api/home/importa-dv4sync`, `collega_video()`), da un altro PC in rete (sotto). Nuove partite nascono in `posto_partita(d, nome)` (cartella della partita, doppioni "nome (2)").
- "Rimuovi dalla stagione" (`/api/home/togli`): cartella della partita nel cestino della stagione.
- Segna come completata (`/api/home/completata`).
- Cartelle dei video di questo PC: `/api/pc` (`pc_stato()`).
- Partita attiva: `partita.attiva` (selezione).

## Partite fra PC (`condivisione.py`)
Server sola lettura su 0.0.0.0:8790 (solo rete locale), attivo da `condivisione.json`. PIN di 6 cifre creato all'attivazione (`richiedi_pin`, attivo di partenza e disattivabile), nell'intestazione `X-SpikeLabs-PIN`; senza PIN risponde solo `/ciao`; 5 PIN errati = 5 minuti di blocco per quell'indirizzo (429). Chi si collega ricorda il PIN per nome del PC (`ricorda_pin`, `PinRichiesto`). Azioni `nuovo-pin`, `richiedi-pin`. Dà stagioni, partite (file con sha1, .dvw senza `Camera0=`, niente video né .bak) e video (Range). Lato ricevente: ricerca sulla /24, stati Nuova / Già uguale / Più recente qui o là / Modificata su entrambi; copia in background (chiave `rete:`), versione conservata dei sostituiti, video nella cartella e `Camera0=` riscritto. Regola firewall "SpikeLabs - Condivisione partite (TCP 8790)": `_cond_firewall(forza)` (`/api/condivisione?fw=1`, `&forza=1`) tiene la risposta `COND_FW_TTL` (60 s), letture dirette per `COND_FW_DOPO` (30 s) dopo "Consenti nel firewall". API `/api/condivisione`. Non copia calibrazioni, analisi del motore, `partite.json`, squadre.

## Finestre di Windows
`/api/scegli` (`scegli()` in `studio.py`): famiglie video / montaggio / dvw / dvw-multi / immagine / sq / xlsx / cartella; parte dall'ultima cartella della famiglia (`cartelle_recenti.json`).

## Versioni e selezione file
`/api/versioni?path=` (`versioni()`): Scout, File corretto, File sync della stessa partita con data. `selettoreFile(el, path, onScelta)` mostra solo Scout e Corretto.
