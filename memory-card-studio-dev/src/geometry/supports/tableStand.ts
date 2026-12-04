/**
 * Supporto da tavolo: una base con una scanalatura inclinata in cui si infila il bordo inferiore
 * della scheda, che resta inclinata all'indietro.
 *
 * VISTA LATERALE (z verso destra = verso chi guarda, y verso l'alto):
 *
 *        rear wall  \   \  front lip         la scheda sta nella fessura, centrata sull'asse
 *      ______________\   \_______           inclinato di `tiltDeg` rispetto alla verticale
 *     |               \   \       |          (cresce verso z negativo, cioè all'indietro)
 *     |________________\___\______|
 *   z_rear                       z_front
 *
 * Il profilo è un unico poligono (base con fessura) estruso lungo X per la larghezza del supporto.
 * Lo spessore della fessura è `spessore card + 2 × gioco`; lo spessore usato è quello massimo
 * effettivo (base + rilievo): vedi cardDimsFromDesign.
 *
 * STABILITÀ: la sporgenza posteriore ('auto') viene calcolata in modo che il baricentro di
 * card + supporto cada davanti al bordo posteriore della base di almeno `stabilityMargin`.
 * Vale quanto scritto in STABILITY_ASSUMPTIONS: è una verifica geometrica, non una garanzia reale.
 */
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
  plaGrams,
  profileBounds,
  resolveParams,
  shapeWarnings,
  sideMass,
  stabilityOf,
  throwIfIssues,
  tiltedCardEnvelope,
  toRad,
  validateCardDims,
} from './common.ts';
import type { Polygon } from '../flatten.ts';

export interface TableStandParams {
  /** Inclinazione della scheda rispetto alla verticale, in gradi. */
  tiltDeg: number;
  /** Gioco per lato della fessura, in mm. */
  clearance: number;
  /** Spessore minimo di parete stampabile, in mm. */
  minWall: number;
  /** Profondità di presa: lunghezza della fessura misurata lungo la scheda, in mm. */
  gripDepth: number;
  /** Spessore del fondo sotto la fessura, in mm. */
  floorThickness: number;
  /** Spessore orizzontale minimo del labbro anteriore (misurato dal fondo della fessura), in mm. */
  frontWall: number;
  /** Spessore orizzontale della parete posteriore in cima, in mm. */
  rearWall: number;
  /** Sporgenza aggiuntiva della base davanti al labbro anteriore, in mm. */
  extraFront: number;
  /** Sporgenza aggiuntiva dietro la parete posteriore, in mm; 'auto' = calcolata per la stabilità. */
  extraRear: number | 'auto';
  /** Margine minimo desiderato tra baricentro e bordi dell'appoggio, in mm. */
  stabilityMargin: number;
  /** Larghezza del supporto lungo X, in mm; 'auto' = larghezza della scheda. */
  width: number | 'auto';
}

export const TABLE_STAND_DEFAULTS: Readonly<TableStandParams> = {
  ...SUPPORT_COMMON_DEFAULTS,
  gripDepth: 12,
  floorThickness: 3,
  frontWall: 2.4,
  rearWall: 2.4,
  extraFront: 0,
  extraRear: 'auto',
  stabilityMargin: 8,
  width: 'auto',
};

/** Altezza minima del labbro anteriore lungo la scheda: sotto questo valore non trattiene la scheda. */
export const MIN_FRONT_LIP = 3;

const LIMITS = {
  tiltDeg: [5, 45],
  clearance: [0.1, 1],
  minWall: [0.8, 5],
  gripDepth: [5, 40],
  floorThickness: [0.8, 20],
  wall: [0.8, 30],
  extra: [0, 100],
  stabilityMargin: [0, 50],
  width: [20, BED_SIZE],
} as const;

/** Elenco dei problemi di scheda e parametri (vuoto se tutto è valido). Non lancia eccezioni. */
export function validateTableStand(card: CardDims, params: TableStandParams = TABLE_STAND_DEFAULTS): string[] {
  const issues = validateCardDims(card);
  checkRange(issues, 'Inclinazione', params.tiltDeg, ...LIMITS.tiltDeg, '°');
  checkRange(issues, 'Gioco', params.clearance, ...LIMITS.clearance);
  checkRange(issues, 'Parete minima', params.minWall, ...LIMITS.minWall);
  checkRange(issues, 'Profondità di presa', params.gripDepth, ...LIMITS.gripDepth);
  checkRange(issues, 'Spessore del fondo', params.floorThickness, ...LIMITS.floorThickness);
  checkRange(issues, 'Labbro anteriore', params.frontWall, ...LIMITS.wall);
  checkRange(issues, 'Parete posteriore', params.rearWall, ...LIMITS.wall);
  checkRange(issues, 'Sporgenza anteriore', params.extraFront, ...LIMITS.extra);
  checkRange(issues, 'Margine di stabilità', params.stabilityMargin, ...LIMITS.stabilityMargin);
  if (params.extraRear !== 'auto') checkRange(issues, 'Sporgenza posteriore', params.extraRear, ...LIMITS.extra);
  if (params.width !== 'auto') checkRange(issues, 'Larghezza del supporto', params.width, ...LIMITS.width);
  if (issues.length > 0) return issues;

  if (params.floorThickness < params.minWall) issues.push(`Spessore del fondo: ${params.floorThickness} mm è sotto la parete minima (${params.minWall} mm).`);
  if (params.frontWall < params.minWall) issues.push(`Labbro anteriore: ${params.frontWall} mm è sotto la parete minima (${params.minWall} mm).`);
  if (params.rearWall < params.minWall) issues.push(`Parete posteriore: ${params.rearWall} mm è sotto la parete minima (${params.minWall} mm).`);
  if (params.gripDepth > card.height / 2) issues.push(`Profondità di presa: ${params.gripDepth} mm supera metà dell'altezza della scheda (${card.height / 2} mm).`);

  const slot = card.thickness + 2 * params.clearance;
  const frontLip = params.gripDepth - slot * Math.tan(toRad(params.tiltDeg));
  if (frontLip < MIN_FRONT_LIP) {
    issues.push(
      `Il labbro anteriore risulterebbe alto ${frontLip.toFixed(1)} mm (minimo ${MIN_FRONT_LIP} mm): aumenta la profondità di presa o riduci inclinazione, spessore o gioco.`,
    );
  }
  return issues;
}

/** Costruisce il supporto da tavolo. Lancia SupportError se scheda o parametri non sono validi. */
export function buildTableStand(card: CardDims, overrides?: Partial<TableStandParams>): SupportModel {
  const p = resolveParams(TABLE_STAND_DEFAULTS, overrides);
  throwIfIssues('parametro-non-valido', validateTableStand(card, p));

  const theta = toRad(p.tiltDeg);
  const sin = Math.sin(theta);
  const cos = Math.cos(theta);
  const slot = card.thickness + 2 * p.clearance;
  const standWidth = p.width === 'auto' ? Math.min(card.width, BED_SIZE) : p.width;

  // Fessura: asse della scheda u = (-sin, cos); normale verso il fronte n = (cos, sin) in (z, y).
  const rearCorner: [number, number] = [-(slot / 2) * cos, p.floorThickness];
  const frontCorner: [number, number] = [(slot / 2) * cos, p.floorThickness + slot * sin];
  const baseHeight = p.floorThickness + p.gripDepth * cos;
  const rearTop: [number, number] = [rearCorner[0] - p.gripDepth * sin, baseHeight];
  const frontLipLength = p.gripDepth - slot * Math.tan(theta);
  const frontTop: [number, number] = [frontCorner[0] - frontLipLength * sin, baseHeight];
  const slotFloorCenter: [number, number] = [0, p.floorThickness + (slot / 2) * sin];

  // La parete anteriore sale inclinata all'indietro: il suo punto più avanzato è il fondo della fessura,
  // quindi lo spessore minimo del labbro si misura da lì (misurarlo dalla cima farebbe autointersecare il profilo).
  const zFront = Math.max(frontTop[0], frontCorner[0]) + p.frontWall + p.extraFront;

  const buildProfile = (zRear: number): Polygon[] => [
    [
      [zRear, 0],
      [zFront, 0],
      [zFront, baseHeight],
      frontTop,
      frontCorner,
      rearCorner,
      rearTop,
      [zRear, baseHeight],
    ],
  ];
  const makePart = (zRear: number): SupportPart => ({
    id: 'base',
    name: 'Base con fessura',
    plane: 'laterale',
    origin: -standWidth / 2,
    extrude: standWidth,
    profile: buildProfile(zRear),
  });

  // Massa della card: baricentro a metà altezza sull'asse inclinato, con il bordo inferiore nella fessura.
  const cardMass: Mass = {
    z: slotFloorCenter[0] - (card.height / 2) * sin,
    y: slotFloorCenter[1] + (card.height / 2) * cos,
    grams: plaGrams(card.width * card.height * card.thickness),
  };
  const standMass = (part: SupportPart): Mass => sideMass(part) ?? { z: 0, y: 0, grams: 0 };
  const evaluate = (zRear: number) => combineMasses([cardMass, standMass(makePart(zRear))]);

  const zRearMin = rearTop[0] - p.rearWall;
  let zRear: number;
  if (p.extraRear === 'auto') {
    // Punto fisso: il bordo posteriore va dietro al baricentro di almeno `stabilityMargin`.
    // Allungare la base sposta il baricentro all'indietro di meno della metà, quindi converge.
    let extra = 0;
    for (let i = 0; i < 100; i++) {
      const com = evaluate(zRearMin - extra);
      const needed = Math.max(0, zRearMin - (com.z - p.stabilityMargin));
      if (Math.abs(needed - extra) < 1e-9) break;
      extra = needed;
    }
    zRear = zRearMin - extra;
  } else {
    zRear = zRearMin - p.extraRear;
  }

  const part = makePart(zRear);
  const com = evaluate(zRear);
  const stability = stabilityOf(com, zRear, zFront, p.stabilityMargin);
  if (stability.marginRear < -MARGIN_EPSILON || stability.marginFront < -MARGIN_EPSILON) {
    throw new SupportError(
      'non-stabile',
      `Con questi parametri il baricentro cade fuori dall'appoggio (margine posteriore ${stability.marginRear.toFixed(1)} mm): aumenta la sporgenza posteriore o usa 'auto'.`,
    );
  }

  const warnings: string[] = [...shapeWarnings(card, 'tavolo')];
  if (stability.marginRear < p.stabilityMargin - MARGIN_EPSILON) {
    warnings.push(`Margine di stabilità posteriore ${stability.marginRear.toFixed(1)} mm, sotto quello richiesto (${p.stabilityMargin} mm).`);
  }
  const [minZ, , maxZ] = profileBounds(part.profile);
  const baseDepth = maxZ - minZ;
  const bed = bedWarning('Base del supporto da tavolo', baseDepth, standWidth);
  if (bed) warnings.push(bed);

  return {
    kind: 'tavolo',
    parts: [part],
    cardEnvelope: tiltedCardEnvelope(card, slotFloorCenter, theta),
    metrics: {
      slotWidth: slot,
      slotLengthAlongCard: p.gripDepth,
      frontLipLength,
      baseHeight,
      baseDepth,
      standWidth,
      extraRearUsed: zRearMin - zRear,
      tiltDeg: p.tiltDeg,
      /** Angolo massimo di sbalzo in stampa rispetto alla verticale (pareti della fessura inclinate). */
      maxOverhangDeg: p.tiltDeg,
    },
    stability,
    warnings,
    assumptions: STABILITY_ASSUMPTIONS,
  };
}
