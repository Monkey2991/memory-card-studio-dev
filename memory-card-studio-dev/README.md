> **Copia di lavoro (`memory-card-studio-dev`).** Derivata da `memory-card-studio-src` (commit `a6336a5`).
> I repository `Memory-Card-Studio` e `memory-card-studio-src`, il sito originale e il backup non vengono modificati da qui.
> CI: `.github/workflows/ci.yml` installa le dipendenze, verifica i checksum dei golden binari (`tests/golden/export/SHA256SUMS`),
> esegue controllo dei tipi, test e build di produzione.

# Memory Card Studio – ricostruzione con interfaccia (Fase 6)

Ricostruzione dei sorgenti di **Memory Card Studio** a partire dal build compilato
(`Monkey2991/Memory-Card-Studio`, rimasto intatto), ora con un'interfaccia React/TypeScript collegata ai moduli geometrici delle Fasi 1–5.

## Installazione, avvio, build

```
npm install
npm run build          # esbuild → dist/ (index.html, assets/app.js, font)
npx serve dist         # oppure qualunque server statico: l'app è una pagina statica
npm run typecheck      # tsc -p .
npm test               # test unitari, di integrazione e golden (node --test)
npm run test:browser   # test del front-end in Chromium (Playwright); richiede prima `npm run build`
```

Serve Node ≥ 22.6. `npm run test:browser` richiede Playwright con Chromium e non fa parte della CI.

## Struttura

- `src/domain`, `src/geometry`, `src/export`, `src/render/cardSvg.ts`: moduli delle Fasi 1–5 (invariati nel comportamento).
- `src/geometry/ttf.ts`: lettore TrueType (glifi semplici e compositi) al posto di opentype.js; usa i `.ttf` di `public/fonts`.
- `src/app`: stato (`appState`), storico annulla/ripeti (`store`), persistenza locale (`persistence`), valutazione unica del modello (`pipeline`), esportazione (`exporting`).
- `src/render/viewer.ts`, `viewMath.ts`: visualizzatore WebGL proprio (camera orbitale, ombreggiatura, parti per colore).
- `src/ui`: componenti React (`App`, pannelli, finestre, `ViewerPane`) e `styles.css`.
- `scripts/build.mjs`, `scripts/browser-test.mjs`.

## Come si usa

- **Editor**: elenco elementi a sinistra (aggiungi testo o icona/SVG, duplica, riordina, nascondi, elimina), pannelli Card / Elemento / Supporti / Verifiche / Esporta a destra. Annulla/Ripeti con i pulsanti o Ctrl+Z.
- **Anteprima 3D**: costruita dalle stesse mesh che vengono esportate (una sola valutazione `planModel` alimenta anteprima, verifiche ed esportazione). Viste: *Card*, *In uso* (card montata nel supporto scelto), *Piatto* (disposizione sul piatto 256 × 256 mm). Si può ruotare, zoomare, cambiare vista e nascondere gruppi di parti.
- **Supporti**: da tavolo, a parete, cavalletto rimovibile; ciascuno abilitabile, con colore, orientamento e parametri, e verificato sulla misura della card.
- **Salvataggio**: «Salva» scrive nell'archivio locale (localStorage) con rilettura di controllo; una bozza automatica viene proposta al riavvio; «Esporta .mcs.json» e l'importazione dalla finestra Progetti permettono di spostare i progetti. Se il browser non permette di scrivere, l'interfaccia lo dice. Il file `.mcs.json` porta anche le impostazioni dei supporti (campo opzionale `supports`; i file senza il campo restano identici a prima).
- **Foto e logo**: «+ Foto / logo» carica un'immagine (PNG, JPEG, WebP, GIF), la riduce a 600 px e la trasforma in una sagoma vettoriale in rilievo con soglia, dettaglio e inversione regolabili. I segnaposto dei modelli «Foto del mio amico» e «Targa con logo» si sostituiscono dal pannello dell'elemento; finché restano segnaposto l'esportazione è bloccata. Una foto sfumata diventa una macchia: funzionano bene loghi e immagini contrastate.
- **Esportazione**: STL (tutte le parti come shell separate, senza unione booleana), 3MF della card, 3MF del piatto, ZIP completo. Ogni esportazione è rifiutata se le verifiche geometriche non sono superate.

## Verifiche di stampabilità (Fase 7)

- **Bloccano l'esportazione** (la card resta visibile in anteprima): testo con caratteri che il font non ha (emoji, ideogrammi…), font non caricato, segnaposto di foto non sostituiti, rilievi che sporgono dalla card per più di 0,5 mm².
- **Avvisi che non bloccano**: testo o icona vuoti; sporgenze minori; **rilievi o scanalature più stretti di 0,4 mm** (ugello da 0,4 mm; apertura morfologica su griglia da 0,05 mm, zone sotto 0,2 mm² ignorate perché sono punte di spigoli). I caratteri corsivi sottili (Great Vibes, Amatic) sotto circa 8 mm li generano: è una misura reale, non un falso allarme.
- Il superamento delle verifiche **non** garantisce la stampa.

## Fase 8 – interfaccia originale, supporti, forme, SVG

**Interfaccia** (ricostruita dalla struttura dell'app originale compilata; il sorgente originale non è disponibile, quindi disposizione e flusso sono ricostruiti, non copiati):
Home (Categorie, Modelli consigliati, Progetti recenti, «Nuova scheda»), Modelli (catalogo con filtro per categoria e anteprime), Progetti (archivio locale, apertura da file), editor con la card 2D al centro (clic per selezionare, trascinamento, zoom, badge «85 × 120 mm»), barra strumenti Testo · Icone · Foto · Cornice · Formato · Livelli · Supporti · Verifiche · Esporta, barra superiore con indietro, nome, «Salvato», annulla/ripeti, Salva, «Anteprima 3D», Esporta. Su smartphone la card sta in alto, il pannello sotto e la barra strumenti in basso. Tutte le funzioni della Fase 7 restano (verifiche prima dell'export, bozze, foto→rilievo, STL/3MF/ZIP, ecc.).

**Supporti**
- *Parete*: due asole a goccia scavate nel retro della card, nessun supporto posteriore. Servono almeno 4,5 mm di base (ritenuta 0,8 + testa 2,5 + fondo 1,2); il pannello propone di impostarla. L'export è bloccato se le asole escono dal contorno o toccano un'incisione.
- *Cavalletto*: la card poggia su schienale e ritegno basso (3 mm), senza clip; il piedistallo si allunga finché il baricentro è stabile.
- *Tavolo*: base invariata più uno schienale stretto dietro la card; il fronte resta libero.
Le verifiche sono geometriche; tenuta, attrito e stampa vanno provati sul pezzo.

**Supporti aggiunti nella terza parte della Fase 8**
- *Base con fessura* (`fessura`): solo una base rettangolare con angoli arrotondati e una fessura inclinata (tasca reale: pareti laterali piene); la card è un componente separato che si inserisce. Parametri: inclinazione, larghezza della fessura (automatica = spessore + 2 × tolleranza), tolleranza, profondità, dimensioni della base. Nessuno schienale o altra struttura. I supporti precedenti restano disponibili invariati.
- *Cavalletti a incastro* (`incastro`): due gambe indipendenti a cornice triangolare con apertura; le spine entrano in due incavi ciechi nel retro della card (nessun foro sul fronte, parete residua ≥ 1,2 mm), indipendenti dalle asole a parete. Variante **attrito** (spine con nervature di ritenuta, tolleranza regolabile; base ≥ 3,2 mm) e variante **gravità** (spina a fungo e incavo a serratura; base ≥ 4,5 mm). Il pannello propone di portare la base al minimo necessario.

**Font personalizzati** (Testo → «AGGIUNGI FONT PERSONALIZZATO»): TTF, WOFF e OTF con contorni TrueType. Non supportati (e dichiarati): OTF/CFF, WOFF2, TTC. I font restano nel browser (IndexedDB), non entrano mai nei progetti `.mcs.json` né negli ZIP; il progetto salva solo identificativo e nome. Un font con incorporamento vietato (OS/2 fsType = 2) è rifiutato; i testi diventano geometria 3D reale (nessuna dipendenza dal font sul PC di destinazione). Se il font manca all'apertura del progetto compare un avviso con il nome e l'esportazione dei testi è bloccata finché non lo si aggiunge.

**Forme**: «Ondulata» rimossa (i vecchi progetti si aprono come rettangolo, con avviso); cuore simmetrico e stella a 5 punte regolari, con proporzioni naturali mantenute.

**Import SVG**: forme, tracciati, trasformazioni e fori sono uniti in una sagoma; prima dell'inserimento c'è un'anteprima (sagoma, risultato sulla card, regioni, fori, avvisi) con Conferma/Annulla. Script e contenuti pericolosi sono rifiutati; i tratti (stroke) non sono convertiti.

**Non verificato**: nessuno slicer reale è stato usato; il controllo di tipi locale usa uno shim di React (quello ufficiale è `npm run typecheck`).

## Verifiche e limiti dichiarati

- Un modello che supera le verifiche **non è dichiarato «pronto per la stampa»**: le verifiche sono geometriche (contorni chiusi, mesh coerenti, misure dei supporti) e il risultato va controllato nello slicer.
- **Manifold WASM non è integrato**: `manifold-3d` non era installabile nell'ambiente di sviluppo. Non vengono eseguite operazioni booleane tra solidi: le parti restano shell separate.
- **three e vite non usati**: non installabili nell'ambiente; l'anteprima usa un visualizzatore WebGL scritto per il progetto e la build usa esbuild.
- Il controllo dei tipi dell'interfaccia in sviluppo è stato fatto con un file di tipi locale per React (`shims/react.d.ts`, `tsconfig.local.json`); la verifica ufficiale è `npm run typecheck` con `@types/react` reali (CI).
- Font: niente kerning, legature, CFF, WOFF2 né font variabili. L'app non ha un'esportazione 2D (PNG/JPEG/WebP/GIF/SVG): PNG, JPEG, WebP e GIF sono solo formati d'IMPORT delle foto; il disegno 2D usa comunque i contorni dei glifi, non il font del sistema.
- Foto e logo diventano sagome a due livelli (nessuna gradazione di grigi o di altezza).
- La verifica dello spessore minimo è una stima su griglia (±0,05 mm) e non controlla ponti, sbalzi o aderenza.
- Il calcolo del modello avviene nel thread principale (card grandi con molto testo possono rallentare l'interfaccia).
- Test del browser eseguiti in Chromium con WebGL software; non provati su altri browser.

## Differenze rispetto all'app originale

L'originale usa Three.js, Manifold, opentype.js, Tailwind, router, PNG/PDF e PWA. Qui: visualizzatore WebGL proprio, nessuna booleana, lettore TTF proprio, stili CSS semplici, nessun PNG/PDF/PWA/vettorizzazione da foto nell'interfaccia.

---

# Moduli delle Fasi 1–5 (storico)


Ricostruzione dei sorgenti di **Memory Card Studio** a partire dal build compilato
(`Monkey2991/Memory-Card-Studio`, rimasto intatto).

## Stato

Scritti **e verificati** (`npm test`: 79 test; `tsc` senza errori), senza dipendenze esterne:

| Modulo | Verifica |
|---|---|
| `src/domain` (modello, 16 modelli, 74 icone, categorie, font) | 16/16 modelli identici al build originale |
| `src/render/cardSvg.ts` (export SVG) | 16/16 SVG identici byte per byte (testo dal file di riferimento) |
| `src/geometry/flatten.ts` (percorsi → poligoni) | test sintetici e tutte le 74 icone |
| `src/geometry/model.ts`, `textToPath.ts` | parti/nomi/colori = 3MF originale; testo con font finto |
| `src/export/stl.ts` | byte identici all'STL originale (rilettura e riscrittura) |
| `src/export/threeMf.ts`, `zip.ts` | XML identico al 3MF originale; ZIP riletto con CRC |
| `src/export/projectFile.ts`, `filename.ts`, `geometry/ams.ts` | test + file `.mcs.json` originale |
| `src/trace/vectorize.ts` | test su immagini sintetiche (non confrontato con l'originale) |

## Non ancora scritto / non verificato

- Interfaccia React, router, editor, anteprima Three.js, stili Tailwind.
- Generazione dei solidi con Manifold (porta di `jH`): richiede `manifold-3d`.
- Testo reale con opentype.js e i font TTF: la geometria dei glifi non è verificata.
- Esportazione PNG e PDF (DOM/canvas, jsPDF), salvataggio IndexedDB, service worker e PWA.
- Vettorizzazione da foto lato canvas (ridimensionamento e sfocatura).

Questi punti richiedono `npm install` e un browser: vanno fatti in una sessione con rete.

## Differenze volute rispetto all'originale

- `parseProject` rifiuta anche file senza `design.elements` (l'originale li accettava).

## Registro modifiche della copia di lavoro

### Fase 1 (parziale) – forme della tessera (moduli puri)
- `src/domain/types.ts`: nuovo `CardShape` e `card.shape` **facoltativo** (assente o valore ignoto = rettangolo arrotondato, come prima).
- `src/geometry/shapes.ts` (nuovo): contorni di cerchio, ovale, arco, cuore, stella, bordo ondulato, esagono, ottagono; riduzione del contorno con rimozione dei cappi e verifica geometrica.
- `src/geometry/cardPaths.ts`: per le nuove forme `cardOutlinePath` e `edgeParts` usano i contorni nuovi; per la forma originale il codice è invariato. Sulle forme non rettangolari la cornice "angoli" è resa come cornice semplice; una cornice o un bordo non realizzabile (riduzione troppo grande) viene omesso.
- `tests/unit/shapes.test.ts` (nuovo, 57 test). Golden originali **non modificati** (SHA-256 invariati). Test totali: 136 (79 originali + 57 nuovi), tutti superati.
- Non fatto: interfaccia, anteprima 3D, solidi Manifold (richiedono i sorgenti del build e npm), icone, SVG, supporti.

### Fase 1 (parziale) – import SVG e catalogo icone (moduli puri)
- `src/import/svgImport.ts` (nuovo): `importSvg(testo)` legge un SVG con un analizzatore XML interno (niente DOM) e lo riduce a un solo percorso riempito `{ d, vbW, vbH, fillRule }` normalizzato a 256. Converte path, rect (anche arrotondati), circle, ellipse, polygon, polyline, gruppi e trasformazioni. Non convertiti e **segnalati con avviso**: tratti, gradienti/pattern (la forma resta, piena), testo, immagini, `use`, CSS, maschere/filtri, opacità. Rifiutati per sicurezza: script, foreignObject, gestori di eventi, riferimenti esterni, ENTITY e DOCTYPE con sottoinsieme interno. Limiti su dimensione, elementi, annidamento, lunghezza e segmenti. Non lancia mai eccezioni. Anche `iconToSvg` (anteprima sicura) e `svgIconToElement` (inserimento nel progetto con `iconElement`).
- `src/domain/iconCatalog.ts` (nuovo): categorie (animali, orsetti, stelle, lune, giochi, simboli, casa e famiglia, neonati, decorazioni, cuori, natura, matrimonio, eventi, personalizzate), parole chiave italiane per le 74 icone esistenti, ricerca (senza accenti, più parole, prefissi, errori di battitura), filtri per categoria/gruppo/origine, paginazione, conteggi, preferiti/recenti, icone personalizzate da SVG importati, `catalogIconToElement`. `icons.ts` e `icons.data.ts` **non modificati**.
- Test nuovi: `svgImport.test.ts` (26) e `iconCatalog.test.ts` (20). Totale: 182 test, tutti superati.
- Limiti noti: il catalogo contiene solo le 74 icone esistenti (la categoria "Orsetti" ne ha 1); le nuove icone non sono state aggiunte perché licenza e qualità vanno verificate prima. L'import SVG unisce tutte le forme in un unico percorso: le sovrapposizioni parziali possono creare buchi (segnalato).

### Fase 1 – verifica e completamento dei moduli (ramo `fase1-moduli`)
- `src/import/svgImport.ts`: aggiunti fogli di stile semplici (`tag`, `.classe`, `#id`; le @-regole e i selettori complessi sono segnalati e non applicati), `<use>`/`<symbol>` con blocco dei riferimenti circolari e limite `maxUses`, ignorati gli sfondi bianchi (con avviso), sicurezza rafforzata (URL offuscati con spazi/tab/entità, `@import`, `url()` esterni in CSS e attributi, `expression()`).
- Test: 188 (prima 182). Verificati in locale: `npm test`, controllo sha256 dei golden, tsc con stub di `@types/node`. La CI su GitHub non è ancora stata eseguita.
- `.github/workflows/ci.yml` va nella **root del repository** (non nella sottocartella) con `working-directory: memory-card-studio-dev`.

### Fase 2 – moduli geometrici dei supporti (bozza, non ancora committata)
- Nuovi moduli puri in `src/geometry/supports/`: `common.ts` (tipi, validazione, stabilità), `tableStand.ts` (supporto da tavolo), `wallMount.ts` (supporto da parete con asole a goccia), `easelStand.ts` (cavalletto rimovibile con pinza sul bordo superiore).
- Ogni supporto restituisce profili piani estrusi (vista laterale o frontale, Y verso l'alto, mm) più metriche, avvisi e ipotesi. Nessuna mesh, nessun export STL/3MF dei supporti in questa fase.
- Lo spessore della scheda per le fessure è lo spessore massimo effettivo (base + rilievo più alto), vedi `cardDimsFromDesign`.
- Le verifiche di stabilità sono GEOMETRICHE (equilibrio statico di corpi rigidi, densità uniforme, contatti ideali); non sostituiscono la prova sul pezzo stampato (vedi `STABILITY_ASSUMPTIONS`).
- Forme non rettangolari: i supporti usano solo il rettangolo d'ingombro (larghezza × altezza). `shapeWarnings` misura sul contorno reale (`shapeOutline`) se i lati che servono al supporto sono piatti e se la forma arriva ai bordi del rettangolo, e restituisce avvisi in `warnings` (cerchio, ovale, cuore, stella; per misura anche ondulata, esagono e, per il cavalletto, arco). Rettangolo, ottagono e forme sconosciute non generano avvisi. La geometria dei supporti non cambia con la forma.
- `cornerRadius` (facoltativo in `CardDims`, propagato da `cardDimsFromSettings`/`cardDimsFromDesign` solo se presente): serve all'analisi di arco e ondulata, il cui bordo inferiore rettilineo si accorcia con il raggio (`RADIUS_DEPENDENT_SHAPES`). Senza raggio l'analisi usa angoli vivi e lo dichiara con un avviso; non c'è nessun valore di default e la geometria dei supporti non cambia.
- Test: `supportsCommon`, `tableStand`, `wallMount`, `easelStand` (82 nuovi, 270 in totale).
- Nessun file esistente di `src/`, golden, catalogo icone, import SVG o rendering è stato modificato.

### Fase 3 – dai supporti ai solidi stampabili (STL / 3MF / ZIP)
- **3A – fondamenta mesh** (`src/geometry/triangulate.ts`, `extrude.ts`, `meshTools.ts`): triangolazione di profili concavi e con fori (ear clipping con ponti verso i fori, vertici duplicati gestiti per cuneo), estrusione in mesh chiusa (vertici condivisi, triangoli antiorari, volume = area × altezza), validazione (volume con segno, area, spigoli non manifold, triangoli degeneri, estremi), rotazioni proprie, concatenazione. Puro TypeScript, nessuna dipendenza.
- **3B – conversione** (`src/geometry/supports/components.ts`): `partToMesh`, `buildSupportComponents` (colore **esplicito** `#RRGGBB`, nessun predefinito), orientamenti di stampa `in-uso` (tavolo, parete) e `di-fianco` (cavalletto), ingombro dopo l'orientamento, relazione tra le parti (`singola`, `a-contatto`, `sovrapposte`), `layoutOnBed` (piatto 256 × 256 mm, margine 5 mm, distanza 5 mm, avvisi se un ingombro non entra). La geometria dei supporti non viene modificata.
- **3C – esportazione** (`src/export/supportExport.ts`): STL binario **per shell**, 3MF per supporto con parti separate (usa `buildThreeMfFiles` invariato), ZIP organizzato (`<supporto>/<supporto>.3mf`, `<supporto>/stl/NN_parte.stl`, `piatto.3mf` se più supporti entrano sul piatto, `LEGGIMI.txt` con info e avvertenze). Nomi sicuri e unici. Supporti non validi → esportazione rifiutata. Le avvertenze sulle forme non rettangolari vengono riportate senza bloccare.
- **3D – unione booleana (Manifold): NON integrata.** `manifold-3d` non è una dipendenza del progetto e in questo ambiente non è installabile né verificabile (nessuna rete per npm, WASM e CI non provabili). Le parti restano quindi shell separate: le parti impilate della parete si toccano, quelle del cavalletto si sovrappongono, e la loro concatenazione NON è manifold (verificato nei test). Gli STL di un supporto non sono un unico solido unito; il 3MF tiene le parti nello stesso oggetto e lo slicer le unisce. Per un unico STL unito servirà Manifold in una sessione con rete (versione da confrontare con il build originale), con verifica di licenza, WASM e CI.
- Non modificati: `.mcs.json`, `CardModel`, `buildModel`, rendering SVG, catalogo icone, `threeMf.ts`/`stl.ts`/`zip.ts`, golden. I parametri dei supporti restano in memoria. Nessuna interfaccia né anteprima 3D.
- Test: 323 in totale (53 nuovi in Fase 3), tutti superati in locale; tsc con stub di `@types/node` pulito. `npm run typecheck` reale e CI GitHub non eseguibili da questo ambiente.

### Fase 4 – livello applicativo (senza interfaccia): piano, verifiche, scena di anteprima
- **Perché non c'è l'interfaccia React / Three.js.** Il repository contiene solo i moduli puri ricostruiti (`src/domain`, `geometry`, `export`, `import`, `render`, `trace`): i sorgenti dell'interfaccia non esistono (l'app originale è un build compilato), `react`, `three` ecc. non sono dipendenze e qui non è possibile installarle né avviare un browser. Scrivere ora componenti non verificabili sarebbe simulare il risultato. Per questo la Fase 4 consegna la parte che si può fare e provare davvero, pronta da collegare a un'UI.
- `src/app/supportWorkflow.ts`: `SUPPORT_PARAMS` (campi dei tre supporti con etichetta, unità e valore iniziale dei moduli geometrici), `planSupport` (valida, costruisce e controlla; restituisce sempre un esito esplicito `ok`/`errors`, non lancia eccezioni; rifiuta parametri sconosciuti o di tipo sbagliato), `checkExport` (parti attese presenti, coordinate finite, shell chiuse, nessun triangolo degenere, orientamento, ingombro nel piatto, stato dell'unione delle parti, avvisi sulle forme non rettangolari). Il testo non dice mai "pronto per la stampa": le verifiche sono geometriche.
- `src/preview/scene.ts`: `buildBedScene` descrive la scena del piatto 256 × 256 mm (card e supporti disposti con `layoutOnBed`, colore e posizione di ogni parte) senza libreria grafica; un visualizzatore dovrà solo disegnare `items`. La card è un **ingombro** (contorno × spessore massimo): rilievi, testo e icone non ci sono (servono i solidi Manifold).
- `src/export/supportExport.ts`: ora ricontrolla le mesh stesse (finite, chiuse, orientate, senza degeneri, colore valido, entro 256 mm) invece di fidarsi del campo `valid`.
- `src/geometry/supports/components.ts`: aggiunto `modelWarnings` (avvertenze del solo modello geometrico). Nessun'altra modifica alla geometria.
- Test: 335 in totale (12 nuovi in Fase 4: errori, parametri, avvisi, scena, integrazione fino allo ZIP, posizione/unità del 3MF).
- Ancora da fare (richiede rete, dipendenze e browser): interfaccia di selezione e parametri, visualizzatore interattivo Three.js, pulsanti di esportazione, unione booleana con Manifold.

### Fase 5 – modello 3D completo della card, con elementi grafici e supporti integrati
**Nuove funzionalità** (tutte moduli puri, senza nuove dipendenze):
- `src/geometry/polygonOps.ts` – operazioni 2D (`resolveFill`, `resolveRegions`, `intersectionArea`, `regionsArea`, `regionProfile`): regola di riempimento `nonzero`/`evenodd`, unione di contorni sovrapposti, sottrazione e intersezione, per arrangiamento planare (noding + numero di avvolgimento). I vertici che si toccano sono separati di 2 µm per ottenere solidi manifold.
- `src/geometry/solids.ts` (`capAt`, `wallsOf`) e `meshTools.weldVertices` – pezzi elementari e saldatura dei vertici.
- `src/geometry/cardMesh.ts` – **`buildCardSolid(model: CardModel)`**: dal modello di `buildModel` al solido reale. Non lancia eccezioni: `{ ok: true, solid } | { ok: false, errors }`.
  - **Base**: contorno reale della forma (angoli arrotondati, cerchio, ovale, cuore, stella, arco…) estruso per `baseThickness`; una sola shell chiusa. Identica al 3MF di riferimento (860 triangoli, 20 338,22 mm³ per il progetto "Benvenuto al mondo").
  - **Rilievo** (`mode: 'rilievo'`): prismi sopra la base, da `baseThickness` a `baseThickness + height`.
  - **Inciso** (`'inciso'`): tasca profonda `engraveDepth` nella base (nessuna parte aggiunta, spessore invariato); le isole (es. dentro una "O") restano alla quota piena.
  - **A filo** (`'filo'`): stessa tasca riempita da un intarsio del colore dell'elemento, a filo con la faccia superiore. *Interpretazione nostra: il formato dell'originale non è nei test d'oro.*
  - Icone SVG, elementi del catalogo, testi, bordo e cornici: tutti passano dai percorsi di `CardModel.parts` (posizione, scala e rotazione degli elementi invariate).
  - Parametri configurabili: `baseThickness`, `reliefHeight` (e `relief` per elemento), `engraveDepth`, `cornerRadius`, `shape`, `mode` per elemento.
- `src/geometry/supports/assembly.ts` – montaggio e interferenze: `cardPlacement`, `placeCardInSupport` (card nella posizione d'uso), `checkSupportFit` (la card reale sta nello spazio previsto; nessuna interferenza card ↔ parti; compenetrazioni tra le parti del supporto), `prismOverlapVolume`. Ogni supporto dichiara ora `cardEnvelope` (campo **opzionale** di `SupportModel`, retrocompatibile): l'ingombro della card con spessore effettivo e gioco configurato.
- `src/export/modelExport.ts` – `buildCardThreeMfFiles`, `buildCardStls`, **`exportModelZip({ solid, supports?, project?, date?, layout? })`**: `card/card.3mf`, `card/stl/NN_parte.stl`, una cartella per supporto, `piatto.3mf` (card + supporti sul piatto 256 × 256), `<progetto>.mcs.json` (formato invariato, se fornito), `LEGGIMI.txt`. Usa gli esportatori esistenti senza modificarli; rifiuta le parti non valide controllando le mesh vere. `supportExport.buildSupportFiles` è stata estratta da `exportSupportZip` (che resta invariata).
- `src/app/modelWorkflow.ts` – **`planModel({ design, name, textPath, supports })`**: progetto → card reale → supporti (con `planSupport` della Fase 4, sulle dimensioni reali: spessore = base + rilievo più alto) → montaggio → verifiche. `checkCardExport` dà le verifiche della card. Mai "pronto per la stampa": le verifiche sono geometriche.

**Controlli sulle mesh**: coordinate finite, triangoli degeneri, orientamento (volume positivo), superfici chiuse, spigoli non manifold, dimensioni in mm entro 256 mm, interferenze (rilievi sovrapposti, rilievo sopra un'incisione, elementi che sporgono dal contorno, card ↔ supporto). Errori bloccanti con testo comprensibile (es. "«Titolo» (inciso) esce dal contorno della card di 3,10 mm²"); avvisi per il resto.

**Esempio**
```ts
const plan = planModel({ design, name: 'Benvenuto', textPath, supports: [{ kind: 'tavolo', color: '#2255aa' }] });
if (!plan.ok) throw new Error(plan.errors.join('\n'));
if (!plan.readiness.canExport) console.error(plan.readiness.summary);
const { zip } = await exportModelZip({
  solid: plan.solid,
  supports: plan.supports.map((s) => ({ name: s.kind, components: s.components })),
  project,
});
```

**Limiti ancora presenti**
- Nessuna unione booleana 3D (Manifold non è integrato): le parti restano shell separate che si toccano su facce piane (come nel 3MF di riferimento). Gli STL sono uno per shell e non formano un unico solido; il golden STL dell'originale è invece unito.
- I rilievi dell'originale risultano ridotti di circa 0,01 mm per lato (volumi dell'1–2 % inferiori nel 3MF d'oro); i nostri seguono il contorno esatto. Le triangolazioni differiscono (la base è identica).
- Un'incisione o un elemento a filo non può aprirsi sul bordo: è un errore, non viene tagliato. Un rilievo che sporge è solo un avviso (sbalzo nel vuoto).
- Il controllo card ↔ supporto usa l'ingombro prismatico (spessore massimo), prudente ma non esatto sui rilievi.
- Il testo dipende dal provider dei font (`TextPathProvider`); senza font gli elementi di testo non hanno geometria. Le foto non entrano nel 3D.
- Due contorni che si toccano in un punto vengono separati di 2 µm; contorni più fini di ~0,1 µm non sono risolti.
- Nessuna interfaccia e nessun visualizzatore Three.js (richiedono i sorgenti dell'UI, dipendenze e un browser).
- Test: 388 in totale (53 nuovi in Fase 5).
