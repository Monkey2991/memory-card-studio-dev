import { test } from 'node:test';
import assert from 'node:assert/strict';
import { traceGray, simplifyOpen, simplifyClosed, signedArea, rgbaToGray, traceSize, NO_CONTOUR_MESSAGE, type Point } from '../../src/trace/vectorize.ts';
import { flattenPath } from '../../src/geometry/flatten.ts';
import { IDENTITY } from '../../src/geometry/matrix.ts';

/** Immagine con un disco scuro su sfondo bianco. */
function disc(size: number, radius: number, cx = size / 2, cy = size / 2): Float32Array {
  const g = new Float32Array(size * size).fill(255);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= radius) g[y * size + x] = 0;
  return g;
}
const area = (d: string) => flattenPath(d, IDENTITY, 0).reduce((s, p) => s + Math.abs(signedArea(p as Point[])), 0);

test('disco scuro: un contorno con area ≈ πr²', () => {
  const r = traceGray(disc(100, 30), 100, 100, { threshold: 128, invert: false, detail: 0.6 });
  assert.equal(r.contours, 1);
  assert.equal(r.width, 100);
  assert.ok(Math.abs(area(r.d) - Math.PI * 900) / (Math.PI * 900) < 0.05, `area ${area(r.d)}`);
});

test('invert: lo sfondo diventa pieno (area ≈ totale − disco)', () => {
  const r = traceGray(disc(100, 30), 100, 100, { threshold: 128, invert: true, detail: 0.6 });
  assert.equal(r.contours, 2); // contorno esterno + buco
  const total = Math.abs(area(r.d.split(' Z')[0]! + ' Z'));
  assert.ok(total > 9000, `esterno ${total}`);
});

test('più dettaglio = più punti', () => {
  const g = disc(200, 80);
  const pts = (detail: number) => traceGray(g, 200, 200, { threshold: 128, invert: false, detail }).d.split(' L').length;
  assert.ok(pts(1) > pts(0), `${pts(1)} > ${pts(0)}`);
});

test('soglia: il disco grigio (100) sparisce con soglia 50', () => {
  const g = disc(60, 20).map((v) => (v === 0 ? 100 : 255));
  assert.equal(traceGray(g, 60, 60, { threshold: 128, invert: false, detail: 0.6 }).contours, 1);
  assert.throws(() => traceGray(g, 60, 60, { threshold: 50, invert: false, detail: 0.6 }), { message: NO_CONTOUR_MESSAGE });
});

test('macchie troppo piccole (< 0,04% dell’area) sono scartate', () => {
  const g = new Float32Array(100 * 100).fill(255);
  g[50 * 100 + 50] = 0; g[50 * 100 + 51] = 0; // 2 pixel
  assert.throws(() => traceGray(g, 100, 100, { threshold: 128, invert: false, detail: 0.6 }), { message: NO_CONTOUR_MESSAGE });
});

test('forma a contatto con il bordo dell’immagine: contorno chiuso, coordinate nei limiti', () => {
  const g = new Float32Array(40 * 40).fill(255);
  for (let y = 0; y < 40; y++) for (let x = 0; x < 20; x++) g[y * 40 + x] = 0;
  const r = traceGray(g, 40, 40, { threshold: 128, invert: false, detail: 1 });
  assert.equal(r.contours, 1);
  assert.ok(Math.abs(area(r.d) - 20 * 40) < 40, `area ${area(r.d)}`);
});

test('Douglas-Peucker: punti allineati si riducono agli estremi', () => {
  assert.deepEqual(simplifyOpen([[0, 0], [1, 0.01], [2, 0], [3, 0]], 0.1), [[0, 0], [3, 0]]);
  assert.equal(simplifyOpen([[0, 0], [1, 5], [2, 0]], 0.1).length, 3);
  const sq: Point[] = [[0, 0], [5, 0], [10, 0], [10, 5], [10, 10], [5, 10], [0, 10], [0, 5]];
  assert.equal(simplifyClosed(sq, 0.1).length, 4);
});

test('utilità: scala di grigi e dimensioni di lavoro', () => {
  assert.deepEqual([...rgbaToGray([255, 255, 255, 255, 0, 0, 0, 255], 2, 1)].map(Math.round), [255, 0]);
  assert.deepEqual(traceSize(1200, 600), { width: 600, height: 300 });
  assert.deepEqual(traceSize(100, 50), { width: 100, height: 50 });
  assert.deepEqual(traceSize(1000, 1), { width: 600, height: 2 });
});
