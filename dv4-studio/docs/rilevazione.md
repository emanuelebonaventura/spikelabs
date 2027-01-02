# Rilevazione (`/scout`)

File: `scout.html`, `scout.js` (pagina, stato `R`, video, quadro, dialoghi, salvataggio), `scout-esterni.js` (Panchina, overlay OBS), `scout-ricerca.js` (ricerca codice), `scout-diretta.js` (video della partita, registrazione, diretta), `scout-edit.js` (modifica codici, elenco, allineamenti, assegnazione 00; ultimo caricato, in fondo chiama `avvio()`), `scout-engine.js` (motore `ScoutEngine`, gira anche in Node per i test), `tasti.js` (layout), `regole.js` (regole di ricerca), `scout.css`. Server: `/api/scout/apri|salva|nuova|elenco|squadra|timecode-telefono`, `/api/impostazioni`, `/api/tasti`, `/api/tasti/dv4`.

## Apertura e sessione
- `/scout?path=` apre; senza path riapre `scout.ultima`, altrimenti `location.replace("/")`. Non c'è più una schermata di scelta (`#scelta` nascosto). `?nuova=1` = nuova partita; annullata → `/`. Con `&poi=bozza` la crea per lo Scout automatico (vedi bozza.md).
- Solo "Chiudi partita" azzera `scout.ultima` e la sessione.
- `?incorporato=1&riga=&t=` (dal Post-scout, `R.incorporato`): `body.incorporato` nasconde barra, selettore di file e Chiudi partita; non scrive `scout.ultima`, `partita.attiva` né `scout.sessione`; `posizionaIncorporata()` mette il video a `t` (`R.tRipresa`), seleziona la riga senza spostare il video e la ricentra (300/900/2000 ms, l'elenco si impagina dopo), fuoco sull'elenco codici.
- Sessione `scout.sessione` (scritta su `pagehide`/pagina nascosta): posizione video, testo e timecode del quadro, battuta proposta, azione in corso, testo dell'annulla. Ripresa solo se il file ha lo stesso numero di righe (`salvaSessione` / `riprendiSessione`).
- Clic sulla barra con modifiche non salvate = salva e poi naviga (intercetta `#nav a[href]`); `window.primaDiUscire` per ⏻.
- Salvataggi in fila (`salva()` → `salvaOra()`, `R.codaSalva`). Chi modifica la partita chiama `render()` e poi `salva()`; `salvaOra()` aggiorna solo `#save-state` ("salvato" o, se nel frattempo è cambiato altro, "da salvare"), senza ridisegnare. Restituisce `false` se non ha salvato: chi prosegue dopo `salva()` si ferma. File cambiato altrove: `conflittoScout` in `scout.js`, vedi `formato-dvw.md`. Ogni salvataggio passa da `componi(base=path)` e da `propaga.py`.
- Nuova partita: accanto a ogni squadra un `input type=color` (RGB qualsiasi), proposto con il colore della squadra nella stagione (`coloreProposto`; non scelti 0/32896/16777215 → colori predefiniti casa #ffb870 / ospite #8ad7ff). `/api/scout/nuova` riceve `colori` (TColor), li scrive in `[3TEAMS]` e li salva come `colore` della squadra in `stagione.json`. Avviso `#n-col-nota` (`notaColoriSimili`) se un colore verrebbe sostituito.
- Dati partita: clic sul titolo della partita (`#match-title`) → `datiPartita()`: data, ora, annata, competizione, fase, giornata, tipo, numero, spettatori, città, impianto, incasso, arbitri, scoutman, colori. Prima salva le modifiche in sospeso, poi `/api/scout/dati` (`scout_dati` in `studio.py`) scrive scout, File corretto e file sync (`squadra_partita.collegati/_scrivi`, copia .bak, solo righe cambiate) e aggiorna subito `R.dati` (il salvataggio successivo non riporta i valori vecchi). Colore inviato solo se cambiato. Ora: secondi del file mantenuti se ore e minuti non cambiano. Il nome del file non cambia. Non disponibile nella Rilevazione incorporata.
- Colori in pagina: `applicaColoriPartita(squadre)` (`comune.js`) imposta `--home`/`--away` su `<html>` all'apertura (Rilevazione e Post-scout). `coloriPartita`: non scelti (0, 32896, 16777215 esatti) → predefiniti; i chiari restano; scuri schiariti verso il bianco fino a luminanza 0.25; distanza RGB fra le due squadre < 80 → predefiniti tutti e due.
- Versione aperta (Scout / File corretto) dal `selettoreFile` nella barra; aprendo il corretto avviso che le modifiche vanno in quel file (il registro del Post-scout segue gli attacchi inseriti o tolti: vedi post-scout.md).

## Motore (`ScoutEngine`)
- Codici come DV4 (base/avanzato/esteso), composti col punto, combinazioni (`a03X5#`, tipo e partenza dalla tabella), chiamate `K1` (alzata del palleggiatore in campo), zone/sottozone, `~` per saltare un campo, valutazione anche dopo la zona (`10S1=`).
- `maiuscole()` in `parseToken`: tutto maiuscolo tranne la `a` iniziale (ospite). Il quadro fa lo stesso mentre si scrive.
- `completaAzione` (opzioni da `opzioniMotore` in `scout.js`, valori da `impostazioni.json`):
  - `alzataAuto`: alzata del palleggiatore in campo prima di ogni attacco (tipo e servito dalla combinazione), timecode `floor(tv − anticipo)`; mai prima di PR (`SENZA_ALZATA`) o se attacca il palleggiatore;
  - `difesaAuto`: A− → difesa + avversaria, A+ → difesa −, A! → muro ! del giocatore di fronte + copertura ! (00); niente su A#, A=, A/; solo se dopo l'attacco non è scritto muro/difesa;
  - `difensoreZona`: giocatore della difesa/muro con `ScoutEngine.difensore(zona, lineup, setterPos, ruoli, libero, batte)` — ruoli ricavati dalla posizione rispetto al palleggiatore (P, S1, C1, O, S2, C2; schema alternativo se torna meglio con la rosa), libero al posto del centrale di seconda linea salvo quando batte, libero = quello con più tocchi nel set (`liberoInUso`);
  - `tempiDerivati`: R = S, B/D = ultimo A/F, E = A − anticipo;
  - `colpoDef` (H) e `muroDef` (2) sugli attacchi senza tipo esteso/giocatori a muro;
  - `arrivoDaRicevitore`: battuta con partenza scritta e senza arrivo → `Partita.arrivoDaRicevitore` da tabella `ARRIVO_POSTO_ROT` / `ARRIVO_POSTO` (posto + rotazione di chi riceve);
  - `baseCentro`: alzata senza chiamata dopo R # + ! − e prima di un primo tempo → `BASE_PRIMO_TEMPO` (o `basiPrimoTempo` da preferenze `cr.basiPrimoTempo`).
- Riga del punto con `puntoA`; righe `$$&`, rotazioni, campo 1/2 come in `formato-dvw.md`.

## Quadro e timecode
- Il timecode di un codice = secondo del video (o della registrazione) al **primo carattere dopo squadra e numero** (`R.tokTimes`, `R.tokOra` per l'orario; compensazione `ritardo.{S,A,F}` di `impostazioni.json` sottratta). Troncato.
- `tCodice()`: con registrazione attiva partita da questa partita o partita senza video (`recQui()`), i secondi della registrazione; con "Timecode dal video visualizzato" (`tVideo()`) l'istante del video mostrato nella diretta.
- Dopo il punto il quadro propone solo il numero del battitore (`R.attesaS`); `sostituisciProposta()`: una lettera si aggiunge, un numero o un prefisso lo sostituisce; numero proposto lasciato com'è = battuta. `à`/`ò` (`pre-osp`/`pre-casa`) aggiungono lo spazio prima se attaccati a un codice.
- Dopo un cambio (finestra `cambio()`, `modificaCambio()`, comando `C6.7` scritto nel quadro) e dopo gli altri comandi del quadro, `riproponiBattuta()` rifà la proposta della battuta con il battitore attuale, se l'azione non è iniziata e nel quadro c'è ancora la proposta non toccata o niente (`battutaIntatta()`); un numero scritto a mano resta.
- Punto bloccato se l'ultimo codice decisivo dà il punto all'altra squadra (quadro e azione ripristinati).
- Annulla punto: rimette nel quadro il testo com'era scritto (`scout.scritto.<file>`, chiave set+riga del punto, `ricordaScritto()`); se manca lo ricostruisce (`testoDaCodice()`), codici originali in `R.tokCodici` se il testo non cambia. Penalità/fallo: toglie anche punto e riga.
- Ins: il quadro passa in modalità inserimento (`R.ins`, `inserisci` / `inserisciDalQuadro` / `fineInserisci`); timecode = `tempoInserito()` (regole dei collegati sul codice selezionato), orario copiato dalla riga selezionata; `P27` inserito = `aP27` + `az<pos>` e `ricalcolaFormazioni`. Dopo Invio il fuoco va all'elenco (`R.vaiElenco`, `setTimeout(0)`).

## F12 e allineamento
- F12 (`tempoDalVideo`, `tempiCollegati`): S↔R stesso tempo; su A: alzata `floor(v − anticipo)`, muri e difese = A; `attacchiSuccessivi()` riallinea gli attacchi seguenti dello scambio (tenuti se lo scritto cade in `F12_PLAUSIBILE` [2,5, 7] s, PR/P2/PP da `F12_DI_SECONDA` 1 s; altrimenti `f12Altra` 4 / `f12Stessa` 4,5 / `f12Seconda` 3). `f12Prossimo` seleziona il codice dopo i collegati. `selectRow(i, scroll, vai)` con `vai=false` dopo F12 (il video non torna indietro).
- F12 su punti, rotazioni, P, `$$&`, time-out, fine set: `tempoRigaAuto` (+ righe automatiche collegate `righeAutoCollegate`). Finestra Timecode: `modificaTempo`.
- Shift+F12 / "⇥ Da qui" (`allineaDaQuiComando`, `allineaDaQui`, `pianoAllinea`): gruppo = codice + S/R o E collegati (+ muro/difese stesso tempo) al video, righe seguenti dello stesso scarto fino a fine set o partita; se il codice dopo il gruppo è prima del gruppo, riparte con l'intervallo mediano della partita. Ctrl+F12 = `annullaAllineamento`. `f12Tutti` = F12 sposta tutto senza finestra.
- Codici senza timecode: `pianoOrario` / `allineaOrario` / `allineaOrarioComando`: timecode = scelto + (orario riga − orario selezionato); vecchie partite con orario del punto: stima all'indietro (`ORARIO_FINE`, `ORARIO_BATTUTA`). Collegando un video a una partita con codici senza timecode si propone la prima battuta senza timecode (`primoCodiceUtile`).
- Video del telefono con `.telefono.json` collegato: `/api/scout/timecode-telefono` (allinea copia di riserva o da orario).

## Elenco codici (`renderCodes`)
- Tutta la partita, `content-visibility: auto` sulle righe, `contain: strict` su `.codes` (altezza dal contenitore `flex: 1`: un cambio nell'elenco non ridispone la pagina e viceversa); posizione del codice selezionato preservata (`fissaRiga()`), `portaInVista(el, sempre)` (fascia 20-80%), `evidenzia(k)` centra e lampeggia. Nuove righe → selezione tolta e fondo.
- `firmaCodici()` (campi di tutte le righe, `R.selRow`, `R.nRighe`, ⓘ, `R.vistaPartita`, ricerca/regole/avanzata, rose): uguale a `R.firmaCodici` = l'elenco non si ricostruisce (solo il fondo se nessuna selezione). Durante lo scambio i codici vanno nel quadro, quindi `render()` a ogni codice non tocca l'elenco. Chi cambia l'elenco a mano (`asgRiga`, muro inserito, `asgAnnulla`) mette `R.codiciChiavi = null` e `R.firmaCodici = null`: il `renderCodes()` successivo ricostruisce tutto.
- Aggiornamento per riga (senza ricerca attiva): `R.codiciChiavi[i]` = campi · scambio pari/dispari · errore · 00 · selezione, `R.codiciCtx` = colonne ⓘ + rose. Si ridisegnano (`outerHTML`) solo le righe con la chiave cambiata e si aggiungono/tolgono quelle in fondo; più di 300 righe cambiate, ricerca attiva, contesto diverso o numero di elementi diverso → `innerHTML` intero. Errori calcolati una volta per riga (`errA`).
- Clic e doppio clic: un solo ascoltatore su `#codes` installato da `wireCodes()` (`dataset.clic`), riga da `closest(".r[data-i]")`.
- Colonne: codice · comb · zone · giocatore · tempo; ⓘ aggiunge est, fase, pall (`scout.codiciInfo`). Fasce per punto (colore squadra), scambi a sfondo alternato.
- Frecce, Inizio/Fine, Invio = modifica, Canc = togli (conferma nella pagina), Esc = quadro.
- Errori in rosso (`anomalia(r)`, `erroriSequenza(rows)`): giocatore non in rosa / non in campo, muro o attacco da prima linea di seconda linea o libero, battuta non da P1, sequenze S/R, A/ senza B#, coppie S→R/A→B/A→D fuori da «Effetti consentiti» (avviso sul secondo codice, nessun blocco), punteggio, punto alla squadra sbagliata, alzata prima di PR. Giocatori 00 in arancione (`z00`). "N da assegnare (00)" porta al primo.
- Ricerca a caselle (`R.cercaP`, `CG_GRUPPI`, `cgTasto`, `cgAiuto`, `corrisponde(r, i)`, `Tasti.carattere(e)`), Ctrl+F; ↦ Posizione / ↩ Trovati (`R.vistaPartita`, `vaiPosizione`, Ctrl+G). Avanzata (`ricercaAvanzata`, `R.avanz`, Ctrl+Shift+F) con regole (`R.regole`, `contestoRighe()`).

## Modifica codice (`modifica()` in `scout-edit.js`)
- Campi ibridi con menu proprio (`apriMenu`, `.hyb-pop`): tutte le voci all'apertura, filtro scrivendo, Esc chiude menu poi finestra.
- Campo (`Campo.svg`, 9 zone + sottozone): chi esegue in basso del lato del set (`momentoRiga(i)`, `Campo.giraXY`). Clic partenza/arrivo, Ctrl+clic deviazione. Partenza con combinazione = punto della combinazione, modalità Arrivo. Battute/attacchi con partenza → apertura in modalità Arrivo. Direzione ricavata dalle zone tratteggiata, scritta solo se accettata.
- `direzioniCollegate()` a ogni salvataggio: S↔R, muro di fronte, difese = direzione dell'attacco; difensore 00 o "regola vecchia" (`POSTO_DELLA_ZONA`) ricalcolato.
- `valutazioniCollegate(i)` a ogni salvataggio (prima delle direzioni, `IMP.valutazioniCollegate`): coppie S→R, A→B, A→D = codice dell'altra squadra nella riga subito dopo (`effettiCoppia` in `comune.js`). Tabella `IMP.effettiCollegati` (`effettiTabella()`, righe `SR`/`AB`/`AD`, per valutazione del primo la stringa delle valutazioni consentite del secondo, prima = predefinita, vuota = nessun vincolo). Coppia non consentita (`effettoAmmesso`): modificato il primo → il secondo prende la predefinita; modificato il secondo → il primo prende la prima valutazione (ordine `EFFETTI_VAL` # + ! − / =) la cui cella la contiene. Punto, `$$&` e p/s non si ricalcolano (eventuale incoerenza segnalata da `erroriSequenza`).
- Predefiniti: tabella «Codici composti» di DV4 più le coppie ≥ 7% della casella negli scout delle stagioni (A! → B−, A− → B!, A+ → B/, A+ → D#, A+ → D/), più A# → B+ / B− (tocco a muro e punto per errore della difesa) e A− → D/ (la difesa torna subito nel campo avversario). La tabella dei codici composti del motore (`R.P.composti`, dal .dvw/stagione) resta separata.
- Valutazioni del fondamentale (`fillDep`).
- Punti (`modificaPunto`), time-out (`modificaTimeout`), inserimento punto/time-out (`inserisciEvento`), rotazioni a mano: ricalcolo del set con `togliZAuto` + `ricalcolaSetPunti` (punteggi, z, campi 14-25 e 9-10, `$$&`, p/s solo negli scambi toccati).

## Formazioni, cambi, cartellini
- Correggi formazioni a set iniziato: `correggiFormazioni` / `ricalcolaFormazioni(set, lu, se, mod)` (rifà >LUp, campi 14-25, cambi, z, P; codici invariati; errore = nessuna modifica). ↻/↺ (`pulsantiRuota`, `collegaRuota`).
- Cambi: `applicaCambi()` (anche comando `C6.7 8.9`), doppio cambio, nuovo palleggiatore unico, rientro obbligato (`sostituzioniSet()`); `modificaCambio()`.
- Cartellini/fallo: `CARTELLINI`, `cartellino()`, `rigaCartellino`, `leggiCartellino()`; penalità = punto + battuta agli avversari solo "Adesso"; nel passato solo la riga.
- Squadra della partita: `modificaSquadra(team)` → POST `/api/scout/squadra` (`squadra_partita.py`: rinumerazione in scout, corretto, sync).

## Lati del campo
`lato(l, set, punti)`: cambio a ogni set e a 8 nel quinto; "Inverti lati" salvato in `scout.lati.<path>`. Tasti sx/dx agiscono sulla squadra di quel lato. Campo verticale (`campoVerticale()`, `scout.campoVerticale`): (x, y) → (y, 100 − x).

## Assegnazione 00 (`asg*` in `scout-edit.js`, Ctrl+0)
`R.asg`: numero + Invio assegna e passa al prossimo, proposta dalla zona (`asgProposta`), squadra cambiabile (Tab/prefisso, `asgSquadra`, `RE_ASG`), muro dimenticato `7B` (`asgMuro`, `RE_MURO`, `MURO_DI_FRONTE`; se c'è già un muro lo corregge), spezzone in loop (`asgDurata`, `scout.asgDurata`), Ctrl+Z, Canc. Durante l'assegnazione l'elenco non si ridisegna (`asgRiga`).

## Video
- `−`/`+`, pieno (`scout.videoH2` = 100), ⤢ tre larghezze (`scout.videoLargo`), zoom digitale `zoomabile(el, btn)`, muto (`scout.videoMuto`), salto (`scout.videoSalto2`), Shift+→ 4x, rotellina, Ctrl+←/→ scambio.
- Diretta durante la registrazione (`#live-box`, hls.js locale): `MARGINE_LIVE` = 1,5 pezzi, seek oltre 4 s di scarto, velocità 1,08/0,92; `REC.liveOff` da `live_offset`; `live_id` cambia → `riavviaLive()`; ritardo `scout.liveRitardo`, visione `scout.liveVideo` (spenta di serie), menu ⋯ (`#live-pop`).
- Registrazione dalla pagina: finestra con anteprima (`anteprimaWebcam`, `pannelloTelefono`), avvio/programmazione/`avviaOra()`, `fermaRegistrazione()` (comune.js, finestra di salvataggio). Collega/Cambia/Scollega video (`scollegaVideo()`: toglie solo `Camera0=`).

## Altro
- Tabellino dentro la Rilevazione (`tabellino()`: iframe `/tabellino?incorporato=1&path=`).
- Overlay OBS (`overlayInvia()` a ogni render), Panchina (`panchinaInvia()`).
- Impostazioni ⚙ = `impostazioni.json` (`IMPOSTAZIONI_DEF` in `comune.js`).
- Test: `tests/parse.js`, `arrivo_base.js`, `colpo_muro.js`, `annulla.js`, `orario_codici.js`; `replay.js` (partite rilevate in DV4 rigiocate nel motore: righe identiche) e `riprendi.js` (dopo ogni punto, stato ricostruito dalle righe = stato del motore), sulle partite di `dati/addestramento`, "SALTATO" se mancano.
