/** Mesh triangolata: posizioni (x, y, z per vertice) e indici (3 per triangolo). */
export interface Mesh {
  pos: Float32Array;
  tri: Uint32Array;
}

/** Peso specifico del PLA in g/cm³, per la stima del peso. */
export const PLA_DENSITY = 1.24;

export const triangleCount = (mesh: Mesh): number => mesh.tri.length / 3;

/** Ingombro [minX, minY, minZ, maxX, maxY, maxZ]. */
export function bounds(meshes: Mesh[]): [number, number, number, number, number, number] {
  const b: [number, number, number, number, number, number] = [
    Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity,
  ];
  for (const { pos } of meshes) {
    for (let i = 0; i < pos.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = pos[i + k]!;
        if (v < b[k]!) b[k] = v;
        if (v > b[k + 3]!) b[k + 3] = v;
      }
    }
  }
  return b;
}

/**
 * Controlla che la mesh sia chiusa: ogni spigolo orientato deve comparire una sola volta e
 * avere il suo opposto. Vertici coincidenti (entro 1e-5 mm) sono considerati lo stesso.
 */
export function isWatertight(pos: Float32Array, tri: Uint32Array): boolean {
  if (!tri.length) return false;
  const ids = new Map<string, number>();
  const remap = new Uint32Array(pos.length / 3);
  for (let i = 0; i < remap.length; i++) {
    const key = `${pos[i * 3]!.toFixed(5)},${pos[i * 3 + 1]!.toFixed(5)},${pos[i * 3 + 2]!.toFixed(5)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    remap[i] = id;
  }
  const edges = new Set<string>();
  for (let t = 0; t < tri.length; t += 3) {
    const a = remap[tri[t]!]!;
    const b = remap[tri[t + 1]!]!;
    const c = remap[tri[t + 2]!]!;
    if (a === b || b === c || a === c) continue; // triangolo degenere
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const key = `${u}_${v}`;
      if (edges.has(key)) return false; // spigolo duplicato
      edges.add(key);
    }
  }
  for (const key of edges) {
    const [u, v] = key.split('_');
    if (!edges.has(`${v}_${u}`)) return false; // spigolo senza opposto
  }
  return true;
}
