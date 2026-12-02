import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extrudeProfile } from '../../src/geometry/extrude.ts';
import {
  IDENTITY_BASIS,
  basisDeterminant,
  degenerateTriangles,
  isRotation,
  mergeMeshes,
  meshArea,
  meshVolume,
  nonManifoldEdges,
  transformMesh,
  validateMesh,
  type Basis,
} from '../../src/geometry/meshTools.ts';
import { bounds, isWatertight, type Mesh } from '../../src/geometry/mesh.ts';
import { rectPolygon } from '../../src/geometry/supports/common.ts';

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const cube = (x = 0, y = 0, z = 0, s = 2): Mesh => extrudeProfile([rectPolygon(x, y, s, s)], s, z);
const flip = (m: Mesh): Mesh => {
  const tri = m.tri.slice();
  for (let i = 0; i < tri.length; i += 3) [tri[i + 1], tri[i + 2]] = [tri[i + 2]!, tri[i + 1]!];
  return { pos: m.pos.slice(), tri };
};

test('volume e area: cubo 2×2×2', () => {
  const m = cube();
  near(meshVolume(m), 8);
  near(meshArea(m), 24);
});

test('volume con segno: mesh rovesciata = volume negativo, ma chiusa e senza spigoli anomali', () => {
  const m = flip(cube());
  near(meshVolume(m), -8);
  assert.equal(nonManifoldEdges(m), 0);
  assert.equal(validateMesh(m).watertight, true);
});

test('mesh aperta (faccia mancante): spigoli anomali e non chiusa', () => {
  const m = cube();
  const open: Mesh = { pos: m.pos, tri: m.tri.slice(3) };
  assert.ok(nonManifoldEdges(open) > 0);
  assert.equal(isWatertight(open.pos, open.tri), false);
  assert.equal(validateMesh(open).watertight, false);
});

test('orientamento incoerente: un triangolo capovolto viene rilevato', () => {
  const m = cube();
  const tri = m.tri.slice();
  [tri[1], tri[2]] = [tri[2]!, tri[1]!];
  assert.ok(nonManifoldEdges({ pos: m.pos, tri }) > 0);
});

test('due solidi che si toccano su una faccia: concatenati NON sono manifold (rischio documentato)', () => {
  const a = cube(0, 0, 0);
  const b = cube(0, 0, 2); // appoggiato sopra, faccia coincidente a z = 2
  assert.equal(validateMesh(a).nonManifoldEdges, 0);
  assert.equal(validateMesh(b).nonManifoldEdges, 0);
  const both = mergeMeshes([a, b]);
  assert.ok(nonManifoldEdges(both) > 0, 'spigoli condivisi da quattro facce');
  assert.equal(isWatertight(both.pos, both.tri), false);
  near(meshVolume(both), 16);
});

test('due solidi lontani concatenati restano manifold', () => {
  const both = mergeMeshes([cube(0, 0, 0), cube(10, 0, 0)]);
  assert.equal(nonManifoldEdges(both), 0);
  assert.equal(validateMesh(both).watertight, true);
  near(meshVolume(both), 16);
  assert.equal(both.pos.length / 3, 16);
  assert.ok(Math.max(...both.tri) < 16, 'indici ricalcolati');
});

test('triangoli degeneri: area nulla e vertici coincidenti', () => {
  const m = cube();
  assert.equal(degenerateTriangles(m), 0);
  const extra = new Float32Array([...m.pos, 5, 5, 5, 6, 6, 6, 7, 7, 7]);
  const n = m.pos.length / 3;
  const withCollinear: Mesh = { pos: extra, tri: Uint32Array.from([...m.tri, n, n + 1, n + 2]) };
  assert.equal(degenerateTriangles(withCollinear), 1);
  const withRepeat: Mesh = { pos: m.pos, tri: Uint32Array.from([...m.tri, 0, 0, 1]) };
  assert.equal(degenerateTriangles(withRepeat), 1);
});

test('validateMesh: mesh non valide (NaN, indice fuori intervallo) non producono numeri falsi', () => {
  const nan: Mesh = { pos: new Float32Array([0, 0, 0, 1, 0, 0, NaN, 1, 0]), tri: Uint32Array.from([0, 1, 2]) };
  const r1 = validateMesh(nan);
  assert.equal(r1.finite, false);
  assert.equal(r1.watertight, false);
  const out: Mesh = { pos: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), tri: Uint32Array.from([0, 1, 7]) };
  assert.equal(validateMesh(out).finite, false);
  const empty = validateMesh({ pos: new Float32Array(0), tri: new Uint32Array(0) });
  assert.equal(empty.watertight, false);
});

test('rotazioni: determinante, ortonormalità, rifiuto di specchi e basi non ortonormali', () => {
  assert.equal(basisDeterminant(IDENTITY_BASIS), 1);
  const rotZ: Basis = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];
  assert.equal(isRotation(rotZ), true);
  assert.equal(isRotation([[-1, 0, 0], [0, 1, 0], [0, 0, 1]]), false, 'specchio');
  assert.equal(isRotation([[2, 0, 0], [0, 1, 0], [0, 0, 1]]), false, 'non ortonormale');
  assert.equal(isRotation([[1, 0, 0], [1, 0, 0], [0, 0, 1]]), false, 'righe dipendenti');
  assert.throws(() => transformMesh(cube(), [[-1, 0, 0], [0, 1, 0], [0, 0, 1]]), /rotazione/);
  assert.throws(() => transformMesh(cube(), IDENTITY_BASIS, [0, NaN, 0]), /non finita/);
});

test('trasformazione: volume, area e chiusura invariati; estremi coerenti; ingresso non modificato', () => {
  const src = extrudeProfile([rectPolygon(0, 0, 10, 4)], 3);
  const before = Array.from(src.pos);
  const rotX: Basis = [[1, 0, 0], [0, 0, -1], [0, 1, 0]]; // 90° attorno a X: (x, y, z) → (x, −z, y)
  const t = transformMesh(src, rotX, [1, 2, 3]);
  near(meshVolume(t), 120, 1e-4);
  near(meshArea(t), meshArea(src), 1e-4);
  assert.equal(validateMesh(t).watertight, true);
  const b = bounds([t]);
  [1, -1, 3, 11, 2, 7].forEach((v, i) => near(b[i]!, v, 1e-5)); // x ∈ [1,11], y ∈ [2−3, 2], z ∈ [3, 3+4]
  assert.deepEqual(Array.from(src.pos), before, 'la mesh originale non cambia');
});

test('trasformazione: composizione di due rotazioni = rotazione; identità non cambia nulla', () => {
  const m = cube(1, 2, 3);
  const same = transformMesh(m, IDENTITY_BASIS);
  assert.deepEqual(Array.from(same.pos), Array.from(m.pos));
  const rotZ: Basis = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];
  const quarter4 = [0, 1, 2, 3].reduce((acc) => transformMesh(acc, rotZ), m);
  for (let i = 0; i < m.pos.length; i++) near(quarter4.pos[i]!, m.pos[i]!, 1e-5);
});
