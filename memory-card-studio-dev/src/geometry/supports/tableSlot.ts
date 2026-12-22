/**
 * Base da tavolo con fessura inclinata (Fase 8, terza parte).
 *
 * Il supporto è SOLO una base: un blocco rettangolare con angoli arrotondati, faccia superiore piana,
 * compatto e spesso, nel quale è scavata una fessura inclinata. La card è un componente separato che
 * si inserisce nella fessura. Nessuno schienale, puntello, lama, clip o pannello.
 *
 * Geometria (vista laterale, sistema del supporto: z verso chi guarda, y verso l'alto):
 *   punto (a, b) del sistema della card inclinata → z = zc + a·cosθ − b·sinθ,  y = yO + b·cosθ + a·sinθ
 *   (a = normale della card verso il fronte, b = lungo l'altezza della card). Il fondo della fessura è il
 *   piano b = 0; le pareti sono i piani a = ±slotWidth/2; l'apertura è tagliata dal piano superiore y = H.
 *   La fessura è una TASCA chiusa ai lati (x = ±slotLength/2): la base ha pareti laterali piene.
 *
 * La lunghezza della fessura segue la corda reale del contorno della card alla profondità d'inserimento,
 * quindi vale per rettangolo, quadrato, cerchio, cuore, stella e SVG personalizzati.
 *
 * Il solido è costruito direttamente come mesh chiusa (non come profilo estruso): angoli arrotondati in
 * pianta e tasca reale non sono ottenibili con una sola estrusione.
 */
import type { Polygon } from '../flatten.ts';
import type { Mesh } from '../mesh.ts';
import { mergeMeshes, validateMesh, weldVertices } from '../meshTools.ts';
import { capAt, wallsOf } from '../solids.ts';
import {
  type CardDims,
  type Mass,
  type SupportModel,
  type SupportPart,
  STABILITY_ASSUMPTIONS,
  SUPPORT_COMMON_DEFAULTS,
  SupportError,
  BED_SIZE,
  MARGIN_EPSILON,
  bedWarning,
  checkRange,
  combineMasses,
  outlineProfile,
  plaGrams,
  resolveParams,
  shapeWarnings,
  stabilityOf,
  throwIfIssues,
  tiltedCardEnvelope,
  toRad,
  validateCardDims,
} from './common.ts';

export interface TableSlotParams {
  /** Inclinazione della fessura (e quindi della card) rispetto alla verticale, in gradi. */
  tiltDeg: number;
  /** Larghezza della fessura in mm; 'auto' = spessore della card + 2 × tolleranza. */
  slotWidth: number | 'auto';
  /** Tolleranza (gioco per lato) tra card e pareti della fessura, in mm. Regolabile: dipende dalla stampante. */
  tolerance: number;
  /** Profondità della fessura misurata lungo l'asse della card, in mm; 'auto' = 25 % dell'altezza (10–30 mm). */
  slotDepth: number | 'auto';
  /** Spessore minimo del fondo sotto il punto più basso della fessura, in mm. */
  floorThickness: number;
  /** Spessore minimo della parete davanti alla fessura, in mm. */
  frontWall: number;
  /** Spessore minimo della parete dietro la fessura, in mm. */
  rearWall: number;
  /** Spessore delle pareti laterali oltre le estremità della fessura, in mm. */
  sideWall: number;
  /** Raggio degli angoli della base in pianta, in mm. */
  cornerRadius: number;
  /** Larghezza della base (X) in mm; 'auto' = lunghezza della fessura + 2 pareti laterali. */
  baseWidth: number | 'auto';
  /** Profondità della base (Z) in mm; 'auto' = quanto serve per la stabilità. */
  baseDepth: number | 'auto';
  /** Altezza della base in mm; 'auto' = fondo + profondità della fessura. */
  baseHeight: number | 'auto';
  /** Parete minima stampabile, in mm. */
  minWall: number;
  /** Margine minimo tra baricentro e bordi dell'appoggio, in mm. */
  stabilityMargin: number;
}

export const TABLE_SLOT_DEFAULTS: Readonly<TableSlotParams> = {
  tiltDeg: 15,
  slotWidth: 'auto',
  tolerance: SUPPORT_COMMON_DEFAULTS.clearance,
  slotDepth: 'auto',
  floorThickness: 3,
  frontWall: 4,
  rearWall: 4,
  sideWall: 5,
  cornerRadius: 6,
  baseWidth: 'auto',
  baseDepth: 'auto',
  baseHeight: 'auto',
  minWall: SUPPORT_COMMON_DEFAULTS.minWall,
  stabilityMargin: 8,
};

const LIMITS = {
  tiltDeg: [5, 40],
  tolerance: [0.05, 1.5],
  slotWidth: [1, 40],
  slotDepth: [5, 60],
  floorThickness: [0.8, 20],
  wall: [0.8, 40],
  cornerRadius: [0, 40],
  base: [20, BED_SIZE],
  baseHeight: [6, 80],
  minWall: [0.8, 5],
  stabilityMargin: [0, 50],
} as const;

/** Parete anteriore della fessura (misurata lungo la card) sotto la quale la card non è trattenuta. */
const MIN_FRONT_LIP = 3;
/** Margine in mm tra la corda della card e la fine della fessura (oltre alla tolleranza). */
const END_MARGIN = 0.5;
const CORNER_SEGMENTS = 12;

const rad = toRad;

/** Elenco dei problemi di scheda e parametri (vuoto se tutto è valido). */
export function validateTableSlot(card: CardDims, params: TableSlotParams = TABLE_SLOT_DEFAULTS): string[] {
  const issues = validateCardDims(card);
  checkRange(issues, 'Inclinazione della fessura', params.tiltDeg, ...LIMITS.tiltDeg, '°');
  checkRange(issues, 'Tolleranza', params.tolerance, ...LIMITS.tolerance);
  if (params.slotWidth !== 'auto') checkRange(issues, 'Larghezza della fessura', params.slotWidth, ...LIMITS.slotWidth);
  if (params.slotDepth !== 'auto') checkRange(issues, 'Profondità della fessura', params.slotDepth, ...LIMITS.slotDepth);
  checkRange(issues, 'Spessore del fondo', params.floorThickness, ...LIMITS.floorThickness);
  checkRange(issues, 'Parete anteriore', params.frontWall, ...LIMITS.wall);
  checkRange(issues, 'Parete posteriore', params.rearWall, ...LIMITS.wall);
  checkRange(issues, 'Pareti laterali', params.sideWall, ...LIMITS.wall);
  checkRange(issues, 'Raggio degli angoli', params.cornerRadius, ...LIMITS.cornerRadius);
  checkRange(issues, 'Parete minima', params.minWall, ...LIMITS.minWall);
  checkRange(issues, 'Margine di stabilità', params.stabilityMargin, ...LIMITS.stabilityMargin);
  if (params.baseWidth !== 'auto') checkRange(issues, 'Larghezza della base', params.baseWidth, ...LIMITS.base);
  if (params.baseDepth !== 'auto') checkRange(issues, 'Profondità della base', params.baseDepth, ...LIMITS.base);
  if (params.baseHeight !== 'auto') checkRange(issues, 'Altezza della base', params.baseHeight, ...LIMITS.baseHeight);
  if (issues.length > 0) return issues;

  for (const [label, v] of [
    ['Spessore del fondo', params.floorThickness],
    ['Parete anteriore', params.frontWall],
    ['Parete posteriore', params.rearWall],
    ['Pareti laterali', params.sideWall],
  ] as const) {
    if (v < params.minWall) issues.push(`${label}: ${v} mm è sotto la parete minima (${params.minWall} mm).`);
  }
  if (params.slotWidth !== 'auto' && params.slotWidth < card.thickness + 0.1) {
    issues.push(`Larghezza della fessura: ${params.slotWidth} mm non basta per una card spessa ${card.thickness.toFixed(2)} mm (servono almeno ${(card.thickness + 0.1).toFixed(2)} mm).`);
  }
  if (params.slotDepth !== 'auto' && params.slotDepth > card.height / 2) {
    issues.push(`Profondità della fessura: ${params.slotDepth} mm supera metà dell'altezza della card (${(card.height / 2).toFixed(1)} mm).`);
  }
  return issues;
}

type V3 = [number, number, number];

/** Rettangolo con angoli arrotondati, antiorario, centrato in (0, zc). Punti [x, z]. */
function roundedRect(xMin: number, xMax: number, zMin: number, zMax: number, radius: number): Polygon {
  const r = Math.max(0, Math.min(radius, (xMax - xMin) / 2 - 1e-6, (zMax - zMin) / 2 - 1e-6));
  if (r < 1e-6) return [[xMin, zMin], [xMax, zMin], [xMax, zMax], [xMin, zMax]];
  const out: Polygon = [];
  const corner = (cx: number, cz: number, a0: number) => {
    for (let i = 0; i <= CORNER_SEGMENTS; i++) {
      const a = a0 + ((Math.PI / 2) * i) / CORNER_SEGMENTS;
      out.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]);
    }
  };
  corner(xMax - r, zMin + r, -Math.PI / 2);
  corner(xMax - r, zMax - r, 0);
  corner(xMin + r, zMax - r, Math.PI / 2);
  corner(xMin + r, zMin + r, Math.PI);
  return out;
}

/** Scambia (u, v, w) → (x = u, y = w, z = v): riflessione, quindi si invertono i triangoli. */
function toSupportAxes(m: Mesh): Mesh {
  const pos = new Float32Array(m.pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = m.pos[i]!;
    pos[i + 1] = m.pos[i + 2]!;
    pos[i + 2] = m.pos[i + 1]!;
  }
  const tri = m.tri.slice();
  for (let i = 0; i < tri.length; i += 3) {
    const t = tri[i + 1]!;
    tri[i + 1] = tri[i + 2]!;
    tri[i + 2] = t;
  }
  return { pos, tri };
}

/** Quadrilatero piano con la normale verso `inside` (punto della cavità): due triangoli. */
function quadFacing(a: V3, b: V3, c: V3, d: V3, inside: V3): Mesh {
  const centre: V3 = [(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4, (a[2] + b[2] + c[2] + d[2]) / 4];
  const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const w: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: V3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const toward = n[0] * (inside[0] - centre[0]) + n[1] * (inside[1] - centre[1]) + n[2] * (inside[2] - centre[2]);
  const pts = toward >= 0 ? [a, b, c, d] : [a, d, c, b];
  const pos = new Float32Array(12);
  pts.forEach((p, i) => pos.set(p, i * 3));
  return { pos, tri: Uint32Array.from([0, 1, 2, 0, 2, 3]) };
}

/** Corda massima (larghezza, mm) del contorno della card per quote b ∈ [0, bMax] dal bordo inferiore, e il suo semiasse. */
function maxHalfChord(card: CardDims, bMax: number): number {
  const prof = outlineProfile(card);
  let half = 0;
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const sl = prof.slice(Math.min((bMax * i) / steps, card.height - 1e-6));
    for (const [x0, x1] of sl) half = Math.max(half, Math.abs(x0), Math.abs(x1));
  }
  return half;
}

export interface SlotGeometry {
  /** Origine del sistema della card in (z, y): punto (a=0, b=0) = centro del bordo inferiore nel fondo della fessura. */
  origin: [number, number];
  slotWidth: number;
  slotDepth: number;
  slotLength: number;
  baseHeight: number;
  zRear: number;
  zFront: number;
  baseWidth: number;
}

/** Costruisce il supporto "base con fessura". Lancia SupportError se la card o i parametri non sono validi. */
export function buildTableSlot(card: CardDims, overrides?: Partial<TableSlotParams>): SupportModel {
  const p = resolveParams(TABLE_SLOT_DEFAULTS, overrides);
  throwIfIssues('parametro-non-valido', validateTableSlot(card, p));

  const theta = rad(p.tiltDeg);
  const sin = Math.sin(theta);
  const cos = Math.cos(theta);
  const tan = Math.tan(theta);
  const s = p.slotWidth === 'auto' ? card.thickness + 2 * p.tolerance : p.slotWidth;
  const tolEff = (s - card.thickness) / 2;
  const d = p.slotDepth === 'auto' ? Math.min(card.height / 2, Math.min(30, Math.max(10, 0.25 * card.height))) : p.slotDepth;

  const bBack = d + (s / 2) * tan; // profondità lungo la parete posteriore
  const bFront = d - (s / 2) * tan; // lungo la parete anteriore
  if (bFront < MIN_FRONT_LIP) {
    throw new SupportError(
      'geometria-non-realizzabile',
      `La parete anteriore della fessura risulterebbe alta ${bFront.toFixed(1)} mm lungo la card (minimo ${MIN_FRONT_LIP} mm): aumenta la profondità della fessura o riduci inclinazione e larghezza.`,
    );
  }

  // Lunghezza della fessura: corda massima del contorno nella zona inserita (+ tolleranza e margine).
  const half = maxHalfChord(card, bBack);
  const prof = outlineProfile(card);
  const widthAtDepth = (() => {
    const sl = prof.slice(Math.min(d, card.height - 1e-6));
    return sl.length === 0 ? 0 : Math.max(...sl.map((q) => q[1])) - Math.min(...sl.map((q) => q[0]));
  })();
  if (widthAtDepth < 12) {
    throw new SupportError('geometria-non-realizzabile', `La forma della card è larga solo ${widthAtDepth.toFixed(1)} mm alla profondità d'inserimento (${d.toFixed(1)} mm): la fessura non può trattenerla in sicurezza.`);
  }
  const slotLength = 2 * (half + tolEff + END_MARGIN);
  const baseWidth = p.baseWidth === 'auto' ? slotLength + 2 * p.sideWall : p.baseWidth;
  if (baseWidth < slotLength + 2 * p.sideWall - 1e-9) {
    throw new SupportError('geometria-non-realizzabile', `Larghezza della base ${baseWidth.toFixed(1)} mm insufficiente: la fessura è lunga ${slotLength.toFixed(1)} mm e servono pareti laterali di ${p.sideWall} mm (minimo ${(slotLength + 2 * p.sideWall).toFixed(1)} mm).`);
  }

  // Quote. Il fondo della fessura (b = 0) ha il punto più basso in a = −s/2.
  const hAuto = p.floorThickness + (s / 2) * sin + d * cos;
  const H = p.baseHeight === 'auto' ? hAuto : p.baseHeight;
  const yO = H - d * cos;
  if (yO - (s / 2) * sin < p.floorThickness - 1e-9) {
    throw new SupportError('geometria-non-realizzabile', `L'altezza della base (${H.toFixed(1)} mm) lascia meno di ${p.floorThickness} mm di fondo sotto la fessura: aumenta l'altezza o riduci la profondità.`);
  }
  const zc = 0;
  const m = (a: number, b: number): [number, number] => [zc + a * cos - b * sin, yO + b * cos + a * sin];
  const P0 = m(-s / 2, 0);
  const F0 = m(s / 2, 0);
  const B = m(-s / 2, bBack);
  const F = m(s / 2, bFront);

  const zFront = F0[0] + p.frontWall;
  const zRearMin = B[0] - p.rearWall;

  // Massa della card (baricentro sull'asse inclinato) e della base (blocco meno fessura).
  const cardMass: Mass = {
    z: m(0, 0)[0] - prof.centroid.y * sin,
    y: m(0, 0)[1] + prof.centroid.y * cos,
    grams: plaGrams(prof.area * card.thickness),
  };
  const slotCentre: [number, number] = [(P0[0] + F0[0] + F[0] + B[0]) / 4, (P0[1] + F0[1] + F[1] + B[1]) / 4];
  const slotArea = 0.5 * Math.abs((F0[0] - P0[0]) * (B[1] - P0[1]) - (B[0] - P0[0]) * (F0[1] - P0[1])) + 0.5 * Math.abs((F0[0] - F[0]) * (B[1] - F[1]) - (B[0] - F[0]) * (F0[1] - F[1]));
  const evaluate = (zRear: number): Mass => {
    const depth = zFront - zRear;
    const block: Mass = { z: (zFront + zRear) / 2, y: H / 2, grams: plaGrams(depth * baseWidth * H) };
    const cavity: Mass = { z: slotCentre[0], y: slotCentre[1], grams: -plaGrams(slotArea * slotLength) };
    return combineMasses([cardMass, block, cavity]);
  };

  let zRear: number;
  if (p.baseDepth === 'auto') {
    let extra = 0;
    for (let i = 0; i < 200; i++) {
      const com = evaluate(zRearMin - extra);
      const needed = Math.max(0, zRearMin - (com.z - p.stabilityMargin));
      if (Math.abs(needed - extra) < 1e-9) break;
      extra = needed;
    }
    zRear = zRearMin - extra;
  } else {
    zRear = zFront - p.baseDepth;
    if (zRear > zRearMin + 1e-9) {
      throw new SupportError('geometria-non-realizzabile', `Profondità della base ${p.baseDepth.toFixed(1)} mm insufficiente: la fessura e le pareti richiedono almeno ${(zFront - zRearMin).toFixed(1)} mm.`);
    }
  }
  const depth = zFront - zRear;
  if (Math.min(baseWidth, depth) < p.cornerRadius * 2) {
    throw new SupportError('parametro-non-valido', `Raggio degli angoli ${p.cornerRadius} mm troppo grande per una base di ${baseWidth.toFixed(1)} × ${depth.toFixed(1)} mm.`);
  }

  // --- Mesh -------------------------------------------------------------------------------
  const ring = roundedRect(-baseWidth / 2, baseWidth / 2, zRear, zFront, p.cornerRadius);
  const L = slotLength / 2;
  // Foro nella faccia superiore, orario (u = x, v = z).
  const hole: Polygon = [[-L, B[0]], [-L, F[0]], [L, F[0]], [L, B[0]]];
  const outer = [
    capAt([ring], 0, 'giu'),
    wallsOf([ring], 0, H, 'sinistra'),
    capAt([ring, hole], H, 'su'),
  ];
  const solid = toSupportAxes(mergeMeshes(outer));
  const inside: V3 = [0, slotCentre[1], slotCentre[0]];
  const pt = (x: number, zy: [number, number]): V3 => [x, zy[1], zy[0]];
  const cavity = [
    quadFacing(pt(-L, P0), pt(L, P0), pt(L, F0), pt(-L, F0), inside), // fondo
    quadFacing(pt(-L, P0), pt(L, P0), pt(L, B), pt(-L, B), inside), // parete posteriore
    quadFacing(pt(-L, F0), pt(L, F0), pt(L, F), pt(-L, F), inside), // parete anteriore
    quadFacing(pt(-L, P0), pt(-L, F0), pt(-L, F), pt(-L, B), inside), // testata sinistra
    quadFacing(pt(L, P0), pt(L, F0), pt(L, F), pt(L, B), inside), // testata destra
  ];
  const mesh = weldVertices(mergeMeshes([solid, ...cavity]));
  const rep = validateMesh(mesh);
  if (!rep.watertight || rep.nonManifoldEdges !== 0 || rep.degenerate !== 0 || !(rep.volume > 0)) {
    throw new SupportError('geometria-non-realizzabile', 'La base con fessura non ha prodotto un solido chiuso valido con questi parametri.');
  }

  const part: SupportPart = { id: 'fessura', name: 'Base con fessura', plane: 'malla', origin: 0, extrude: 0, profile: [], mesh };

  const com = evaluate(zRear);
  const stability = stabilityOf(com, zRear, zFront, p.stabilityMargin);
  if (stability.marginRear < -MARGIN_EPSILON || stability.marginFront < -MARGIN_EPSILON) {
    throw new SupportError('non-stabile', `Con questi parametri il baricentro cade fuori dall'appoggio (margine posteriore ${stability.marginRear.toFixed(1)} mm, anteriore ${stability.marginFront.toFixed(1)} mm): aumenta la profondità della base o usa 'auto'.`);
  }

  const warnings: string[] = [...shapeWarnings(card, 'tavolo')];
  if (stability.marginRear < p.stabilityMargin - MARGIN_EPSILON) {
    warnings.push(`Margine di stabilità posteriore ${stability.marginRear.toFixed(1)} mm, sotto quello richiesto (${p.stabilityMargin} mm).`);
  }
  if (tolEff < 0.1) warnings.push(`Gioco per lato ${tolEff.toFixed(2)} mm: con una stampante poco precisa la card potrebbe non entrare nella fessura.`);
  const bed = bedWarning('Base con fessura', baseWidth, depth);
  if (bed) warnings.push(bed);
  const envelope = tiltedCardEnvelope(card, m(0, 0), theta);

  return {
    kind: 'fessura',
    parts: [part],
    interlock: true,
    cardEnvelope: envelope,
    metrics: {
      slotWidth: s,
      tolerance: tolEff,
      slotDepth: d,
      slotLength,
      baseWidth,
      baseDepth: depth,
      baseHeight: H,
      frontLipLength: bFront,
      residualFloor: P0[1],
      tiltDeg: p.tiltDeg,
      maxOverhangDeg: p.tiltDeg,
      originZ: zc,
      originY: yO,
    },
    stability,
    warnings,
    assumptions: STABILITY_ASSUMPTIONS,
  };
}
