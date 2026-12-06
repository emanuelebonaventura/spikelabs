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

## Positivi o in uso
- VballNetV4c per la palla: 93% fotogrammi attorno agli attacchi, contro 47% di YOLO generico.
- LightGBM + palla + salti sui tempi: battuta la regola fissa sugli attacchi successivi.
- Rilevatore battute + programmazione dinamica: base di `battute.py`.
- Lati del campo dal colore delle maglie (`lati_colore*.py`): 97-100% in 7 partite su 10 (non in produzione; produzione usa movimento + modello).

## Fase B (scout dal solo video, prototipi non uniti)
- Battute (`battute_det.py`, `battute_stage2.py`): trovate 86,8%, false 7,4%.
- Attacchi con numero sconosciuto (`attacchi_k*.py`): trovati 87,7%, squadra giusta 94,8%, falsi 15,4%.
- Da fare: scheletro di scout (scambi, battute, attacchi con squadra) da completare in SpikeLabs.

## Attacchi non scritti (`attacchi_mancanti.py`)
Guadagno di `attacco_mancante` su 20 partite di addestramento (5 gruppi, modello senza la partita, 2.427 scambi); attacco vero tolto dallo scambio (solo A, oppure con alzata e tocchi dopo: risultati quasi uguali); ritrovato = guadagno sopra soglia e azione in più entro 2 s dal timecode vero. Soglia 2: intatti segnalati 31,7%, ritrovati 75%; 3: 11,5% / 64%; 4: 4,2% / 46%; 5: 2,3% / 25%. Le regole di `azioni_con_passaggi` mettono già un'azione nascosta nel 14-20% dei casi con l'attacco tolto (7% negli intatti). Sulle partite dell'utente non c'è verità (gli attacchi persi dal vivo sono aggiunti nello scout, non solo nel corretto); su AQ26 – VIL26 4,7% degli scambi sopra 4, come la simulazione.

## Strumenti di verifica
`eval_azioni.py` (`PER_SET=1`, `ADATTA=1`), `bench_modello.py`, `eval_generalizza.py` / `eval_aq26_jon.py` (attenzione: non fanno tutti i passi di `sincronizza`), `confronto_tempi.py`, `sicurezza_check.py`, `curva.py`, `lag.py` (deriva orologio video), `battute_riallinea_eval.py`, `eval_pr.py`.
