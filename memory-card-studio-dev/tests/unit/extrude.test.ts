import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_PRESETS } from '../../src/domain/defaults.ts';
import { extrudeProfile } from '../../src/geometry/extrude.ts';
import { validateMesh } from '../../src/geometry/meshTools.ts';
import { ProfileError } from '../../src/geometry/triangulate.ts';
import { circlePolygon, keyholePolygon, profileArea, rectPolygon, SupportError, type SupportModel } from '../../src/geometry/supports/common.ts';
import { buildTableStand } from '../../src/geometry/supports/tableStand.ts';
import { buildWallMount } from '../../src/geometry/supports/wallMount.ts';
import { buildEasel } from '../../src/geometry/supports/easelStand.ts';
import type { Polygon } from '../../src/geometry/flatten.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

/** Controlli completi di un prisma: chiuso, orientato, senza degeneri, volume = area × altezza. */
function checkPrism(profile: Polygon[], height: number, z0 = 0, label = '') {
  const mesh = extrudeProfile(profile, height, z0);
  const r = validateMesh(mesh);
  assert.equal(r.finite, true, `${label} finito`);
  assert.equal(r.watertight, true, `${label} chiusa`);
  assert.equal(r.nonManifoldEdges, 0, `${label} spigoli non-manifold`);
  assert.equal(r.degenerate, 0, `${label} triangoli degeneri`);
  const expected = profileArea(profile) * height;
  assert.ok(r.volume > 0, `${label} volume con segno positivo (normali verso l'esterno)`);
  assert.ok(Math.abs(r.volume - expected) <= 1e-5 * Math.max(1, expected), `${label} volume ${r.volume} ≠ area × altezza ${expected}`);
  return { mesh, r };
}

test('rettangolo: volume = area × altezza, 12 triangoli, estremi esatti', () => {
  const { mesh, r } = checkPrism([rectPolygon(0, 0, 10, 4)], 3, 2, 'rettangolo');
  near(r.volume, 120, 1e-4);
  assert.equal(r.triangles, 12);
  assert.deepEqual(r.bounds.map((v) => Math.round(v * 1e4) / 1e4), [0, 0, 2, 10, 4, 5]);
  assert.equal(mesh.pos.length / 3, 8, 'vertici condivisi: 8, nessun duplicato');
});

test('numero di triangoli = 4N + 4·fori − 4 (N = punti totali)', () => {
  for (const profile of [
    [rectPolygon(0, 0, 10, 10)],
    [rectPolygon(0, 0, 20, 20), rectPolygon(5, 5, 4, 4)],
    [rectPolygon(0, 0, 40, 40), circlePolygon(10, 10, 3, 12), circlePolygon(28, 28, 4, 16)],
  ] as Polygon[][]) {
    const n = profile.reduce((s, r) => s + r.length, 0);
    const { r } = checkPrism(profile, 2);
    assert.equal(r.triangles, 4 * n + 4 * (profile.length - 1) - 4);
  }
});

test('profili concavi e con fori: volume, chiusura e orientamento', () => {
  checkPrism([[[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]]], 1.5, 0, 'L');
  checkPrism([rectPolygon(0, 0, 30, 30), rectPolygon(5, 5, 8, 8), rectPolygon(18, 18, 6, 6)], 4, 0, 'due fori');
  checkPrism([rectPolygon(-45, 0, 90, 120), keyholePolygon(-20, 25, 3.8, 2.05, 10), keyholePolygon(20, 25, 3.8, 2.05, 10)], 2, 0, 'goccia');
});

test('orientamento di ingresso (oraria o antioraria) non cambia la mesh risultante in modo sostanziale', () => {
  const ccw = rectPolygon(0, 0, 10, 6);
  const a = validateMesh(extrudeProfile([ccw], 2));
  const b = validateMesh(extrudeProfile([[...ccw].reverse()], 2));
  near(a.volume, b.volume, 1e-5);
  assert.equal(b.watertight, true);
  assert.ok(b.volume > 0);
});

test('quota di partenza z0 e altezze molto piccole o grandi', () => {
  for (const [h, z0] of [[0.01, 0], [0.4, 12.5], [250, 0], [3, -5]] as const) {
    const { r } = checkPrism([rectPolygon(0, 0, 10, 5)], h, z0, `h=${h} z0=${z0}`);
    near(r.bounds[2], z0, 1e-4);
    near(r.bounds[5], z0 + h, 1e-3);
  }
});

test('determinismo: stesso profilo, stessi byte', () => {
  const p: Polygon[] = [rectPolygon(0, 0, 30, 30), circlePolygon(15, 15, 5, 20)];
  const a = extrudeProfile(p, 3);
  const b = extrudeProfile(JSON.parse(JSON.stringify(p)), 3);
  assert.deepEqual(Array.from(a.pos), Array.from(b.pos));
  assert.deepEqual(Array.from(a.tri), Array.from(b.tri));
});

test('input non validi: altezza, quota e profilo', () => {
  const sq = [rectPolygon(0, 0, 10, 10)];
  for (const h of [0, -1, NaN, Infinity, '3' as unknown as number]) {
    assert.throws(() => extrudeProfile(sq, h), (e: unknown) => e instanceof ProfileError && e.code === 'altezza-non-valida', String(h));
  }
  assert.throws(() => extrudeProfile(sq, 1, NaN), (e: unknown) => e instanceof ProfileError && e.code === 'altezza-non-valida');
  assert.throws(() => extrudeProfile([], 1), (e: unknown) => e instanceof ProfileError && e.code === 'profilo-vuoto');
  assert.throws(() => extrudeProfile([[[0, 0], [1, 0], [NaN, 1]]], 1), (e: unknown) => e instanceof ProfileError && e.code === 'punti-non-finiti');
});

/** Costruisce i tre supporti per una card; restituisce solo quelli generabili. */
function supports(width: number, height: number, thickness: number, tiltDeg = 15): SupportModel[] {
  const card = { width, height, thickness };
  const out: SupportModel[] = [];
  for (const build of [buildTableStand, buildWallMount, buildEasel] as const) {
    try {
      out.push(build(card, { tiltDeg } as never));
    } catch (e) {
      assert.ok(e instanceof SupportError, `${build.name} ${width}x${height}: ${String(e)}`);
    }
  }
  return out;
}

test('TUTTE le parti reali dei tre supporti diventano solidi chiusi con volume = area × spessore', () => {
  let parts = 0;
  const sizes: [number, number][] = [...CARD_PRESETS.map((p) => [p.w, p.h] as [number, number]), [30, 50], [120, 90], [180, 180], [20, 180]];
  for (const [w, h] of sizes) {
    for (const thickness of [1, 2, 3.2, 6, 10]) {
      for (const tilt of [5, 15, 30]) {
        for (const model of supports(w, h, thickness, tilt)) {
          for (const part of model.parts) {
            checkPrism(part.profile, part.extrude, 0, `${model.kind}/${part.id} ${w}x${h} t=${thickness} tilt=${tilt}`);
            parts++;
          }
        }
      }
    }
  }
  assert.ok(parts > 300, `parti verificate: ${parts}`);
});
