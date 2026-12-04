/**
 * Strumenti di controllo e trasformazione per `Mesh` (src/geometry/mesh.ts), senza dipendenze.
 * Non modificano `mesh.ts`: lo riusano (`isWatertight`, `bounds`).
 *
 * Tolleranza di saldatura dei vertici: 1e-5 mm, la stessa di `isWatertight`.
 */
import { type Mesh, bounds, isWatertight } from './mesh.ts';

export type Vec3 = [number, number, number];
/** Tre righe: ciascuna dice come ottenere una coordinata di uscita (x', y', z') da (x, y, z). */
export type Basis = readonly [Vec3, Vec3, Vec3];

export const IDENTITY_BASIS: Basis = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

const WELD_DECIMALS = 5;

/** Indice del vertice dopo la saldatura dei vertici coincidenti. */
function weld(pos: Float32Array): Uint32Array {
  const ids = new Map<string, number>();
  const remap = new Uint32Array(pos.length / 3);
  for (let i = 0; i < remap.length; i++) {
    const key = `${pos[i * 3]!.toFixed(WELD_DECIMALS)},${pos[i * 3 + 1]!.toFixed(WELD_DECIMALS)},${pos[i * 3 + 2]!.toFixed(WELD_DECIMALS)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    remap[i] = id;
  }
  return remap;
}

const vertex = (pos: Float32Array, i: number): Vec3 => [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];

/** Volume con segno in mm³ (positivo se i triangoli sono antiorari visti dall'esterno). */
export function meshVolume(mesh: Mesh): number {
  let v = 0;
  for (let t = 0; t < mesh.tri.length; t += 3) {
    const a = vertex(mesh.pos, mesh.tri[t]!);
    const b = vertex(mesh.pos, mesh.tri[t + 1]!);
    const c = vertex(mesh.pos, mesh.tri[t + 2]!);
    v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return v;
}

/** Area totale della superficie in mm². */
export function meshArea(mesh: Mesh): number {
  let area = 0;
  for (let t = 0; t < mesh.tri.length; t += 3) area += triangleArea(mesh, t);
  return area;
}

function triangleArea(mesh: Mesh, t: number): number {
  const a = vertex(mesh.pos, mesh.tri[t]!);
  const b = vertex(mesh.pos, mesh.tri[t + 1]!);
  const c = vertex(mesh.pos, mesh.tri[t + 2]!);
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
  return Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
}

/** Numero di triangoli con area inferiore a `eps` mm² (o con vertici coincidenti). */
export function degenerateTriangles(mesh: Mesh, eps = 1e-9): number {
  const remap = weld(mesh.pos);
  let count = 0;
  for (let t = 0; t < mesh.tri.length; t += 3) {
    const a = remap[mesh.tri[t]!]!;
    const b = remap[mesh.tri[t + 1]!]!;
    const c = remap[mesh.tri[t + 2]!]!;
    if (a === b || b === c || a === c || triangleArea(mesh, t) < eps) count++;
  }
  return count;
}

/**
 * Numero di spigoli che non sono "manifold chiusi": ogni spigolo di un solido chiuso è usato da
 * esattamente due facce, una per verso. Conta gli spigoli usati una sola volta (buchi), più di due
 * volte (shell che si toccano) o due volte nello stesso verso (orientamento incoerente).
 */
export function nonManifoldEdges(mesh: Mesh): number {
  const remap = weld(mesh.pos);
  const edges = new Map<string, [number, number]>();
  for (let t = 0; t < mesh.tri.length; t += 3) {
    const a = remap[mesh.tri[t]!]!;
    const b = remap[mesh.tri[t + 1]!]!;
    const c = remap[mesh.tri[t + 2]!]!;
    if (a === b || b === c || a === c) continue;
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const key = u < v ? `${u}_${v}` : `${v}_${u}`;
      const entry = edges.get(key) ?? [0, 0];
      entry[u < v ? 0 : 1]++;
      edges.set(key, entry);
    }
  }
  let bad = 0;
  for (const [forward, backward] of edges.values()) if (forward !== 1 || backward !== 1) bad++;
  return bad;
}

export interface MeshReport {
  triangles: number;
  /** Chiusa secondo `isWatertight` (mesh.ts). */
  watertight: boolean;
  /** Volume con segno in mm³. */
  volume: number;
  area: number;
  nonManifoldEdges: number;
  degenerate: number;
  /** [minX, minY, minZ, maxX, maxY, maxZ]. */
  bounds: [number, number, number, number, number, number];
  /** Vero se tutte le coordinate e gli indici sono validi. */
  finite: boolean;
}

/** Riepilogo dei controlli di qualità di una mesh. */
export function validateMesh(mesh: Mesh): MeshReport {
  let finite = mesh.pos.length % 3 === 0 && mesh.tri.length % 3 === 0;
  for (let i = 0; i < mesh.pos.length && finite; i++) if (!Number.isFinite(mesh.pos[i]!)) finite = false;
  const vertices = mesh.pos.length / 3;
  for (let i = 0; i < mesh.tri.length && finite; i++) if (mesh.tri[i]! >= vertices) finite = false;
  if (!finite) {
    return { triangles: mesh.tri.length / 3, watertight: false, volume: NaN, area: NaN, nonManifoldEdges: -1, degenerate: -1, bounds: [NaN, NaN, NaN, NaN, NaN, NaN], finite };
  }
  return {
    triangles: mesh.tri.length / 3,
    watertight: isWatertight(mesh.pos, mesh.tri),
    volume: meshVolume(mesh),
    area: meshArea(mesh),
    nonManifoldEdges: nonManifoldEdges(mesh),
    degenerate: degenerateTriangles(mesh),
    bounds: bounds([mesh]),
    finite,
  };
}

/** Determinante di una base 3×3. */
export const basisDeterminant = (b: Basis): number =>
  b[0][0] * (b[1][1] * b[2][2] - b[1][2] * b[2][1]) - b[0][1] * (b[1][0] * b[2][2] - b[1][2] * b[2][0]) + b[0][2] * (b[1][0] * b[2][1] - b[1][1] * b[2][0]);

/** Vero se la base è una rotazione propria (righe ortonormali, determinante +1): niente specchi. */
export function isRotation(b: Basis, eps = 1e-9): boolean {
  for (let i = 0; i < 3; i++) {
    for (let j = i; j < 3; j++) {
      const dot = b[i]![0] * b[j]![0] + b[i]![1] * b[j]![1] + b[i]![2] * b[j]![2];
      if (Math.abs(dot - (i === j ? 1 : 0)) > eps) return false;
    }
  }
  return Math.abs(basisDeterminant(b) - 1) <= eps;
}

/**
 * Applica una rotazione (`basis`, solo rotazioni) e poi una traslazione (`offset`).
 * Rifiuta le riflessioni, che invertirebbero l'orientamento dei triangoli.
 */
export function transformMesh(mesh: Mesh, basis: Basis, offset: Vec3 = [0, 0, 0]): Mesh {
  if (!isRotation(basis)) throw new Error('Trasformazione non valida: la base deve essere una rotazione (ortonormale, determinante +1).');
  if (!offset.every(Number.isFinite)) throw new Error('Trasformazione non valida: traslazione non finita.');
  const pos = new Float32Array(mesh.pos.length);
  for (let i = 0; i < mesh.pos.length; i += 3) {
    const x = mesh.pos[i]!;
    const y = mesh.pos[i + 1]!;
    const z = mesh.pos[i + 2]!;
    for (let k = 0; k < 3; k++) pos[i + k] = basis[k]![0] * x + basis[k]![1] * y + basis[k]![2] * z + offset[k]!;
  }
  return { pos, tri: mesh.tri.slice() };
}

/** Concatena più mesh in una sola, senza saldare né rimuovere nulla. */
export function mergeMeshes(meshes: readonly Mesh[]): Mesh {
  const posLength = meshes.reduce((s, m) => s + m.pos.length, 0);
  const triLength = meshes.reduce((s, m) => s + m.tri.length, 0);
  const pos = new Float32Array(posLength);
  const tri = new Uint32Array(triLength);
  let p = 0;
  let t = 0;
  for (const m of meshes) {
    const base = p / 3;
    pos.set(m.pos, p);
    for (let i = 0; i < m.tri.length; i++) tri[t + i] = m.tri[i]! + base;
    p += m.pos.length;
    t += m.tri.length;
  }
  return { pos, tri };
}

/**
 * Salda i vertici coincidenti (entro 1e-5 mm, la stessa tolleranza di `isWatertight`) e scarta quelli
 * non usati. Serve a ottenere una mesh indicizzata senza duplicati da pezzi costruiti separatamente.
 * I triangoli degeneri dopo la saldatura vengono rimossi.
 */
export function weldVertices(mesh: Mesh): Mesh {
  const remap = weld(mesh.pos);
  const newIndex = new Map<number, number>();
  const pos: number[] = [];
  const tri: number[] = [];
  const useVertex = (old: number): number => {
    const id = remap[old]!;
    let idx = newIndex.get(id);
    if (idx === undefined) {
      idx = newIndex.size;
      newIndex.set(id, idx);
      pos.push(mesh.pos[old * 3]!, mesh.pos[old * 3 + 1]!, mesh.pos[old * 3 + 2]!);
    }
    return idx;
  };
  for (let t = 0; t < mesh.tri.length; t += 3) {
    const a = remap[mesh.tri[t]!]!;
    const b = remap[mesh.tri[t + 1]!]!;
    const c = remap[mesh.tri[t + 2]!]!;
    if (a === b || b === c || a === c) continue;
    tri.push(useVertex(mesh.tri[t]!), useVertex(mesh.tri[t + 1]!), useVertex(mesh.tri[t + 2]!));
  }
  return { pos: Float32Array.from(pos), tri: Uint32Array.from(tri) };
}
