> **Copia di lavoro (`memory-card-studio-dev`).** Derivata da `memory-card-studio-src` (commit `a6336a5`).
> I repository `Memory-Card-Studio` e `memory-card-studio-src`, il sito originale e il backup non vengono modificati da qui.
> CI: `.github/workflows/ci.yml` installa le dipendenze, verifica i checksum dei golden binari (`tests/golden/export/SHA256SUMS`),
> esegue il controllo dei tipi e i test (79 unitari + confronti con `tests/golden/`).

# memory-card-studio-src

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
