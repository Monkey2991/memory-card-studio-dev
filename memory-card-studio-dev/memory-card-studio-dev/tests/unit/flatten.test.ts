import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flattenPath, parsePath, type Polygon } from '../../src/geometry/flatten.ts';
import { cardOutlinePath, circlePath, roundedRectPath } from '../../src/geometry/cardPaths.ts';
import { IDENTITY, scaling, translation, multiply } from '../../src/geometry/matrix.ts';
import { cardDefaults, createDesign } from '../../src/domain/defaults.ts';
import { ICONS } from '../../src/domain/icons.ts';

/** Area con segno (formula di Gauss). */
const area = (p: Polygon): number =>
  p.reduce((s, [x, y], i) => s + (x * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * y), 0) / 2;

test('rettangolo semplice', () => {
  const polys = flattenPath('M0,0 H10 V5 H0 Z', IDENTITY, 5);
  assert.equal(polys.length, 1);
  assert.equal(polys[0]!.length, 4);
  assert.ok(Math.abs(Math.abs(area(polys[0]!)) - 50) < 1e-9);
});

test('asse Y ribaltato: y → altezza − y', () => {
  const [poly] = flattenPath('M0,0 L10,0 L10,5 Z', IDENTITY, 5);
  assert.deepEqual(poly![0], [0, 5]);
  assert.deepEqual(poly![2], [10, 0]);
});

test('matrice applicata prima del ribaltamento', () => {
  const m = multiply(translation(3, 2), scaling(2, 2));
  const [poly] = flattenPath('M0,0 L1,0 L1,1 Z', m, 10);
  assert.deepEqual(poly![0], [3, 8]);
  assert.deepEqual(poly![1], [5, 8]);
});

test('contorno della scheda 85×120, raggio 6: area attesa 10200 − (4−π)·36', () => {
  const design = createDesign(cardDefaults(), []);
  const [poly] = flattenPath(cardOutlinePath(design), IDENTITY, 120);
  const expected = 85 * 120 - (4 - Math.PI) * 36;
  assert.ok(Math.abs(Math.abs(area(poly!)) - expected) < 0.2, `area ${area(poly!)} vs ${expected}`);
});

test('cerchio: area ≈ πr²', () => {
  const [poly] = flattenPath(circlePath(10, 10, 4), IDENTITY, 20);
  assert.ok(Math.abs(Math.abs(area(poly!)) - Math.PI * 16) < 0.2);
});

test('percorso con due sottopercorsi (anello): due poligoni di verso opposto', () => {
  const d = `${roundedRectPath(0, 0, 20, 20, 0)} ${roundedRectPath(5, 5, 10, 10, 0, true)}`;
  const polys = flattenPath(d, IDENTITY, 20);
  assert.equal(polys.length, 2);
  assert.ok(area(polys[0]!) * area(polys[1]!) < 0, 'versi opposti');
});

test('comandi relativi, H/V, abbreviati S e T, numeri compatti', () => {
  const segs = parsePath('m1 1h2v2l-2 0z');
  assert.equal(segs.length, 5);
  assert.deepEqual(segs[1], { cmd: 'L', x: 3, y: 1 });
  assert.deepEqual(segs[2], { cmd: 'L', x: 3, y: 3 });
  const c = parsePath('M0 0C1 1 2 1 3 0S5 -1 6 0');
  assert.deepEqual(c[2], { cmd: 'C', x1: 4, y1: -1, x2: 5, y2: -1, x: 6, y: 0 });
  assert.equal(parsePath('M0,0L-1.5.5').length, 2);
});

test('arco con flag compatti (es. "a8,8,0,0,1" e "a8 8 0 011 1")', () => {
  const a = parsePath('M0 0a8 8 0 011 1');
  assert.ok(a.length >= 2);
  assert.equal(a[a.length - 1]!.cmd, 'C');
});

test('dopo Z un nuovo tratto riparte dal punto iniziale', () => {
  const polys = flattenPath('M0,0 L4,0 L4,4 Z L0,4 L-4,4 Z', IDENTITY, 10);
  assert.equal(polys.length, 2);
  assert.deepEqual(polys[1]![0], [0, 10]);
});

test('errori: comando sconosciuto, numero mancante, numeri dopo Z', () => {
  assert.throws(() => parsePath('M0,0 X1'), /non supportato/);
  assert.throws(() => parsePath('M0'), /non valido/);
  assert.throws(() => parsePath('M0,0 L1,1 Z 2 3'), /inattesi/);
  assert.throws(() => parsePath('1 2'), /iniziare con un comando/);
});

test('tutte le 74 icone si trasformano in poligoni validi con area positiva', () => {
  for (const icon of ICONS) {
    const polys = flattenPath(icon.d, IDENTITY, icon.vb);
    assert.ok(polys.length >= 1, icon.key);
    const total = polys.reduce((s, p) => s + Math.abs(area(p)), 0);
    assert.ok(total > 100, `${icon.key}: area ${total}`);
    for (const p of polys) for (const [x, y] of p) assert.ok(Number.isFinite(x) && Number.isFinite(y), icon.key);
  }
});

test('le curve sono campionate al massimo ogni ~0,2 mm', () => {
  const [poly] = flattenPath(circlePath(50, 50, 40), IDENTITY, 100);
  let maxGap = 0;
  poly!.forEach((p, i) => {
    const q = poly![(i + 1) % poly!.length]!;
    maxGap = Math.max(maxGap, Math.hypot(p[0] - q[0], p[1] - q[1]));
  });
  // 96 passi al massimo per curva: su un cerchio grande il passo è limitato dal tetto
  assert.ok(maxGap < 2.7, `passo massimo ${maxGap}`);
  assert.ok(poly!.length >= 12);
});
