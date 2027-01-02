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
| `dispositivo.py` | `sessione(path)`: persone, palla e posa sul dispositivo più veloce di questo PC (Vulkan, DirectML, WebGPU o CPU), scelto misurando |
| `sistema.py` | tutto ciò che cambia fra Windows e Linux (anche per SpikeLabs) |
| `esporta_ncnn.py` | modelli ONNX → ncnn |
| `azioni.py` | `Partita`, feature, `build`, `tempi_probabili`, `place`, `correggi_lati`, `stima_anticipo_battuta`, `azioni_con_passaggi` |
| `rete_azioni.py` | reti temporali dei tempi degli attacchi, sommate a LightGBM; uso in numpy, addestramento con torch |
| `battute.py` | rilevatore e riallineamento delle battute |
| `palla_alta.py` | palla alta o veloce di ogni attacco, per la combinazione proposta dal Post-scout |
| `bozza.py` | bozza di scout dal solo video: battute, punteggio, attacchi con la squadra (vedi bozza.md) |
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
- `modelli/azioni_lgbm.txt` + `azioni_info.json` (modello attacchi), `azioni_reti.npz` (reti temporali degli attacchi), `battute_lgbm.txt` (rilevatore battute), `palla_alta_lgbm.txt` (palla alta o veloce), versioni precedenti `*.AAAA-MM-GG.*` (copiate prima di ogni riaddestramento), `yolo11s_1280.onnx`, versioni Vulkan `*.ncnn.param/.bin`; palla da `esterni/fast-volleyball-tracking-inference` (VballNetV4c, MIT).
- Uscita della sincronizzazione: `.spikelabs/<nome> - sync.dvw` accanto allo scout (`sincronizza.output_path`, via `percorsi.sync_di`) + `.stime.json` (per riga A/F/S: `n`, `codice`, stima, scritto, `entro1`, livello) + `.mancanti.json` + `.palla.json`.

## Convenzioni dei tempi nei .dvw
- Timecode = campo indice 12, interi; set indice 8. Orologio indice 7.
- A attacco = istante in cui chi alza ha la palla in mano (non il colpo). F free ball = istante della free ball. S battuta = poco prima/sul servizio (anticipo variabile per partita).
- Derivati: R = S, B/D = A, E = A − 1 s (DV4) → si cercano nel video solo A/F (e S se lo scout non è allineato).
- Chi vince il punto = chi batte nello scambio dopo (100%).
- Nei .dvw dell'utente le difese della stagione scorsa sono quasi assenti.

## Ambiente
- Windows e Linux. Python 3.14, venv `%LOCALAPPDATA%\SpikeLabs\venv` o `~/.local/share/SpikeLabs/venv` (oppure `dv4-vision-tracker/.venv`), scelto da `percorsi.python_exe()`. Pacchetti in `strumenti/requirements.txt`: numpy, opencv, onnxruntime-directml (Windows) o onnxruntime-webgpu e ncnn (Linux), lightgbm, scipy, scikit-learn, imageio-ffmpeg, pypdf, psutil. ultralytics/torch/pnnx solo per esportare i modelli o addestrare le reti.
- Differenze fra i due sistemi solo in `sistema.py`: `cartella_locale()`, `python_di(venv)`, `basso(cmd)` e `staccato()` (priorità bassa, processo staccato), `apri`, `nel_cestino`, `schede_video()`, `indirizzi_ipv4()` (su Linux dalle schede di rete: il nome del PC punta a 127.0.1.1), `browser()`, `nativo(path, radice)` (un percorso `C:\…` di `partite.json` o di un .dvw portato su questo PC confrontando le cartelle che contengono la radice). Codice nuovo: flag dei processi (`NASCOSTO`, `SOTTOFONDO`), aperture di file e cartella dei dati si prendono da lì.
- Dispositivo dei modelli (`dispositivo.py`): candidati `vulkan` (ncnn, qualunque scheda video recente; pacchetto e modelli distribuiti solo su Linux, su Windows non provato), `dml` (onnxruntime, Windows), `webgpu` (onnxruntime, Linux), `cpu`. Alla prima analisi su un PC `scegli()` misura il modello delle persone su ognuno e usa il più veloce fra quelli con confidenze entro `SCARTO_MAX` (0,03) dalla CPU. Esito in `LOCALE/dispositivo_onnx.json` con schede video e versioni di onnxruntime e ncnn: se cambiano si rimisura. `SPIKELABS_ONNX=vulkan|dml|webgpu|cpu` forza la scelta. I moduli aprono i modelli solo con `dispositivo.sessione(path_onnx)`; senza versione ncnn o se non si apre, ripiega sul candidato seguente.
- Modelli ncnn: `esporta_ncnn.py` converte gli ONNX in `modelli/yolo11s_1280.ncnn.*` (uscita a 6 righe: riquadro, persona, palla) e `vballnet_v4c.ncnn.*`; ambiente a parte con `onnx` e `pnnx`. Il blocco di attenzione di YOLO diventa uno strato `SDPA`, perché ncnn esegue `MatMul` sulla CPU. Pesi in mezza precisione ma `use_fp16_arithmetic = False`: con i conti in fp16 si perde l'1-3% dei giocatori. `num_threads = 1`.
- Uguaglianza con la CPU (48 fotogrammi, 2 palestre): 1.197 giocatori su 1.197 con riquadro sovrapposto oltre il 90%; palla discorde in 1 fotogramma su 594.
- Tempo per fotogramma, Radeon RX 9070 XT su Linux (giocatori / palla): CPU 76 / 24 ms, WebGPU 28 / 12 ms, Vulkan 6 / 4-6 ms.
- Con la sola grafica integrata del Ryzen 9800X3D DirectML è più lento della CPU (~360-700 contro ~66 ms): la misura la scarta.
- DirectML: l'export di ultralytics installa `onnxruntime` CPU che lo copre → disinstallare entrambi e reinstallare solo `onnxruntime-directml`.
- Processi lanciati staccati su Windows con `CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW` (con `DETACHED_PROCESS` il lanciatore del venv apre una finestra cmd); su Linux con `nice` e sessione propria.
- Addestrare con PyTorch ROCm su Linux funziona (RX 9070 XT): `Conv1d` ricompila a ogni lunghezza di sequenza, va riscritta come prodotto di matrici (da ~15 a ~2 s a giro). Sotto WSL2 bloccava il PC.

## Regole tecniche
- Tempo di un fotogramma = `CAP_PROP_POS_MSEC`, mai `i/fps` (AVI con fotogrammi mancanti scivolano di secondi). Fotogrammi rovinati: saltati (persone/segnali) o ripetuti (palla), fino a 300 di fila.
- Indicizzare la palla con i timestamp reali (`np.searchsorted(self.bt, …)`), mai con un fps fisso; `traiettoria.py` usa l'fps reale.
- L'omografia vale solo per punti a terra: piedi (bordo basso del riquadro) o punto di contatto della palla; usare `load_calibration(path).to_court(pts)` / `to_image`, mai `homography_matrix` sui pixel grezzi.
- Ogni misura di modello deve rifare i passi di `sincronizza.sincronizza` (`stima_anticipo_battuta`, `correggi_lati`, controllo battute), altrimenti i numeri sono falsi.
- Valutazione: una partita lasciata fuori alla volta (LOMO). Metrica principale: "giusto" = stesso secondo o 1 s prima del vero; poi entro 1 s, ≥ 2 s. Un timecode in ritardo è peggio di uno in anticipo (si perde l'alzata).
- Verificare i criteri anche sugli spezzoni video, non solo sui numeri.
