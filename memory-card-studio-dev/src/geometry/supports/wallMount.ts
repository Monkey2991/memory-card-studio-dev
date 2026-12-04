/**
 * Supporto da parete: una piastra con tasca in cui la scheda si infila dall'alto, appesa a due viti
 * tramite asole a goccia (keyhole). La scheda non viene modificata e si toglie senza attrezzi.
 *
 * VISTA FRONTALE (x, y; y = 0 al bordo inferiore della piastra), da dietro verso davanti (z):
 *
 *   z = 0 (parete)
 *   ┌ piastra posteriore ┐  rearThickness   asole a goccia: la testa della vite passa dal cerchio
 *   ├ piastra con incavo ┤  headHeight+gioco  grande e scivola nella fessura, dove il gambo resta
 *   ├ telaio a U         ┤  spessore card + 2 gioco   trattenuto dallo strato posteriore; la testa
 *   └ labbri a U         ┘  lipThickness    sta nell'incavo, sotto la scheda.
 *
 * Il telaio a U (aperto in alto) contiene la scheda; i labbri ne coprono `lip` mm lungo i tre
 * bordi, quindi la scheda esce solo verso l'alto.
 *
 * Il modulo NON valuta la tenuta del muro, delle viti o il carico appeso: dà solo la geometria.
 * Ipotesi sulla vite (modificabili): altezza della testa 3 mm, testa tonda o svasata che entra
 * nell'incavo; il valore di default è un'ipotesi, non una misura del progetto.
 */
import {
  type CardDims,
  type SupportModel,
  type SupportPart,
  SUPPORT_COMMON_DEFAULTS,
  SupportError,
  bedWarning,
  capsulePolygon,
  checkRange,
  keyholePolygon,
  rectPolygon,
  resolveParams,
  shapeWarnings,
  throwIfIssues,
  validateCardDims,
} from './common.ts';
import type { Polygon } from '../flatten.ts';

export interface WallMountParams {
  /** Gioco per lato della tasca e delle asole, in mm. */
  clearance: number;
  /** Spessore minimo di parete stampabile, in mm. */
  minWall: number;
  /** Diametro della testa della vite, in mm. */
  screwHeadDiameter: number;
  /** Diametro del gambo della vite, in mm. */
  screwShankDiameter: number;
  /** Altezza della testa della vite, in mm (ipotesi). */
  screwHeadHeight: number;
  /** Spessore dello strato posteriore (quello che trattiene la testa), in mm. */
  rearThickness: number;
  /** Spessore delle pareti laterali e del fondo del telaio, in mm. */
  frameWall: number;
  /** Sovrapposizione dei labbri sulla scheda, in mm. */
  lip: number;
  /** Spessore dello strato dei labbri, in mm. */
  lipThickness: number;
  /** Lunghezza della fessura delle asole (corsa della vite), in mm. */
  slotLength: number;
  /** Distanza tra le due viti in mm; 'auto' = metà della larghezza della scheda (almeno il minimo realizzabile). */
  screwSpacing: number | 'auto';
  /** Distanza della cima delle asole dal bordo superiore della piastra, in mm. */
  topMargin: number;
}

export const WALL_MOUNT_DEFAULTS: Readonly<WallMountParams> = {
  clearance: SUPPORT_COMMON_DEFAULTS.clearance,
  minWall: SUPPORT_COMMON_DEFAULTS.minWall,
  screwHeadDiameter: 7,
  screwShankDiameter: 3.5,
  screwHeadHeight: 3,
  rearThickness: 2,
  frameWall: 2.4,
  lip: 3,
  lipThickness: 1.6,
  slotLength: 10,
  screwSpacing: 'auto',
  topMargin: 6,
};

const LIMITS = {
  clearance: [0.1, 1],
  minWall: [0.8, 5],
  screwHead: [3, 20],
  screwShank: [1.5, 10],
  screwHeadHeight: [1, 10],
  thickness: [0.8, 20],
  lip: [1.5, 30],
  slotLength: [4, 40],
  spacing: [10, 200],
  topMargin: [1, 60],
} as const;

/** Geometrie derivate, calcolate una sola volta e usate sia dalla validazione sia dalla costruzione. */
function layout(card: CardDims, p: WallMountParams) {
  const c = p.clearance;
  const innerW = card.width + 2 * c;
  const plateW = innerW + 2 * p.frameWall;
  const plateH = p.frameWall + card.height + c;
  const headR = p.screwHeadDiameter / 2 + c; // raggio dell'apertura per la testa
  const shankHalf = p.screwShankDiameter / 2 + c; // mezza larghezza della fessura
  const minSpacing = 2 * headR + p.minWall;
  const spacing = p.screwSpacing === 'auto' ? Math.max(card.width / 2, minSpacing) : p.screwSpacing;
  const slotTop = plateH - p.topMargin; // quota del punto più alto della fessura
  const bigCircleY = slotTop - shankHalf - p.slotLength; // centro del cerchio grande
  const recessDepth = p.screwHeadHeight + c;
  const pocketDepth = card.thickness + 2 * c;
  return { c, innerW, plateW, plateH, headR, shankHalf, minSpacing, spacing, slotTop, bigCircleY, recessDepth, pocketDepth };
}

/** Elenco dei problemi di scheda e parametri (vuoto se tutto è valido). Non lancia eccezioni. */
export function validateWallMount(card: CardDims, params: WallMountParams = WALL_MOUNT_DEFAULTS): string[] {
  const issues = validateCardDims(card);
  checkRange(issues, 'Gioco', params.clearance, ...LIMITS.clearance);
  checkRange(issues, 'Parete minima', params.minWall, ...LIMITS.minWall);
  checkRange(issues, 'Diametro testa vite', params.screwHeadDiameter, ...LIMITS.screwHead);
  checkRange(issues, 'Diametro gambo vite', params.screwShankDiameter, ...LIMITS.screwShank);
  checkRange(issues, 'Altezza testa vite', params.screwHeadHeight, ...LIMITS.screwHeadHeight);
  checkRange(issues, 'Spessore strato posteriore', params.rearThickness, ...LIMITS.thickness);
  checkRange(issues, 'Spessore del telaio', params.frameWall, ...LIMITS.thickness);
  checkRange(issues, 'Sovrapposizione dei labbri', params.lip, ...LIMITS.lip);
  checkRange(issues, 'Spessore dei labbri', params.lipThickness, ...LIMITS.thickness);
  checkRange(issues, 'Lunghezza della fessura', params.slotLength, ...LIMITS.slotLength);
  checkRange(issues, 'Distanza dal bordo superiore', params.topMargin, ...LIMITS.topMargin);
  if (params.screwSpacing !== 'auto') checkRange(issues, 'Distanza tra le viti', params.screwSpacing, ...LIMITS.spacing);
  if (issues.length > 0) return issues;

  if (params.screwShankDiameter >= params.screwHeadDiameter) issues.push('Il gambo della vite deve essere più stretto della testa.');
  for (const [label, value] of [
    ['Spessore strato posteriore', params.rearThickness],
    ['Spessore del telaio', params.frameWall],
    ['Spessore dei labbri', params.lipThickness],
  ] as const) {
    if (value < params.minWall) issues.push(`${label}: ${value} mm è sotto la parete minima (${params.minWall} mm).`);
  }
  if (params.lip > card.width / 4) issues.push(`Sovrapposizione dei labbri: ${params.lip} mm supera un quarto della larghezza della scheda (${card.width / 4} mm).`);
  if (issues.length > 0) return issues;

  const g = layout(card, params);
  if (g.spacing < g.minSpacing) issues.push(`Distanza tra le viti: ${g.spacing} mm è troppo piccola, servono almeno ${g.minSpacing.toFixed(1)} mm.`);
  // Le asole devono stare nella piastra con almeno una parete minima dai bordi.
  const edge = g.spacing / 2 + g.headR;
  if (edge + params.minWall > g.plateW / 2) {
    issues.push(`Le asole escono dalla piastra: con distanza ${g.spacing} mm servono almeno ${(2 * (edge + params.minWall)).toFixed(1)} mm di larghezza, la piastra ne ha ${g.plateW.toFixed(1)}.`);
  }
  if (g.bigCircleY - g.headR < params.minWall) {
    issues.push(`Le asole non entrano in altezza: la scheda è troppo bassa (piastra ${g.plateH.toFixed(1)} mm). Riduci la fessura o il margine superiore.`);
  }
  if (g.slotTop <= g.bigCircleY) issues.push('Fessura delle asole non valida.');
  return issues;
}

/** Costruisce il supporto da parete. Lancia SupportError se scheda o parametri non sono validi. */
export function buildWallMount(card: CardDims, overrides?: Partial<WallMountParams>): SupportModel {
  const p = resolveParams(WALL_MOUNT_DEFAULTS, overrides);
  throwIfIssues('parametro-non-valido', validateWallMount(card, p));
  const g = layout(card, p);
  const half = g.plateW / 2;
  const xs = [-g.spacing / 2, g.spacing / 2];

  const plate = (): Polygon => rectPolygon(-half, 0, g.plateW, g.plateH);
  const uShape = (innerHalf: number, innerBottom: number): Polygon => [
    [-half, 0],
    [half, 0],
    [half, g.plateH],
    [innerHalf, g.plateH],
    [innerHalf, innerBottom],
    [-innerHalf, innerBottom],
    [-innerHalf, g.plateH],
    [-half, g.plateH],
  ];

  let z = 0;
  const layer = (id: string, name: string, thickness: number, profile: Polygon[]): SupportPart => {
    const part: SupportPart = { id, name, plane: 'frontale', origin: z, extrude: thickness, profile };
    z += thickness;
    return part;
  };

  const parts: SupportPart[] = [
    layer('piastra-posteriore', 'Piastra posteriore con asole', p.rearThickness, [
      plate(),
      ...xs.map((x) => keyholePolygon(x, g.bigCircleY, g.headR, g.shankHalf, p.slotLength)),
    ]),
    layer('piastra-incavo', 'Strato con incavo per le teste', g.recessDepth, [
      plate(),
      ...xs.map((x) => capsulePolygon(x, g.bigCircleY, g.bigCircleY + p.slotLength, g.headR)),
    ]),
    layer('telaio', 'Telaio a U per la scheda', g.pocketDepth, [uShape(g.innerW / 2, p.frameWall)]),
    layer('labbri', 'Labbri di ritenuta', p.lipThickness, [uShape(card.width / 2 - p.lip, p.frameWall + p.lip)]),
  ];

  const totalThickness = z;
  const warnings: string[] = [...shapeWarnings(card, 'parete')];
  const bed = bedWarning('Piastra del supporto da parete', g.plateW, g.plateH);
  if (bed) warnings.push(bed);
  if (card.height < p.lip + p.frameWall + 10) {
    warnings.push('Scheda molto bassa: i labbri coprono una parte rilevante della faccia anteriore.');
  }
  if (g.recessDepth < p.screwHeadHeight) throw new SupportError('geometria-non-realizzabile', 'Incavo più basso della testa della vite.');

  return {
    kind: 'parete',
    cardEnvelope: {
      id: 'card',
      name: 'Ingombro della card',
      plane: 'frontale',
      origin: p.rearThickness + g.recessDepth + g.c,
      extrude: card.thickness,
      profile: [rectPolygon(-card.width / 2, p.frameWall, card.width, card.height)],
    },
    parts,
    metrics: {
      plateWidth: g.plateW,
      plateHeight: g.plateH,
      totalThickness,
      pocketDepth: g.pocketDepth,
      recessDepth: g.recessDepth,
      screwSpacing: g.spacing,
      headOpeningDiameter: 2 * g.headR,
      slotWidth: 2 * g.shankHalf,
      slotLength: p.slotLength,
      firstScrewHeightFromBottom: g.bigCircleY,
    },
    warnings,
    assumptions: [
      'Solo geometria: la tenuta delle viti, del muro e il carico sopportabile non sono valutati.',
      `Altezza della testa della vite assunta pari a ${p.screwHeadHeight} mm (valore iniziale modificabile, non una misura del progetto).`,
      'Lo strato posteriore trattiene la testa; gli strati sono sovrapposti lungo Z e vanno uniti in un unico pezzo in fase di integrazione.',
    ],
  };
}
