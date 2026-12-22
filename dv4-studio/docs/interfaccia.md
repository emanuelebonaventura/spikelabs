# Convenzioni dell'interfaccia

## Tema
Material 3 Expressive scuro, viola. Token in `style.css :root`: primary #9F86FF (on #1A0056), primary container #4B21BD/#E7DEFF, secondary container #45455A/#E2E0FB, tertiary #553F5D/#F7D8FF, superfici #0F0E0F #1C1B1D #211F21 #2B292B #363436, testo #E6E1E3, errore #FFB4AB, casa #FFB870, ospite #8AD7FF, riga selezionata #3A2A6E (elenco codici #5b37d6). Pulsanti a pillola 20px, schede 24-28px, campi 12px. Segoe UI Variable, Cascadia Mono per i codici. Da DV4 si prendono le funzioni, mai la grafica.

Temi (Preferenze › Generale › Aspetto, `ui.tema` in `preferenze.json`): Viola (predefinito, il `:root`), Blu, Verde, Giallorosso, Grafite. Elenco in `TEMI` (`comune.js`); `applicaTema()` mette `data-tema` su `<html>` al caricamento di ogni pagina che usa `comune.js` e a ogni `Pref.set/reset` della voce. In `style.css` ogni `:root[data-tema=…]` cambia solo accento e selezione: `--accent`, `--on-accent`, `--accent-hover`, `--accent-cont`, `--on-accent-cont`, `--sel`, `--sel-forte` (riga selezionata dell'elenco codici), `--sel-bordo`, `--terreno` (campo nei disegni), `--line`, `--hover`. Superfici, casa/ospite, colori dei fondamentali e degli avvisi restano. I colori d'accento nei CSS passano da queste variabili (tinte con `color-mix(in srgb, var(--accent) N%, transparent)`); la selezione non usa il rosso, riservato agli avvisi. Restano fissi: Panchina e `overlay.html` (senza `comune.js`), grafica dei montaggi (`grafica.js`), colori dei dati nei grafici dell'Analisi, stampa.

## Testi
- Tono tecnico e impersonale, terminologia dello scout (timecode, pre-roll, fondamentale, valutazione). Niente prima/seconda persona, niente imperativi colloquiali ("Selezionare…", "Nessuna … selezionata", "Salvataggio non riuscito"), niente "c'è", "da fare", "sì", "togli" (→ Rimuovi/Elimina), "tempo" (→ timecode).
- Vocabolario fisso: Video Collegato/Non trovato/Assente; File corretto; Scout; Post-scout passi Preparazione · Revisione · Chiusura; Timecode A · scout / B · stima motore; Cambio di campo Regolamentare / Nessuno.
- Niente riferimenti a DV4 se non dove DV4 è l'oggetto (importazione Season/tasti).
- Messaggi d'errore del server con le stesse regole.

## Finestre
- Mai `confirm()`, `prompt()`, `alert()` del browser: `dialog()`, `scelta(titolo, testo, voci)`, `confermaTema(titolo, testo, si, pericolo)`, `Salvati.chiediNome`. Dentro una finestra, conferma con seconda pressione del pulsante invece di una seconda finestra. Unica eccezione `beforeunload`.
- `.modal .card`: altezza max `100vh − 24px` con scorrimento, larghezza max `100vw − 24px`; Esc chiude, Invio = voce primaria.

## Preferenze (`/preferenze`)
`PREF_SCHEMA` e `IMPOSTAZIONI_DEF` in `comune.js`; `preferenze.json` (GET/POST `/api/preferenze`, `null` = predefinito). `store.get/set` delle chiavi in schema leggono/scrivono il file (migrano il valore del browser la prima volta). `Pref.get/set/reset/def`, `Pref.eMia` (`mia.squadra`). Le voci della Rilevazione scrivono `impostazioni.json`. Post-scout: anche `cr.campi.dopo`, `cr.dopoSoloContinua`, `cr.sogliaMancanti`. Tipi di voce: bool, num, scelta, testo, lista, tabella, campi, effetti (griglia coppie × valutazioni, `.pf-eff`, riga a tutta larghezza), azione.

Oltre alle voci dello schema, le pagine `#aggiornamenti` e `#backup` (Copie di sicurezza, `disegnaBackup`; vedi `architettura.md`).

## Tasti (`tasti.js`)
Layout per funzione come `TTasti.DB` di DV4; caratteri del codice inseriti nel quadro (es. `ù` #, `-` −, `/` /, `ì` =, `à` ospite, `ò` casa, `,` fine azione destra, `<` sinistra), funzioni come comandi. `Tasti.gestisci`, `Tasti.carattere(e)`, `Tasti.propostaIntatta`, `Tasti.predefinito()`; un'azione che restituisce `false` lascia il tasto al browser. `tasti.json` di questo PC; import da DV4 `/api/tasti/dv4`. Valgono anche in Post-scout, Montaggi e Analisi (regole).

## Layout responsivo
Barra in alto: pulsanti mai ristretti (`.top button { flex: none }`), titolo partita su una riga con data (`.top-partita`), etichette nascoste sotto 1500 px (`.top-lbl`). Provare a 1366×768 e 1180 px.
