import assert from 'node:assert/strict';
import test from 'node:test';
import type { Region } from '../../src/geometry/polygonOps.ts';
import { thinFeatures } from '../../src/geometry/thinFeatures.ts';

const rect = (x: number, y: number, w: number, h: number): Region => ({ outer: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], holes: [] });
const circle = (cx: number, cy: number, r: number, n = 96): [number, number][] => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]);

test('un rettangolo largo 1 mm non è sottile', () => assert.equal(thinFeatures([rect(0, 0, 20, 1)]).zones, 0));
test('un rettangolo largo 0,2 mm e lungo 10 mm è sottile (≈ 2 mm²)', () => {
  const r = thinFeatures([rect(0, 0, 10, 0.2)]);
  assert.equal(r.zones, 1);
  assert.ok(r.area > 1.5 && r.area < 2.3, String(r.area));
});
test('un rettangolo largo 0,45 mm passa, uno da 0,3 mm no', () => {
  assert.equal(thinFeatures([rect(0, 0, 10, 0.45)]).zones, 0);
  assert.equal(thinFeatures([rect(0, 0, 10, 0.3)]).zones, 1);
});
test('un anello spesso 0,3 mm è sottile, uno spesso 1 mm no', () => {
  const ring = (t: number): Region => ({ outer: circle(0, 0, 5), holes: [circle(0, 0, 5 - t).reverse()] });
  assert.equal(thinFeatures([ring(0.3)]).zones, 1);
  assert.equal(thinFeatures([ring(1)]).zones, 0);
});
test('le punte di un triangolo largo non vengono segnalate come tratti sottili', () => {
  const tri: Region = { outer: [[0, 0], [20, 0], [10, 14]], holes: [] };
  assert.equal(thinFeatures([tri]).zones, 0);
});
test('vuoto → nessuna zona', () => assert.deepEqual(thinFeatures([]), { area: 0, zones: 0, total: 0 }));
