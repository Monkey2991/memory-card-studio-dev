/**
 * Tratti troppo sottili per essere stampati.
 *
 * Un ugello da 0,4 mm depone una linea larga circa 0,4 mm: un rilievo (o una scanalatura) più stretto non
 * esce, o esce incompleto. La misura è un'APERTURA MORFOLOGICA su una griglia: si tolgono dalla forma tutti i
 * punti che non stanno dentro un cerchio di diametro `minWidth` contenuto nella forma stessa; ciò che resta
 * fuori è "più sottile di minWidth". Le zone più piccole di `MIN_REPORT_AREA` (punte di spigoli vivi, che
 * l'apertura accorcia sempre un po') non vengono segnalate. L'errore di misura è circa una cella (0,05 mm).
 */
import type { Polygon } from './flatten.ts';
import type { Region } from './polygonOps.ts';

/** Larghezza minima stampabile con ugello da 0,4 mm (una linea). */
export const MIN_FEATURE_WIDTH = 0.4;
/** Aree sottili più piccole di questa (mm²) sono considerate spigoli e non segnalate. */
export const MIN_REPORT_AREA = 0.2;

export interface ThinReport {
  /** Area totale delle zone sottili segnalate, mm². */
  area: number;
  /** Numero di zone sottili distinte. */
  zones: number;
  /** Area della forma, mm². */
  total: number;
}

const INF = 1e20;

/** Trasformata di distanza euclidea esatta (quadrati) di Felzenszwalb–Huttenlocher; `f`: 0 sul fondo, INF altrove. */
function edt2(f: Float64Array, w: number, h: number): Float64Array {
  const out = new Float64Array(w * h);
  const n = Math.max(w, h);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const d = new Float64Array(n);
  const pass = (get: (i: number) => number, set: (i: number, val: number) => void, len: number) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s: number;
      for (;;) {
        const p = v[k]!;
        s = (get(q) + q * q - (get(p) + p * p)) / (2 * q - 2 * p);
        if (s <= z[k]! && k > 0) k--;
        else break;
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1]! < q) k++;
      const p = v[k]!;
      d[q] = (q - p) * (q - p) + get(p);
    }
    for (let q = 0; q < len; q++) set(q, d[q]!);
  };
  const tmp = new Float64Array(w * h);
  for (let x = 0; x < w; x++) pass((i) => f[i * w + x]!, (i, val) => (tmp[i * w + x] = val), h);
  for (let y = 0; y < h; y++) pass((i) => tmp[y * w + i]!, (i, val) => (out[y * w + i] = val), w);
  return out;
}

function rasterize(rings: readonly Polygon[], x0: number, y0: number, cell: number, w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const xs: number[] = [];
  for (let row = 0; row < h; row++) {
    const y = y0 + (row + 0.5) * cell;
    xs.length = 0;
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.max(0, Math.ceil((xs[i]! - x0) / cell - 0.5));
      const to = Math.min(w - 1, Math.floor((xs[i + 1]! - x0) / cell - 0.5));
      for (let c = from; c <= to; c++) mask[row * w + c] = 1;
    }
  }
  return mask;
}

export function thinFeatures(regions: readonly Region[], minWidth = MIN_FEATURE_WIDTH, maxCells = 2_500_000): ThinReport {
  const rings = regions.flatMap((r) => [r.outer, ...r.holes]);
  if (rings.length === 0) return { area: 0, zones: 0, total: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of rings) for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  let cell = 0.05;
  const cellsAt = (c: number) => (Math.ceil((maxX - minX) / c) + 4) * (Math.ceil((maxY - minY) / c) + 4);
  while (cellsAt(cell) > maxCells && cell < minWidth / 3) cell *= 1.25;
  const w = Math.ceil((maxX - minX) / cell) + 4;
  const h = Math.ceil((maxY - minY) / cell) + 4;
  const mask = rasterize(rings, minX - 2 * cell, minY - 2 * cell, cell, w, h);

  let inside = 0;
  const toBackground = new Float64Array(w * h);
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) inside++;
    toBackground[i] = mask[i] ? INF : 0;
  }
  const total = inside * cell * cell;
  const dist = edt2(toBackground, w, h);
  const r2 = (minWidth / 2 / cell) ** 2;
  const core = new Float64Array(w * h);
  for (let i = 0; i < core.length; i++) core[i] = mask[i] && dist[i]! >= r2 ? 0 : INF;
  const fromCore = edt2(core, w, h);

  // Zone sottili = dentro la forma ma non raggiunte dal cerchio che scorre nel nucleo.
  const thin = new Uint8Array(w * h);
  for (let i = 0; i < thin.length; i++) thin[i] = mask[i] && fromCore[i]! > r2 ? 1 : 0;
  let area = 0;
  let zones = 0;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let s = 0; s < thin.length; s++) {
    if (!thin[s] || seen[s]) continue;
    let count = 0;
    stack.push(s);
    seen[s] = 1;
    while (stack.length > 0) {
      const i = stack.pop()!;
      count++;
      const x = i % w;
      const y = (i - x) / w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j >= 0 && thin[j] && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    if (count * cell * cell >= MIN_REPORT_AREA) {
      area += count * cell * cell;
      zones++;
    }
  }
  return { area, zones, total };
}
