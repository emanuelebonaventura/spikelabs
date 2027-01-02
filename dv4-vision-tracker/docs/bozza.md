# Scout automatico dal video (`bozza.py`)

Da un video analizzato e calibrato, senza codici scritti: battute con squadra e punteggio, attacchi e free ball con squadra. La usa SpikeLabs (`/bozza`, doc in `../../dv4-studio/docs/bozza.md`). Ripresa da dietro il campo; il video deve contenere tutta la partita.

## Comandi
- `python bozza.py prepara <partita>` → `dati/bozza_<partita>.npz` (`sc` punteggi ogni 0,2 s, `t`/`e` battute candidate, `ca`/`Ga` attacchi candidati). Una volta per partita, circa 15 s; stampa `avanzamento N`.
- `python bozza.py crea <partita> <dati.json> <uscita.json>` → 10-20 s. Dati: `set [{ris, punti [{t, casa, ospite, batte}]}]`, `cambio` (`false` = squadre sempre nella stessa metà; altrimenti si decide dal video), `prima` (`*`/`a`/assente).
- Uscita: `{"set": [{"ris", "scambi": [{"t", "batte", "vince", "sicuro", "azioni": [{"t", "sq"}]}]}], "punti"}` oppure `{"errore"}`.

## Passi
1. Rilevatori LightGBM di battuta e attacco per metà campo, ogni 0,2 s (`griglia`).
2. Secondo giudizio sulle battute candidate (`caratteristiche`: cosa succede da −20 a +25 s).
3. `sequenza_battute`: programmazione dinamica su tutta la partita. Regole: chi vince lo scambio batte il successivo, risultato del set, metà del campo di chi batte, intervalli plausibili (`log_intervallo`), pausa fra i set. Cambio di metà e di prima battuta fra i set mancati costano `ECCEZIONE`. I punteggi indicati dall'utente sono vincoli (`vincoli`).
4. `cambio_di_campo`: confronta il punteggio con e senza cambio di campo e tiene l'ipotesi migliore (senza cambio solo se supera l'altra di 6).
5. `sicuro`: quota di 8 ricostruzioni con punteggi disturbati (`PROVE`, `RUMORE`) che danno la stessa battuta. Sotto 0,6 giuste circa metà, da 0,99 oltre il 90%.
6. Attacchi: candidati fra una battuta e l'altra, secondo giudizio (`carat_attacchi`), `sequenza` con alternanza fra le squadre e vincitore dello scambio.

## Modelli (`modelli/`, distribuiti con le release)
`bozza_battute_lgbm.txt`, `bozza_battute2_lgbm.txt`, `bozza_attacchi_lgbm.txt`, `bozza_attacchi2_lgbm.txt`, `bozza_info.json` (`ruoli`: quota degli attacchi per posto del palleggiatore e distanza da lui). 20 partite verificate. Addestramento: `ricerca/bozza_dati.py`, `bozza_punteggi.py`, `bozza_candidate.py`, `bozza_addestra.py` sulla stessa cartella, fuori dal progetto. Misure in `ricerca.md`.

## Limiti
- Un tiro di riscaldamento o una battuta mancata fanno slittare di uno il resto del set: un punteggio segnato lo corregge.
- Non riconosce numeri, tipo di colpo, zone, chi riceve e chi difende.
- Riprese laterali o con il campo tagliato non provate.
