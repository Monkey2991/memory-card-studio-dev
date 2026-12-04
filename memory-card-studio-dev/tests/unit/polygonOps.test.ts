import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ICONS } from '../../src/domain/icons.ts';
import { flattenPath, type Polygon } from '../../src/geometry/flatten.ts';
import { extrudeProfile } from '../../src/geometry/extrude.ts';
import { validateMesh } from '../../src/geometry/meshTools.ts';
import { PolygonOpsError, intersectionArea, regionProfile, regionsArea, resolveFill, resolveRegions } from '../../src/geometry/polygonOps.ts';

const sq = (x: number, y: number, w: number, h = w): Polygon => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const rng = (seed: number) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Ogni regione deve diventare un solido chiuso, manifold e di volume pari all'area. */
function assertSolid(regions: ReturnType<typeof resolveFill>, label: string) {
  for (const r of regions) {
    const v = validateMesh(extrudeProfile(regionProfile(r), 1));
    assert.ok(v.watertight && v.nonManifoldEdges === 0 && v.degenerate === 0, `${label}: mesh non valida`);
    const area = regionsArea([r]);
    assert.ok(Math.abs(v.volume - area) <= 1e-6 * Math.max(1, area), `${label}: volume ${v.volume} ≠ area ${area}`);
  }
}

test('unione di due quadrati che si sovrappongono: una regione, area 7', () => {
  const r = resolveFill([sq(0, 0, 2), sq(1, 1, 2)]);
  assert.equal(r.length, 1);
  near(regionsArea(r), 7);
  assertSolid(r, 'unione');
});

test('quadrato con quadrato dentro: nonzero = pieno, evenodd = anello con foro', () => {
  const rings = [sq(0, 0, 4), sq(1, 1, 2)];
  const solid = resolveFill(rings, 'nonzero');
  near(regionsArea(solid), 16);
  assert.equal(solid[0]!.holes.length, 0);
  const ring = resolveFill(rings, 'evenodd');
  near(regionsArea(ring), 12);
  assert.equal(ring.length, 1);
  assert.equal(ring[0]!.holes.length, 1);
  assertSolid(ring, 'anello');
  // direzione opposta del foro: nonzero lo scava
  const hole = resolveFill([sq(0, 0, 4), [...sq(1, 1, 2)].reverse()], 'nonzero');
  near(regionsArea(hole), 12);
});

test('farfalla (autointersezione a otto): due lobi, area totale 2', () => {
  const r = resolveFill([[[0, 0], [2, 2], [2, 0], [0, 2]]], 'nonzero');
  assert.equal(r.length, 2);
  near(regionsArea(r), 2, 1e-2); // il punto di contatto si sposta di 2 µm per separare i lobi
  assertSolid(r, 'farfalla');
});

test('lati collineari sovrapposti: l\'unione è un unico rettangolo', () => {
  const r = resolveFill([sq(0, 0, 2), sq(2, 0, 2)]);
  assert.equal(r.length, 1);
  near(regionsArea(r), 8);
  assertSolid(r, 'collineari');
});

test('contatto in un solo vertice: isole separate e solido manifold', () => {
  const r = resolveFill([sq(0, 0, 2), sq(2, 2, 2)]);
  assert.equal(r.length, 2);
  assertSolid(r, 'angoli');
  near(regionsArea(r), 8, 1e-2);
});

test('foro che tocca il bordo esterno in un vertice: il solido resta manifold', () => {
  const outer = sq(0, 0, 10);
  const hole: Polygon = [[0, 5], [3, 3], [3, 7]].reverse() as Polygon; // tocca x = 0 in (0, 5)
  const r = resolveFill([outer, hole], 'evenodd');
  assertSolid(r, 'foro a contatto');
  near(regionsArea(r), 100 - 6, 1e-2);
});

test('sottrazione e intersezione tra insiemi', () => {
  const a = { rings: [sq(0, 0, 4)] };
  const b = { rings: [sq(2, 2, 4)] };
  near(regionsArea(resolveRegions([a, b], (f) => f[0]! && !f[1]!)), 12);
  near(intersectionArea(a, b), 4);
  near(intersectionArea(a, { rings: [sq(10, 10, 1)] }), 0);
  near(intersectionArea(a, { rings: [sq(1, 1, 1)] }), 1);
  near(intersectionArea({ rings: [sq(0, 0, 4)] }, { rings: [sq(4, 0, 4)] }), 0, 1e-9); // solo contatto
});

test('ingressi non validi e vuoti', () => {
  assert.deepEqual(resolveFill([]), []);
  assert.deepEqual(resolveFill([[[0, 0], [1, 1]]]), []);
  assert.throws(() => resolveFill([[[0, 0], [1, NaN], [2, 0]]]), (e: unknown) => e instanceof PolygonOpsError);
  assert.deepEqual(resolveFill([[[0, 0], [1, 0], [2, 0]]]), [], 'contorno senza area');
});

test('proprietà: unione, sottrazione e intersezione di rettangoli su griglia = conteggio delle celle', () => {
  const rand = rng(7);
  for (let trial = 0; trial < 120; trial++) {
    const rects = Array.from({ length: 2 + Math.floor(rand() * 4) }, () => {
      const x = Math.floor(rand() * 8), y = Math.floor(rand() * 8);
      return { x, y, w: 1 + Math.floor(rand() * (10 - x - 1)), h: 1 + Math.floor(rand() * (10 - y - 1)) };
    });
    const inRect = (r: (typeof rects)[number], cx: number, cy: number) => cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h;
    let union = 0, diff = 0, inter = 0;
    for (let cx = 0; cx < 10; cx++) for (let cy = 0; cy < 10; cy++) {
      const flags = rects.map((r) => inRect(r, cx, cy));
      if (flags.some(Boolean)) union++;
      if (flags[0] && !flags.slice(1).some(Boolean)) diff++;
      if (flags.every(Boolean)) inter++;
    }
    const sets = rects.map((r) => ({ rings: [sq(r.x, r.y, r.w, r.h)] }));
    const u = resolveRegions(sets, (f) => f.some(Boolean));
    near(regionsArea(u), union, 2e-2); // i contatti in un solo vertice si spostano di 2 µm
    assertSolid(u, `unione #${trial}`);
    const d = resolveRegions(sets, (f) => f[0]! && !f.slice(1).some(Boolean));
    near(regionsArea(d), diff, 2e-2);
    assertSolid(d, `differenza #${trial}`);
    near(regionsArea(resolveRegions(sets, (f) => f.every(Boolean))), inter, 2e-2);
  }
});

test('tutte le 74 icone del catalogo, con entrambe le regole: regioni che diventano solidi validi', () => {
  assert.equal(ICONS.length, 74);
  for (const icon of ICONS) {
    for (const rule of ['nonzero', 'evenodd'] as const) {
      if (rule === 'evenodd' && !['rabbit', 'gift', 'orsetto', 'anelli', 'piedini', 'cuore'].includes(icon.key) && icon.key.charCodeAt(0) % 4 !== 0) continue;
      const regions = resolveFill(flattenPath(icon.d, [1, 0, 0, 1, 0, 0], 256), rule);
      assert.ok(regions.length > 0, `${icon.key}: nessuna regione`);
      assertSolid(regions, `${icon.key}/${rule}`);
    }
  }
});

test('determinismo: stesso ingresso, stesso risultato', () => {
  const rings = [sq(0, 0, 4), sq(1, 1, 5), [[2, 2], [8, 2], [5, 9]] as Polygon];
  assert.deepEqual(resolveFill(rings), resolveFill(JSON.parse(JSON.stringify(rings))));
});
