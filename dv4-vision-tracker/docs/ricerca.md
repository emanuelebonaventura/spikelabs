# Ricerca: esperimenti misurati (per non rifarli)

Script in `ricerca/`. Esiti in breve.

## Negativi (non riprovare senza dati o segnali nuovi)
- **Arrivo dell'attacco dalla palla** (`arrivo_palla.py`): zona giusta 15-19%, peggio dello storico senza video (24%). Palla bassa e metà lontana non viste.
- **Arrivo dal difensore** (`arrivo_difensore.py`): 18-24% primo colpo, 42-49% prime 3: nessun guadagno.
- **Base dal salto del centrale** (`basi_video.py`, `stacco_attaccante.py`): video da solo 22,6%, con contesto 46,7% contro 50,3% del solo contesto. Persone a 5 campioni/s comprimono la posizione lungo la rete. Servirebbero persone a 25 campioni/s nella finestra alzata-attacco, identità del centrale, palla bassa in HD.
- **Posa** (YOLO11m-pose sulla rete): nessun guadagno sui tempi, tolta.
- **Modelli più grandi** (YOLO26, YOLO11m-pose) per giocatori lontani: nessun guadagno.
- **Anticipo sul tempo scritto** (0,5-1,4 s): sbagliato a vista; anticipo 0.
- **Rete neurale dei tocchi su GPU via WSL2/ROCm**: AUC 0,57-0,72, instabile; strada chiusa.
- **Intervallo a priori più lungo dopo un passaggio non scritto**: peggio.
- **Apprendimento delle combinazioni dalla partita in corso** (`correzione_misura.py`): nessun guadagno; utile solo per basi e battute.

- **Altri LightGBM** (più regolare; 63 foglie e 700 alberi): uguali a quello in uso (≥ 2 s 4,5-4,6%).
- **Rete temporale da sola** al posto di LightGBM: entro 1 s 95,0% contro 95,4%; meno tempi esatti con l'obiettivo a istanti, più errori ≥ 2 s con quello a sequenza (6,4%).
- **Più reti o reti più grandi sui tempi** (24 partite, 6 gruppi; in uso: giusti 85,7%, esatti 65,7%, ≥ 2 s 4,2%): media di 3 reti per tipo, anche con 3 LightGBM, +0,1 punti di giusti (intervallo al 95% da −0,3 a +0,4), ≥ 2 s 4,1%; reti da 192 canali e 6 livelli −0,9 punti. Cambiare seme sposta quanto questi guadagni: con le feature attuali il limite è nei segnali e nei tempi salvati, non nel modello.
- **Quattro partite in più nell'addestramento** (GIR, LET27, VIL26, CBR27): nessun guadagno reale sui tempi.
- **RAVEL-VB-013** (giocatori, palla e tocchi in un solo modello, 9 fotogrammi 640×360, ONNX, licenza MIT, 230 fps in DirectML) aggiunto al motore, 7 partite con video, 1.962 azioni, ogni partita prevista da un modello addestrato sulle altre: ≥ 2 s 2,85 → 2,55-2,70%, giusti 87,5 → 86,6-88,4% secondo il peso; 3-6 azioni in tutto. Da solo, addestrato su 6 partite: giusti 88,2%, esatti 54,9%, ≥ 2 s 3,72%. Non integrato.
- **VNL-STES** (tocchi di pallavolo dai fotogrammi): codice e dati pubblici, pesi non trovati.
- **Claude che guarda i fotogrammi** degli attacchi dubbi (probabilità < 0,95; 20 fotogrammi ogni 0,35 s, 31 attacchi, risposta data prima di vedere il timecode): entro 1 s 28 contro 26 del motore, ≥ 2 s 3 contro 5, esatti 11 contro 15. Pari al motore: nessuna skill.

## Positivi o in uso
- **LightGBM + due reti temporali** (`rete_azioni.py`): giusti 83,2 → 86,0%, esatti 63,6 → 65,6%, ≥ 2 s 4,6 → 4,3%; giusti migliori in 20 partite su 24, peggiori in 3. Le reti rendono la probabilità troppo ottimista: soglie dei livelli più alte.
- **Scelta dei secondi dalla probabilità sommata** (`tempi_probabili`) invece del singolo piazzamento migliore, con intervalli per tipo di azione: stesso modello, 20 partite, giusti 79,7 → 82,2%, entro 1 s 93,8 → 95,0%, ≥ 2 s 6,2 → 5,0%.
- VballNetV4c per la palla: 93% fotogrammi attorno agli attacchi, contro 47% di YOLO generico.
- LightGBM + palla + salti sui tempi: battuta la regola fissa sugli attacchi successivi.
- Rilevatore battute + programmazione dinamica: base di `battute.py`.
- Lati del campo dal colore delle maglie (`lati_colore*.py`): 97-100% in 7 partite su 10 (non in produzione; produzione usa movimento + modello).

## Quanto resta da guadagnare
- **Attacchi e free separati** (24 partite, alberi + reti, partita esclusa dall'addestramento): attacchi 4.944, giusti 88,1%, entro 1 s 97,8%, ≥ 2 s 2,2%; free 168, giusti 25,6%, ≥ 2 s 60,7%. Le free sono il 3% delle azioni e metà degli errori ≥ 2 s. Nelle 7 partite con video: attacchi ≥ 2 s 1,4% (26 su 1.907).
- **Timecode salvati delle free**: nelle 7 partite con video 27 coppie di azioni consecutive, tutte con una free, hanno il secondo uguale o all'indietro (55 free in tutto). Non sono una verità affidabile.
- **Timecode salvati degli attacchi**: in 36 azioni su 56 con errore ≥ 2 s il motore e i soli tocchi di RAVEL indicano lo stesso punto (14 attacchi, 22 free). Guardati i fotogrammi di 6: in 4 è sbagliato il secondo salvato (3 attacchi su 4, 1 free su 2).

## Bozza di scout dal solo video (in uso: `bozza.py`)
Script `bozza_dati.py` → `bozza_punteggi.py` → `bozza_candidate.py` → `bozza_attacchi.py`, `bozza_scout.py`, `bozza_informazioni.py`, `bozza_addestra.py`. Modelli addestrati su 20 partite verificate; ogni partita è giudicata da modelli che non l'hanno vista. Battuta giusta = entro 2,5 s e squadra giusta nello stesso scambio.
- **10 partite nuove, solo risultati dei set** (1.547 scambi): battuta giusta 84,4%, squadra in battuta 92,2%. Nei set sbagliati la sequenza è slittata di una battuta, oppure nello scout manca uno scambio.
- **Attacchi e free, partite mai viste**: trovati 84,5%, squadra giusta 91,5%, falsi 16,7%. Attaccante fra i primi 1/2/3 proposti dalla formazione: circa 45/76/93%.
- **Cambio di campo riconosciuto dal video**: sulle stesse 10 partite battuta giusta 78,6 → 84,4%, squadra degli attacchi 87,1 → 91,5%. Riconosciute le 3 partite già segnate senza cambio e altre 2.
- **Video di MatchShare** (6 partite mai viste, solo risultati dei set): battuta giusta 88%, contro 82% delle altre 29. Attacchi su 3 di queste: trovati 88%, squadra giusta 91%, falsi 19%. Altre 3 partite di MatchShare escluse: tempi dello scout non affidabili.
- **Valore dei dati inseriti** (27 partite, errori a partita): risultati 20,6; inizio di ogni set 17,0; inizio e fine 16,0; inizio, metà, fine 8,8; inizio, 1/3, 2/3, fine 6,1; ogni 5 punti 3,3. La prima battuta della partita da sola non aiuta.
- **Dieci partite in più nell'addestramento** (da 20 a 30): nessun guadagno (battuta giusta 77,9% contro 78,6%; attacchi trovati 82,3% contro 83,9%, misurati prima del riconoscimento del cambio di campo).
- Prototipi precedenti `battute_det.py`, `battute_stage2.py`, `attacchi_k*.py`: superati.

## Attacchi non scritti (`attacchi_mancanti.py`)
Guadagno di `attacco_mancante` su 20 partite di addestramento (5 gruppi, modello senza la partita, 2.427 scambi); attacco vero tolto dallo scambio (solo A, oppure con alzata e tocchi dopo: risultati quasi uguali); ritrovato = guadagno sopra soglia e azione in più entro 2 s dal timecode vero. Soglia 2: intatti segnalati 31,7%, ritrovati 75%; 3: 11,5% / 64%; 4: 4,2% / 46%; 5: 2,3% / 25%. Le regole di `azioni_con_passaggi` mettono già un'azione nascosta nel 14-20% dei casi con l'attacco tolto (7% negli intatti). Sulle partite dell'utente non c'è verità (gli attacchi persi dal vivo sono aggiunti nello scout, non solo nel corretto); su AQ26 – VIL26 4,7% degli scambi sopra 4, come la simulazione.

## Strumenti di verifica
`eval_azioni.py` (`PER_SET=1`, `ADATTA=1`), `bench_modello.py`, `eval_generalizza.py` / `eval_aq26_jon.py` (attenzione: non fanno tutti i passi di `sincronizza`), `confronto_tempi.py`, `sicurezza_check.py`, `curva.py`, `lag.py` (deriva orologio video), `battute_riallinea_eval.py`, `eval_pr.py`.
