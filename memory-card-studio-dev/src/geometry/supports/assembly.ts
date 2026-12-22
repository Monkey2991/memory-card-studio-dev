/**
 * Montaggio della card nel supporto e controllo delle interferenze (Fase 5).
 *
 * La posizione d'uso non viene ricalcolata: si ricava dall'ingombro `cardEnvelope` che ogni supporto
 * dichiara (stesse formule dei moduli geometrici, quindi stessi giochi e tolleranze).
 *
 * Sistema della card: X larghezza (0 … w), Y altezza (0 … h, verso l'alto), Z spessore (0 = retro, + = fronte).
 * Sistema del supporto: X larghezza (0 al centro), Y alto, Z profondità verso chi guarda.
 *
 * Il controllo di interferenza usa l'ingombro prismatico della card (spessore massimo effettivo): è
 * prudente, perché la card reale ha rilievi solo in parte della superficie.
 */
import type { CardSolid } from '../cardMesh.ts';
import { type Basis, type Vec3, IDENTITY_BASIS, transformMesh, validateMesh } from '../meshTools.ts';
import { intersectionArea } from '../polygonOps.ts';
import type { CardDims, SupportModel, SupportPart } from './common.ts';

/** Volume (mm³) sotto cui una sovrapposizione è considerata rumore numerico. */
export const INTERFERENCE_TOLERANCE_MM3 = 1e-3;
/** Scarto (mm) tollerato tra le dimensioni della card reale e quelle usate per il supporto. */
const SIZE_TOLERANCE = 1e-6;

export interface CardPlacement {
  basis: Basis;
  offset: Vec3;
}

/** Trasformazione dal sistema della card a quello del supporto. Lancia Error se il supporto non ha ingombro. */
export function cardPlacement(model: SupportModel, card: Pick<CardDims, 'width' | 'height' | 'thickness'>): CardPlacement {
  const env = model.cardEnvelope;
  const ring = env?.profile[0];
  if (!env || !ring || ring.length < 4) throw new Error('Il supporto non dichiara l\'ingombro della card: impossibile montarla.');
  if (env.plane === 'frontale') {
    const xs = ring.map((p) => p[0]);
    const ys = ring.map((p) => p[1]);
    // retro della card a `origin`, bordo inferiore alla base della tasca, centrata in X
    return { basis: IDENTITY_BASIS, offset: [Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) / 2 - card.width / 2, Math.min(...ys), env.origin] };
  }
  // Laterale: i punti 0, 1, 2 sono (−t/2, 0), (t/2, 0), (t/2, h) nel sistema inclinato, in (z, y).
  const [e0, e1, e2] = [ring[0]!, ring[1]!, ring[2]!];
  const t = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]);
  const h = Math.hypot(e2[0] - e1[0], e2[1] - e1[1]);
  if (t === 0 || h === 0) throw new Error('Ingombro della card degenere.');
  const n: [number, number] = [(e1[0] - e0[0]) / t, (e1[1] - e0[1]) / t]; // verso il fronte, (z, y)
  const u: [number, number] = [(e2[0] - e1[0]) / h, (e2[1] - e1[1]) / h]; // verso l'alto della card
  // (X, Y, Z) → x = X − w/2, (z, y) = E0 + Z·n + Y·u  (E0 è il retro della card, a = −t/2)
  return {
    basis: [[1, 0, 0], [0, u[1], n[1]], [0, u[0], n[0]]],
    offset: [-card.width / 2, e0[1], e0[0]],
  };
}

/** Card spostata nella posizione d'uso del supporto (parti rigirate, rapporti ricalcolati). */
export function placeCardInSupport(solid: CardSolid, model: SupportModel): CardSolid {
  const { basis, offset } = cardPlacement(model, solid);
  const parts = solid.parts.map((p) => {
    const mesh = transformMesh(p.mesh, basis, offset);
    return { ...p, mesh, report: validateMesh(mesh) };
  });
  return { ...solid, parts };
}

export interface Interference {
  a: string;
  b: string;
  volumeMm3: number;
}

export interface FitReport {
  /** Vero se la card sta nello spazio previsto e non interferisce con nessuna parte. */
  fits: boolean;
  /** Errori bloccanti, comprensibili. */
  errors: string[];
  warnings: string[];
  /** Interferenze card ↔ parti del supporto (devono essere vuote). */
  cardInterferences: Interference[];
  /** Compenetrazioni tra le parti del supporto (previste dal progetto, es. cavalletto): da unire nello slicer. */
  partOverlaps: Interference[];
}

function overlapLength(a: SupportPart, b: SupportPart): number {
  return Math.max(0, Math.min(a.origin + a.extrude, b.origin + b.extrude) - Math.max(a.origin, b.origin));
}

/** Numero di vertici della mesh strettamente dentro il prisma laterale `env` (margine 1e-4 mm). */
export function verticesInsidePrism(mesh: { pos: Float32Array }, env: SupportPart): number {
  const ring = env.profile[0];
  if (!ring) return 0;
  const eps = 1e-4;
  const x0 = env.origin + eps;
  const x1 = env.origin + env.extrude - eps;
  let count = 0;
  for (let i = 0; i < mesh.pos.length; i += 3) {
    const x = mesh.pos[i]!;
    if (x <= x0 || x >= x1) continue;
    const z = mesh.pos[i + 2]!;
    const y = mesh.pos[i + 1]!;
    // distanza con segno al poligono convesso antiorario: dentro se a sinistra di tutti i lati con margine eps
    let inside = true;
    for (let k = 0; k < ring.length && inside; k++) {
      const a = ring[k]!;
      const b = ring[(k + 1) % ring.length]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const cross = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (z - a[0])) / len;
      if (cross <= eps) inside = false;
    }
    if (inside) count++;
  }
  return count;
}

/** Volume della compenetrazione tra due prismi nello stesso piano; `null` se i piani sono diversi. */
export function prismOverlapVolume(a: SupportPart, b: SupportPart): number | null {
  if (a.plane !== b.plane || a.plane === 'malla') return null;
  const length = overlapLength(a, b);
  if (length <= 0) return 0;
  return intersectionArea({ rings: a.profile }, { rings: b.profile }) * length;
}

/**
 * Verifica che la card reale (`solid`) stia nello spazio per cui il supporto è stato costruito
 * (`usedCard`: larghezza, altezza e spessore massimo) e che non interferisca con nessuna parte.
 */
export function checkSupportFit(solid: Pick<CardSolid, 'width' | 'height' | 'thickness'>, usedCard: Pick<CardDims, 'width' | 'height' | 'thickness'>, model: SupportModel): FitReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const [label, actual, used] of [
    ['larghezza', solid.width, usedCard.width],
    ['altezza', solid.height, usedCard.height],
    ['spessore', solid.thickness, usedCard.thickness],
  ] as const) {
    if (actual > used + SIZE_TOLERANCE) {
      errors.push(`La card è più grande dello spazio previsto dal supporto: ${label} ${actual.toFixed(2)} mm contro ${used.toFixed(2)} mm usati per costruirlo. Rigenera il supporto con le dimensioni attuali.`);
    } else if (actual < used - 0.05) {
      warnings.push(`Il supporto è stato costruito per ${label} ${used.toFixed(2)} mm ma la card misura ${actual.toFixed(2)} mm: il gioco reale è maggiore del previsto.`);
    }
  }

  const cardInterferences: Interference[] = [];
  const env = model.cardEnvelope;
  if (!env) {
    errors.push('Il supporto non dichiara l\'ingombro della card: interferenze non verificabili.');
  } else {
    for (const part of model.parts) {
      if (part.plane === 'malla') {
        // Parte costruita come mesh: nessun vertice deve cadere dentro il prisma della card.
        // (Con `interlock` le parti entrano nella card per progetto: il controllo esatto è nel modulo geometrico.)
        if (!model.interlock && part.mesh) {
          const inside = verticesInsidePrism(part.mesh, env);
          if (inside > 0) {
            cardInterferences.push({ a: 'card', b: part.id, volumeMm3: 0 });
            errors.push(`La card interferisce con "${part.name}": ${inside} vertici della parte cadono dentro l'ingombro della card.`);
          }
        }
        continue;
      }
      if (model.interlock) continue;
      const v = prismOverlapVolume(env, part);
      if (v === null) warnings.push(`Parte "${part.name}" in un piano diverso dalla card: interferenza non verificata.`);
      else if (v > INTERFERENCE_TOLERANCE_MM3) {
        cardInterferences.push({ a: 'card', b: part.id, volumeMm3: v });
        errors.push(`La card interferisce con "${part.name}" per ${v.toFixed(2)} mm³: controlla giochi e spessore.`);
      }
    }
  }

  const partOverlaps: Interference[] = [];
  for (let i = 0; i < model.parts.length; i++) {
    for (let j = i + 1; j < model.parts.length; j++) {
      const v = prismOverlapVolume(model.parts[i]!, model.parts[j]!);
      if (v !== null && v > INTERFERENCE_TOLERANCE_MM3) partOverlaps.push({ a: model.parts[i]!.id, b: model.parts[j]!.id, volumeMm3: v });
    }
  }
  if (partOverlaps.length > 0) {
    warnings.push(`Parti del supporto che si compenetrano: ${partOverlaps.map((o) => `${o.a} / ${o.b} (${o.volumeMm3.toFixed(1)} mm³)`).join(', ')}. Restano shell separate (nessuna unione booleana).`);
  }
  return { fits: errors.length === 0, errors, warnings, cardInterferences, partOverlaps };
}
