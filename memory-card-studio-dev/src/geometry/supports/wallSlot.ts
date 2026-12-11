/**
 * Fissaggio a parete (Fase 8): due asole a goccia (keyhole) scavate DIRETTAMENTE nel retro della
 * scheda. Nessun supporto posteriore e nessuna piastra: la scheda si appende a due viti sporgenti
 * dal muro, entrando con le teste nei cerchi grandi e scorrendo verso il basso.
 *
 * Sezione di una asola (dal retro, z = 0, verso il fronte):
 *
 *   z = 0 … lipThickness              strato di ritenuta: apertura a goccia (cerchio per la testa +
 *                                     fessura stretta per il gambo). Il bordo della fessura trattiene la testa.
 *   z = lipThickness … + channelDepth canale largo (capsula) in cui la testa scorre.
 *   sopra                             fondo pieno di almeno `floor` mm verso il fronte della scheda.
 *
 * Servono quindi `lipThickness + channelDepth + floor` mm di base: `minBaseThickness`.
 * Il modulo NON valuta la tenuta del muro, della vite o il carico: dà solo la geometria.
 */
import type { Polygon } from '../flatten.ts';
import { SupportError, capsulePolygon, checkRange, keyholePolygon, resolveParams, throwIfIssues } from './common.ts';

export interface WallSlotParams {
  /** Diametro della testa della vite, in mm. */
  screwHeadDiameter: number;
  /** Diametro del gambo, in mm. */
  screwShankDiameter: number;
  /** Altezza della testa, in mm (ipotesi modificabile). */
  screwHeadHeight: number;
  /** Gioco per lato, in mm. */
  clearance: number;
  /** Spessore dello strato di ritenuta, in mm. */
  lipThickness: number;
  /** Fondo pieno minimo verso il fronte, in mm. */
  floor: number;
  /** Lunghezza della fessura (corsa della vite), in mm. */
  slotLength: number;
  /** Distanza tra le due viti in mm; 'auto' = metà della larghezza. */
  screwSpacing: number | 'auto';
  /** Distanza della cima della fessura dal bordo superiore della scheda, in mm. */
  topMargin: number;
  /**
   * Posizione di ogni asola (Fase 8): X del centro, in mm dal bordo sinistro della scheda, e Y del
   * centro del cerchio d'ingresso, in mm dal bordo inferiore. 'auto' = posizione calcolata
   * (simmetrica, a `screwSpacing` di distanza, `topMargin` sotto il bordo superiore).
   */
  slot1X: number | 'auto';
  slot1Y: number | 'auto';
  slot2X: number | 'auto';
  slot2Y: number | 'auto';
  /** Parete minima tra l'asola e il contorno della scheda, in mm. */
  minWall: number;
}

export const WALL_SLOT_DEFAULTS: Readonly<WallSlotParams> = {
  screwHeadDiameter: 7,
  screwShankDiameter: 3.5,
  screwHeadHeight: 2.2,
  clearance: 0.3,
  lipThickness: 0.8,
  floor: 1.2,
  slotLength: 8,
  screwSpacing: 'auto',
  topMargin: 8,
  slot1X: 'auto',
  slot1Y: 'auto',
  slot2X: 'auto',
  slot2Y: 'auto',
  minWall: 1.2,
};

export interface WallSlotPockets {
  /** Aperture a goccia sul retro (z da 0 a `lipThickness`), nel sistema della scheda (x, y in mm, y in alto). */
  lip: Polygon[];
  /** Canali larghi (z da `lipThickness` a `lipThickness + channelDepth`). */
  channel: Polygon[];
  /** Canali allargati della parete minima: devono stare dentro il contorno della scheda. */
  guard: Polygon[];
  lipThickness: number;
  channelDepth: number;
  metrics: { centres: { x: number; y: number }[]; spacing: number; headOpening: number; slotWidth: number; slotLength: number; firstScrewHeight: number; totalDepth: number; minBase: number };
}

export interface WallSlotCard {
  width: number;
  height: number;
  baseThickness: number;
}

/** Posizioni calcolate di default (cerchio d'ingresso di ciascuna asola, coordinate scheda con Y dal basso). */
export function defaultSlotCentres(card: WallSlotCard, params: WallSlotParams = WALL_SLOT_DEFAULTS): { x: [number, number]; y: [number, number] } {
  const g = geometry(card, { ...params, slot1X: 'auto', slot2X: 'auto', slot1Y: 'auto', slot2Y: 'auto' });
  return { x: g.xs, y: g.ys };
}

const LIMITS = {
  head: [3, 20], shank: [1.5, 10], headHeight: [1, 8], clearance: [0.1, 1], lip: [0.6, 5], floor: [0.8, 6], slot: [4, 40], spacing: [10, 200], top: [3, 60], wall: [0.8, 6],
} as const;

/** Il canale è più largo dell'apertura a goccia: la testa scorre libera e i bordi non coincidono mai. */
export const CHANNEL_EXTRA = 0.4;

export const minBaseThickness = (p: WallSlotParams = WALL_SLOT_DEFAULTS): number => p.lipThickness + (p.screwHeadHeight + p.clearance) + p.floor;

export function validateWallSlot(card: WallSlotCard, params: WallSlotParams = WALL_SLOT_DEFAULTS): string[] {
  const issues: string[] = [];
  checkRange(issues, 'Diametro testa vite', params.screwHeadDiameter, ...LIMITS.head);
  checkRange(issues, 'Diametro gambo vite', params.screwShankDiameter, ...LIMITS.shank);
  checkRange(issues, 'Altezza testa vite', params.screwHeadHeight, ...LIMITS.headHeight);
  checkRange(issues, 'Gioco', params.clearance, ...LIMITS.clearance);
  checkRange(issues, 'Spessore strato di ritenuta', params.lipThickness, ...LIMITS.lip);
  checkRange(issues, 'Fondo pieno', params.floor, ...LIMITS.floor);
  checkRange(issues, 'Lunghezza della fessura', params.slotLength, ...LIMITS.slot);
  checkRange(issues, 'Distanza dal bordo superiore', params.topMargin, ...LIMITS.top);
  checkRange(issues, 'Parete minima', params.minWall, ...LIMITS.wall);
  if (params.screwSpacing !== 'auto') checkRange(issues, 'Distanza tra le viti', params.screwSpacing, ...LIMITS.spacing);
  if (issues.length > 0) return issues;
  if (params.screwShankDiameter >= params.screwHeadDiameter) issues.push('Il gambo della vite deve essere più stretto della testa.');
  if (params.lipThickness < 0.8) issues.push(`Strato di ritenuta ${params.lipThickness} mm: sotto 0,8 mm si rompe facilmente.`);
  const g = geometry(card, params);
  const need = minBaseThickness(params);
  if (card.baseThickness < need - 1e-9) {
    issues.push(`La base della scheda (${card.baseThickness} mm) è troppo sottile per l'asola nel retro: servono almeno ${need.toFixed(1)} mm (${params.lipThickness} di ritenuta + ${(params.screwHeadHeight + params.clearance).toFixed(1)} per la testa + ${params.floor} di fondo). Aumenta lo spessore della base.`);
  }
  if (params.slot1X !== 'auto') checkRange(issues, 'Asola 1: posizione X', params.slot1X, -1e4, 1e4);
  if (params.slot2X !== 'auto') checkRange(issues, 'Asola 2: posizione X', params.slot2X, -1e4, 1e4);
  if (params.slot1Y !== 'auto') checkRange(issues, 'Asola 1: posizione Y', params.slot1Y, -1e4, 1e4);
  if (params.slot2Y !== 'auto') checkRange(issues, 'Asola 2: posizione Y', params.slot2Y, -1e4, 1e4);
  if (issues.length > 0) return issues;
  const outer = g.headR + CHANNEL_EXTRA + params.minWall;
  g.xs.forEach((x, k) => {
    const y = g.ys[k]!;
    const n = k + 1;
    if (x - outer < -1e-9) issues.push(`Asola ${n}: troppo vicina al bordo sinistro (servono almeno ${outer.toFixed(1)} mm dal centro al bordo, ora ${x.toFixed(1)} mm).`);
    if (x + outer > card.width + 1e-9) issues.push(`Asola ${n}: troppo vicina al bordo destro (centro a ${(card.width - x).toFixed(1)} mm dal bordo, servono ${outer.toFixed(1)} mm).`);
    if (y - outer < -1e-9) issues.push(`Asola ${n}: troppo vicina al bordo inferiore (servono almeno ${outer.toFixed(1)} mm sotto il centro).`);
    if (y + params.slotLength + g.shankHalf + params.minWall > card.height + 1e-9) issues.push(`Asola ${n}: la fessura esce dal bordo superiore (altezza scheda ${card.height} mm, la fessura arriva a ${(y + params.slotLength + g.shankHalf + params.minWall).toFixed(1)} mm).`);
  });
  // Le due asole non si toccano: distanza tra i due segmenti verticali dei canali (con la parete minima).
  const apart = 2 * (g.headR + CHANNEL_EXTRA) + params.minWall;
  const dx = Math.abs(g.xs[1] - g.xs[0]);
  const gapY = Math.max(0, Math.max(g.ys[0]!, g.ys[1]!) - Math.min(g.ys[0]! + params.slotLength, g.ys[1]! + params.slotLength));
  if (Math.hypot(dx, gapY) < apart - 1e-9) issues.push(`Le due asole sono troppo vicine (${Math.hypot(dx, gapY).toFixed(1)} mm): servono almeno ${apart.toFixed(1)} mm tra i canali.`);
  return issues;
}

function geometry(card: WallSlotCard, p: WallSlotParams) {
  const headR = p.screwHeadDiameter / 2 + p.clearance;
  const shankHalf = p.screwShankDiameter / 2 + p.clearance;
  const minSpacing = 2 * headR + p.minWall;
  const autoSpacing = p.screwSpacing === 'auto' ? Math.max(card.width / 2, minSpacing) : p.screwSpacing;
  const slotTopCentre = card.height - p.topMargin - shankHalf; // centro della cappa superiore della fessura
  const autoY = slotTopCentre - p.slotLength;
  const x1 = p.slot1X === 'auto' ? card.width / 2 - autoSpacing / 2 : p.slot1X;
  const x2 = p.slot2X === 'auto' ? card.width / 2 + autoSpacing / 2 : p.slot2X;
  const y1 = p.slot1Y === 'auto' ? autoY : p.slot1Y;
  const y2 = p.slot2Y === 'auto' ? autoY : p.slot2Y;
  // Distanza effettiva: se una sola X è stata scelta a mano, l'altra resta simmetrica rispetto alla scheda.
  const spacing = Math.abs(x2 - x1);
  return { headR, shankHalf, spacing, bigY: autoY, xs: [x1, x2] as [number, number], ys: [y1, y2] as [number, number], autoSpacing };
}

/** Costruisce le tasche nel retro. Lancia SupportError se i parametri non sono validi. */
export function buildWallSlot(card: WallSlotCard, overrides?: Partial<WallSlotParams>): WallSlotPockets {
  const p = resolveParams(WALL_SLOT_DEFAULTS, overrides);
  throwIfIssues('parametro-non-valido', validateWallSlot(card, p));
  const g = geometry(card, p);
  const channelDepth = p.screwHeadHeight + p.clearance;
  if (channelDepth <= 0) throw new SupportError('geometria-non-realizzabile', 'Canale non valido.');
  return {
    lip: g.xs.map((x, k) => keyholePolygon(x, g.ys[k]!, g.headR, g.shankHalf, p.slotLength)),
    channel: g.xs.map((x, k) => capsulePolygon(x, g.ys[k]!, g.ys[k]! + p.slotLength, g.headR + CHANNEL_EXTRA)),
    guard: g.xs.map((x, k) => capsulePolygon(x, g.ys[k]!, g.ys[k]! + p.slotLength, g.headR + CHANNEL_EXTRA + p.minWall)),
    lipThickness: p.lipThickness,
    channelDepth,
    metrics: {
      spacing: g.spacing,
      headOpening: 2 * g.headR,
      slotWidth: 2 * g.shankHalf,
      slotLength: p.slotLength,
      firstScrewHeight: Math.min(g.ys[0]!, g.ys[1]!),
      centres: g.xs.map((x, k) => ({ x, y: g.ys[k]! })),
      totalDepth: p.lipThickness + channelDepth,
      minBase: minBaseThickness(p),
    },
  };
}

/** Disposizione delle asole per disegnarle sulla card (anche se i parametri non sono validi) e problemi trovati. */
export function slotLayout(card: WallSlotCard, overrides?: Partial<WallSlotParams>): {
  centres: { x: number; y: number }[];
  headR: number;
  shankHalf: number;
  slotLength: number;
  issues: string[];
} {
  const p = resolveParams(WALL_SLOT_DEFAULTS, overrides);
  const g = geometry(card, p);
  let issues: string[] = [];
  try {
    issues = validateWallSlot(card, p);
  } catch {
    issues = ['Parametri delle asole non validi.'];
  }
  return { centres: g.xs.map((x, k) => ({ x, y: g.ys[k]! })), headR: g.headR, shankHalf: g.shankHalf, slotLength: p.slotLength, issues };
}
