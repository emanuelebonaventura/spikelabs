# SpikeLabs (`dv4-studio`)

App di scout pallavolo compatibile con i `.dvw` di DataVolley 4: partite per stagione, rilevazione dal vivo o da video, Post-scout, analisi, montaggi, tabellino, cattura video (webcam/telefono), Panchina pubblica. Il motore di analisi video sta in `../dv4-vision-tracker` (doc propria).

## Regole di lavoro
- Leggere il doc della sezione prima di toccarla (indice sotto); non caricare gli altri.
- Dopo una modifica aggiornare **nello stesso turno** il doc della sezione: solo come funziona ora (file, funzioni, dati, API, vincoli). Niente cronologia, date o citazioni.
- Misurare, non stimare a occhio; verificare sugli spezzoni video quando si parla di tempi.
- Provare ogni modifica nel browser integrato (configurazioni in `Aquila/.claude/launch.json`: `dv4-studio` 8766, `dv4-studio-a1..a3` 8771-8773) su **copie** delle partite, poi cancellarle. Il server dell'utente è sulla 8765: dopo modifiche ai `.py` va riavviato (HTML/JS/CSS: F5).
- Prima di dire fatto: `python strumenti/verifica.py` (dalla cartella `Aquila`).

## Vincoli che non si discutono
- I `.dvw` si condividono con utenti DV4: niente dati solo-SpikeLabs (decimali dei timecode, file paralleli). Timecode interi, troncati.
- Lo scout non si modifica mai in automatico; le correzioni vanno nel `- corretto`; il `- sync` è la stima del motore, nascosto all'utente.
- Salvataggio di un .dvw esistente = solo le righe cambiate (`dvw_scrivi.componi(p, base)`), resto byte per byte; sempre sotto `salvataggi.lock` e con `salvataggi.conserva` prima di scrivere.
- Ogni pagina vede solo le partite della stagione scelta.
- Niente CDN, niente `confirm/prompt/alert`, testi tecnici e impersonali.
- Telefono: cavo USB con Debug USB (adb reverse) o Wi-Fi; mai il tethering USB come soluzione.
- Il file registrato non perde qualità per la diretta.
- Niente decompilazione di DataVolley 4.

## Indice della documentazione (`docs/`)
| doc | quando leggerlo |
|---|---|
| [architettura.md](docs/architettura.md) | server, moduli, pagine, menu, file di configurazione, diario, prove |
| [formato-dvw.md](docs/formato-dvw.md) | campi della riga, codice, zone/coordinate, righe automatiche, scrittura, versioni scout/corretto/sync, propagazione, riordino |
| [rilevazione.md](docs/rilevazione.md) | `/scout`: motore, quadro, timecode, F12/allineamenti, elenco codici, modifica, cambi, cartellini, assegnazione 00, video e diretta |
| [post-scout.md](docs/post-scout.md) | `/correzione`: registro, passi, proposte, timecode A/B, basi |
| [bozza.md](docs/bozza.md) | `/bozza` Scout automatico: scout ricostruito dal video, dati inseriti, righe scritte, file di destinazione |
| [motore-video.md](docs/motore-video.md) | analisi video, sincronizzazione, `partite.json`, calibrazione, pagina `/motore`, Posizioni |
| [stagioni-partite.md](docs/stagioni-partite.md) | stagioni, squadre, `.sq`, combinazioni, conversione, alias, schermata Partite, condivisione fra PC |
| [analisi-montaggi.md](docs/analisi-montaggi.md) | Analisi, Foglio Gara, Montaggi (blocchi, grafica, export), Tabellino |
| [video-telefono-panchina.md](docs/video-telefono-panchina.md) | `video.py`, cattura e HLS, telefono e app Android, Panchina, overlay OBS |
| [distribuzione.md](docs/distribuzione.md) | release GitHub, `distro.py`, installazione, `verifica.py`, licenze |
| [interfaccia.md](docs/interfaccia.md) | tema, regole dei testi, finestre, preferenze, layout dei tasti |

Altri riferimenti: manuali DV4 in `Doc/` (testo e figure con `pypdf`), `GRAFICI_DV4.md` (come DV4 fa i grafici). Storico completo delle note precedenti (non caricarlo se non serve): `docs/archivio/CLAUDE-storico-2026-12-06.md`.

## Avvio rapido
- Utente: `Aquila/SpikeLabs.bat` → server 8765 + Chrome `--app`. Uscita solo da ⏻ (`/api/esci`).
- Sviluppo: `python studio.py --no-window --port 8766` (venv: `percorsi.python_exe()`).
