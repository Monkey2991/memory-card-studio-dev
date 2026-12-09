import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_PRESETS } from '../../src/domain/defaults.ts';
import { buildCardSolid, type CardSolid } from '../../src/geometry/cardMesh.ts';
import { isRotation, validateMesh } from '../../src/geometry/meshTools.ts';
import { cardPlacement, checkSupportFit, placeCardInSupport, prismOverlapVolume } from '../../src/geometry/supports/assembly.ts';
import { SupportError, rectPolygon, type CardDims, type SupportModel, type SupportPart } from '../../src/geometry/supports/common.ts';
import { buildEasel } from '../../src/geometry/supports/easelStand.ts';
import { buildTableStand } from '../../src/geometry/supports/tableStand.ts';
import { buildWallMount } from '../../src/geometry/supports/wallMount.ts';

const near = (a: number, b: number, eps = 1e-4) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const builders = { tavolo: buildTableStand, parete: buildWallMount, cavalletto: buildEasel } as const;
const KINDS = ['tavolo', 'parete', 'cavalletto'] as const;

/** Card semplice: base + un rilievo, dimensioni e spessori indicati. */
function cardSolid(width: number, height: number, base = 2, relief = 1): CardSolid {
  const r = buildCardSolid({
    name: 'c', width, height, baseThickness: base, engraveDepth: 0.5, baseColor: '#FFFFFF',
    baseOutline: `M0,0 H${width} V${height} H0 Z`, warnings: [],
    parts: [{ id: 'r', name: 'Rilievo', color: '#112233', mode: 'rilievo', height: relief, d: `M${width / 4},${height / 4} H${width / 2} V${height / 2} H${width / 4} Z`, transform: [1, 0, 0, 1, 0, 0], fillRule: 'nonzero' }],
  });
  assert.ok(r.ok);
  return (r as Extract<typeof r, { ok: true }>).solid;
}
const dimsOf = (s: CardSolid): CardDims => ({ width: s.width, height: s.height, thickness: s.thickness });

test('ogni supporto dichiara l\'ingombro della card nel proprio piano, con lo spessore effettivo', () => {
  const card = { width: 85, height: 55, thickness: 3.4 };
  for (const k of KINDS) {
    const m = builders[k](card);
    const e = m.cardEnvelope!;
    assert.ok(e, k);
    assert.equal(e.plane, m.parts[0]!.plane);
    near(e.extrude, k === 'parete' ? 3.4 : 85);
    assert.equal(e.profile.length, 1);
  }
});

test('posizione d\'uso: la card montata sta dentro la sua busta, con rotazione propria e volumi invariati', () => {
  for (const k of KINDS) {
    const solid = cardSolid(85, 55, 2, 1.4);
    const m = builders[k](dimsOf(solid));
    const { basis } = cardPlacement(m, solid);
    assert.equal(isRotation(basis), true, `${k}: rotazione propria`);
    const placed = placeCardInSupport(solid, m);
    placed.parts.forEach((p, i) => {
      const v0 = solid.parts[i]!.report.volume;
      assert.ok(Math.abs(p.report.volume - v0) <= 1e-5 * v0, `${k}/${p.name}: volume ${p.report.volume} ≠ ${v0}`); // float32 dopo la rotazione
      assert.ok(p.report.watertight && p.report.volume > 0);
    });
    // Ogni punto della card montata sta dentro il prisma d'ingombro (prova esatta con il piano del profilo).
    const env = m.cardEnvelope!;
    const ring = env.profile[0]!;
    const inside = (a: number, b: number) => {
      let sign = 0;
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
        const c = (q[0] - p[0]) * (b - p[1]) - (q[1] - p[1]) * (a - p[0]);
        if (Math.abs(c) < 5e-3) continue; // sul bordo (float32)
        if (sign === 0) sign = Math.sign(c);
        else if (Math.sign(c) !== sign) return false;
      }
      return true;
    };
    for (const part of placed.parts) {
      const pos = part.mesh.pos;
      for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i]!, y = pos[i + 1]!, z = pos[i + 2]!;
        if (env.plane === 'laterale') {
          assert.ok(x >= env.origin - 1e-3 && x <= env.origin + env.extrude + 1e-3, `${k}: x ${x}`);
          assert.ok(inside(z, y), `${k}: punto (${z.toFixed(2)}, ${y.toFixed(2)}) fuori dall'ingombro`);
        } else {
          assert.ok(z >= env.origin - 1e-3 && z <= env.origin + env.extrude + 1e-3, `${k}: z ${z}`);
          assert.ok(inside(x, y), `${k}: punto (${x.toFixed(2)}, ${y.toFixed(2)}) fuori dall'ingombro`);
        }
      }
    }
  }
});

test('gioco rispettato: la tasca del tavolo e del cavalletto è più larga della card del gioco configurato', () => {
  const card = { width: 85, height: 55, thickness: 3.4 };
  for (const clearance of [0.2, 0.3, 0.5]) {
    const t = buildTableStand(card, { clearance });
    near(t.metrics.slotWidth!, 3.4 + 2 * clearance, 1e-9);
    const w = buildWallMount(card, { clearance });
    const telaio = w.parts.find((p) => p.id === 'telaio')!;
    // la card sta al centro della tasca: gioco uguale davanti e dietro
    near(w.cardEnvelope!.origin - telaio.origin, clearance, 1e-9);
    near(telaio.origin + telaio.extrude - (w.cardEnvelope!.origin + w.cardEnvelope!.extrude), clearance, 1e-9);
  }
});

test('nessuna interferenza per card e supporti reali (preset × spessori × inclinazioni)', () => {
  let n = 0;
  const sizes: [number, number][] = [...CARD_PRESETS.map((p) => [p.w, p.h] as [number, number]), [40, 60], [120, 90]];
  for (const [w, h] of sizes) {
    for (const base of [1.2, 2, 3]) {
      for (const tilt of [8, 15, 25]) {
        const solid = cardSolid(w, h, base, 1);
        for (const k of KINDS) {
          let m: SupportModel;
          try { m = builders[k](dimsOf(solid), { tiltDeg: tilt } as never); } catch (e) { assert.ok(e instanceof SupportError); continue; }
          const fit = checkSupportFit(solid, dimsOf(solid), m);
          assert.equal(fit.fits, true, `${k} ${w}x${h} base=${base} tilt=${tilt}: ${fit.errors.join(' | ')}`);
          assert.deepEqual(fit.cardInterferences, []);
          n++;
        }
      }
    }
  }
  assert.ok(n > 100, `casi: ${n}`);
});

test('compatibilità con lo spessore: card più grossa del previsto → errore chiaro; più sottile → avviso', () => {
  const used = { width: 85, height: 55, thickness: 3 };
  const m = buildTableStand(used);
  const thick = cardSolid(85, 55, 2, 2); // spessore 4 > 3
  const bad = checkSupportFit(thick, used, m);
  assert.equal(bad.fits, false);
  assert.ok(bad.errors.some((e) => e.includes('spessore') && e.includes('4.00') && e.includes('3.00')));
  const tall = checkSupportFit(cardSolid(85, 70, 2, 1), used, m);
  assert.ok(tall.errors.some((e) => e.includes('altezza')));
  const wide = checkSupportFit(cardSolid(90, 55, 2, 1), used, m);
  assert.ok(wide.errors.some((e) => e.includes('larghezza')));
  const thin = checkSupportFit(cardSolid(85, 55, 1, 1), used, m); // spessore 2 < 3
  assert.equal(thin.fits, true);
  assert.ok(thin.warnings.some((w) => w.includes('gioco reale è maggiore')));
});

test('interferenza reale: una parte che entra nella busta della card viene rilevata con il suo volume', () => {
  const card = { width: 85, height: 55, thickness: 3 };
  const m = buildWallMount(card);
  const env = m.cardEnvelope!;
  const intruder: SupportPart = { id: 'intruso', name: 'Intruso', plane: 'frontale', origin: env.origin + 1, extrude: 2, profile: [rectPolygon(0, 20, 10, 10)] };
  const fit = checkSupportFit({ width: 85, height: 55, thickness: 3 }, card, { ...m, parts: [...m.parts, intruder] });
  assert.equal(fit.fits, false);
  const hit = fit.cardInterferences.find((i) => i.b === 'intruso')!;
  near(hit.volumeMm3, 10 * 10 * 2, 1e-6);
  assert.ok(fit.errors.some((e) => e.includes('Intruso') && e.includes('200.00')));
});

test('sovrapposizioni tra le parti del supporto: cavalletto e tavolo sì (previste), parete (vecchio modulo) no', () => {
  const card = { width: 85, height: 55, thickness: 3 };
  assert.equal(checkSupportFit(cardSolid(85, 55, 2, 1), card, buildEasel(card)).partOverlaps.length >= 1, true);
  assert.equal(checkSupportFit(cardSolid(85, 55, 2, 1), card, buildTableStand(card)).partOverlaps.length >= 1, true);
  assert.deepEqual(checkSupportFit(cardSolid(85, 55, 2, 1), card, buildWallMount(card)).partOverlaps, []);
  const f = checkSupportFit(cardSolid(85, 55, 2, 1), card, buildEasel(card));
  assert.ok(f.warnings.some((w) => w.includes('si compenetrano')));
});

test('prismOverlapVolume: scatole note, contatto = 0, piani diversi = null', () => {
  const box = (plane: 'laterale' | 'frontale', o: number, e: number, x: number, y: number, w: number, h: number): SupportPart => ({ id: 'b', name: 'b', plane, origin: o, extrude: e, profile: [rectPolygon(x, y, w, h)] });
  near(prismOverlapVolume(box('frontale', 0, 4, 0, 0, 10, 10), box('frontale', 2, 4, 5, 5, 10, 10))!, 5 * 5 * 2, 1e-9);
  assert.equal(prismOverlapVolume(box('frontale', 0, 2, 0, 0, 10, 10), box('frontale', 2, 2, 0, 0, 10, 10)), 0);
  assert.equal(prismOverlapVolume(box('frontale', 0, 2, 0, 0, 10, 10), box('frontale', 0, 2, 10, 0, 10, 10)), 0);
  assert.equal(prismOverlapVolume(box('frontale', 0, 2, 0, 0, 1, 1), box('laterale', 0, 2, 0, 0, 1, 1)), null);
});

test('supporto senza ingombro: errore esplicito, non un risultato inventato', () => {
  const card = { width: 85, height: 55, thickness: 3 };
  const { cardEnvelope: _e, ...rest } = buildTableStand(card);
  assert.throws(() => cardPlacement(rest as SupportModel, card), /ingombro della card/);
  const fit = checkSupportFit(cardSolid(85, 55, 2, 1), card, rest as SupportModel);
  assert.equal(fit.fits, false);
  assert.ok(fit.errors[0]!.includes('ingombro'));
  void validateMesh;
});
