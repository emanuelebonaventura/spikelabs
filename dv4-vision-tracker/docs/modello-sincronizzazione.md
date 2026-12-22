# Modello degli attacchi e sincronizzazione

## `azioni.py`
- `Partita`: carica scout, npz e calibrazione di una partita; griglia temporale `STEP` 0,2 s; lati del campo per set (`near_team`, `_near_team_per_set`, `side_key` = set, o set + 0,5 dopo l'8° punto del 5° con `_after8`; con `cambio_campo` False un solo voto `_side_score`; set 1-4 alternanza obbligata); `first_mu` (attesa S → primo attacco).
- **Feature per istante e squadra** (347): griglia di occupazione dei piedi in cm (`XE`, `YE`) a `OFFS` −0,8…+0,8 s, sempre orientata con la squadra che attacca nella metà vicina; movimento (tutti e 5 i canali di `segnali`, ribaltati col lato); palla da −1 a +3 s (`BALL_OFFS`: cambio di direzione, vista, velocità verticale; `BALL_POS_OFFS`: posizione 2D `bx`, `by` rispetto alla rete, `vx`, rimbalzo `up`, `own_near`); salti (`JUMP_OFFS`); posa (`POSE_OFFS`, spenta). `_per_side`. Calcolo vettoriale (`features_batch`).
- **Etichetta**: positivo = istante in [T, T+1) con T = tempo dell'attacco; ±1,5 s attorno esclusi.
- `build(p, only_sets, squadre, scambi)`: esempi solo dei set in `alzate_vere`, delle squadre in `squadre_verita`, degli scambi in `scambi_verita`.
- `train_gbm` (LightGBM), `train_lr` (riferimento).
- `griglia(p, ra)`: istanti dello scambio, sequenza delle azioni, attesa fra un'azione e la seguente (`INTERVALLI` per squadra, fondamentale e valutazione; altrimenti 4 ± 1,6 s; minimo 1 s, `STESSA_MIN` 2 s fra attacchi della stessa squadra) e della prima (`gap_logp`: S + `first_mu` ± 0,8 s).
- `tempi_probabili(p, ra, model, reti)` → `[(secondo, probabilità che il tempo vero sia entro 1 s)]`: punteggio per istante = `PESO_ALBERI`·LightGBM + `PESO_RETI`·reti (`reti` None = solo LightGBM); somma in avanti e all'indietro su tutti i modi di piazzare le K azioni A/F in ordine → probabilità di ogni secondo per ogni azione; poi si scelgono i secondi, in ordine stretto, che valgono di più (secondo esatto 1, un secondo prima `VALE_PRIMA` 0,5, dopo 0).
- `place(p, ra, model, reti)`: gli stessi secondi + 0,5.
- `azioni_con_passaggi(ra)`: azione nascosta (`Passaggio`) per (1) ogni passaggio della palla nell'altro campo senza A/F scritto, (2) due attacchi della stessa squadra senza tocchi avversari scritti (primo non `!`); `tempi_probabili` le piazza ma non le restituisce.
- `attacco_mancante(p, ra, model)` → (guadagno, istante, squadra): differenza fra il miglior piazzamento (`_punteggio`: solo LightGBM, intervalli 4 ± 1,6 s) con un'azione libera in più (ogni posizione, tutte e due le squadre) e quello con le sole azioni scritte. `SOGLIA_MANCANTE` 2 = da qui si salva.
- `correggi_lati(p, model, quota=0.6, scarto=0.15)`: per gruppi di set che cambiano lato insieme inverte i lati se ≥ 60% delle azioni e +0,15 di probabilità media lo preferiscono (finestra −1,2…+0,8 s sui tempi dello scout).
- `stima_anticipo_battuta(p, model, sets)`: dal profilo medio del movimento attorno alle S (minimo entro S+3 poi massima salita = colpo) → `first_mu = 3 + 0,85·clip(ripartenza − 0,3, 0, 4)`.
- `OROLOGIO`: tetto sull'ultima azione dall'orologio (campo 7) se lo scout è dal vivo; di fatto non scatta.

## `rete_azioni.py`
- Due reti temporali (convoluzioni con dilatazione 1-16, 96 canali, circa ±6 s di contesto) che leggono tutto lo scambio in sequenza, con le stesse feature di LightGBM più il tempo dalla battuta. Stessa forma, due obiettivi: `istanti` (ogni istante è o non è un'azione) e `sequenza` (verosimiglianza dei tempi veri fra tutti i piazzamenti possibili).
- Uso in numpy da `modelli/azioni_reti.npz` (`carica(n_feature)` → funzione, None se il file manca o le feature non corrispondono: si torna a solo LightGBM). Nessun pacchetto in più nell'app.
- `--addestra` solo sul PC di sviluppo (torch, `.venv` di `dv4-vision-tracker`); copia datata del file precedente. Il riaddestramento da SpikeLabs rifà LightGBM e lascia le reti come sono. Esempi (`partite_vere`): partite di addestramento più quelle con il Post-scout chiuso, solo scambi con ogni attacco confermato.
- `--misura`: 6 gruppi di partite, ognuno previsto da LightGBM e reti che non l'hanno visto, con `tempi_probabili` e i livelli di produzione.

## `battute.py`
- Rilevatore LightGBM "colpo di battuta" per istante, separato per metà vicina/lontana, stesse feature; esempi solo da battute con R nello stesso secondo (`esempi`, `buona`); `addestra`, `carica_modello` (`modelli/battute_lgbm.txt`), `punteggi`.
- `quota_non_allineate(m)`: % R a > 1 s dalla S (`QUOTA_NON_ALLINEATE` 0,2).
- `riallinea(p, model)`: programmazione dinamica su candidati (`candidati`, massimi ogni 2 s) × lato; una battuta per scambio in ordine; minimo rigido 10 + 3·n attacchi, attesa 24 + 6·n (`_attese`, `SD_CORTO`), fra set ≥ `PAUSA_SET` 15 s; tempo scritto con attrazione debole (`SIGMA_SCRITTO`). `livello(score)`: alta ≥ 2,5, media ≥ 1.
- `controlla(p, model, lead)`: per ogni battuta finestra ±`CONTROLLO_W` 45 s; "torna" se il punteggio nel punto scritto ≥ `TORNA_MIN`; sposta se uno spostamento comune a 5 battute dello stesso set (`CONTROLLO_NV`) alza la media di `CONTROLLO_MARG` e la battuta lì vale ≥ `CONTROLLO_HI` (minimo `CONTROLLO_MIND` 3 s). Restituisce quota e battute da spostare.

## `palla_alta.py`
- Classificatore LightGBM alta (V5 V6 V8 VP) / veloce (X5 X6 X8 XP) con le feature di `features_batch` nell'istante dell'attacco (secondo + 0,5). `init_score` = logit dal contesto (zona, ruolo, fase, ricezione: `LIVELLI`, gli stessi di `propComb`), contato sulle altre partite: il punteggio in uscita è quanto il video sposta il contesto (> 0 = alta).
- Esempi: tutte le partite pronte, anche fuori dall'addestramento dei tempi; combinazioni confermate (`c` nel registro) o scritte nello scout senza `- corretto`.
- `addestra()` (`--addestra`, chiamato anche da `sincronizza.addestra`), `misura()` (`--misura`, ogni partita con il modello delle altre), `scrivi(p, name)` → `<sync>.palla.json` `{creato, righe: {riga del sync: [punteggio, codice]}}`, dopo ogni sincronizzazione e con `--mancanti`.
- Riferimento (30 partite, 4.752 attacchi): contesto 73,7%, con il video 83,9%. Sulle combinazioni proposte in 9 partite di colleghi (1.259 attacchi): prima scelta giusta 66,4% → 71,2%; proposte sopra il 90% di fiducia: 27% dei casi (90,0% giuste) → 30% (91,6%).

## `sincronizza.py`
- `training_matches`, `ready(name)` (passi `STEPS_NEEDED` fatti, calibrazione, .dvw), `partita_verita(n, model)` (tempi veri da `dvw_verita`; applica `correggi_lati` col modello attuale), `modello_attuale`.
- `addestra()` (`--addestra`): tutte le partite pronte con `addestramento`, modello attacchi + rilevatore battute; passo bootstrap se cambia il numero di feature; copia il modello precedente fra le versioni (lato SpikeLabs `modello_copia_attuale`). Il riaddestramento non usa i video, solo npz + scout + calibrazioni. Riaddestra sempre da capo.
- `sincronizza(name)` (`sincronizza.py <partita>`), ordine:
  1. `Partita`, `stima_anticipo_battuta`;
  2. `riallinea_battute(p, info, forza)` secondo `battute` (False = mai; True = sempre; None = se quota > 20%): S e R = `floor(colpo)`, lati rifatti dalle battute, orologio ignorato, `correggi_lati` saltato;
  3. altrimenti `correggi_lati`, poi `controlla_battute` (Automatico): quota < `QUOTA_TORNANO_MIN` 0,35 → ricerca completa; altrimenti sposta solo le battute sicure, registrate nel `.stime.json`;
  4. `tempi_probabili` sugli scambi, con le reti; tempo scritto = secondo scelto (`ANTICIPO_*` 0);
  5. `allinea_altre_righe`: E = A − 1, B/D = A, $$& e tocchi senza attacco = ultimo codice; punto, rotazione, cambi, time-out = ultimo + 3 s mai oltre la S seguente;
  6. `correzioni_utente(name)`: mantiene i tempi del sync già decisi a mano, abbinati per `n` + `codice` nel `.stime.json` (vecchi registri per numero di riga);
  7. scrittura `- sync.dvw` + `.stime.json`; lo scout non si tocca;
  8. `cerca_mancanti(p, model, rs)` → `<sync>.mancanti.json` (`mancanti_path`): `{creato, soglia, scambi: [{set, pt (punteggio prima), t, team, gain, naf (A/F scritti)}]}`. `--mancanti` = solo i passi 1-3 e questo (sync invariato);
  9. `palla_alta.scrivi` → `<sync>.palla.json` (anche con `--mancanti`, se il sync c'è).
- `sicurezza(entro1, reti)`: livello (bassa/media/alta) dalla probabilità di `tempi_probabili`: `SOGLIA_DUBBIO_RETI` 0,95 / `SOGLIA_SICURO_RETI` 0,99 con le reti, `SOGLIA_DUBBIO` 0,85 / `SOGLIA_SICURO` 0,97 con il solo LightGBM. Le soglie vanno rimisurate (`rete_azioni.py --misura`) quando si riaddestrano le reti o cambiano i pesi. Con alta ~99% entro 1 s: il Post-scout la applica in automatico.
- `model_info()`, `output_path(name)`.

## Prestazioni di riferimento (`rete_azioni.py --misura`: 24 partite, 5.112 azioni, 6 gruppi mai visti dal modello che li prevede)
| | giusto (0/−1 s) | esatto | entro 1 s | ≥ 2 s |
|---|---|---|---|---|
| LightGBM + reti | 86,0% | 65,6% | 95,7% | 4,3% |
| — dopo il primo attacco | 80,5% | 64,1% | 93,2% | 6,8% |
| — livello alta (81,9% delle azioni) | 89,7% | 70,3% | 98,8% | 1,2% |
| — livello media (10,3%) | 77,2% | 51,4% | 89,9% | 10,1% |
| — livello bassa (7,8%) | 58,6% | 36,1% | 71,4% | 28,6% |
| solo LightGBM | 83,2% | 63,6% | 95,4% | 4,6% |

`ricerca/bench_modello.py` misura il solo LightGBM (LOMO). Primo attacco quasi risolto (anche la regola fissa S+3 dà 96% entro 1 s); difficoltà sugli attacchi successivi, video sfocati/lontani, PR e free ball (`ricerca/eval_pr.py`: PR entro 1 s ~61%, free ball ~37%). Battute ritrovate da zero: ~84% entro 2 s. Curva di apprendimento piatta dopo poche partite: conta la varietà di palestre.

## Limiti noti
- Il motore parte dalle S e dagli A/F scritti: attacchi mancanti nello scout spostano gli altri.
- Un tratto di battute con errore crescente non viene spostato dal controllo.
- Gli esempi negativi includono istanti vicini a passaggi non scritti (da valutare se escluderli in `build`).
