# Calibrazione e analisi video

## Calibrazione (`court_calibration.py`)
- Per **linee**, non per angoli: 2+ punti su ogni linea visibile — fondo lontano (y=0), 3 m lontana (600), centrale (900), 3 m vicina (1200), fondo vicino (1800), laterale sx (x=0), dx (x=900); lontano/vicino/sx/dx relativi alla telecamera. Minimo: 2 laterali + 2 trasversali.
- Linee interpolate (minimi quadrati totali) → incroci → `cv2.findHomography` → Levenberg-Marquardt in numpy sulla distanza punti-linee. Con una linea da 3+ punti stima anche la distorsione radiale k1: `p_u = c + (p − c)(1 + k1 (|p − c|/R)²)`, c centro, R mezza diagonale.
- Controlli: residuo per linea (⚠ > 2,5 px), campo specchiato, campo oltre l'orizzonte.
- File `<video>.calibration.json` version 3: `distortion` (k1, centro, R), `homography_matrix` (pixel corretti → cm), `homography_court_to_image`, `court_corners_px`, `rms_error_px`, `cm_per_px`, `lines` (punti, ricaricati per ritoccare), `frame_time_s`, `image_size`, `creato_da`.
- Risoluzione: metà lontana ~16 cm/px contro ~1 cm/px vicino. k1 basta per telefoni/telecamere normali, non per fisheye forti.
- Interfacce: `/calibrazione` di SpikeLabs (`dv4-studio/calibra_web.py`), oppure `1_calibrate_court.py`.

## Analisi in un passaggio (`analizza_video.py`, `pannello.launch_unificato`)
- Un thread decodifica il video una volta (decodifica hardware `CAP_VIDEO_ACCELERATION_ANY`, ripiego CPU; OpenCV per Linux decodifica sempre sulla CPU, `decode=` nel log dice quale è in uso) e affida a `PREPARATORI` (2) thread la preparazione dei fotogrammi: `BallModel.prep`, `persone.letterbox`, `_grigio`. Con più di 2 la velocità non cambia.
- Il thread principale riprende le preparazioni nell'ordine del video (coda da 24, che limita anche la memoria) e alimenta VballNetV4c a 30 fps, YOLO11s a 5 fps (`persone.detect(…, pronta=)`) e i segnali a 5 fps. Con Vulkan (`dispositivo.insieme()`) giocatori e palla hanno un thread ciascuno (`_Lavoratore`, risultati in ordine); con gli altri dispositivi i modelli li usa solo il thread principale, perché due thread insieme su DirectML si bloccano.
- Scrive gli stessi `.npz` e log dei passi separati. Un errore di lettura o di preparazione ferma l'analisi, e così `NERI_MAX` (18.000, 5 minuti a 60 fps) fotogrammi uniformi dall'inizio: la decodifica dà immagini nere. Succede con opencv-python 5.0.0 su Linux e i video interlacciati (1080i), senza errori: su Linux serve la 5.1.0.
- Velocità (Radeon RX 9070 XT, tratti da 100 s, Windows con DirectML): 1080p a 60 fps ~455 fotogrammi/s, 1080p a 30 fps ~240; solo CPU (Ryzen 7 9800X3D) ~110 a 60 fps. Linux con Vulkan, tratti da 60 s e PC occupato da una compilazione: ~365 a 60 fps, ~290 a 30 fps; il limite è la decodifica sulla CPU; partita intera 1080p a 30 fps (140 min) in 11 min, ~375 fotogrammi/s.
- Stessa partita analizzata su Windows (DirectML) e su Linux (Vulkan), stesso modello dei tempi: 223 attacchi su 231 allo stesso secondo, gli altri a 1 s; giusti 93,5% e 92,6%, nessuno a 2 s o più.

## Passi separati (ancora disponibili)
- **Persone** (`persone.py`): YOLO11s ONNX 1280×736, persona conf > 0,25, 5 campioni/s. `persone_<p>.npz`: `t`, `n`, riquadri x1 y1 x2 y2 conf (pixel originali); anche candidati palla COCO (`n_ball`, `balls`). Piedi = bordo basso → cm con la calibrazione (battitore vicino fuori quadro ≈ y 1836 cm).
- **Palla** (`palla.py`, `BallModel`): VballNetV4c (9 fotogrammi in grigio, 288×512, decodifica heatmap/grid), passo `round(fps/30)` con `cap.grab()` sui fotogrammi saltati. Avanzamento `i % int(fps*600)`.
- **Segnali** (`segnali.py`): 5 campioni/s, immagine 640 px, frazione di pixel cambiati (soglia 18) in 5 zone: `tutto`, `campo_vicino`, `campo_lontano`, `battuta_vicina`, `battuta_lontana` (zone dalla calibrazione, alzate di 2 m; battuta vicina profonda 2,3 m; zone dietro la telecamera scartate).
- **Tracce** (`tracking.py`): tracker ungherese su piedi in cm + IoU (`MAX_DIST_CM` 180, `MAX_MISS` 5), salto = piedi sopra la mediana del giocatore in ±1,2 s (`JUMP_WIN`). `tracce_<p>.npz`.
- **Traiettoria** (`traiettoria.py`): `load(name)` palla pulita (`MAX_JUMP`, `FILL_GAP`, `_fill`, `_smooth`), velocità, cambio di direzione, fps reale.
- **Posa** (`posa.py`, YOLO11m-pose sulla fascia di rete): non usata (`STEPS_NEEDED = persone, palla, segnali`; `POSA=0`).

## Limiti misurati
- Palla vista nel 16-42% dei fotogrammi della partita (quasi solo durante gli scambi, spesso alta o fuori quadro); metà lontana in video a bassa risoluzione quasi invisibile.
- Giocatori lontani persi per coperture, non per dimensione (YOLO26 e YOLO11m-pose non migliorano la metà lontana).
- Persone ferme dietro i fondi (mister, riserve) contate come giocatori: non filtrate.
