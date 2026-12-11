import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectedComponents, fuseParts, repairTJunctions, slabsOfParts } from '../../src/geometry/supports/fuse.ts';
import { validateMesh } from '../../src/geometry/meshTools.ts';
import type { SupportPart } from '../../src/geometry/supports/common.ts';

const rect = (z0: number, y0: number, z1: number, y1: number) => [[[z0, y0], [z1, y0], [z1, y1], [z0, y1]]] as SupportPart['profile'];
const part = (id: string, profile: SupportPart['profile'], origin: number, extrude: number): SupportPart => ({ id, name: id, plane: 'laterale', origin, extrude, profile });

test('fusione: due prismi sovrapposti → un solo solido, volume = unione (inclusione-esclusione)', () => {
  const a = part('a', rect(0, 0, 10, 10), 0, 20); // 10×10×20 = 2000
  const b = part('b', rect(5, 0, 15, 10), 5, 20); // sovrapposto: z 5..10, x 5..20
  const m = fuseParts([a, b]);
  const r = validateMesh(m);
  assert.ok(r.watertight && r.nonManifoldEdges === 0 && r.degenerate === 0);
  assert.equal(connectedComponents(m), 1);
  // A: z0..10, x0..20 ; B: z5..15, x5..25 → overlap z5..10, x5..20 → 5*10(y)*15 = 750
  assert.ok(Math.abs(r.volume - (2000 + 2000 - 750)) < 1e-3, `volume ${r.volume}`);
});

test('fusione: parti disgiunte restano due componenti (non si dichiara un solido unico)', () => {
  const m = fuseParts([part('a', rect(0, 0, 5, 5), 0, 5), part('b', rect(20, 0, 25, 5), 30, 5)]);
  assert.equal(connectedComponents(m), 2);
});

test('slabsOfParts taglia l\'asse X agli estremi delle parti', () => {
  const s = slabsOfParts([part('a', rect(0, 0, 10, 10), 0, 20), part('b', rect(5, 0, 15, 10), 5, 20)]);
  assert.deepEqual(s.map((x) => [x.x0, x.x1]), [[0, 5], [5, 20], [20, 25]]);
});

test('repairTJunctions è idempotente su una mesh già conforme', () => {
  const m = fuseParts([part('a', rect(0, 0, 10, 10), 0, 20)]);
  const n = repairTJunctions(m);
  assert.equal(n.tri.length, m.tri.length);
});

test('parti con la stessa estensione in X (una sola lastra): solido valido, senza triangoli degeneri', async () => {
  const { buildTableStand } = await import('../../src/geometry/supports/tableStand.ts');
  const m = buildTableStand({ width: 85, height: 120, thickness: 3.5 }, { width: 24 });
  const f = fuseParts(m.parts);
  const r = validateMesh(f);
  assert.ok(r.watertight && r.nonManifoldEdges === 0 && r.degenerate === 0 && r.volume > 0);
  assert.equal(connectedComponents(f), 1);
});
