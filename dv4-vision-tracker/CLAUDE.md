# Motore di SpikeLabs (`dv4-vision-tracker`)

Analisi video (giocatori, palla, movimento), calibrazione del campo, modello LightGBM dei tempi di attacchi/free ball, rilevatore delle battute, sincronizzazione che scrive il `- sync.dvw`. Nessuna interfaccia propria: la usa SpikeLabs (`../dv4-studio`, doc in `../dv4-studio/docs/`, integrazione in `motore-video.md`).

## Regole di lavoro
- Leggere solo il doc della parte che si tocca (indice sotto).
- Dopo una modifica aggiornare nello stesso turno il doc della sezione: come funziona ora (file, funzioni, costanti, dati, misure di riferimento). Niente cronologia, date o citazioni.
- Un cambio al modello o all'estrazione si misura prima (LOMO, tutti i passi di `sincronizza.sincronizza`) e si controlla anche sugli spezzoni video.
- Permesso permanente di installare pacchetti nel venv e scaricare modelli da fonti affidabili in `esterni/` o `modelli/`; mai eseguire script scaricati.
- Il motore gira in processi a parte: sincronizzazione e riaddestramento non richiedono il riavvio del server di SpikeLabs.
- Prima di riaddestrare: copia del modello in `modelli/*.AAAA-MM-GG.*` e `.bak` di `dati/partite.json`.

## Indice (`docs/`)
| doc | quando leggerlo |
|---|---|
| [architettura.md](docs/architettura.md) | moduli, `partite.json`, cartelle dei dati, convenzioni dei tempi, ambiente GPU, regole tecniche |
| [calibrazione-analisi-video.md](docs/calibrazione-analisi-video.md) | calibrazione per linee, analisi in un passaggio, persone/palla/segnali/tracce, limiti |
| [modello-sincronizzazione.md](docs/modello-sincronizzazione.md) | feature, `place`, lati, passaggi nascosti, battute, `sincronizza`, sicurezza, prestazioni |
| [bozza.md](docs/bozza.md) | `bozza.py` (Scout automatico): battute, punteggio e attacchi dal solo video, modelli `bozza_*`, limiti |
| [ricerca.md](docs/ricerca.md) | esperimenti già fatti (negativi e positivi), misure della bozza dal video, script di misura |

Storico completo delle note precedenti (non caricarlo se non serve): `docs/archivio/CLAUDE-storico-2026-12-06.md`.

## Comandi
- Riaddestra: `python sincronizza.py --addestra`
- Sincronizza una partita: `python sincronizza.py <chiave>`
- Riepilogo di un .dvw: `python dvw.py <file.dvw>`
- Venv: `percorsi.python_exe()` (`%LOCALAPPDATA%\SpikeLabs\venv` o `.venv`).
