/**
 * Cavalletti posteriori a incastro (Fase 8, terza parte).
 *
 * Due gambe INDIPENDENTI (pezzi separati dalla card e tra loro), simmetriche a sinistra e a destra,
 * ciascuna una cornice triangolare con apertura interna. Ogni gamba ha una spina che entra in un incavo
 * cieco scavato nel retro della card (nessun foro sul fronte, spessore residuo garantito). Gli incavi
 * sono indipendenti dalle asole per il fissaggio a parete.
 *
 *  - Variante «attrito» (predefinita): spina rettangolare con nervature di ritenuta; l'incavo è più
 *    largo della spina di `tolerance` per lato e le nervature interferiscono di `ribInterference`.
 *  - Variante «gravità» (base card ≥ 4,5 mm): spina a fungo + incavo a serratura. Si infila nella parte
 *    larga (in basso) e la card scende di `travel` mm: la testa resta dietro il labbro dell'incavo e
 *    la card non si sfila senza essere alzata.
 *
 * Sistema della card (mesh): X da sinistra, Y dal basso (verso l'alto), Z = 0 sul retro.
 * Sistema del supporto: X larghezza (0 al centro della card), Y alto, Z verso chi guarda. La card poggia
 * sullo spigolo posteriore-inferiore ed è inclinata all'indietro di `tiltDeg`.
 */
import type { Polygon } from '../flatten.ts';
import { boundsOf, pointInPolygon, signedArea } from '../shapes.ts';
import {
  type CardDims,
  type Mass,
  type SocketSpec,
  type SupportModel,
  type SupportPart,
  STABILITY_ASSUMPTIONS,
  SupportError,
  BED_SIZE,
  MARGIN_EPSILON,
  bedWarning,
  checkRange,
  combineMasses,
  plaGrams,
  resolveParams,
  sideMass,
  stabilityOf,
  throwIfIssues,
  tiltedCardEnvelope,
  tiltedPoint,
  toRad,
  validateCardDims,
} from './common.ts';

export type PegVariant = 'attrito' | 'gravita';

export interface PegParams {
  /** 'attrito': spina con nervature; 'gravita': spina a fungo + incavo a serratura (base ≥ 4,5 mm). */
  variant: PegVariant;
  /** Inclinazione della card rispetto alla verticale, in gradi. */
  tiltDeg: number;
  /** Tolleranza (gioco per lato) tra spina e incavo, in mm. Regolabile: dipende dalla stampante. */
  tolerance: number;
  /** Interferenza delle nervature di ritenuta oltre l'incavo, in mm (0 = nessuna nervatura). Solo 'attrito'. */
  ribInterference: number;
  /** Distanza tra gli assi delle due gambe, in mm; 'auto' = massima compatibile con la forma. */
  legSpan: number | 'auto';
  /** Spessore delle gambe (lungo X), in mm; 'auto' = larghezza della spina + 6 mm. */
  legThickness: number | 'auto';
  /** Larghezza della spina (X), in mm; 'auto' = 10 % della larghezza della card (6–10 mm). */
  pegWidth: number | 'auto';
  /** Altezza della spina (lungo la card), in mm; 'auto' = 14 % dell'altezza (10–16 mm). */
  pegHeight: number | 'auto';
  /** Quota del centro della spina dal bordo inferiore della card, in mm; 'auto' = scelta dalla forma. */
  pegY: number | 'auto';
  /** Profondità degli incavi nel retro, in mm; 'auto' = quanto consente la base lasciando la parete residua. */
  socketDepth: number | 'auto';
  /** Spessore minimo che resta davanti all'incavo (verso il fronte), in mm: nessuna perforazione. */
  residualWall: number;
  /** Corsa di scorrimento della serratura, in mm. Solo 'gravita'. */
  travel: number;
  /** Larghezza dei montanti della cornice, in mm. */
  memberWidth: number;
  /** Larghezza della sommità della gamba (dietro la card), in mm. */
  topWidth: number;
  /** Parete minima stampabile, in mm. */
  minWall: number;
  /** Margine minimo tra baricentro e bordi dell'appoggio, in mm. */
  stabilityMargin: number;
}

export const PEG_DEFAULTS: Readonly<PegParams> = {
  variant: 'attrito',
  tiltDeg: 20,
  tolerance: 0.25,
  ribInterference: 0.15,
  legSpan: 'auto',
  legThickness: 'auto',
  pegWidth: 'auto',
  pegHeight: 'auto',
  pegY: 'auto',
  socketDepth: 'auto',
  residualWall: 1.2,
  travel: 6,
  memberWidth: 5,
  topWidth: 6,
  minWall: 1.2,
  stabilityMargin: 5,
};

export const PEG_VARIANTS: readonly PegVariant[] = ['attrito', 'gravita'];

const LIMITS = {
  tiltDeg: [5, 40],
  tolerance: [0.05, 0.8],
  ribInterference: [0, 0.6],
  legSpan: [20, BED_SIZE],
  legThickness: [6, 40],
  pegWidth: [4, 20],
  pegHeight: [6, 30],
  pegY: [5, 400],
  socketDepth: [1.5, 12],
  residualWall: [0.8, 6],
  travel: [2, 15],
  memberWidth: [2.4, 20],
  topWidth: [2.4, 30],
  minWall: [0.8, 5],
  stabilityMargin: [0, 50],
} as const;

/** Profondità del labbro (strato stretto) della serratura, in mm. */
const LIP = 1.2;
/** Altezza della testa del fungo, in mm. */
const HEAD_H = 1.6;
/** Gioco in profondità (tra la testa e il soffitto del canale; tra la punta della spina e il fondo dell'incavo), in mm. */
const END_GAP = 0.4;
/** Spina incassata nella gamba, in mm. */
const EMBED = 2;
const CHANNEL_SLACK = 0.4;

type Pt = [number, number];

export interface PegLayout {
  variant: PegVariant;
  /** Centri delle due spine in X mesh della card (sinistra, destra). */
  xs: [number, number];
  /** Quota Y (mesh) del centro della spina nella posizione d'uso. */
  pegY: number;
  pegWidth: number;
  pegHeight: number;
  /** Solo 'gravita': larghezza del collo e altezza della testa. */
  neckWidth: number;
  headHeight: number;
  depth: number;
  tolerance: number;
  travel: number;
  span: number;
  sockets: SocketSpec;
}

// ---------------------------------------------------------------------------------------------
// Contorno in coordinate mesh
// ---------------------------------------------------------------------------------------------

/** Contorno antiorario della card in coordinate mesh (X da sinistra, Y dal basso). */
export function meshOutline(card: Pick<CardDims, 'width' | 'height' | 'outline'>): Polygon {
  if (!card.outline || card.outline.length < 3) {
    return [[0, 0], [card.width, 0], [card.width, card.height], [0, card.height]];
  }
  const p = card.outline.map(([x, y]): Pt => [x, card.height - y]);
  return signedArea(p) < 0 ? p.reverse() : p;
}

/** Vero se il rettangolo [x0,x1]×[y0,y1] sta dentro il contorno (campionando bordi e interno). */
export function rectInside(outline: Polygon, x0: number, x1: number, y0: number, y1: number): boolean {
  const n = 8;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      const x = x0 + ((x1 - x0) * i) / n;
      const y = y0 + ((y1 - y0) * j) / n;
      if (!pointInPolygon([x, y], outline as [number, number][])) return false;
    }
  }
  return true;
}

function polygonCentroid(poly: Polygon): { x: number; y: number; area: number } {
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i]!;
    const [x1, y1] = poly[(i + 1) % poly.length]!;
    const cr = x0 * y1 - x1 * y0;
    a2 += cr;
    cx += (x0 + x1) * cr;
    cy += (y0 + y1) * cr;
  }
  return { x: cx / (3 * a2), y: cy / (3 * a2), area: Math.abs(a2) / 2 };
}

// ---------------------------------------------------------------------------------------------
// Validazione
// ---------------------------------------------------------------------------------------------

/** Profondità dell'incavo per la variante e la base data (senza controllare i limiti). */
export function socketDepthOf(variant: PegVariant, baseThickness: number, p: Pick<PegParams, 'socketDepth' | 'residualWall'>): number {
  if (variant === 'gravita') return LIP + 0.2 + HEAD_H + 0.3; // labbro + gioco + testa + gioco del canale
  return p.socketDepth === 'auto' ? Math.min(3, baseThickness - p.residualWall) : p.socketDepth;
}

/** Base minima della card necessaria per la variante (con i parametri dati). */
export function minBaseFor(variant: PegVariant, p: Pick<PegParams, 'socketDepth' | 'residualWall'>): number {
  const depth = variant === 'gravita' ? socketDepthOf('gravita', 99, p) : p.socketDepth === 'auto' ? 2 : p.socketDepth;
  return depth + p.residualWall;
}

export function validatePegEasel(card: CardDims, params: PegParams = PEG_DEFAULTS): string[] {
  const issues = validateCardDims(card);
  if (!PEG_VARIANTS.includes(params.variant)) issues.push(`Variante "${String(params.variant)}" non valida (${PEG_VARIANTS.join(', ')}).`);
  checkRange(issues, 'Inclinazione', params.tiltDeg, ...LIMITS.tiltDeg, '°');
  checkRange(issues, 'Tolleranza', params.tolerance, ...LIMITS.tolerance);
  checkRange(issues, 'Interferenza delle nervature', params.ribInterference, ...LIMITS.ribInterference);
  if (params.legSpan !== 'auto') checkRange(issues, 'Distanza tra le gambe', params.legSpan, ...LIMITS.legSpan);
  if (params.legThickness !== 'auto') checkRange(issues, 'Spessore delle gambe', params.legThickness, ...LIMITS.legThickness);
  if (params.pegWidth !== 'auto') checkRange(issues, 'Larghezza della spina', params.pegWidth, ...LIMITS.pegWidth);
  if (params.pegHeight !== 'auto') checkRange(issues, 'Altezza della spina', params.pegHeight, ...LIMITS.pegHeight);
  if (params.pegY !== 'auto') checkRange(issues, 'Quota della spina', params.pegY, ...LIMITS.pegY);
  if (params.socketDepth !== 'auto') checkRange(issues, 'Profondità degli incavi', params.socketDepth, ...LIMITS.socketDepth);
  checkRange(issues, 'Parete residua davanti all\'incavo', params.residualWall, ...LIMITS.residualWall);
  checkRange(issues, 'Corsa della serratura', params.travel, ...LIMITS.travel);
  checkRange(issues, 'Larghezza dei montanti', params.memberWidth, ...LIMITS.memberWidth);
  checkRange(issues, 'Larghezza della sommità', params.topWidth, ...LIMITS.topWidth);
  checkRange(issues, 'Parete minima', params.minWall, ...LIMITS.minWall);
  checkRange(issues, 'Margine di stabilità', params.stabilityMargin, ...LIMITS.stabilityMargin);
  if (issues.length > 0) return issues;
  if (params.residualWall < params.minWall) issues.push(`Parete residua: ${params.residualWall} mm è sotto la parete minima (${params.minWall} mm).`);
  if (params.memberWidth < params.minWall) issues.push(`Montanti: ${params.memberWidth} mm sono sotto la parete minima (${params.minWall} mm).`);

  const base = card.baseThickness ?? card.thickness;
  const depth = socketDepthOf(params.variant, base, params);
  const need = params.variant === 'attrito' && params.socketDepth === 'auto' ? minBaseFor('attrito', params) : depth + params.residualWall;
  if (base < need - 1e-9) {
    issues.push(
      params.variant === 'gravita'
        ? `La variante a gravità richiede una base di almeno ${need.toFixed(1)} mm (labbro e testa del fungo + ${params.residualWall} mm di parete residua): la base è ${base} mm. Aumenta la base oppure usa la variante «attrito».`
        : `La base della card (${base} mm) è troppo sottile per gli incavi: servono almeno ${(2 + params.residualWall).toFixed(1)} mm (incavo di 2 mm + ${params.residualWall} mm di parete residua) e per la profondità scelta ${need.toFixed(1)} mm.`,
    );
  } else if (params.variant === 'attrito' && depth < 2 - 1e-9) {
    issues.push(`Profondità dell'incavo ${depth.toFixed(1)} mm: sotto 2 mm la spina non tiene.`);
  }
  return issues;
}

// ---------------------------------------------------------------------------------------------
// Disposizione delle spine e degli incavi (indipendente dallo spessore massimo della card)
// ---------------------------------------------------------------------------------------------

const rect = (x0: number, x1: number, y0: number, y1: number): Polygon => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function socketsFor(variant: PegVariant, xc: number, bp: number, pw: number, ph: number, nw: number, hh: number, tol: number, travel: number, depth: number, guardMargin: number): SocketSpec {
  if (variant === 'attrito') {
    const x0 = xc - pw / 2 - tol;
    const x1 = xc + pw / 2 + tol;
    const y0 = bp - ph / 2 - tol;
    const y1 = bp + ph / 2 + tol;
    return {
      layers: [{ from: 0, to: depth, polygons: [rect(x0, x1, y0, y1)] }],
      guard: [rect(x0 - guardMargin, x1 + guardMargin, y0 - guardMargin, y1 + guardMargin)],
      depth,
    };
  }
  // Serratura: entrata larga in basso, fessura stretta verso l'alto per `travel` mm.
  const ex = pw / 2 + tol;
  const nx = nw / 2 + tol;
  const bpE = bp - travel;
  const b0 = bpE - hh / 2 - tol;
  const b1 = bpE + hh / 2 + tol;
  const b2 = bp + hh / 2 + tol;
  const lip: Polygon = [[xc - ex, b0], [xc + ex, b0], [xc + ex, b1], [xc + nx, b1], [xc + nx, b2], [xc - nx, b2], [xc - nx, b1], [xc - ex, b1]];
  const cx0 = xc - ex - CHANNEL_SLACK;
  const cx1 = xc + ex + CHANNEL_SLACK;
  const channel = rect(cx0, cx1, b0 - CHANNEL_SLACK, b2 + CHANNEL_SLACK);
  return {
    layers: [
      { from: 0, to: LIP, polygons: [lip] },
      { from: LIP, to: depth, polygons: [channel] },
    ],
    guard: [rect(cx0 - guardMargin, cx1 + guardMargin, b0 - CHANNEL_SLACK - guardMargin, b2 + CHANNEL_SLACK + guardMargin)],
    depth,
  };
}

const mirrorAbout = (poly: Polygon, cx: number): Polygon => poly.map(([x, y]): Pt => [2 * cx - x, y]).reverse();

/**
 * Posizione e forma di spine e incavi. Dipende solo da contorno, dimensioni e base della card, non dal
 * rilievo: serve a scavare gli incavi PRIMA di costruire la card. Lancia SupportError se la forma non
 * può ospitare due incavi in modo sicuro.
 */
export function planPegLayout(card: Pick<CardDims, 'width' | 'height' | 'outline' | 'baseThickness' | 'thickness'>, params: Partial<PegParams> = {}): PegLayout {
  const p = resolveParams(PEG_DEFAULTS, params);
  const dims = { width: card.width, height: card.height, thickness: card.thickness, baseThickness: card.baseThickness ?? card.thickness, ...(card.outline ? { outline: card.outline } : {}) } as CardDims;
  throwIfIssues('parametro-non-valido', validatePegEasel(dims, p));
  const base = dims.baseThickness!;
  const outline = meshOutline(dims);
  const [bx0, by0, bx1, by1] = boundsOf(outline as [number, number][]);
  const cx = (bx0 + bx1) / 2;
  const bw = bx1 - bx0;
  const h = card.height;
  const depth = socketDepthOf(p.variant, base, p);
  const tol = p.tolerance;
  const pw = p.pegWidth === 'auto' ? Math.min(10, Math.max(6, 0.1 * bw)) : p.pegWidth;
  const ph = p.pegHeight === 'auto' ? Math.min(16, Math.max(10, 0.14 * (by1 - by0))) : p.pegHeight;
  const nw = Math.max(3, Math.round(pw * 0.5 * 10) / 10);
  const hh = Math.min(ph, 8);
  const guardMargin = Math.max(p.minWall, 1.5);
  const legT = p.legThickness === 'auto' ? Math.max(10, pw + 6) : p.legThickness;
  if (legT < pw + 2 * (tol + p.ribInterference) + 2 * p.minWall - 1e-9) {
    throw new SupportError('parametro-non-valido', `Spessore delle gambe ${legT} mm insufficiente per una spina larga ${pw} mm: servono almeno ${(pw + 2 * (tol + p.ribInterference) + 2 * p.minWall).toFixed(1)} mm.`);
  }
  const footprintTop = p.variant === 'attrito' ? ph / 2 + tol : hh / 2 + tol + CHANNEL_SLACK;
  const footprintBottom = p.variant === 'attrito' ? ph / 2 + tol : hh / 2 + tol + CHANNEL_SLACK + p.travel;
  const half = p.variant === 'attrito' ? pw / 2 + tol : pw / 2 + tol + CHANNEL_SLACK;

  const valid = (span: number, bp: number): boolean => {
    for (const sx of [-1, 1]) {
      const xc = cx + (sx * span) / 2;
      const y0 = bp - footprintBottom - guardMargin;
      const y1 = bp + footprintTop + guardMargin;
      if (y0 < by0 || y1 > by1) return false;
      if (!rectInside(outline, xc - half - guardMargin, xc + half + guardMargin, y0, y1)) return false;
    }
    return true;
  };

  const spans: number[] = [];
  if (p.legSpan === 'auto') {
    const sMax = Math.max(legT + 6, bw * 0.6);
    for (let s = sMax; s >= legT + 6 - 1e-9; s -= Math.max(1, bw * 0.03)) spans.push(s);
  } else spans.push(p.legSpan);
  const bps: number[] = [];
  if (p.pegY === 'auto') {
    const pref = by0 + 0.4 * (by1 - by0);
    for (let v = by0 + 0.2 * (by1 - by0); v <= by0 + 0.7 * (by1 - by0); v += Math.max(0.5, 0.01 * (by1 - by0))) bps.push(v);
    bps.sort((a, b) => Math.abs(a - pref) - Math.abs(b - pref));
  } else bps.push(p.pegY);
  let found: { span: number; bp: number } | null = null;
  outer: for (const s of spans) {
    for (const b of bps) {
      if (valid(s, b)) {
        found = { span: s, bp: b };
        break outer;
      }
    }
  }
  if (!found) {
    throw new SupportError(
      'geometria-non-realizzabile',
      p.legSpan === 'auto' && p.pegY === 'auto'
        ? 'La forma della card non offre due zone abbastanza piene e simmetriche per gli incavi dei cavalletti (con la parete minima dal bordo): usa una card più grande, una forma più piena o spine più piccole.'
        : 'Con la distanza tra le gambe e la quota della spina scelte gli incavi escono dal contorno della card o restano troppo vicini al bordo: modifica i valori o usa «auto».',
    );
  }
  if (found.span < legT + 6 - 1e-9) {
    throw new SupportError('geometria-non-realizzabile', `Le gambe (spessore ${legT} mm) si toccherebbero: distanza minima ${(legT + 6).toFixed(1)} mm.`);
  }
  const xl = cx - found.span / 2;
  const xr = cx + found.span / 2;
  const left = socketsFor(p.variant, xl, found.bp, pw, ph, nw, hh, tol, p.travel, depth, guardMargin);
  const right: SocketSpec = {
    layers: socketsFor(p.variant, xr, found.bp, pw, ph, nw, hh, tol, p.travel, depth, guardMargin).layers,
    guard: socketsFor(p.variant, xr, found.bp, pw, ph, nw, hh, tol, p.travel, depth, guardMargin).guard,
    depth,
  };
  void mirrorAbout;
  const sockets: SocketSpec = {
    layers: left.layers.map((l, i) => ({ from: l.from, to: l.to, polygons: [...l.polygons, ...right.layers[i]!.polygons] })),
    guard: [...left.guard, ...right.guard],
    depth,
  };
  return { variant: p.variant, xs: [xl, xr], pegY: found.bp, pegWidth: pw, pegHeight: ph, neckWidth: nw, headHeight: hh, depth, tolerance: tol, travel: p.travel, span: found.span, sockets };
}

// ---------------------------------------------------------------------------------------------
// Gambe
// ---------------------------------------------------------------------------------------------

/** Ritaglia `poly` (convesso, antiorario) con il semipiano {p : n·(p − a) ≥ d}. */
function clipHalfPlane(poly: Pt[], a: Pt, n: Pt, d: number): Pt[] {
  const out: Pt[] = [];
  const f = (q: Pt) => n[0] * (q[0] - a[0]) + n[1] * (q[1] - a[1]) - d;
  for (let i = 0; i < poly.length; i++) {
    const c = poly[i]!;
    const nx = poly[(i + 1) % poly.length]!;
    const fc = f(c);
    const fn = f(nx);
    if (fc >= 0) out.push(c);
    if ((fc >= 0) !== (fn >= 0)) {
      const t = fc / (fc - fn);
      out.push([c[0] + t * (nx[0] - c[0]), c[1] + t * (nx[1] - c[1])]);
    }
  }
  return out;
}

/** Poligono convesso antiorario rimpicciolito di `m` su ogni lato (vuoto se non resta spazio). */
export function insetConvex(poly: Pt[], m: number): Pt[] {
  let out = poly;
  for (let i = 0; i < poly.length && out.length > 2; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n: Pt = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
    out = clipHalfPlane(out, a, n, m);
  }
  return out;
}

export interface PegEaselMetrics extends Record<string, number> {}

/** Costruisce i due cavalletti a incastro. Lancia SupportError se card o parametri non sono validi. */
export function buildPegEasel(card: CardDims, overrides?: Partial<PegParams>): SupportModel {
  const p = resolveParams(PEG_DEFAULTS, overrides);
  const layout = planPegLayout(card, p);
  const t = card.thickness;
  const theta = toRad(p.tiltDeg);
  const sin = Math.sin(theta);
  const cos = Math.cos(theta);
  const shiftY = (t / 2) * sin; // lo spigolo posteriore-inferiore della card poggia sul piano (y = 0)
  const P = (a: number, b: number): Pt => tiltedPoint(a, b, theta, shiftY);
  const aBack = -t / 2;
  const outline = meshOutline(card);
  const [bx0, by0, bx1, by1] = boundsOf(outline as [number, number][]);
  void bx0;
  void bx1;
  const cxMesh = (bx0 + bx1) / 2;
  const pw = layout.pegWidth;
  const ph = layout.pegHeight;
  const bp = layout.pegY;
  const tol = layout.tolerance;
  const legT = p.legThickness === 'auto' ? Math.max(10, pw + 6) : p.legThickness;
  const rib = p.variant === 'attrito' ? p.ribInterference : 0;

  // Sommità della gamba: poco sopra la spina (mai oltre l'altezza della card).
  const pegTop = p.variant === 'attrito' ? ph / 2 : layout.headHeight / 2;
  const bTop = Math.min(card.height, Math.max(25, bp + pegTop + 8));
  const T1 = P(aBack, bTop);
  const T2 = P(aBack - p.topWidth, bTop);
  const Gf = P(aBack, 0);

  // Baricentro della card (contorno reale) e massa
  const cen = polygonCentroid(outline);
  const cardCom = P(0, cen.y);
  const cardMass: Mass = { z: cardCom[0], y: cardCom[1], grams: plaGrams(cen.area * t) };

  // Gamba: quadrilatero (piede posteriore, spigolo della card, sommità) con apertura interna.
  const makeBody = (zR: number): { profile: Polygon[]; hasWindow: boolean } => {
    const outer: Pt[] = [[zR, 0], Gf, T1, T2];
    const inner = insetConvex(outer, p.memberWidth);
    const area = inner.length >= 3 ? Math.abs(signedArea(inner)) : 0;
    if (area < 80) return { profile: [outer], hasWindow: false };
    return { profile: [outer, [...inner].reverse()], hasWindow: true };
  };
  const zRMinGap = 12;
  const zRear0 = T2[0] - zRMinGap;
  const legX = [layout.xs[0] - cxMesh, layout.xs[1] - cxMesh];
  const bodyPart = (id: string, group: string, name: string, x: number, zR: number): SupportPart => ({
    id,
    name,
    plane: 'laterale',
    origin: x - legT / 2,
    extrude: legT,
    group,
    profile: makeBody(zR).profile,
  });

  // Spine (e nervature) come lastre laterali con profilo nel piano (z, y)
  const abRect = (a0: number, a1: number, b0: number, b1: number): Polygon => [P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1)];
  const pegParts = (group: string, side: 'sinistra' | 'destra', x: number): SupportPart[] => {
    const parts: SupportPart[] = [];
    const dpt = layout.depth;
    const add = (id: string, name: string, xc: number, w: number, a0: number, a1: number, b0: number, b1: number) =>
      parts.push({ id: `${group}-${id}`, name: `${name} (${side})`, plane: 'laterale', origin: xc - w / 2, extrude: w, group, profile: [abRect(a0, a1, b0, b1)] });
    if (p.variant === 'attrito') {
      const tip = aBack + dpt - END_GAP;
      add('spina', 'Spina', x, pw, aBack - EMBED, tip, bp - ph / 2, bp + ph / 2);
      if (rib > 0) {
        const ribH = tol + rib; // sporgenza oltre il corpo della spina = gioco + interferenza
        const ribLen = 1.2;
        for (const s of [-1, 1]) {
          for (const a0 of [aBack + 0.4, tip - 0.4 - ribLen]) {
            add(`nerv${s < 0 ? 'S' : 'D'}${a0 === aBack + 0.4 ? '1' : '2'}`, 'Nervatura', x + s * (pw / 2 + ribH / 2 - 0.25), ribH + 0.5, a0, a0 + ribLen, bp - ph / 2, bp + ph / 2);
          }
        }
      }
    } else {
      const aHead0 = aBack + LIP + 0.2;
      const aHead1 = aHead0 + HEAD_H;
      add('collo', 'Collo del fungo', x, layout.neckWidth, aBack - EMBED, aHead1 - 0.3, bp - layout.headHeight / 2, bp + layout.headHeight / 2);
      add('testa', 'Testa del fungo', x, pw, aHead0, aHead1, bp - layout.headHeight / 2, bp + layout.headHeight / 2);
    }
    return parts;
  };

  const legParts = (zR: number): SupportPart[] => [
    bodyPart('gamba-sinistra-corpo', 'gamba-sinistra', 'Gamba (sinistra)', legX[0]!, zR),
    ...pegParts('gamba-sinistra', 'sinistra', legX[0]!),
    bodyPart('gamba-destra-corpo', 'gamba-destra', 'Gamba (destra)', legX[1]!, zR),
    ...pegParts('gamba-destra', 'destra', legX[1]!),
  ];
  const evaluate = (zR: number): Mass => {
    const legs = legParts(zR)
      .map((q) => sideMass(q))
      .filter((m): m is Mass => m !== null);
    return combineMasses([cardMass, ...legs]);
  };

  // Piede posteriore: il baricentro dell'insieme resta davanti ad esso di almeno `stabilityMargin`.
  let zR = zRear0;
  for (let i = 0; i < 300; i++) {
    const com = evaluate(zR);
    const target = Math.min(zRear0, com.z - p.stabilityMargin);
    if (Math.abs(target - zR) < 1e-7) break;
    zR = target;
  }
  if (zRear0 - zR > 300) throw new SupportError('non-stabile', 'Il baricentro dell\'insieme non è raggiungibile con gambe di lunghezza ragionevole: riduci l\'altezza della card o aumenta l\'inclinazione.');
  const parts = legParts(zR);
  const com = evaluate(zR);
  const stability = stabilityOf(com, zR, Gf[0], p.stabilityMargin);
  if (stability.marginRear < -MARGIN_EPSILON || stability.marginFront < -MARGIN_EPSILON) {
    throw new SupportError(
      'non-stabile',
      `Con questi parametri il baricentro cade fuori dall'appoggio (margine anteriore ${stability.marginFront.toFixed(1)} mm, posteriore ${stability.marginRear.toFixed(1)} mm): aumenta l'inclinazione o la lunghezza delle gambe.`,
    );
  }

  const warnings: string[] = [];
  if (stability.marginFront < p.stabilityMargin - MARGIN_EPSILON) {
    warnings.push(`Margine di stabilità anteriore ${stability.marginFront.toFixed(1)} mm, sotto quello richiesto (${p.stabilityMargin} mm): aumenta l'inclinazione.`);
  }
  if (!makeBody(zR).hasWindow) warnings.push('La gamba è troppo piccola per l\'apertura interna: resta piena.');
  if (p.variant === 'attrito' && rib === 0) warnings.push('Nervature disattivate: la spina tiene solo per il gioco di stampa; con tolleranza alta la card può sfilarsi.');
  if (p.variant === 'attrito' && layout.depth < 2.5) warnings.push(`Incavo profondo ${layout.depth.toFixed(1)} mm: la ritenuta è modesta; con una base più spessa la spina entra più a fondo.`);
  const legLength = Gf[0] - zR;
  const bed = bedWarning('Gamba del cavalletto', legLength, bTop / cos + legT);
  if (bed) warnings.push(bed);
  if (!card.outline && (by1 - by0) !== card.height) warnings.push('Contorno non standard.');

  return {
    kind: 'incastro',
    parts,
    independentParts: true,
    interlock: true,
    cardEnvelope: tiltedCardEnvelope(card, [0, 0], theta, shiftY),
    metrics: {
      variant: p.variant === 'attrito' ? 0 : 1,
      tiltDeg: p.tiltDeg,
      tolerance: tol,
      socketDepth: layout.depth,
      residualFront: (card.baseThickness ?? card.thickness) - layout.depth,
      legSpan: layout.span,
      legThickness: legT,
      legLength,
      legHeight: bTop,
      pegWidth: pw,
      pegHeight: ph,
      pegY: bp,
      ribInterference: rib,
      travel: layout.travel,
      shiftY,
    },
    stability,
    warnings,
    assumptions: STABILITY_ASSUMPTIONS,
    sockets: layout.sockets,
  };
}

/** Punto del sistema del supporto → coordinate mesh della card (X da sinistra, Y dal basso, Z dal retro). */
export function supportToCard(model: SupportModel, card: Pick<CardDims, 'width' | 'thickness'>): (x: number, y: number, z: number) => [number, number, number] {
  const env = model.cardEnvelope!;
  const ring = env.profile[0]!;
  const [e0, e1, e2] = [ring[0]!, ring[1]!, ring[2]!];
  const t = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]);
  const h = Math.hypot(e2[0] - e1[0], e2[1] - e1[1]);
  const n: Pt = [(e1[0] - e0[0]) / t, (e1[1] - e0[1]) / t];
  const u: Pt = [(e2[0] - e1[0]) / h, (e2[1] - e1[1]) / h];
  return (x, y, z) => {
    const dz = z - e0[0];
    const dy = y - e0[1];
    return [x + card.width / 2, dz * u[0] + dy * u[1], dz * n[0] + dy * n[1]];
  };
}
