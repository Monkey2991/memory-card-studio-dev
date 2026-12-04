/**
 * Cavalletto: un puntone posteriore con una pinza che si aggancia al bordo SUPERIORE della scheda.
 * Si monta e si smonta senza colla né biadesivo: la pinza scivola sul bordo con un gioco configurabile.
 * La scheda poggia con il suo bordo inferiore sul piano e si inclina all'indietro di `tiltDeg`.
 *
 * VISTA LATERALE (z verso chi guarda, y verso l'alto; y = 0 è il piano d'appoggio):
 *
 *            pinza ┐        la pinza (a U rovesciata) copre `clipGrip` mm del bordo superiore;
 *     puntone  \   │ scheda  il puntone parte dal braccio posteriore e scende all'indietro con
 *               \  │         angolo `strutAngleDeg` sull'orizzontale fino al piedino.
 *      _________\_│______
 *      piedino        ^ contatto del bordo inferiore
 *
 * Le tre parti (pinza, puntone, piedino) sono profili laterali che si toccano o si sovrappongono:
 * vanno uniti in un solo pezzo in fase di integrazione. Giacciono tutte nel piano laterale, quindi
 * si stampano appoggiate su un fianco senza sbalzi.
 *
 * AGGANCIO: oggi esiste solo 'clip-superiore'. `attachment` è il punto di estensione per altri
 * agganci meccanici futuri (cerniera, incastro a baionetta…), che non sono implementati.
 *
 * STABILITÀ: verifica geometrica (vedi STABILITY_ASSUMPTIONS) che il baricentro di card + cavalletto
 * cada tra il contatto anteriore della scheda e il bordo posteriore del piedino.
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
  toDeg,
  toRad,
  validateCardDims,
} from './common.ts';
import type { Polygon } from '../flatten.ts';

export type EaselAttachment = 'clip-superiore';

export interface EaselParams {
  /** Inclinazione della scheda rispetto alla verticale, in gradi. */
  tiltDeg: number;
  /** Gioco per lato della pinza, in mm. */
  clearance: number;
  /** Spessore minimo di parete stampabile, in mm. */
  minWall: number;
  /** Tipo di aggancio alla scheda. */
  attachment: EaselAttachment;
  /** Spessore delle pareti della pinza, in mm. */
  clipWall: number;
  /** Quanto la pinza copre della scheda, misurato dal bordo superiore, in mm. */
  clipGrip: number;
  /** Larghezza della pinza, del puntone e del piedino lungo X, in mm; 'auto' = min(40, larghezza scheda). */
  width: number | 'auto';
  /** Spessore del puntone nella vista laterale, in mm. */
  strutWidth: number;
  /** Angolo del puntone rispetto all'orizzontale, in gradi. */
  strutAngleDeg: number;
  /** Lunghezza del piedino nella vista laterale, in mm. */
  footLength: number;
  /** Altezza del piedino, in mm. */
  footHeight: number;
  /** Margine minimo desiderato tra baricentro e bordi dell'appoggio, in mm. */
  stabilityMargin: number;
}

export const EASEL_DEFAULTS: Readonly<EaselParams> = {
  ...SUPPORT_COMMON_DEFAULTS,
  attachment: 'clip-superiore',
  clipWall: 2.4,
  clipGrip: 10,
  width: 'auto',
  strutWidth: 6,
  strutAngleDeg: 65,
  footLength: 20,
  footHeight: 3,
  stabilityMargin: 8,
};

const LIMITS = {
  tiltDeg: [5, 45],
  clearance: [0.1, 1],
  minWall: [0.8, 5],
  clipWall: [0.8, 10],
  clipGrip: [4, 30],
  width: [10, 180],
  strutAngle: [25, 80],
  footLength: [10, 100],
  footHeight: [0.8, 20],
  stabilityMargin: [0, 50],
} as const;

/** Elenco dei problemi di scheda e parametri (vuoto se tutto è valido). Non lancia eccezioni. */
export function validateEasel(card: CardDims, params: EaselParams = EASEL_DEFAULTS): string[] {
  const issues = validateCardDims(card);
  if ((params.attachment as string) !== 'clip-superiore') issues.push(`Aggancio "${String(params.attachment)}" non supportato: è disponibile solo "clip-superiore".`);
  checkRange(issues, 'Inclinazione', params.tiltDeg, ...LIMITS.tiltDeg, '°');
  checkRange(issues, 'Gioco', params.clearance, ...LIMITS.clearance);
  checkRange(issues, 'Parete minima', params.minWall, ...LIMITS.minWall);
  checkRange(issues, 'Parete della pinza', params.clipWall, ...LIMITS.clipWall);
  checkRange(issues, 'Presa della pinza', params.clipGrip, ...LIMITS.clipGrip);
  checkRange(issues, 'Larghezza del puntone', params.strutWidth, 1, 30);
  checkRange(issues, 'Angolo del puntone', params.strutAngleDeg, ...LIMITS.strutAngle, '°');
  checkRange(issues, 'Lunghezza del piedino', params.footLength, ...LIMITS.footLength);
  checkRange(issues, 'Altezza del piedino', params.footHeight, ...LIMITS.footHeight);
  checkRange(issues, 'Margine di stabilità', params.stabilityMargin, ...LIMITS.stabilityMargin);
  if (params.width !== 'auto') checkRange(issues, 'Larghezza del cavalletto', params.width, ...LIMITS.width);
  if (issues.length > 0) return issues;

  if (params.clipWall < params.minWall) issues.push(`Parete della pinza: ${params.clipWall} mm è sotto la parete minima (${params.minWall} mm).`);
  if (params.strutWidth < 2 * params.minWall) issues.push(`Larghezza del puntone: ${params.strutWidth} mm è sotto il doppio della parete minima (${2 * params.minWall} mm).`);
  if (params.footHeight < params.minWall) issues.push(`Altezza del piedino: ${params.footHeight} mm è sotto la parete minima (${params.minWall} mm).`);
  if (params.clipGrip > card.height / 2) issues.push(`Presa della pinza: ${params.clipGrip} mm supera metà dell'altezza della scheda (${card.height / 2} mm).`);
  if (params.width !== 'auto' && params.width > card.width) issues.push(`Larghezza del cavalletto: ${params.width} mm supera quella della scheda (${card.width} mm).`);
  const strutHorizontal = params.strutWidth / Math.sin(toRad(params.strutAngleDeg));
  if (params.footLength < strutHorizontal) issues.push(`Il piedino (${params.footLength} mm) è più corto dell'attacco del puntone (${strutHorizontal.toFixed(1)} mm).`);
  return issues;
}

/** Costruisce il cavalletto. Lancia SupportError se scheda o parametri non sono validi o non stabili. */
export function buildEasel(card: CardDims, overrides?: Partial<EaselParams>): SupportModel {
  const p = resolveParams(EASEL_DEFAULTS, overrides);
  throwIfIssues('parametro-non-valido', validateEasel(card, p));

  const theta = toRad(p.tiltDeg);
  const alpha = toRad(p.strutAngleDeg);
  const slot = card.thickness + 2 * p.clearance;
  const outerHalf = slot / 2 + p.clipWall;
  const h = card.height;
  const width = p.width === 'auto' ? Math.min(40, card.width) : p.width;
  // Il piano d'appoggio passa dallo spigolo posteriore del bordo inferiore della scheda.
  const shiftY = (card.thickness / 2) * Math.sin(theta);
  const tp = (a: number, b: number): [number, number] => tiltedPoint(a, b, theta, shiftY);
  const contactZ = tp(-card.thickness / 2, 0)[0];

  // Pinza: U rovesciata attorno al bordo superiore (coordinate della scheda: a verso il fronte, b verso l'alto).
  const gripBottom = h - p.clipGrip;
  const clipTop = h + p.clearance + p.clipWall;
  const clipLocal: [number, number][] = [
    [-outerHalf, gripBottom],
    [-outerHalf, clipTop],
    [outerHalf, clipTop],
    [outerHalf, gripBottom],
    [slot / 2, gripBottom],
    [slot / 2, h + p.clearance],
    [-slot / 2, h + p.clearance],
    [-slot / 2, gripBottom],
  ];
  const clip: Polygon = clipLocal.map(([a, b]) => tp(a, b)).reverse(); // antioraria

  // Puntone: parallelogramma con i lati corti orizzontali; l'attacco sta dentro il braccio posteriore.
  const attach = tp(-outerHalf + p.clipWall / 2, h - p.clipGrip / 2);
  const rise = attach[1] - p.footHeight;
  const horizontal = p.strutWidth / Math.sin(alpha);
  const frontBottomZ = attach[0] - rise / Math.tan(alpha);
  const strut: Polygon = [
    [frontBottomZ - horizontal, p.footHeight],
    [frontBottomZ, p.footHeight],
    [attach[0], attach[1]],
    [attach[0] - horizontal, attach[1]],
  ];
  const footCenterZ = frontBottomZ - horizontal / 2;
  const foot: Polygon = rectPolygon(footCenterZ - p.footLength / 2, 0, p.footLength, p.footHeight);
  const footFrontZ = footCenterZ + p.footLength / 2;
  const footRearZ = footCenterZ - p.footLength / 2;

  if (rise <= 0) throw new SupportError('geometria-non-realizzabile', 'Il puntone non scende fino al piano: scheda troppo bassa per questi parametri.');
  if (footFrontZ > contactZ - p.minWall) {
    throw new SupportError(
      'geometria-non-realizzabile',
      `Il piedino (fino a z = ${footFrontZ.toFixed(1)} mm) tocca la scheda (contatto a z = ${contactZ.toFixed(1)} mm): aumenta l'angolo del puntone o riduci la lunghezza del piedino.`,
    );
  }

  const mk = (id: string, name: string, profile: Polygon): SupportPart => ({
    id,
    name,
    plane: 'laterale',
    origin: -width / 2,
    extrude: width,
    profile: [profile],
  });
  const parts = [mk('pinza', 'Pinza sul bordo superiore', clip), mk('puntone', 'Puntone posteriore', strut), mk('piedino', 'Piedino', foot)];

  const cardCenter = tp(0, h / 2);
  const cardMass: Mass = { z: cardCenter[0], y: cardCenter[1], grams: plaGrams(card.width * h * card.thickness) };
  // Le tre parti si sovrappongono poco: il peso della sovrapposizione è trascurabile rispetto alla card.
  const com = combineMasses([cardMass, ...parts.map((part) => sideMass(part)).filter((m): m is Mass => m !== null)]);
  const stability = stabilityOf(com, footRearZ, contactZ, p.stabilityMargin);
  if (stability.marginRear < -MARGIN_EPSILON || stability.marginFront < -MARGIN_EPSILON) {
    throw new SupportError(
      'non-stabile',
      `Il baricentro dell'insieme cade fuori dall'appoggio (margine posteriore ${stability.marginRear.toFixed(1)} mm, anteriore ${stability.marginFront.toFixed(1)} mm): riduci l'inclinazione o allunga il piedino.`,
    );
  }

  const warnings: string[] = [...shapeWarnings(card, 'cavalletto')];
  if (!stability.withinSupport) {
    warnings.push(`Margine di stabilità inferiore a quello richiesto (${p.stabilityMargin} mm): posteriore ${stability.marginRear.toFixed(1)} mm, anteriore ${stability.marginFront.toFixed(1)} mm.`);
  }
  const depth = contactZ - footRearZ;
  const bed = bedWarning('Cavalletto', depth, Math.max(...parts.map((part) => profileBounds(part.profile)[3])));
  if (bed) warnings.push(bed);

  return {
    kind: 'cavalletto',
    cardEnvelope: tiltedCardEnvelope(card, [0, 0], theta, shiftY),
    parts,
    metrics: {
      width,
      slotWidth: slot,
      clipOuterWidth: 2 * outerHalf,
      clipGrip: p.clipGrip,
      strutLength: rise / Math.sin(alpha),
      strutAngleDeg: p.strutAngleDeg,
      tiltDeg: p.tiltDeg,
      contactZ,
      footRearZ,
      depth,
      /** Angolo del puntone rispetto alla verticale, utile a valutare l'ingombro. */
      strutFromVerticalDeg: 90 - p.strutAngleDeg,
      cardTiltCheckDeg: toDeg(Math.atan2(cardCenter[0] * -1, cardCenter[1] - shiftY)),
    },
    stability,
    warnings,
    assumptions: [
      ...STABILITY_ASSUMPTIONS,
      'La stabilità laterale non è calcolata: il cavalletto è simmetrico rispetto al centro della scheda e il bordo inferiore poggia per tutta la sua larghezza.',
      'Aggancio rimovibile a scorrimento (nessuna colla): la tenuta della pinza dipende dal gioco e dal materiale e va provata sul pezzo stampato.',
    ],
  };
}
