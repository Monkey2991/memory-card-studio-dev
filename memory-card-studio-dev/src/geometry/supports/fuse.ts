/**
 * Unione reale dei profili laterali di un supporto in UN SOLO solido chiuso (Fase 8).
 *
 * Perché serve: prima le parti (piedistallo, schienale, ritegno, …) erano prismi separati che si
 * sovrapponevano. Mesh concatenate così non sono un solido: hanno facce interne, spigoli condivisi da
 * più di due triangoli e due shell. Il controllo «Unione delle parti» lo segnalava giustamente.
 *
 * Come si fonde (senza una booleana 3D generica): le parti sono prismi lungo X con estensioni diverse.
 * Si taglia l'asse X ai punti in cui una parte inizia o finisce; in ogni fetta l'insieme delle parti
 * presenti ha un profilo (Z, Y) che è l'unione 2D dei loro profili. Si estrude ogni fetta e sui piani
 * di separazione si tiene solo la parte di faccia che non ha materiale dall'altro lato (differenza 2D):
 * le facce interne spariscono. Le giunzioni a T che ne nascono (vertice di un lato in mezzo a uno
 * spigolo dell'altro) vengono risolte dividendo i triangoli, così ogni spigolo è condiviso da due soli triangoli.
 */
import type { Polygon } from '../flatten.ts';
import type { Mesh } from '../mesh.ts';
import { weldVertices } from '../meshTools.ts';
import { regionProfile, resolveFill, resolveRegions } from '../polygonOps.ts';
import { capAt, wallsOf } from '../solids.ts';
import type { SupportPart } from './common.ts';

export interface Slab {
  x0: number;
  x1: number;
  /** Contorni (Z, Y) delle parti presenti nella fetta; vengono uniti. */
  rings: Polygon[];
}

const EPS_X = 1e-6;

/** Fette lungo X: una per ogni intervallo tra due estremi consecutivi di parti, con le parti che lo coprono. */
export function slabsOfParts(parts: readonly SupportPart[]): Slab[] {
  const cuts = [...new Set(parts.flatMap((p) => [p.origin, p.origin + p.extrude].map((v) => Math.round(v * 1e6) / 1e6)))].sort((a, b) => a - b);
  const slabs: Slab[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const x0 = cuts[i]!;
    const x1 = cuts[i + 1]!;
    if (x1 - x0 <= EPS_X) continue;
    const mid = (x0 + x1) / 2;
    const rings = parts.filter((p) => p.origin < mid && mid < p.origin + p.extrude).flatMap((p) => p.profile);
    if (rings.length > 0) slabs.push({ x0, x1, rings });
  }
  return slabs;
}

const swapToSupportAxes = (prism: Mesh): Mesh => {
  const pos = new Float32Array(prism.pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = prism.pos[i + 2]!; // x = w
    pos[i + 1] = prism.pos[i + 1]!; // y = v
    pos[i + 2] = prism.pos[i]!; // z = u
  }
  const tri = prism.tri.slice();
  for (let i = 0; i < tri.length; i += 3) {
    const t = tri[i + 1]!;
    tri[i + 1] = tri[i + 2]!;
    tri[i + 2] = t;
  }
  return { pos, tri };
};

/** Divide i triangoli in cui un vertice qualsiasi cade nell'interno di uno spigolo (giunzioni a T). */
export function repairTJunctions(mesh: Mesh, tol = 1e-4): Mesh {
  const n = mesh.pos.length / 3;
  const P = mesh.pos;
  const pts: [number, number, number][] = [];
  for (let i = 0; i < n; i++) pts.push([P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!]);
  const work: [number, number, number][] = [];
  for (let t = 0; t < mesh.tri.length; t += 3) work.push([mesh.tri[t]!, mesh.tri[t + 1]!, mesh.tri[t + 2]!]);
  const out: number[] = [];
  const onEdge = (a: number, b: number): number => {
    const A = pts[a]!;
    const B = pts[b]!;
    const dx = B[0] - A[0];
    const dy = B[1] - A[1];
    const dz = B[2] - A[2];
    const len2 = dx * dx + dy * dy + dz * dz;
    if (len2 < 1e-12) return -1;
    const loX = Math.min(A[0], B[0]) - tol, hiX = Math.max(A[0], B[0]) + tol;
    const loY = Math.min(A[1], B[1]) - tol, hiY = Math.max(A[1], B[1]) + tol;
    const loZ = Math.min(A[2], B[2]) - tol, hiZ = Math.max(A[2], B[2]) + tol;
    for (let v = 0; v < n; v++) {
      if (v === a || v === b) continue;
      const V = pts[v]!;
      if (V[0] < loX || V[0] > hiX || V[1] < loY || V[1] > hiY || V[2] < loZ || V[2] > hiZ) continue;
      const s = ((V[0] - A[0]) * dx + (V[1] - A[1]) * dy + (V[2] - A[2]) * dz) / len2;
      if (s <= tol / Math.sqrt(len2) || s >= 1 - tol / Math.sqrt(len2)) continue;
      const qx = A[0] + s * dx - V[0], qy = A[1] + s * dy - V[1], qz = A[2] + s * dz - V[2];
      if (qx * qx + qy * qy + qz * qz <= tol * tol) return v;
    }
    return -1;
  };
  let guard = 0;
  while (work.length > 0) {
    const tri = work.pop()!;
    if (++guard > 2_000_000) throw new Error('Riparazione delle giunzioni a T: troppe divisioni.');
    let split = false;
    for (let e = 0; e < 3 && !split; e++) {
      const a = tri[e]!;
      const b = tri[(e + 1) % 3]!;
      const c = tri[(e + 2) % 3]!;
      const v = onEdge(a, b);
      if (v >= 0) {
        work.push([a, v, c], [v, b, c]);
        split = true;
      }
    }
    if (!split) out.push(tri[0]!, tri[1]!, tri[2]!);
  }
  return { pos: mesh.pos, tri: Uint32Array.from(out) };
}

/** Numero di componenti connesse (per vertici condivisi) di una mesh saldata. */
export function connectedComponents(mesh: Mesh): number {
  const n = mesh.pos.length / 3;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  const used = new Set<number>();
  for (let t = 0; t < mesh.tri.length; t += 3) {
    const a = mesh.tri[t]!, b = mesh.tri[t + 1]!, c = mesh.tri[t + 2]!;
    used.add(a); used.add(b); used.add(c);
    parent[find(a)] = find(b);
    parent[find(b)] = find(c);
  }
  return new Set([...used].map(find)).size;
}

/**
 * Elimina i triangoli con due vertici coincidenti dopo la saldatura (area nulla, nati da punti ripetuti
 * nei contorni risolti). Il lato collassato si annulla da solo: nessuna crepa, adiacenze invariate.
 */
export function dropCollapsed(mesh: Mesh): Mesh {
  const keep: number[] = [];
  for (let i = 0; i < mesh.tri.length; i += 3) {
    const a = mesh.tri[i]!;
    const b = mesh.tri[i + 1]!;
    const c = mesh.tri[i + 2]!;
    if (a !== b && b !== c && a !== c) keep.push(a, b, c);
  }
  return keep.length === mesh.tri.length ? mesh : { pos: mesh.pos, tri: Uint32Array.from(keep) };
}

/**
 * Fonde le fette in una mesh chiusa nel sistema del supporto (X larghezza, Y alto, Z profondità).
 * Lancia se i profili non sono valorizzabili (vedi PolygonOpsError / ProfileError).
 */
export function fuseSlabs(slabs: readonly Slab[]): Mesh {
  if (slabs.length === 0) throw new Error('Nessuna parte da fondere.');
  const sets = slabs.map((s) => ({ rings: resolveFill(s.rings, 'nonzero').flatMap(regionProfile) }));
  const regions = slabs.map((s) => resolveFill(s.rings, 'nonzero'));
  const pieces: Mesh[] = [];
  slabs.forEach((s, i) => {
    for (const r of regions[i]!) pieces.push(wallsOf(regionProfile(r), s.x0, s.x1, 'sinistra'));
    const prev = slabs[i - 1];
    const next = slabs[i + 1];
    if (!prev || Math.abs(prev.x1 - s.x0) > EPS_X) for (const r of regions[i]!) pieces.push(capAt(regionProfile(r), s.x0, 'giu'));
    if (!next || Math.abs(next.x0 - s.x1) > EPS_X) for (const r of regions[i]!) pieces.push(capAt(regionProfile(r), s.x1, 'su'));
    if (next && Math.abs(next.x0 - s.x1) <= EPS_X) {
      for (const r of resolveRegions([sets[i]!, sets[i + 1]!], (f) => f[0]! && !f[1]!)) pieces.push(capAt(regionProfile(r), s.x1, 'su'));
      for (const r of resolveRegions([sets[i]!, sets[i + 1]!], (f) => !f[0]! && f[1]!)) pieces.push(capAt(regionProfile(r), s.x1, 'giu'));
    }
  });
  const total = pieces.reduce((a, m) => a + m.pos.length, 0);
  const pos = new Float32Array(total);
  const tri: number[] = [];
  let off = 0;
  for (const m of pieces) {
    const base = off / 3;
    pos.set(m.pos, off);
    for (const idx of m.tri) tri.push(idx + base);
    off += m.pos.length;
  }
  const welded = dropCollapsed(weldVertices({ pos, tri: Uint32Array.from(tri) }));
  return swapToSupportAxes(dropCollapsed(repairTJunctions(welded)));
}

export const fuseParts = (parts: readonly SupportPart[]): Mesh => {
  if (parts.some((p) => p.plane !== 'laterale')) throw new Error('La fusione gestisce solo parti con profilo laterale.');
  return fuseSlabs(slabsOfParts(parts));
};
