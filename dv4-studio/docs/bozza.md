# Scout automatico (`/bozza`)

Nome nell'interfaccia: "Scout automatico". Nel codice, nei file e nelle API si chiama `bozza`.

Scout ricostruito dal solo video per partite senza scout o con uno scout da rifare. L'utente inserisce risultati dei set, punteggi segnati sul video, formazioni, cambi; il motore (`../dv4-vision-tracker/bozza.py`, doc `docs/bozza.md` del motore) trova battute e attacchi; la pagina scrive un `.dvw` da completare in Rilevazione. Servono video, calibrazione e analisi del video con ripresa da dietro il campo.

## File
| file | ruolo |
|---|---|
| `web/bozza.html/js/css` | pagina: stato `B` (`d` risposta del server, `dati` inseriti, `ric` righe generate, `manca` errori di formazione per set) |
| `web/bozza-righe.js` | `BozzaRighe.genera` (righe del .dvw con `ScoutEngine`), `formazioneErrata`, `candidati`; gira anche in Node |
| `bozza_partita.py` | dati in `.spikelabs/<nome>.bozza.json`, `proposta(righe)` da uno scout già scritto, `controlla(dati)` |
| `studio.py` | `bozza_dati`, `bozza_stato`, `bozza_crea`, `bozza_scrivi`, `_bozza_motore` |
| `tests/bozza.js`, `tests/bozza_server.py` | prove |

## Dati (`dati`)
- `set[]`: `ris [casa, ospite]`; `punti [{t, casa, ospite, batte}]` = battute indicate sul video con il punteggio prima della battuta; `form {"*": [P1..P6], "a"}`, `pal`; `eventi [{tipo: "C" cambio (esce, entra) | "T" time-out | "P" palleggiatore (n), sq, casa, ospite}]`; `batte` = prima battuta del set (solo da uno scout importato).
- `scelte [{t, sq, n, a, via}]`: correzioni degli attacchi; si agganciano per squadra rilevata e secondo (±1,5 s), quindi restano dopo una nuova ricostruzione. `a` = squadra corretta, `via` = eliminato.
- `file`, `versione`: bozza scritta e versione del file in quel momento.
- Salvataggio automatico 0,5 s dopo ogni modifica. All'apertura i dati di uno scout presente si propongono senza salvare.

## Partite nella lista
- Partite della stagione scelta, in gruppi: Senza scout (nessun codice), Create da Scout automatico, Con scout già presente.
- "+ Nuovo scout" (`#b-nuovo`): `/scout?nuova=1&poi=bozza` apre la finestra Nuova partita della Rilevazione in versione Scout automatico (`R.auto`: video obbligatorio, nessuna squadra di casa predefinita). Creata → `/bozza?path=`, annullata → `/bozza`.

## Flusso
1. Risultati dei set (obbligatori; minimo 15 punti e 2 di scarto), calibrazione (`/calibrazione?torna=`), analisi (`/api/motore/avvia`).
2. Punteggi: video in pausa su una battuta, Segna. `consigliati(s)`: inizio, un terzo, due terzi, fine del set; `ERRORI` = errori attesi per set secondo il numero di punteggi.
3. Cambio di campo: con `cambio_campo` = Nessuno le squadre restano nella stessa metà, altrimenti il motore lo decide dal video. Ricostruisci: `bozza_crea` in sottofondo (`_jobs["bozza <chiave>"]`): passi dell'analisi mancanti, `bozza.py prepara` (una volta per partita), `bozza.py crea` (10-20 s). Esito in `dati/bozza_<chiave>.json`.
4. Vista Ricostruzione: scambi, battute incerte in giallo (`sicuro` < 0,6), attacchi. Clic sul punteggio = ripreso sotto il video per segnarlo di nuovo. Attacco: tre candidati, Invio conferma e passa al successivo, numero + Invio, F2 altra squadra, Canc elimina, ↑ ↓.
5. Crea scout: attiva solo con le formazioni di tutti i set.

## Dove si scrive (`bozza_scrivi`)
- Bozza già creata e non modificata dopo (stessa `versione`): si riscrive.
- Partita vuota: nella partita stessa.
- Altrimenti partita nuova `<nome> - automatico` nella stessa cartella della stagione; l'analisi del video si collega alla chiave nuova (`_bozza_motore`: link o copia degli `.npz`).
- Uno scout con codici e una bozza completata a mano non si toccano mai.

## Righe scritte
- Battuta con il numero di chi è in zona 1, ricezione con giocatore 00, attacchi con l'attaccante più probabile (`ruoli` di `bozza_info.json`: posto del palleggiatore e distanza da lui), cambi e time-out al loro punteggio. Alzata, difesa e muro automatici secondo le impostazioni della Rilevazione.
- Valutazioni dall'andamento dello scambio: senza attacchi S= o S#/R=; con attacchi S−/R+; ultimo attacco A# o A=; gli altri A− (poi attacca l'altra squadra) o A! (attacca la stessa). Quote misurate nel commento di `bozza-righe.js`.
- Non scritti: zone, combinazioni, tipo di colpo, chi riceve e difende.
- Set a 25, a 15 (quinto, amichevoli) o al punteggio a cui è stato chiuso (`P.o.punteggio` per set).

## API
GET `/api/bozza/dati|stato?path=`; POST `/api/bozza/salva {path, dati}`, `/api/bozza/crea {path, dati}` (400 con il motivo), `/api/bozza/scrivi {path, righe}`.
