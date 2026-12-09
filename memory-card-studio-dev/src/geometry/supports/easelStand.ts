/**
 * Cavalletto a culla (Fase 8): la scheda POGGIA semplicemente sul cavalletto, senza pinze, clip o
 * incastri. Nessun elemento passa davanti alla scheda, tranne un ritegno basso sul bordo inferiore.
 *
 * VISTA LATERALE (z verso chi guarda, y verso l'alto; y = 0 è il piano d'appoggio):
 *
 *                 schienale   ← parallelo al retro della scheda, a `clearance` mm di distanza;
 *                    \  scheda    la scheda vi si appoggia per gravità; più stretto della scheda
 *                     \  |          e alto `restHeight`, quindi il fronte resta tutto libero.
 *                      \ |
 *     ________________ _\|_ ritegno (alto `lipHeight`, davanti al bordo inferiore)
 *     piedistallo (spessore floorThickness, esteso dietro per la stabilità)
 *
 * Le tre parti (piedistallo, schienale, ritegno) sono profili laterali sovrapposti: vanno uniti in un
 * solo pezzo in fase di integrazione. Giacciono nel piano laterale e si stampano di fianco, senza sbalzi.
 *
 * STABILITÀ: il piedistallo si allunga all'indietro finché il baricentro di card + cavalletto cade tra
 * il ritegno e il bordo posteriore con almeno `stabilityMargin`. Verifica geometrica, non una garanzia.
 */
import {
  type CardDims,
  type Mass,
  type SupportModel,
  type SupportPart,
  STABILITY_ASSUMPTIONS,
  SUPPORT_COMMON_DEFAULTS,
  SupportError,
  MARGIN_EPSILON,
  bedWarning,
  checkRange,
  combineMasses,
  plaGrams,
  profileBounds,
  rectPolygon,
  resolveParams,
  shapeWarnings,
  sideMass,
  stabilityOf,
  throwIfIssues,
  tiltedCardEnvelope,
  tiltedPoint,
  toRad,
  validateCardDims,
} from './common.ts';
import type { Polygon } from '../flatten.ts';

export interface EaselParams {
  /** Inclinazione della scheda rispetto alla verticale, in gradi. */
  tiltDeg: number;
  /** Gioco tra scheda e schienale/ritegno, in mm. */
  clearance: number;
  /** Spessore minimo di parete stampabile, in mm. */
  minWall: number;
  /** Larghezza del cavalletto lungo X, in mm; 'auto' = min(60, larghezza scheda). */
  width: number | 'auto';
  /** Altezza dello schienale misurata lungo la scheda, in mm; 'auto' = 55 % dell'altezza, almeno 30 mm. */
  restHeight: number | 'auto';
  /** Spessore dello schienale, in mm. */
  restWall: number;
  /** Spessore del piedistallo, in mm. */
  floorThickness: number;
  /** Altezza del ritegno davanti al bordo inferiore (parte del fronte che resta coperta), in mm. */
  lipHeight: number;
  /** Spessore del ritegno, in mm. */
  lipWall: number;
  /** Margine minimo desiderato tra baricentro e bordi dell'appoggio, in mm. */
  stabilityMargin: number;
}

export const EASEL_DEFAULTS: Readonly<EaselParams> = {
  ...SUPPORT_COMMON_DEFAULTS,
  width: 'auto',
  restHeight: 'auto',
  restWall: 3,
  floorThickness: 3,
  lipHeight: 3,
  lipWall: 2.4,
  stabilityMargin: 8,
};

const LIMITS = {
  tiltDeg: [5, 45],
  clearance: [0.1, 1],
  minWall: [0.8, 5],
  width: [10, 180],
  restHeight: [20, 180],
  restWall: [1, 20],
  floor: [1, 20],
  lipHeight: [1.5, 15],
  lipWall: [0.8, 10],
  stabilityMargin: [0, 50],
} as const;

export function validateEasel(card: CardDims, params: EaselParams = EASEL_DEFAULTS): string[] {
  const issues = validateCardDims(card);
  checkRange(issues, 'Inclinazione', params.tiltDeg, ...LIMITS.tiltDeg, '°');
  checkRange(issues, 'Gioco', params.clearance, ...LIMITS.clearance);
  checkRange(issues, 'Parete minima', params.minWall, ...LIMITS.minWall);
  checkRange(issues, 'Spessore dello schienale', params.restWall, ...LIMITS.restWall);
  checkRange(issues, 'Spessore del piedistallo', params.floorThickness, ...LIMITS.floor);
  checkRange(issues, 'Altezza del ritegno', params.lipHeight, ...LIMITS.lipHeight);
  checkRange(issues, 'Spessore del ritegno', params.lipWall, ...LIMITS.lipWall);
  checkRange(issues, 'Margine di stabilità', params.stabilityMargin, ...LIMITS.stabilityMargin);
  if (params.width !== 'auto') checkRange(issues, 'Larghezza del cavalletto', params.width, ...LIMITS.width);
  if (params.restHeight !== 'auto') checkRange(issues, 'Altezza dello schienale', params.restHeight, ...LIMITS.restHeight);
  if (issues.length > 0) return issues;
  for (const [label, v] of [['Spessore dello schienale', params.restWall], ['Spessore del piedistallo', params.floorThickness], ['Spessore del ritegno', params.lipWall]] as const) {
    if (v < params.minWall) issues.push(`${label}: ${v} mm è sotto la parete minima (${params.minWall} mm).`);
  }
  if (params.width !== 'auto' && params.width > card.width) issues.push(`Larghezza del cavalletto: ${params.width} mm supera quella della scheda (${card.width} mm).`);
  if (params.restHeight !== 'auto' && params.restHeight > card.height) issues.push(`Altezza dello schienale: ${params.restHeight} mm supera quella della scheda (${card.height} mm).`);
  if (params.lipHeight > card.height / 4) issues.push(`Altezza del ritegno: ${params.lipHeight} mm copre più di un quarto della scheda.`);
  return issues;
}

/** Costruisce il cavalletto. Lancia SupportError se scheda o parametri non sono validi o non stabile. */
export function buildEasel(card: CardDims, overrides?: Partial<EaselParams>): SupportModel {
  const p = resolveParams(EASEL_DEFAULTS, overrides);
  throwIfIssues('parametro-non-valido', validateEasel(card, p));

  const theta = toRad(p.tiltDeg);
  const h = card.height;
  const t2 = card.thickness / 2;
  const c = p.clearance;
  const width = p.width === 'auto' ? Math.min(60, card.width) : p.width;
  const restH = p.restHeight === 'auto' ? Math.min(h, Math.max(30, 0.55 * h)) : p.restHeight;
  // Il bordo inferiore della scheda poggia sulla faccia superiore del piedistallo (y = floorThickness).
  const shiftY = t2 * Math.sin(theta) + p.floorThickness;
  const tp = (a: number, b: number): [number, number] => tiltedPoint(a, b, theta, shiftY);
  const contactZ = tp(-t2, 0)[0];

  // Intersezione della retta a = costante (sistema scheda) con il piano y = yLevel.
  const atLevel = (a: number, yLevel: number): [number, number] => {
    const p0 = tp(a, 0);
    const p1 = tp(a, 1);
    const s = (yLevel - p0[1]) / (p1[1] - p0[1]);
    return [p0[0] + s * (p1[0] - p0[0]), yLevel];
  };

  // Schienale: lastra parallela al retro della scheda, ancorata dentro il piedistallo.
  const aBack = -t2 - c;
  const aRear = aBack - p.restWall;
  const rest: Polygon = [atLevel(aRear, p.floorThickness / 2), atLevel(aBack, p.floorThickness / 2), tp(aBack, restH), tp(aRear, restH)];
  // Ritegno: davanti al bordo inferiore, alto `lipHeight` misurato lungo la scheda.
  const aFront = t2 + c;
  const aFrontOuter = aFront + p.lipWall;
  const lip: Polygon = [atLevel(aFront, p.floorThickness / 2), atLevel(aFrontOuter, p.floorThickness / 2), tp(aFrontOuter, p.lipHeight), tp(aFront, p.lipHeight)];

  const frontZ = Math.max(...lip.map((q) => q[0])) + 0; // spigolo anteriore del ritegno
  const restRearZ = Math.min(...rest.map((q) => q[0]));
  const cardCenter = tp(0, h / 2);
  const cardMass: Mass = { z: cardCenter[0], y: cardCenter[1], grams: plaGrams(card.width * h * card.thickness) };

  // Il piedistallo si allunga all'indietro finché il baricentro dell'insieme è dentro l'appoggio con il margine voluto.
  const front = frontZ + p.minWall;
  let rear = Math.min(restRearZ - p.minWall, contactZ - 20);
  let parts: SupportPart[] = [];
  let stability = stabilityOf(cardMass, rear, front, p.stabilityMargin);
  const mk = (id: string, name: string, profile: Polygon): SupportPart => ({ id, name, plane: 'laterale', origin: -width / 2, extrude: width, profile: [profile] });
  for (let i = 0; i < 200; i++) {
    const floor: Polygon = rectPolygon(rear, 0, front - rear, p.floorThickness);
    parts = [mk('piedistallo', 'Piedistallo', floor), mk('schienale', 'Schienale posteriore', rest), mk('ritegno', 'Ritegno anteriore', lip)];
    const com = combineMasses([cardMass, ...parts.map((part) => sideMass(part)).filter((m): m is Mass => m !== null)]);
    stability = stabilityOf(com, rear, front, p.stabilityMargin);
    if (stability.withinSupport) break;
    rear -= 2;
  }
  if (stability.marginRear < -MARGIN_EPSILON || stability.marginFront < -MARGIN_EPSILON || rear < -250) {
    throw new SupportError('non-stabile', `Il baricentro dell'insieme cade fuori dall'appoggio (margine posteriore ${stability.marginRear.toFixed(1)} mm, anteriore ${stability.marginFront.toFixed(1)} mm): riduci l'inclinazione.`);
  }

  const warnings: string[] = [...shapeWarnings(card, 'cavalletto')];
  if (!stability.withinSupport) warnings.push(`Margine di stabilità inferiore a quello richiesto (${p.stabilityMargin} mm).`);
  const depth = front - rear;
  const bed = bedWarning('Cavalletto', depth, Math.max(...parts.map((part) => profileBounds(part.profile)[3])));
  if (bed) warnings.push(bed);

  return {
    kind: 'cavalletto',
    cardEnvelope: tiltedCardEnvelope(card, [0, 0], theta, shiftY),
    parts,
    metrics: {
      width,
      restHeight: restH,
      lipHeight: p.lipHeight,
      hiddenBottomMm: p.lipHeight,
      tiltDeg: p.tiltDeg,
      contactZ,
      footRearZ: rear,
      footFrontZ: front,
      depth,
      visibleFraction: 1 - p.lipHeight / h,
    },
    stability,
    warnings,
    assumptions: [
      ...STABILITY_ASSUMPTIONS,
      'La scheda poggia sullo schienale per gravità, senza clip né incastri: attrito, vibrazioni e piani non perfetti non sono considerati; prova con il pezzo stampato.',
      `Il ritegno anteriore copre solo i primi ${p.lipHeight} mm del bordo inferiore; il resto del fronte è libero.`,
    ],
  };
}
