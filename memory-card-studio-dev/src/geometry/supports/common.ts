/**
 * Base comune dei supporti (tavolo, parete, cavalletto).
 *
 * SISTEMA DI COORDINATE dei supporti (millimetri, destrorso):
 *   X = larghezza della scheda (0 al centro), Y = verso l'alto, Z = profondità (+ verso chi guarda
 *   la scheda). Y = 0 è il piano d'appoggio (tavolo) oppure il bordo inferiore della piastra (parete).
 *
 * Ogni parte è un PROFILO PIANO ESTRUSO:
 *   - `plane: 'laterale'`: il profilo è disegnato nella vista di lato, punti [z, y], ed è estruso
 *      lungo X da `origin` a `origin + extrude`;
 *   - `plane: 'frontale'`: il profilo è disegnato nella vista frontale, punti [x, y], ed è estruso
 *      lungo Z da `origin` a `origin + extrude`.
 * I punti usano la stessa convenzione di `Polygon` (src/geometry/flatten.ts): Y verso l'alto.
 * `profile[0]` è il contorno esterno, gli eventuali altri sono fori.
 *
 * Le parti di uno stesso supporto possono sovrapporsi o toccarsi: l'unione booleana non viene
 * eseguita qui (non ci sono ancora i solidi Manifold nelle sorgenti) ed è a carico dell'integrazione.
 *
 * Nessuna funzione di questo file dipende da UI, DOM o dal formato `.mcs.json`.
 */
import type { CardSettings, CardShape, Design } from '../../domain/types.ts';
import { edgeParts } from '../cardPaths.ts';
import type { Polygon } from '../flatten.ts';
import { PLA_DENSITY, type Mesh } from '../mesh.ts';
import { SHAPE_LABELS, boundsOf, isDefaultShape, shapeOutline, signedArea } from '../shapes.ts';

// ---------------------------------------------------------------------------------------------
// Tipi
// ---------------------------------------------------------------------------------------------

export type SupportKind = 'tavolo' | 'parete' | 'cavalletto' | 'fessura' | 'incastro';

export interface SupportPart {
  id: string;
  name: string;
  plane: 'laterale' | 'frontale' | 'malla';
  /**
   * Solo per `plane: 'malla'`: solido già costruito (mesh chiusa nel sistema del supporto, X larghezza,
   * Y alto, Z profondità). `profile` è vuoto ed `extrude` vale 0.
   */
  mesh?: Mesh;
  /** Gruppo di fusione: le parti dello stesso gruppo si fondono in un solo solido (solo con `independentParts`). */
  group?: string;
  /** Posizione di inizio dell'estrusione lungo il suo asse (X per laterale, Z per frontale), in mm. */
  origin: number;
  /** Lunghezza dell'estrusione in mm (> 0). */
  extrude: number;
  profile: Polygon[];
}

/** Esito delle verifiche di stabilità. Vedi STABILITY_ASSUMPTIONS per i limiti del calcolo. */
export interface StabilityReport {
  /** Quota Z del baricentro dell'insieme card + supporto. */
  comZ: number;
  comY: number;
  /** Distanza (mm) del baricentro dal bordo posteriore e anteriore dell'area d'appoggio. Negativa = fuori. */
  marginRear: number;
  marginFront: number;
  /** Angolo (gradi) di inclinazione a cui l'insieme inizia a ribaltarsi all'indietro / in avanti. */
  tipRearDeg: number;
  tipFrontDeg: number;
  /** Vero se il baricentro cade dentro l'area d'appoggio con almeno `stabilityMargin`. */
  withinSupport: boolean;
  /** Massa stimata dell'insieme in grammi. */
  massGrams: number;
}

/** Incavi ciechi da scavare nel retro della card (coordinate mesh della card: X da sinistra, Y dal basso, Z dal retro). */
export interface SocketSpec {
  layers: { from: number; to: number; polygons: Polygon[] }[];
  /** Zona che deve restare dentro il contorno (incavo + parete minima). */
  guard: Polygon[];
  /** Profondità totale dell'incavo (dal retro). */
  depth: number;
}

export interface SupportModel {
  kind: SupportKind;
  parts: SupportPart[];
  /**
   * Vero se le parti sono pezzi VOLUTAMENTE separati (es. due cavalletti indipendenti): si fondono
   * solo quelle dello stesso `group` e i controlli non chiedono un unico solido.
   */
  independentParts?: boolean;
  /** Incavi da scavare nel retro della card (supporti a incastro). */
  sockets?: SocketSpec;
  /** Vero se l'accoppiamento con la card è verificato dal modulo geometrico stesso (spine negli incavi, fessure su contorni non rettangolari): niente controllo prismatico sull'ingombro rettangolare. */
  interlock?: boolean;
  /** Grandezze calcolate (tutte finite). */
  metrics: Record<string, number>;
  /** Presente solo per i supporti appoggiati (tavolo, cavalletto). */
  stability?: StabilityReport;
  /**
   * Ingombro della card nella posizione d'uso, come prisma nello stesso piano delle parti del supporto
   * (spessore effettivo `card.thickness`, centrata nella fessura con il gioco configurato). Serve al
   * controllo delle interferenze e al montaggio; non è una parte da stampare.
   */
  cardEnvelope?: SupportPart;
  warnings: string[];
  /** Ipotesi usate dai calcoli (in italiano): vanno mostrate a chi legge i risultati. */
  assumptions: readonly string[];
}

/** Dimensioni della scheda usate dai supporti (mm). */
export interface CardDims {
  width: number;
  height: number;
  /** Spessore massimo effettivo: base + rilievo più alto. */
  thickness: number;
  /**
   * Forma della scheda, se non è il rettangolo. I supporti usano comunque il rettangolo
   * d'ingombro (larghezza × altezza): la forma serve solo a produrre gli avvisi (vedi shapeWarnings).
   */
  shape?: CardShape;
  /**
   * Raggio degli angoli della scheda (mm), se noto. Serve solo all'analisi della forma: arco e
   * ondulata dipendono dal raggio (accorcia il bordo inferiore rettilineo). Non ha un valore di
   * default: se manca, l'analisi lo segnala (vedi shapeWarnings) e non cambia la geometria dei supporti.
   */
  cornerRadius?: number;
  /**
   * Contorno reale della scheda (coordinate scheda: X da sinistra, Y verso il basso, in mm), se la
   * forma non è il rettangolo. Fase 8: i supporti lo usano per adattare larghezze, posizioni e
   * altezze utili (vedi `outlineProfile`). Senza contorno la scheda vale come rettangolo.
   */
  outline?: [number, number][];
  /** Spessore della sola base (senza rilievi), in mm: serve a dimensionare gli incavi nel retro. */
  baseThickness?: number;
}

export type SupportErrorCode = 'parametro-non-valido' | 'scheda-non-valida' | 'geometria-non-realizzabile' | 'non-stabile';

export class SupportError extends Error {
  code: SupportErrorCode;
  constructor(code: SupportErrorCode, message: string) {
    super(message);
    this.name = 'SupportError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------------------------
// Valori di partenza e limiti (tutti modificabili tramite i parametri di ogni supporto)
// ---------------------------------------------------------------------------------------------

/** Valori iniziali comuni, approvati come predefiniti: ogni supporto li espone e li accetta modificati. */
export const SUPPORT_COMMON_DEFAULTS = {
  /** Inclinazione della scheda rispetto alla verticale, in gradi. */
  tiltDeg: 15,
  /** Gioco per lato negli incastri, in mm. */
  clearance: 0.3,
  /** Spessore minimo di parete stampabile (3 perimetri con ugello 0,4 mm), in mm. */
  minWall: 1.2,
} as const;

/** Intervalli accettati per la scheda: oltre questi limiti i supporti non vengono generati. */
export const CARD_LIMITS = {
  minSide: 20,
  maxSide: 180,
  minThickness: 1,
  maxThickness: 10,
} as const;

/** Piatto di stampa della A1 (mm), come `BED_CENTER * 2` in export/threeMf.ts. */
export const BED_SIZE = 256;

export const STABILITY_ASSUMPTIONS: readonly string[] = [
  'Le verifiche di stabilità sono GEOMETRICHE: equilibrio statico di corpi rigidi sotto gravità, con il baricentro dell\'insieme confrontato con l\'area d\'appoggio.',
  'La card è trattata come un parallelepipedo a densità uniforme (PLA, 1,24 g/cm³) di larghezza × altezza × spessore massimo: bordi, rilievi, fori e forme non rettangolari non sono modellati.',
  'Il supporto è trattato come un corpo pieno a densità uniforme (nessun riempimento ridotto, nessuna cavità interna).',
  'Appoggio su piano orizzontale perfetto e rigido, contatti ideali: attrito, flessione dei pezzi, scorrimento, urti, vibrazioni e piani non perfetti NON sono considerati.',
  'Una verifica geometrica superata non garantisce la stabilità reale: la prova con il pezzo stampato resta necessaria.',
];

// ---------------------------------------------------------------------------------------------
// Validazione
// ---------------------------------------------------------------------------------------------

/** Aggiunge a `issues` un messaggio se `value` non è un numero finito dentro [min, max]. */
export function checkRange(issues: string[], label: string, value: unknown, min: number, max: number, unit = 'mm'): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    issues.push(`${label}: deve essere un numero finito.`);
  } else if (value < min || value > max) {
    issues.push(`${label}: ${value}${unit ? ' ' + unit : ''} è fuori dai limiti consentiti (${min}–${max}${unit ? ' ' + unit : ''}).`);
  }
}

/** Controlla le dimensioni della scheda. Restituisce l'elenco dei problemi (vuoto se è tutto valido). */
export function validateCardDims(card: unknown): string[] {
  const issues: string[] = [];
  if (typeof card !== 'object' || card === null) return ['Scheda: dati mancanti.'];
  const c = card as Partial<Record<keyof CardDims, unknown>>;
  checkRange(issues, 'Larghezza della scheda', c.width, CARD_LIMITS.minSide, CARD_LIMITS.maxSide);
  checkRange(issues, 'Altezza della scheda', c.height, CARD_LIMITS.minSide, CARD_LIMITS.maxSide);
  checkRange(issues, 'Spessore della scheda', c.thickness, CARD_LIMITS.minThickness, CARD_LIMITS.maxThickness);
  // Facoltativo; nessun limite superiore (shapeOutline lo adatta alla scheda), ma non può essere NaN né negativo.
  if (c.cornerRadius !== undefined && (typeof c.cornerRadius !== 'number' || !Number.isFinite(c.cornerRadius) || c.cornerRadius < 0)) {
    issues.push('Raggio degli angoli: deve essere un numero finito e non negativo.');
  }
  return issues;
}

/** Lancia SupportError se ci sono problemi: il messaggio li elenca tutti, uno per riga. */
export function throwIfIssues(code: SupportErrorCode, issues: readonly string[]): void {
  if (issues.length > 0) throw new SupportError(code, issues.join('\n'));
}

/** Unisce i valori predefiniti con quelli passati, ignorando i campi `undefined`. */
export function resolveParams<T extends object>(defaults: Readonly<T>, overrides: Partial<T> | undefined): T {
  const out = { ...defaults } as T;
  for (const key of Object.keys(overrides ?? {}) as (keyof T)[]) {
    const value = overrides![key];
    if (value !== undefined) out[key] = value as T[keyof T];
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Dimensioni della scheda dal progetto
// ---------------------------------------------------------------------------------------------

/**
 * Dimensioni a partire dalle sole impostazioni della scheda. Lo spessore è base + `maxRelief`
 * (di default l'altezza di rilievo predefinita della scheda).
 */
export function cardDimsFromSettings(
  card: Pick<CardSettings, 'width' | 'height' | 'baseThickness' | 'reliefHeight'> & { shape?: CardShape; cornerRadius?: number },
  maxRelief: number = card.reliefHeight,
): CardDims {
  return {
    width: card.width,
    height: card.height,
    thickness: card.baseThickness + Math.max(0, maxRelief),
    baseThickness: card.baseThickness,
    ...(card.shape ? { shape: card.shape } : {}),
    ...(card.shape && !isDefaultShape(card.shape) ? { outline: shapeOutline({ shape: card.shape, width: card.width, height: card.height, cornerRadius: card.cornerRadius ?? 0 }) } : {}),
    // Solo se presente e valido: nessun valore inventato.
    ...(typeof card.cornerRadius === 'number' && Number.isFinite(card.cornerRadius) ? { cornerRadius: card.cornerRadius } : {}),
  };
}

/**
 * Dimensioni con lo SPESSORE MASSIMO EFFETTIVO del progetto: base + il rilievo più alto tra bordo,
 * cornice ed elementi visibili stampati in rilievo o a filo (gli incisi non aggiungono spessore;
 * le foto non entrano nel 3D). Se non c'è nessun rilievo, lo spessore è quello della sola base.
 */
export function cardDimsFromDesign(design: Design): CardDims {
  const { card } = design;
  let maxRelief = 0;
  for (const part of edgeParts(design)) {
    if (part.mode !== 'inciso') maxRelief = Math.max(maxRelief, part.height);
  }
  for (const el of design.elements) {
    if (!el.visible || el.type === 'image' || el.mode === 'inciso') continue;
    maxRelief = Math.max(maxRelief, el.relief ?? card.reliefHeight);
  }
  return cardDimsFromSettings(card, maxRelief);
}

// ---------------------------------------------------------------------------------------------
// Geometria dei profili
// ---------------------------------------------------------------------------------------------

export const toRad = (deg: number): number => (deg * Math.PI) / 180;
export const toDeg = (rad: number): number => (rad * 180) / Math.PI;

/** Area di un profilo (contorno meno fori), in mm². */
export function profileArea(profile: Polygon[]): number {
  return profile.reduce((sum, ring, i) => sum + (i === 0 ? 1 : -1) * Math.abs(signedArea(ring)), 0);
}

/** Baricentro di un profilo (contorno meno fori). `null` se l'area è nulla. */
export function profileCentroid(profile: Polygon[]): [number, number] | null {
  let a = 0;
  let cx = 0;
  let cy = 0;
  profile.forEach((ring, idx) => {
    const sign = idx === 0 ? 1 : -1;
    const area = Math.abs(signedArea(ring));
    let rx = 0;
    let ry = 0;
    let twice = 0;
    for (let i = 0; i < ring.length; i++) {
      const [x0, y0] = ring[i]!;
      const [x1, y1] = ring[(i + 1) % ring.length]!;
      const cross = x0 * y1 - x1 * y0;
      twice += cross;
      rx += (x0 + x1) * cross;
      ry += (y0 + y1) * cross;
    }
    if (twice === 0 || area === 0) return;
    a += sign * area;
    cx += sign * area * (rx / (3 * twice));
    cy += sign * area * (ry / (3 * twice));
  });
  return a > 0 ? [cx / a, cy / a] : null;
}

/** Estremi [minX, minY, maxX, maxY] di un profilo. */
export function profileBounds(profile: Polygon[]): [number, number, number, number] {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of profile) {
    for (const [x, y] of ring) {
      if (x < b[0]) b[0] = x;
      if (y < b[1]) b[1] = y;
      if (x > b[2]) b[2] = x;
      if (y > b[3]) b[3] = y;
    }
  }
  return b;
}

/** Rettangolo antiorario (Y su) con angolo in basso a sinistra in (x, y). */
export const rectPolygon = (x: number, y: number, w: number, h: number): Polygon => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

/** Cerchio antiorario con `steps` lati (multiplo di 4 consigliato). */
export function circlePolygon(cx: number, cy: number, r: number, steps = 32): Polygon {
  const out: Polygon = [];
  for (let i = 0; i < steps; i++) {
    const t = (2 * Math.PI * i) / steps;
    out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  }
  return out;
}

/** Capsula verticale (asola): due semicerchi di raggio `r` con centri a (cx, y0) e (cx, y1), y1 ≥ y0. */
export function capsulePolygon(cx: number, y0: number, y1: number, r: number, steps = 16): Polygon {
  const out: Polygon = [];
  for (let i = 0; i <= steps; i++) {
    const t = Math.PI + (Math.PI * i) / steps; // semicerchio inferiore, da sinistra a destra
    out.push([cx + r * Math.cos(t), y0 + r * Math.sin(t)]);
  }
  for (let i = 0; i <= steps; i++) {
    const t = (Math.PI * i) / steps; // semicerchio superiore, da destra a sinistra
    out.push([cx + r * Math.cos(t), y1 + r * Math.sin(t)]);
  }
  return out;
}

/**
 * Asola a goccia per vite (keyhole): cerchio grande di raggio `bigR` centrato in (cx, cy) per far
 * passare la testa, più una fessura di mezza larghezza `halfSlot` che sale per `slotLength` mm.
 * Richiede 0 < halfSlot < bigR.
 */
export function keyholePolygon(cx: number, cy: number, bigR: number, halfSlot: number, slotLength: number, steps = 32): Polygon {
  const beta = Math.atan2(Math.sqrt(bigR * bigR - halfSlot * halfSlot), halfSlot); // angolo della giunzione destra
  const out: Polygon = [];
  const arc = Math.max(8, Math.round(steps * (2 * Math.PI - 2 * (Math.PI / 2 - beta)) / (2 * Math.PI)));
  for (let i = 0; i <= arc; i++) {
    const t = Math.PI - beta + ((2 * Math.PI - Math.PI + 2 * beta) * i) / arc; // dalla giunzione sinistra a quella destra
    out.push([cx + bigR * Math.cos(t), cy + bigR * Math.sin(t)]);
  }
  const cap = 12;
  for (let i = 0; i <= cap; i++) {
    const t = (Math.PI * i) / cap; // cappa superiore della fessura, da destra a sinistra
    out.push([cx + halfSlot * Math.cos(t), cy + slotLength + halfSlot * Math.sin(t)]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Forme non rettangolari: i supporti usano solo il rettangolo d'ingombro
// ---------------------------------------------------------------------------------------------

export type Side = 'alto' | 'basso' | 'sinistra' | 'destra';

/** Forme il cui contorno dipende da `cornerRadius` (verificato da un test su `shapeOutline`). */
export const RADIUS_DEPENDENT_SHAPES: readonly CardShape[] = ['arco'];

export interface ShapeContact {
  /** Vero se la scheda è il rettangolo (o la forma non è riconosciuta: comportamento originale). */
  isRectangle: boolean;
  /**
   * Raggio degli angoli usato per ricavare il contorno. `null` = non indicato: il contorno è stato
   * calcolato con angoli vivi (raggio 0) e, per arco e ondulata, il risultato è approssimato.
   */
  cornerRadius: number | null;
  /** Vero se il lato ha un tratto rettilineo che poggia sul lato del rettangolo d'ingombro. */
  flat: Record<Side, boolean>;
  /** Distanza (mm) tra il lato del rettangolo e il punto più vicino della forma. */
  gap: Record<Side, number>;
}

/** Un tratto rettilineo conta come "piatto" se è lungo almeno questa frazione del lato del rettangolo. */
export const FLAT_SIDE_RATIO = 0.25;
/** Scostamento massimo (mm) dal lato del rettangolo perché un punto lo tocchi. */
const FLAT_TOLERANCE = 0.05;

/**
 * Misura quanto la forma poggia sui quattro lati del rettangolo d'ingombro, a partire dal contorno
 * reale (`shapeOutline`, Y verso il basso) con il `cornerRadius` effettivo della scheda. Una forma non
 * riconosciuta vale come rettangolo, come nel comportamento originale dell'app. Senza `cornerRadius`
 * il contorno è calcolato con angoli vivi (raggio 0) e `ShapeContact.cornerRadius` vale `null`.
 */
export function analyzeShapeContact(width: number, height: number, shape: string | undefined, cornerRadius?: number): ShapeContact {
  const all: Record<Side, boolean> = { alto: true, basso: true, sinistra: true, destra: true };
  const none: Record<Side, number> = { alto: 0, basso: 0, sinistra: 0, destra: 0 };
  const radius = typeof cornerRadius === 'number' && Number.isFinite(cornerRadius) && cornerRadius >= 0 ? cornerRadius : null;
  if (isDefaultShape(shape)) return { isRectangle: true, cornerRadius: radius, flat: all, gap: none };

  const outline = shapeOutline({ shape: shape as CardShape, width, height, cornerRadius: radius ?? 0 });
  const [minX, minY, maxX, maxY] = boundsOf(outline);
  const gap: Record<Side, number> = { alto: minY, basso: height - maxY, sinistra: minX, destra: width - maxX };
  const extreme: Record<Side, [number, 0 | 1, number]> = {
    alto: [minY, 1, width],
    basso: [maxY, 1, width],
    sinistra: [minX, 0, height],
    destra: [maxX, 0, height],
  };
  const flat = { ...all };
  for (const side of Object.keys(extreme) as Side[]) {
    const [value, axis, length] = extreme[side];
    let run = 0;
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i]!;
      const b = outline[(i + 1) % outline.length]!;
      if (Math.abs(a[axis] - value) <= FLAT_TOLERANCE && Math.abs(b[axis] - value) <= FLAT_TOLERANCE) {
        run += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
    }
    flat[side] = run >= FLAT_SIDE_RATIO * length;
  }
  return { isRectangle: false, cornerRadius: radius, flat, gap };
}

/** Scostamento (mm) oltre il quale la forma "non arriva" al lato del rettangolo. */
const GAP_NOTICEABLE = 0.5;

/**
 * Avvisi sull'uso del rettangolo d'ingombro con una scheda non rettangolare. Nessun avviso se la
 * scheda è un rettangolo. Ogni supporto guarda i lati che gli servono.
 */
export function shapeWarnings(card: Pick<CardDims, 'width' | 'height' | 'shape' | 'cornerRadius'>, usage: SupportKind): string[] {
  if (isDefaultShape(card.shape)) return [];
  const c = analyzeShapeContact(card.width, card.height, card.shape, card.cornerRadius);
  const label = SHAPE_LABELS[card.shape as CardShape] ?? String(card.shape);
  const box = `${card.width} × ${card.height} mm`;
  const out: string[] = [];
  if (c.cornerRadius === null && RADIUS_DEPENDENT_SHAPES.includes(card.shape as CardShape)) {
    out.push(
      `Forma "${label}": il raggio degli angoli non è stato indicato, quindi i lati sono analizzati con angoli vivi (raggio 0); con angoli arrotondati il bordo inferiore rettilineo si accorcia e l'esito può cambiare.`,
    );
  }
  const sides: Side[] = usage === 'tavolo' ? ['basso'] : usage === 'cavalletto' ? ['alto'] : ['basso', 'sinistra', 'destra'];
  const lacking = sides.filter((s) => !c.flat[s]);
  const where = lacking.join(', ');
  if (lacking.length > 0) {
    out.push(
      usage === 'tavolo'
        ? `Forma "${label}": il supporto è calcolato sul rettangolo d'ingombro (${box}), ma il bordo inferiore della scheda non è piatto: toccherà il fondo della fessura solo in uno o due punti. Verifica presa e stabilità sul pezzo stampato.`
        : usage === 'cavalletto'
          ? `Forma "${label}": la pinza è calcolata sul bordo superiore del rettangolo d'ingombro (${box}), ma il bordo superiore della scheda non è piatto: la presa può risultare parziale o instabile.`
          : `Forma "${label}": la tasca e i labbri sono calcolati sul rettangolo d'ingombro (${box}), ma i lati ${where} della scheda non sono rettilinei: i labbri potrebbero non trattenerla.`,
    );
  }
  const gaps = sides.filter((s) => c.gap[s] > GAP_NOTICEABLE);
  if (gaps.length > 0) {
    out.push(
      `Forma "${label}": la scheda non arriva ai lati del rettangolo d'ingombro (${gaps.map((s) => `${s}: ${c.gap[s]!.toFixed(1)} mm`).join(', ')}): la presa reale sarà minore di quella calcolata.`,
    );
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Massa e stabilità (calcoli geometrici: vedi STABILITY_ASSUMPTIONS)
// ---------------------------------------------------------------------------------------------

export interface Mass {
  z: number;
  y: number;
  /** Massa in grammi. */
  grams: number;
}

/** Massa di un parallelepipedo pieno di PLA, in grammi (dimensioni in mm). */
export const plaGrams = (volumeMm3: number): number => (volumeMm3 / 1000) * PLA_DENSITY;

/** Massa e baricentro (nel piano laterale) di una parte laterale estrusa. */
export function sideMass(part: SupportPart): Mass | null {
  if (part.plane !== 'laterale') return null;
  const c = profileCentroid(part.profile);
  if (!c) return null;
  return { z: c[0], y: c[1], grams: plaGrams(profileArea(part.profile) * part.extrude) };
}

export function combineMasses(masses: readonly Mass[]): Mass {
  const grams = masses.reduce((s, m) => s + m.grams, 0);
  if (grams <= 0) return { z: 0, y: 0, grams: 0 };
  return {
    z: masses.reduce((s, m) => s + m.z * m.grams, 0) / grams,
    y: masses.reduce((s, m) => s + m.y * m.grams, 0) / grams,
    grams,
  };
}

/** Tolleranza numerica (mm) nel confronto dei margini: il calcolo 'auto' converge entro ~1e-9. */
export const MARGIN_EPSILON = 1e-6;

/**
 * Confronta il baricentro con l'area d'appoggio [supportMinZ, supportMaxZ] (vista laterale).
 * L'angolo di ribaltamento è atan(margine / altezza del baricentro).
 */
export function stabilityOf(com: Mass, supportMinZ: number, supportMaxZ: number, stabilityMargin: number): StabilityReport {
  const marginRear = com.z - supportMinZ;
  const marginFront = supportMaxZ - com.z;
  const tip = (margin: number): number => (com.y > 0 ? toDeg(Math.atan2(margin, com.y)) : 0);
  return {
    comZ: com.z,
    comY: com.y,
    marginRear,
    marginFront,
    tipRearDeg: tip(marginRear),
    tipFrontDeg: tip(marginFront),
    withinSupport: marginRear >= stabilityMargin - MARGIN_EPSILON && marginFront >= stabilityMargin - MARGIN_EPSILON,
    massGrams: com.grams,
  };
}

// ---------------------------------------------------------------------------------------------
// Controlli di coerenza (usati dai test e dai chiamanti)
// ---------------------------------------------------------------------------------------------

function* numbersIn(value: unknown): Generator<number> {
  if (typeof value === 'number') yield value;
  else if (Array.isArray(value)) for (const v of value) yield* numbersIn(v);
  else if (typeof value === 'object' && value !== null) for (const v of Object.values(value)) yield* numbersIn(v);
}

/** Vero se tutti i numeri del modello (parti, metriche, stabilità) sono finiti. */
export const modelIsFinite = (model: SupportModel): boolean => {
  for (const n of numbersIn({ parts: model.parts, metrics: model.metrics, stability: model.stability })) {
    if (!Number.isFinite(n)) return false;
  }
  return true;
};

/** Avviso se una parte non entra nel piatto di stampa (256 × 256 mm), considerando il lato più lungo. */
export function bedWarning(name: string, sizeA: number, sizeB: number): string | null {
  return sizeA > BED_SIZE || sizeB > BED_SIZE
    ? `${name}: ingombro ${sizeA.toFixed(1)} × ${sizeB.toFixed(1)} mm, oltre il piatto di stampa (${BED_SIZE} × ${BED_SIZE} mm).`
    : null;
}

/** Posizione nel mondo di un punto (a, b) del sistema della card inclinata (vista laterale). */
export function tiltedPoint(a: number, b: number, thetaRad: number, shiftY = 0): [number, number] {
  return [a * Math.cos(thetaRad) - b * Math.sin(thetaRad), a * Math.sin(thetaRad) + b * Math.cos(thetaRad) + shiftY];
}

/** Prisma dell'ingombro della card: rettangolo (spessore × altezza) nel sistema inclinato, orientato antiorario. */
export function tiltedCardEnvelope(card: CardDims, origin: [number, number], thetaRad: number, shiftY = 0): SupportPart {
  const t = card.thickness / 2;
  const corners: [number, number][] = [[-t, 0], [t, 0], [t, card.height], [-t, card.height]];
  const profile = corners.map(([a, b]): [number, number] => {
    const [z, y] = tiltedPoint(a, b, thetaRad, shiftY);
    return [origin[0] + z, origin[1] + y];
  });
  return { id: 'card', name: 'Ingombro della card', plane: 'laterale', origin: -card.width / 2, extrude: card.width, profile: [profile] };
}


// ---------------------------------------------------------------------------------------------
// Profilo della scheda (Fase 8): sezioni verticali e orizzontali del contorno reale
// ---------------------------------------------------------------------------------------------

export interface OutlineProfile {
  width: number;
  height: number;
  /** Quota (dal bordo inferiore, verso l'alto) del punto più basso del contorno sulla verticale x (x centrato). null se la scheda non c'è. */
  bottomAt(x: number): number | null;
  topAt(x: number): number | null;
  /** Intervalli [x0, x1] (x centrato) occupati dalla scheda alla quota y dal basso. */
  slice(y: number): [number, number][];
  /** Area (mm²) e baricentro (x centrato, y dal basso). */
  area: number;
  centroid: { x: number; y: number };
}

/** Sezioni del contorno della scheda. Senza `outline` la scheda è il rettangolo width × height. */
export function outlineProfile(card: Pick<CardDims, 'width' | 'height' | 'outline'>): OutlineProfile {
  const { width: w, height: h } = card;
  const pts = card.outline;
  if (!pts || pts.length < 3) {
    return {
      width: w,
      height: h,
      bottomAt: (x) => (Math.abs(x) <= w / 2 ? 0 : null),
      topAt: (x) => (Math.abs(x) <= w / 2 ? h : null),
      slice: (y) => (y >= 0 && y <= h ? [[-w / 2, w / 2]] : []),
      area: w * h,
      centroid: { x: 0, y: h / 2 },
    };
  }
  // Coordinate: x centrato, y dal basso.
  // Si normalizza sul contorno stesso (centro in X, punto più basso a quota 0): una forma che non riempie il
  // rettangolo d'ingombro (es. un cerchio in una scheda non quadrata) poggia comunque col suo punto più basso.
  const [bx0, , bx1, by1] = boundsOf(pts);
  const P = pts.map(([x, y]): [number, number] => [x - (bx0 + bx1) / 2, by1 - y]);
  const n = P.length;
  const hitsX = (x: number): number[] => {
    const ys: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = P[i]!;
      const b = P[(i + 1) % n]!;
      if ((a[0] <= x && b[0] > x) || (b[0] <= x && a[0] > x)) ys.push(a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]));
    }
    return ys.sort((u, v) => u - v);
  };
  const hitsY = (y: number): number[] => {
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = P[i]!;
      const b = P[(i + 1) % n]!;
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    return xs.sort((u, v) => u - v);
  };
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const a = P[i]!;
    const b = P[(i + 1) % n]!;
    const cr = a[0] * b[1] - b[0] * a[1];
    a2 += cr;
    cx += (a[0] + b[0]) * cr;
    cy += (a[1] + b[1]) * cr;
  }
  const area = Math.abs(a2) / 2;
  const centroid = Math.abs(a2) > 1e-9 ? { x: cx / (3 * a2), y: cy / (3 * a2) } : { x: 0, y: h / 2 };
  return {
    width: w,
    height: h,
    bottomAt: (x) => {
      const ys = hitsX(x);
      return ys.length >= 2 ? ys[0]! : null;
    },
    topAt: (x) => {
      const ys = hitsX(x);
      return ys.length >= 2 ? ys[ys.length - 1]! : null;
    },
    slice: (y) => {
      const xs = hitsY(y);
      const out: [number, number][] = [];
      for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i]!, xs[i + 1]!]);
      return out;
    },
    area,
    centroid,
  };
}

/** Quote utili della scheda sulla fascia x ∈ [x0, x1]: la più alta tra i fondi e la più bassa tra le cime (null se la scheda manca in qualche punto). */
export function usableBand(profile: OutlineProfile, x0: number, x1: number, samples = 9): { bottom: number; top: number } | null {
  let bottom = -Infinity;
  let top = Infinity;
  for (let i = 0; i < samples; i++) {
    const x = x0 + ((x1 - x0) * i) / (samples - 1);
    const b = profile.bottomAt(x);
    const t = profile.topAt(x);
    if (b === null || t === null) return null;
    bottom = Math.max(bottom, b);
    top = Math.min(top, t);
  }
  return top > bottom ? { bottom, top } : null;
}
