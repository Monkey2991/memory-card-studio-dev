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
  metrics: { spacing: number; headOpening: number; slotWidth: number; slotLength: number; firstScrewHeight: number; totalDepth: number; minBase: number };
}

export interface WallSlotCard {
  width: number;
  height: number;
  baseThickness: number;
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
  if (g.spacing < 2 * (g.headR + CHANNEL_EXTRA) + params.minWall) issues.push(`Distanza tra le viti ${g.spacing.toFixed(1)} mm troppo piccola: servono almeno ${(2 * g.headR + params.minWall).toFixed(1)} mm.`);
  if (g.bigY - g.headR - CHANNEL_EXTRA < params.minWall) issues.push('La scheda è troppo bassa per contenere le asole con questa lunghezza di fessura e questo margine superiore.');
  if (g.spacing / 2 + g.headR + CHANNEL_EXTRA + params.minWall > card.width / 2) issues.push(`Le asole escono dalla scheda: con distanza ${g.spacing.toFixed(1)} mm servono almeno ${(g.spacing + 2 * g.headR + 2 * CHANNEL_EXTRA + 2 * params.minWall).toFixed(1)} mm di larghezza.`);
  return issues;
}

function geometry(card: WallSlotCard, p: WallSlotParams) {
  const headR = p.screwHeadDiameter / 2 + p.clearance;
  const shankHalf = p.screwShankDiameter / 2 + p.clearance;
  const minSpacing = 2 * headR + p.minWall;
  const spacing = p.screwSpacing === 'auto' ? Math.max(card.width / 2, minSpacing) : p.screwSpacing;
  const slotTopCentre = card.height - p.topMargin - shankHalf; // centro della cappa superiore della fessura
  const bigY = slotTopCentre - p.slotLength;
  return { headR, shankHalf, spacing, bigY };
}

/** Costruisce le tasche nel retro. Lancia SupportError se i parametri non sono validi. */
export function buildWallSlot(card: WallSlotCard, overrides?: Partial<WallSlotParams>): WallSlotPockets {
  const p = resolveParams(WALL_SLOT_DEFAULTS, overrides);
  throwIfIssues('parametro-non-valido', validateWallSlot(card, p));
  const g = geometry(card, p);
  const xs = [card.width / 2 - g.spacing / 2, card.width / 2 + g.spacing / 2];
  const channelDepth = p.screwHeadHeight + p.clearance;
  if (channelDepth <= 0) throw new SupportError('geometria-non-realizzabile', 'Canale non valido.');
  return {
    lip: xs.map((x) => keyholePolygon(x, g.bigY, g.headR, g.shankHalf, p.slotLength)),
    channel: xs.map((x) => capsulePolygon(x, g.bigY, g.bigY + p.slotLength, g.headR + CHANNEL_EXTRA)),
    guard: xs.map((x) => capsulePolygon(x, g.bigY, g.bigY + p.slotLength, g.headR + CHANNEL_EXTRA + p.minWall)),
    lipThickness: p.lipThickness,
    channelDepth,
    metrics: {
      spacing: g.spacing,
      headOpening: 2 * g.headR,
      slotWidth: 2 * g.shankHalf,
      slotLength: p.slotLength,
      firstScrewHeight: g.bigY,
      totalDepth: p.lipThickness + channelDepth,
      minBase: minBaseThickness(p),
    },
  };
}
