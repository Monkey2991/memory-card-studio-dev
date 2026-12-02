/**
 * Estrusione di un profilo piano in una mesh chiusa (un prisma, anche con fori e concavità).
 *
 * Il profilo vive nel piano XY (come `Polygon`, Y verso l'alto) e viene estruso lungo +Z da `z0`
 * a `z0 + height`. Convenzioni della mesh, uguali a quelle delle mesh del 3MF di riferimento:
 *  - vertici indicizzati e condivisi, nessun duplicato;
 *  - triangoli antiorari visti dall'esterno (volume con segno positivo);
 *  - le pareti usano esattamente i vertici di base e di sommità, quindi non ci sono giunzioni a T.
 *
 * Nessuna dipendenza: usa solo `triangulate`.
 */
import type { Polygon } from './flatten.ts';
import type { Mesh } from './mesh.ts';
import { ProfileError, triangulate } from './triangulate.ts';

/**
 * Estrude `profile` (contorno + fori) di `height` mm a partire da `z0`.
 * Lancia `ProfileError` se il profilo o l'altezza non sono validi.
 */
export function extrudeProfile(profile: Polygon[], height: number, z0 = 0): Mesh {
  if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) {
    throw new ProfileError('altezza-non-valida', `Altezza di estrusione non valida (${String(height)}): deve essere un numero finito maggiore di zero.`);
  }
  if (typeof z0 !== 'number' || !Number.isFinite(z0)) {
    throw new ProfileError('altezza-non-valida', `Quota di partenza non valida (${String(z0)}).`);
  }
  const { rings, points, tri } = triangulate(profile);
  const n = points.length;
  const pos = new Float32Array(n * 2 * 3);
  for (let i = 0; i < n; i++) {
    const [x, y] = points[i]!;
    pos.set([x, y, z0], i * 3);
    pos.set([x, y, z0 + height], (n + i) * 3);
  }

  const indices: number[] = [];
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t]!;
    const b = tri[t + 1]!;
    const c = tri[t + 2]!;
    indices.push(a, c, b); // base: normale verso il basso
    indices.push(a + n, b + n, c + n); // sommità: normale verso l'alto
  }
  // Pareti: il materiale sta a sinistra di ogni spigolo (contorno antiorario, fori orari),
  // quindi (a0, b0, b1) e (a0, b1, a1) hanno la normale verso l'esterno.
  let base = 0;
  for (const ring of rings) {
    const m = ring.length;
    for (let k = 0; k < m; k++) {
      const a = base + k;
      const b = base + ((k + 1) % m);
      indices.push(a, b, b + n, a, b + n, a + n);
    }
    base += m;
  }
  return { pos, tri: Uint32Array.from(indices) };
}
