/**
 * Pezzi elementari per costruire solidi che non sono semplici prismi (calotte piane e pareti).
 * Riusano `triangulate`; la mesh finale si salda con `weldVertices` (meshTools.ts).
 *
 * Convenzione: triangoli antiorari visti dall'esterno del materiale.
 */
import type { Polygon } from './flatten.ts';
import type { Mesh } from './mesh.ts';
import { triangulate } from './triangulate.ts';

/** Calotta piana a quota `z` di un profilo (contorno + fori). `facing`: verso in cui guarda la normale. */
export function capAt(profile: Polygon[], z: number, facing: 'su' | 'giu'): Mesh {
  const { points, tri } = triangulate(profile);
  const pos = new Float32Array(points.length * 3);
  points.forEach(([x, y], i) => pos.set([x, y, z], i * 3));
  const t = [...tri];
  if (facing === 'giu') {
    for (let i = 0; i < t.length; i += 3) {
      const b = t[i + 1]!;
      t[i + 1] = t[i + 2]!;
      t[i + 2] = b;
    }
  }
  return { pos, tri: Uint32Array.from(t) };
}

/**
 * Pareti verticali lungo `rings` tra `z0` e `z1`. `materialSide` dice da che lato del verso di
 * percorrenza sta il materiale: con il materiale a sinistra (contorni antiorari, fori orari) le
 * normali escono dal materiale.
 */
export function wallsOf(rings: readonly Polygon[], z0: number, z1: number, materialSide: 'sinistra' | 'destra'): Mesh {
  const total = rings.reduce((s, r) => s + r.length, 0);
  const pos = new Float32Array(total * 2 * 3);
  const idx: number[] = [];
  let base = 0;
  for (const ring of rings) {
    const m = ring.length;
    ring.forEach(([x, y], k) => {
      pos.set([x, y, z0], (base + k) * 3);
      pos.set([x, y, z1], (total + base + k) * 3);
    });
    for (let k = 0; k < m; k++) {
      const a = base + k;
      const b = base + ((k + 1) % m);
      if (materialSide === 'sinistra') idx.push(a, b, b + total, a, b + total, a + total);
      else idx.push(a, b + total, b, a, a + total, b + total);
    }
    base += m;
  }
  return { pos, tri: Uint32Array.from(idx) };
}
