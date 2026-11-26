# GRAFICI DV4

Come DataVolley 4 realizza i grafici di §9.5 — cosa prende in input, come
aggrega, cosa mostra.

---

## Formule base (comuni a tutte le analisi)

Ogni azione nel file di gara ha questi campi usati per l'aggregazione:
squadra (home/away), numero maglia, fondamentale (`S` battuta, `R` ricezione,
`A` attacco, `B` muro, `D` difesa, `E` alzata, `F` free ball), tipo colpo,
effetto (`#` punto, `+` positivo, `!` neutro, `-` negativo, `/` murato, `=` errore),
zona partenza, zona arrivo, combinazione, set, score, rotazione home e visitor.

### Indice (`Ind`)

`PesiVot.cfg` è una matrice `7 righe (fondamentali) × 8 colonne`.
Colonne 1-6 = pesi per effetti nell'ordine `= / - ! + #`. Colonna 7 = peso per
effetto "extra" (es. attacco perfetto / palla perfetta che diventa punto).
Colonna 8 = flag abilitazione (`1` = usa indice su quella squadra).

```
Ind(fondamentale F, azioni) = Σ peso(F, effetto_i) / N
```

Riga Attacco dall'installazione: `0; 0; 5; 0; 5; 10; 7; 1`
→ `#` = 10, `+` = 5, `-` = 5, extra = 7, errore e muro = 0.

### Efficienza% (`*E%` / `Efficienza%`)

`EffPunti.cfg` mappa, per ciascun fondamentale, gli effetti che valgono punto
fatto (`#`) o punto subito (`=`, `/` nel caso dell'attacco). Riga Attacco
dall'installazione: `=/  #` → `=` e `/` punti subiti, `#` punto fatto.

```
Eff% = (num(#) − num(=) − num(/)) / N × 100
```

### Totale colpi

```
Tot  = N (conteggio azioni del subset filtrato)
Tot% = N / N_totale_del_gruppo_padre × 100
```

### Break Point / Punti CP

L'azione è **break point** se la squadra che fa punto NON è quella al servizio.
**CP** (cambio palla / side-out) = squadra in ricezione che fa punto. Si deduce
guardando chi batte (`S`) e chi fa il punto (`#`) nell'ultima azione della rally.

```
Break Point vinti = conteggio rally in cui il team era in ricezione E ha vinto
Break Point persi = conteggio rally in cui il team era al servizio E ha perso
Punti CP vinti    = Break Point vinti del team
Punti CP persi    = Break Point persi del team
Punti vinti/persi = somma break + sideout per il team
```

---

## 9.5.2 — Analisi per Giocatore / Fondamentale / Rotazione

Le 3 analisi condividono lo **stesso dialogo di configurazione** (titolo:
`Autocomposizione funzione statistica`). Cambia solo la **gerarchia di
raggruppamento** del risultato:

- Per Giocatore: `giocatore → fondamentale → rotazione`
- Per Fondamentale: `fondamentale → giocatore → rotazione`
- Per Rotazione: `rotazione → giocatore → fondamentale`

### Dialog parametri

- **Squadra** (home / away)
- **Giocatore** (lista giocatori / tutti / dettaglio / `? Chiedi quando elabori`)
- **Fondamentale**
- **Rotazione** (`Tutte` / `Dettaglio rotazioni` / una o più P1-P6)
- **Fase gioco** (`Fase Punto` / `Fase Cambio palla`)
- **Set** (`Tutti` / `Dettaglio set` / `Set Vinti` / `Set Persi` / selezione multipla)
- **Tipo palla** (dropdown)
- **Formato** (dropdown)
- **Funzione** (dropdown)
- **Linea di attacco** (`Prima linea` / `Seconda linea`, solo per fondamentale Attacco)
- **Solo il primo contrattacco** (checkbox)
- **Palleggiatore in %d** (dropdown rotazione setter avversario)

**Scelte avanzate** espande sezione filtri codici:
- Regole di filtraggio codici (`Aggiungi` / `Modifica` / `Elimina` / `Aggiungi predefiniti` / `Cancella`)
- Modalità combinazione filtri: `rispettano tutti i criteri (AND)` oppure `rispettano almeno un criterio (OR)`
- Preset: `Ricezione è precedente`, `Free ball non è precedente`

Bottoni: `Elabora`, `Elabora nella pagina`, `Salva`, `Salva con nome...`, `Ok`, `Annulla`.

### Input dati

Lista di azioni dal file di gara, filtrata su: squadra, giocatore ∈ lista,
fondamentale ∈ lista, rotazione home ∈ selezione, set ∈ selezione, fase punto/CP,
filtri codici.

### Aggregazione

```
GROUP BY <gerarchia selezionata>
```

Per ogni gruppo calcola: `BP`, `pC`, `Fondam.`, `Palla`, `P`, `Ind`, `*E%`, `Tot`.

### Rendering

TForm risultato con titolo `Analisi per <Giocatore|Fondamentale|Rotazione>`.
Menu finestra Comandi: `Modifica`, `Stampa`, `Chiudi`, `Esporta...`, `Duplica`.

Grid header:

| BP | pC | Fondam. | Palla | P | Ind | *E% | Tot |

Ogni cella del grid tiene il back-pointer alla lista di azioni che l'hanno
popolata — click sulla cella apre la lista (**Click to Rally**).

---

## 9.5.4 — Analisi Zone

### Dialog parametri

Dialog standard (stesso insieme di filtri sopra) con in aggiunta il bottone
**`Valori da rappresentare >>`** che apre una modale per scegliere fino a
**4 metriche** da mostrare dentro ciascuna zona del campo.

Opzioni disponibili nei 4 slot:

1. `Break Point vinti`
2. `Break Point persi`
3. `Punti CP vinti`
4. `Punti CP persi`
5. `Punti vinti`
6. `Punti persi`
7. `Nessuno`
8. `Indice` (= `Ind`)
9. `Efficienza%` (= `*E%`)
10. `Totale colpi` (= `N`)
11. `Totale colpi %` (= % sul totale del subset)

Menu Comandi finestra risultato: `Aggiorna`, `Stampa`, `Salva`, `Salva con nome...`,
`Chiudi`, `Modifica`, `Duplica`, `Salva immagine su file...`, `Visualizza/Nascondi
Testata`, `Nascondi Testata automaticamente`.

### Input dati

Azioni filtrate come sopra, raggruppate per **zona di partenza** (campo
`zona_partenza` del codice scout, valori 1-9).

### Aggregazione

```
GROUP BY zona_partenza
```

Per ogni zona calcola i 4 valori selezionati nel dialog. Esiste una modalità
**"Attaccante servito"** (toggle in Opzioni → Analisi) che raggruppa non per
zona fisica di partenza ma per zona del giocatore designato nella combinazione
d'attacco (lookup su `CombAtt.cfg`, colonna ala + tempo).

Riga speciale: `Colpi senza zona di partenza` — azioni senza zona rilevata vanno
qui, sopra il campetto.

### Rendering

Campo volley suddiviso in 9 zone (6 davanti + 3 dietro). In ciascuna zona il
label mostra i 4 valori più i nomi dei giocatori che hanno effettuato il colpo
da quella zona, usando il template `Colpi <label>` / `Colpi <label> in`.

Colori:
- **Rosso** = zona col numero di colpi più basso
- **Nero** = zona col numero di colpi più alto

Il confronto si fa sul valore in alto a sinistra della zona.

Testata del grafico mostra l'aggregato totale.

Click su una zona → apre la lista azioni di quella zona (Click to Rally).

---

## 9.5.5 — Analisi Direzioni

### Dialog parametri

Dialog standard + campi aggiuntivi:
- **Selezione combinazioni d'attacco** (una, più, o tutte da `CombAtt.cfg`)
- **Campo singolo** (checkbox): se spuntato tutte le traiettorie in un unico
  campo; altrimenti un campo diverso per ogni combinazione / zona di partenza
- **Chiamate del palleggiatore** per filtrare solo attacchi in determinate chiamate

Menu Comandi finestra risultato: `Modifica`, `Aggiorna`, `Stampa`, `Salva`,
`Salva con nome...`, `Chiudi`, `Salva immagine su file...`, `Duplica`, `Opzioni`,
**`Cambia tipologia di Attacco`** (ciclo Hard / Soft / Tip / Tutti),
`Visualizza/Nascondi Testata`.

### Input dati

Richiede che siano state rilevate zona di partenza e zona di arrivo dei colpi
(per gli attacchi: anche la combinazione d'attacco con il campo direzione).

Fondamentali supportati nel dropdown: Battuta, Attacco (complessivo), Attacco su
Ricezione, Contrattacco.

### Aggregazione

**Nessuna aggregazione per cella**. Mantiene la lista completa di traiettorie
filtrate `(zona_partenza, zona_arrivo, effetto, tipo_colpo, combinazione)`.

### Rendering

Canvas campo con una linea per ogni traiettoria:

- **Partenza** = punto nella zona di partenza (nella propria metà campo)
- **Arrivo** = punto nella zona di arrivo (nel campo avversario)
- **Colore** = effetto (configurabile: raggruppato vinci/perdi/neutro, oppure
  un colore per effetto, oppure colore della combinazione)
- **Stile tratto**:
  - `H` (hard spike) = linea continua retta
  - `T` (tip / pallonetto) = linea tratteggiata ad arco
  - `M` o `S` (soft) = linea zig-zag

In fondo a ogni campo riepilogo: `Visualizza:` label, poi `Colpi H` / `Colpi S`
/ `Colpi T` con `N` e `%`. Testata metriche: `Efficienza%`, `Ind`, `*E%`.

Opzioni (dal menu Opzioni):
- Ruota campo 90°, inverti campo 180°
- Colore traiettorie: nere, per effetto, per combinazione
- Visualizza direzioni on/off
- Visualizza effetti (marker finale) on/off
- Massimizza campo
- Ignora traiettorie senza arrivo
- Visualizza partenza come cliccata (manuale, non da combinazione)
- Visualizza distribuzione (aggiunge frecce distribuzione palleggiatore)
- Visualizza attacchi (filtro H/S/T/all/none)
- **Visualizza coni**: alternativa a linee, mostra settori colorati per densità

Click su cono/direzione/zona → apre lista azioni corrispondenti (Click to Rally).

---

## 9.5.7 — Analisi Combinazioni

### Dialog parametri

Dialog standard. Il fondamentale può essere scelto solo tra: Attacco
(indifferenziato), Attacco dopo Ricezione, Contrattacco.
Richiede che siano state rilevate le direzioni di attacco e le combinazioni.

Menu finestra risultato: `Modifica`, `Stampa`, `Salva`, `Salva con nome...`,
`Esporta...`, `Duplica`, `Chiudi`.

### Input dati

Azioni di attacco filtrate con combinazione rilevata (lookup su `CombAtt.cfg`).

### Aggregazione

```
GROUP BY combinazione, giocatore
```

Per ogni cella (giocatore × combinazione):
- `Tot` = numero di volte in cui la combinazione è stata eseguita
- `*E%` = efficienza (formula base)

### Rendering

Tabella pivot:

- Prima colonna: `Giocatore` (lista giocatori della squadra selezionata)
- Prima riga: codice combinazione (`X5`, `X6`, …) e intestazione descrittiva
- Celle: coppie `Tot` / `*E%` per ogni combinazione (una coppia per ciascuna
  delle combinazioni rilevate — tipicamente 11 nelle gare moderne)

Riga `P` (posizione in rotazione) accanto a Giocatore per contesto.

Click su cella → lista azioni di quella combinazione per quel giocatore
(Click to Rally).

---

## 9.5.10 — Distribuzione su basi

### Dialog parametri

Dialog standard + campi aggiuntivi:
- **Rappresentazione**: tutte le chiamate in un unico campo totale, oppure un
  campo per ogni chiamata, oppure entrambe
- **Selezione chiamate del palleggiatore** (una, più, `Tutte le chiamate`,
  oppure `Somma chiamate` / `Dettaglio chiamate`)
- `Campo singolo` (checkbox) — se spuntato un solo campo somma

Menu finestra risultato: `Modifica`, `Stampa`, `Salva`, `Salva con nome...`,
`Chiudi`, `Duplica`, `Salva immagine su file...`, `Opzioni`,
`Visualizza/Nascondi Testata`, `Nascondi Testata automaticamente`.

### Input dati

Richiede che siano state rilevate:
- Chiamate del palleggiatore (`CallSetter.cfg`)
- Combinazioni di attacco del centrale (`CombAtt.cfg`)
- Zone di partenza del centrale in attacco

Azioni filtrate: attacchi del centrale in prima linea, raggruppate per chiamata.

### Aggregazione

```
GROUP BY chiamata, posizione_attaccante
```

Per ogni chiamata: `N` (conteggio), `%` (frazione sul totale della squadra),
`Eff`, `Ind`. Per ciascun attaccante nelle 6 posizioni (`C`=center, `B`=back,
`F`=front, `P`=pipe, `S`=setter, `-`=ricezione negativa): `N` e `%`.

### Rendering

Un "campetto" (mini-field) per ogni chiamata, oppure un unico campo somma se
`Campo singolo` è spuntato. In ciascun campetto:

- Testata rossa col codice della chiamata e `N` / `%` sul totale (`Pallegg in`
  per la rotazione selezionata)
- **Frecce di rincorsa** del centrale (zone di partenza → zona di arrivo),
  colore dalla tabella `CallSetter.cfg`
- Distribuzione agli altri attaccanti con `N` e `%` nelle rispettive zone
  (`B`/`F`/`C`/`P`/`S`)

Filtri header visibili sul grid: `Pallegg in` + `Solo 1°` (contrattacco),
`Rotazione` × 4 (switch rotazione corrente senza riaprire il dialog).

Opzioni (dal menu Opzioni):
- Inverti campo (180°)
- Disegna movimento centrale (evidenzia rincorse)
- Incolonna chiamate (chiamate uguali in stessa colonna dentro rotazioni)

Click su zona o campetto → lista azioni corrispondenti (Click to Rally).
