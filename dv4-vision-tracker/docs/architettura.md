# Motore: architettura, dati, ambiente

Pipeline Python che, dato un `.dvw` scoutizzato e il suo video, trova nel video l'istante di attacchi, free ball e (se servono) battute e scrive un `- sync.dvw`. L'interfaccia è in SpikeLabs (`../dv4-studio`, pagine `/motore`, `/calibrazione`, finestra Analisi video); qui solo codice e dati.

## Moduli
| file | ruolo |
|---|---|
| `percorsi.py` | radice, `LOCALE`, `python_exe()`, `trova_video`, `trova_calibrazione`, `calibrazione_di`, `risolvi(info)`, `relativo`, `accessorio`, `bak`, `sync_di`, `base_scout`, `nome_partita` (condiviso con SpikeLabs) |
| `dvw.py` | `Match`: sezioni, squadre, video, righe, scambi; `set_video_time()` + `save()` riscrivono solo il timecode (byte identico); `anomalies()`; `python dvw.py file.dvw` = riepilogo |
| `verita.py` | `partite()`, `carica`, `battute_vere`, `alzate_vere`, `caso_a`, `valuta(trovati, veri, tolleranza)` |
| `court_calibration.py` | geometria della calibrazione (`solve`, `Distortion`, `load_calibration`) |
| `1_calibrate_court.py` | calibratore Tk a riga di comando (l'interfaccia normale è `/calibrazione` di SpikeLabs) |
| `analizza_video.py` | analisi in un solo passaggio (`run(name, passi, …)`) |
| `persone.py`, `palla.py`, `segnali.py`, `tracking.py`, `traiettoria.py`, `posa.py` | estrattori (vedi analisi-video.md) |
| `dispositivo.py` | `providers()`: DirectML o CPU per le sessioni ONNX di persone, palla e posa, scelto misurando |
| `azioni.py` | `Partita`, feature, `build`, `tempi_probabili`, `place`, `correggi_lati`, `stima_anticipo_battuta`, `azioni_con_passaggi` |
| `rete_azioni.py` | reti temporali dei tempi degli attacchi, sommate a LightGBM; uso in numpy, addestramento con torch |
| `battute.py` | rilevatore e riallineamento delle battute |
| `palla_alta.py` | palla alta o veloce di ogni attacco, per la combinazione proposta dal Post-scout |
| `sincronizza.py` | addestramento e sincronizzazione (`addestra`, `sincronizza`) |
| `pannello.py` | stato dei passi (`step_status`), lancio staccato (`launch`, `launch_unificato`), `STEPS`, `VENV_PY` |
| `tocchi.py` | dataset `dati/tocchi.csv`, una riga per tocco |
| `ricerca/` | script di misura (non usati in produzione) |

## Dati
- `dati/partite.json`: una voce per partita (chiave libera o `sl_<file>_<hash>` creata da SpikeLabs). Campi: `titolo`, `dvw`, `dvw_verita` (es. `- corretto`), `dvw_non_sync`, `video`, `calibrazione`, `cambio_campo` (`null` regolamentare: ogni set + 8° punto del 5°; `false` nessuno), `battute` (`null` automatico, `false` da scout, `true` ricerca nel video), `addestramento`, `alzate_vere` (set con tempi veri), `squadre_verita` (`"*"`, `"a"`, `"*a"`), `scambi_verita` ([[set, n]…]), `nota_addestramento`. Percorsi relativi a `dati/` (`percorsi.relativo`); risolti con `percorsi.risolvi`. Modifiche con `.bak`.
- `dati/addestramento/<chiave>/`: scout, `- corretto`, `- sync`, registri delle partite di addestramento; `originale/` = scout non sincronizzato.
- `dati/calibrazioni/<video>.calibration.json`.
- `dati/persone_<p>.npz`, `palla_<p>.npz`, `segnali_<p>.npz`, `tracce_<p>.npz`, `posa_<p>.npz` (posa non usata).
- `dati/log/<passo>_<partita>.txt/.err` (letti da `pannello.step_status`; avanzamento `N/M min (S s`). Un passo è "in corso" se il log non ha `scritto`, ha meno di 10 min e, oltre i 30 s, c'è ancora un processo Python con `analizza_video.py` (o lo script del passo) e il nome della partita fra gli argomenti (`_processo_vivo`, psutil, elenco tenuto 2 s): un'analisi fermata torna subito "da fare".
- `modelli/azioni_lgbm.txt` + `azioni_info.json` (modello attacchi), `azioni_reti.npz` (reti temporali degli attacchi), `battute_lgbm.txt` (rilevatore battute), `palla_alta_lgbm.txt` (palla alta o veloce), versioni precedenti `*.AAAA-MM-GG.*` (copiate prima di ogni riaddestramento), `yolo11s_1280.onnx`; palla da `esterni/fast-volleyball-tracking-inference` (VballNetV4c, MIT).
- Uscita della sincronizzazione: `.spikelabs/<nome> - sync.dvw` accanto allo scout (`sincronizza.output_path`, via `percorsi.sync_di`) + `.stime.json` (per riga A/F/S: `n`, `codice`, stima, scritto, `entro1`, livello) + `.mancanti.json` + `.palla.json`.

## Convenzioni dei tempi nei .dvw
- Timecode = campo indice 12, interi; set indice 8. Orologio indice 7.
- A attacco = istante in cui chi alza ha la palla in mano (non il colpo). F free ball = istante della free ball. S battuta = poco prima/sul servizio (anticipo variabile per partita).
- Derivati: R = S, B/D = A, E = A − 1 s (DV4) → si cercano nel video solo A/F (e S se lo scout non è allineato).
- Chi vince il punto = chi batte nello scambio dopo (100%).
- Nei .dvw dell'utente le difese della stagione scorsa sono quasi assenti.

## Ambiente
- Python 3.14, venv `%LOCALAPPDATA%\SpikeLabs\venv` (o `dv4-vision-tracker/.venv`), scelto da `percorsi.python_exe()`. Pacchetti: numpy, opencv, onnxruntime-directml, lightgbm, scipy, scikit-learn, imageio-ffmpeg, pypdf, psutil. ultralytics/torch CPU solo per esportare modelli YOLO in ONNX.
- Dispositivo dei modelli (`dispositivo.providers()`): alla prima analisi su un PC si misura il modello delle persone (1280×736) con DirectML e con CPU e si usa il più veloce; esito in `%LOCALAPPDATA%\SpikeLabs\dispositivo_onnx.json` con le schede video presenti (Win32_VideoController) e la versione di onnxruntime: se cambiano, si rimisura. `SPIKELABS_ONNX=cpu|dml` forza la scelta. Con la sola grafica integrata del Ryzen 9800X3D: DirectML ~360-700 ms/fotogramma, CPU ~66 ms (palla 119 contro 10 ms) → CPU.
- GPU AMD RX 7900 XTX: solo **DirectML** via onnxruntime-directml (`DmlExecutionProvider`); niente torch-directml su 3.14. Trappola: l'export di ultralytics installa `onnxruntime` CPU che copre quello DirectML → disinstallare entrambi e reinstallare solo `onnxruntime-directml`.
- Processi lanciati staccati con `CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW` (con `DETACHED_PROCESS` il lanciatore del venv apre una finestra cmd).
- WSL2 / ROCm per addestrare reti: strada scartata (bloccava il PC, rete dei tocchi non imparava).

## Regole tecniche
- Tempo di un fotogramma = `CAP_PROP_POS_MSEC`, mai `i/fps` (AVI con fotogrammi mancanti scivolano di secondi). Fotogrammi rovinati: saltati (persone/segnali) o ripetuti (palla), fino a 300 di fila.
- Indicizzare la palla con i timestamp reali (`np.searchsorted(self.bt, …)`), mai con un fps fisso; `traiettoria.py` usa l'fps reale.
- L'omografia vale solo per punti a terra: piedi (bordo basso del riquadro) o punto di contatto della palla; usare `load_calibration(path).to_court(pts)` / `to_image`, mai `homography_matrix` sui pixel grezzi.
- Ogni misura di modello deve rifare i passi di `sincronizza.sincronizza` (`stima_anticipo_battuta`, `correggi_lati`, controllo battute), altrimenti i numeri sono falsi.
- Valutazione: una partita lasciata fuori alla volta (LOMO). Metrica principale: "giusto" = stesso secondo o 1 s prima del vero; poi entro 1 s, ≥ 2 s. Un timecode in ritardo è peggio di uno in anticipo (si perde l'alzata).
- Verificare i criteri anche sugli spezzoni video, non solo sui numeri.
