/**
 * Cavalletto a due puntelli (Fase 8): la scheda POGGIA su due puntelli triangolari posteriori, senza
 * pinze, clip o incastri. Nessun elemento passa davanti alla scheda, tranne un ritegno basso sul bordo
 * inferiore. Posizione e larghezza dei puntelli e del ritegno sono calcolate dal CONTORNO REALE della
 * scheda (rettangolo, cerchio, cuore, stella…): nessuna misura fissa.
 *
 * VISTA LATERALE (z verso chi guarda, y verso l'alto; y = 0 è il piano d'appoggio):
 *
 *                 puntello    ← triangolo (trapezio) con l'ipotenusa parallela al retro della scheda, a
 *                    \  scheda    `clearance` mm di distanza: la scheda vi si appoggia per gravità. Ne
 *                     \  |          servono due, ai lati: il fronte resta tutto libero.
 *                      \ |
 *     ________________ _\|_ ritegno (alto `lipHeight`, davanti al bordo inferiore)
 *     piedistallo (spessore floorThickness, esteso dietro per la stabilità)
 *
 * Le parti (piedistallo, due puntelli, ritegno) sono profili laterali che si sovrappongono: in
 * `buildSupportComponents` vengono FUSI in un solo solido chiuso (vedi fuse.ts).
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
  outlineProfile,
  usableBand,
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
  /** Distanza tra i centri dei due puntelli, in mm; 'auto' = metà larghezza, ridotta se il contorno non c'è. */
  propSpan: number | 'auto';
  /** Larghezza (lungo X) di ogni puntello, in mm; 'auto' = 12 % della larghezza della scheda (8–16 mm). */
  propWidth: number | 'auto';
  /** Altezza dei puntelli misurata lungo la scheda, in mm; 'auto' = 55 % dell'altezza, almeno 30 mm. */
  restHeight: number | 'auto';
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
  propSpan: 'auto',
  propWidth: 'auto',
  restHeight: 'auto',
  floorThickness: 3,
  lipHeight: 3,
  lipWall: 2.4,
  stabilityMargin: 8,
};

const LIMITS = {
  tiltDeg: [5, 45],
  clearance: [0.1, 1],
  minWall: [0.8, 5],
  propSpan: [10, 250],
  propWidth: [4, 40],
  restHeight: [20, 180],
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
  checkRange(issues, 'Spessore del piedistallo', params.floorThickness, ...LIMITS.floor);
  checkRange(issues, 'Altezza del ritegno', params.lipHeight, ...LIMITS.lipHeight);
  checkRange(issues, 'Spessore del ritegno', params.lipWall, ...LIMITS.lipWall);
  checkRange(issues, 'Margine di stabilità', params.stabilityMargin, ...LIMITS.stabilityMargin);
  if (params.propSpan !== 'auto') checkRange(issues, 'Distanza tra i puntelli', params.propSpan, ...LIMITS.propSpan);
  if (params.propWidth !== 'auto') checkRange(issues, 'Larghezza dei puntelli', params.propWidth, ...LIMITS.propWidth);
  if (params.restHeight !== 'auto') checkRange(issues, 'Altezza dei puntelli', params.restHeight, ...LIMITS.restHeight);
  if (issues.length > 0) return issues;
  for (const [label, v] of [['Spessore del piedistallo', params.floorThickness], ['Spessore del ritegno', params.lipWall]] as const) {
    if (v < params.minWall) issues.push(`${label}: ${v} mm è sotto la parete minima (${params.minWall} mm).`);
  }
  if (params.propSpan !== 'auto' && params.propSpan + (params.propWidth === 'auto' ? 0 : params.propWidth) > card.width) issues.push(`Distanza tra i puntelli: ${params.propSpan} mm non entra nella larghezza della scheda (${card.width} mm).`);
  if (params.restHeight !== 'auto' && params.restHeight > card.height) issues.push(`Altezza dei puntelli: ${params.restHeight} mm supera quella della scheda (${card.height} mm).`);
  if (params.lipHeight > card.height / 4) issues.push(`Altezza del ritegno: ${params.lipHeight} mm copre più di un quarto della scheda.`);
  return issues;
}

/** Contatto minimo (mm lungo la scheda) tra un puntello e il retro della scheda. */
const MIN_PROP_CONTACT = 10;
/** Distanza (mm) tra la cima del puntello e il bordo superiore della scheda alla stessa X. */
const PROP_TOP_MARGIN = 3;

/** Costruisce il cavalletto. Lancia SupportError se scheda o parametri non sono validi o non stabile. */
export function buildEasel(card: CardDims, overrides?: Partial<EaselParams>): SupportModel {
  const p = resolveParams(EASEL_DEFAULTS, overrides);
  throwIfIssues('parametro-non-valido', validateEasel(card, p));

  const prof = outlineProfile(card);
  const theta = toRad(p.tiltDeg);
  const h = card.height;
  const t2 = card.thickness / 2;
  const c = p.clearance;
  const restH = p.restHeight === 'auto' ? Math.min(h, Math.max(30, 0.55 * h)) : p.restHeight;
  const propW = p.propWidth === 'auto' ? Math.min(16, Math.max(8, 3 * p.minWall, 0.12 * card.width), card.width / 3) : p.propWidth;
  // Il bordo inferiore della scheda poggia sulla faccia superiore del piedistallo (y = floorThickness).
  const shiftY = t2 * Math.sin(theta) + p.floorThickness;
  const tp = (a: number, b: number): [number, number] => tiltedPoint(a, b, theta, shiftY);
  const contactZ = tp(-t2, 0)[0];
  const atLevel = (a: number, yLevel: number): [number, number] => {
    const p0 = tp(a, 0);
    const p1 = tp(a, 1);
    const s = (yLevel - p0[1]) / (p1[1] - p0[1]);
    return [p0[0] + s * (p1[0] - p0[0]), yLevel];
  };

  // --- Puntelli: distanza e altezza adattate al contorno reale -------------------------------------
  const fitProps = (span: number): { topA: number } | null => {
    let topA = Infinity;
    for (const sign of [-1, 1]) {
      const xc = (sign * span) / 2;
      const band = usableBand(prof, xc - propW / 2, xc + propW / 2);
      if (!band) return null;
      const top = Math.min(restH, band.top - PROP_TOP_MARGIN);
      if (top - band.bottom < MIN_PROP_CONTACT) return null;
      topA = Math.min(topA, top);
    }
    return { topA };
  };
  let span: number;
  let fit: { topA: number } | null;
  if (p.propSpan === 'auto') {
    span = 0.5 * card.width;
    fit = fitProps(span);
    const minSpan = propW + 2 * p.minWall;
    while (!fit && span - 0.05 * card.width >= minSpan) {
      span -= 0.05 * card.width;
      fit = fitProps(span);
    }
  } else {
    span = p.propSpan;
    fit = fitProps(span);
  }
  if (!fit) {
    throw new SupportError(
      'geometria-non-realizzabile',
      `La forma della scheda non offre un appoggio sicuro per due puntelli posteriori (larghezza ${propW.toFixed(0)} mm, contatto minimo ${MIN_PROP_CONTACT} mm): scegli una forma più larga o usa un altro supporto.`,
    );
  }
  const topA = fit.topA;

  // Puntello: trapezio con l'ipotenusa parallela al retro della scheda; la cima è tagliata (niente punta sottile).
  const aBack = -t2 - c;
  const topWidth = Math.max(p.minWall, 2.4);
  const base = atLevel(aBack, p.floorThickness / 2);
  const apex = tp(aBack, topA);
  const propProfile: Polygon = [[apex[0] - topWidth, p.floorThickness / 2], base, apex, [apex[0] - topWidth, apex[1]]];

  // Ritegno: davanti al bordo inferiore, alto `lipHeight` misurato lungo la scheda; un blocco per ogni tratto di contorno.
  const aFront = t2 + c;
  const aFrontOuter = aFront + p.lipWall;
  const lip: Polygon = [atLevel(aFront, p.floorThickness / 2), atLevel(aFrontOuter, p.floorThickness / 2), tp(aFrontOuter, p.lipHeight), tp(aFront, p.lipHeight)];
  const minLip = Math.max(6, 2 * p.minWall);
  const lipSpans: [number, number][] = prof.slice(Math.min(p.lipHeight, h / 2)).map(([x0, x1]) => {
    const m = 0.1 * (x1 - x0);
    let a = x0 + m;
    let b = x1 - m;
    if (b - a < minLip) {
      const mid = (x0 + x1) / 2;
      a = mid - minLip / 2;
      b = mid + minLip / 2;
    }
    return [a, b];
  });
  if (lipSpans.length === 0) throw new SupportError('geometria-non-realizzabile', 'La forma della scheda non tocca il piano d\'appoggio: impossibile posizionare il ritegno.');

  const propX0 = -span / 2 - propW / 2;
  const propX1 = span / 2 + propW / 2;
  const floorX0 = Math.min(propX0, ...lipSpans.map((q) => q[0]));
  const floorX1 = Math.max(propX1, ...lipSpans.map((q) => q[1]));
  const width = floorX1 - floorX0;

  const frontZ = Math.max(...lip.map((q) => q[0]));
  const propRearZ = apex[0] - topWidth;
  const cardCenter = tp(0, prof.centroid.y);
  const cardMass: Mass = { z: cardCenter[0], y: cardCenter[1], grams: plaGrams(prof.area * card.thickness) };

  // Il piedistallo si allunga all'indietro finché il baricentro dell'insieme è dentro l'appoggio con il margine voluto.
  const front = frontZ + p.minWall;
  let rear = Math.min(propRearZ - p.minWall, contactZ - 20);
  let parts: SupportPart[] = [];
  let stability = stabilityOf(cardMass, rear, front, p.stabilityMargin);
  const mk = (id: string, name: string, profile: Polygon, x0: number, x1: number): SupportPart => ({ id, name, plane: 'laterale', origin: x0, extrude: x1 - x0, profile: [profile] });
  for (let i = 0; i < 200; i++) {
    const floor: Polygon = rectPolygon(rear, 0, front - rear, p.floorThickness);
    parts = [
      mk('piedistallo', 'Piedistallo', floor, floorX0, floorX1),
      mk('puntello-sx', 'Puntello sinistro', propProfile, -span / 2 - propW / 2, -span / 2 + propW / 2),
      mk('puntello-dx', 'Puntello destro', propProfile, span / 2 - propW / 2, span / 2 + propW / 2),
      ...lipSpans.map((q, k) => mk(k === 0 ? 'ritegno' : `ritegno-${k + 1}`, 'Ritegno anteriore', lip, q[0], q[1])),
    ];
    const com = combineMasses([cardMass, ...parts.map((part) => sideMass(part)).filter((m): m is Mass => m !== null)]);
    stability = stabilityOf(com, rear, front, p.stabilityMargin);
    if (stability.withinSupport) break;
    rear -= 2;
  }
  if (stability.marginRear < -MARGIN_EPSILON || stability.marginFront < -MARGIN_EPSILON || rear < -250) {
    throw new SupportError('non-stabile', `Il baricentro dell'insieme cade fuori dall'appoggio (margine posteriore ${stability.marginRear.toFixed(1)} mm, anteriore ${stability.marginFront.toFixed(1)} mm): riduci l'inclinazione.`);
  }
  // Stabilità laterale: il baricentro della scheda in X deve stare dentro l'appoggio con margine.
  if (prof.centroid.x < floorX0 + p.minWall || prof.centroid.x > floorX1 - p.minWall) {
    throw new SupportError('non-stabile', 'Il baricentro della scheda cade fuori dalla larghezza dell\'appoggio: forma troppo asimmetrica per questo cavalletto.');
  }

  const warnings: string[] = [...shapeWarnings(card, 'cavalletto')];
  if (!stability.withinSupport) warnings.push(`Margine di stabilità inferiore a quello richiesto (${p.stabilityMargin} mm).`);
  if (p.propSpan === 'auto' && span < 0.4 * card.width) warnings.push(`Puntelli ravvicinati (${span.toFixed(0)} mm) per seguire il contorno della scheda: appoggio laterale più stretto.`);
  const depth = front - rear;
  const bed = bedWarning('Cavalletto', depth, width);
  if (bed) warnings.push(bed);

  return {
    kind: 'cavalletto',
    cardEnvelope: tiltedCardEnvelope(card, [0, 0], theta, shiftY),
    parts,
    metrics: {
      width,
      propSpan: span,
      propWidth: propW,
      propCount: 2,
      restHeight: topA,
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
      'La scheda poggia sui due puntelli per gravità, senza clip né incastri: attrito, vibrazioni e piani non perfetti non sono considerati; prova con il pezzo stampato.',
      `Il ritegno anteriore copre solo i primi ${p.lipHeight} mm del bordo inferiore; il resto del fronte è libero.`,
    ],
  };
}
