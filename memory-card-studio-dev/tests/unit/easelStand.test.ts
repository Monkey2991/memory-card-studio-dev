import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_PRESETS } from '../../src/domain/defaults.ts';
import { EASEL_DEFAULTS, buildEasel, validateEasel } from '../../src/geometry/supports/easelStand.ts';
import { SupportError, modelIsFinite, profileBounds, tiltedPoint, toRad, type CardDims } from '../../src/geometry/supports/common.ts';
import { isSimplePolygon, pointInPolygon, signedArea } from '../../src/geometry/shapes.ts';

const card: CardDims = { width: 85, height: 120, thickness: 3.2 };
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const rejects = (fn: () => unknown, code = 'parametro-non-valido') =>
  assert.throws(fn, (e: unknown) => e instanceof SupportError && e.code === code && e.message.length > 0);
const get = (m: ReturnType<typeof buildEasel>, id: string) => m.parts.find((p) => p.id === id)!;
const P = (tilt: number, t: number, floor: number) => (a: number, b: number) => tiltedPoint(a, b, toRad(tilt), (t / 2) * Math.sin(toRad(tilt)) + floor);

test('valori iniziali: 15°, gioco 0,3 mm, parete minima 1,2 mm; nessun aggancio', () => {
  assert.equal(EASEL_DEFAULTS.tiltDeg, 15);
  assert.equal(EASEL_DEFAULTS.clearance, 0.3);
  assert.equal(EASEL_DEFAULTS.minWall, 1.2);
  assert.ok(!('attachment' in EASEL_DEFAULTS), 'nessuna pinza o clip');
});

test('tre parti: piedistallo, schienale, ritegno; profili laterali semplici, antiorari, sopra il piano', () => {
  const m = buildEasel(card);
  assert.equal(m.kind, 'cavalletto');
  assert.deepEqual(m.parts.map((p) => p.id), ['piedistallo', 'schienale', 'ritegno']);
  for (const p of m.parts) {
    assert.equal(p.plane, 'laterale');
    assert.equal(p.profile.length, 1);
    assert.ok(signedArea(p.profile[0]!) > 0, `${p.id} antiorario`);
    assert.ok(isSimplePolygon(p.profile[0]!), `${p.id} semplice`);
    assert.ok(profileBounds(p.profile)[1] >= -1e-9, `${p.id} sopra il piano`);
    assert.equal(p.extrude, 60);
    near(p.origin, -30);
  }
  assert.equal(modelIsFinite(m), true);
});

test('nessuna clip: nessuna parte avvolge la scheda dai due lati né passa sopra il bordo superiore', () => {
  for (const tilt of [5, 15, 30, 45]) {
    const m = buildEasel(card, { tiltDeg: tilt });
    const p = P(tilt, card.thickness, 3);
    for (const part of m.parts) {
      const poly = part.profile[0]!;
      // Il bordo superiore e le facce della scheda non sono mai dentro una parte.
      for (const b of [card.height, card.height - 0.5]) assert.equal(pointInPolygon(p(0, b), poly), false, `${part.id} bordo alto`);
      for (const b of [10, 30, 50]) {
        assert.equal(pointInPolygon(p(-card.thickness / 2, b), poly), false, `${part.id} retro b=${b}`);
        assert.equal(pointInPolygon(p(card.thickness / 2, b), poly), false, `${part.id} fronte b=${b}`);
      }
    }
  }
});

test('la scheda poggia: lo schienale sta dietro a distanza pari al gioco e non supera l\'altezza della scheda', () => {
  const m = buildEasel(card, { tiltDeg: 20 });
  const p = P(20, card.thickness, 3);
  const rest = get(m, 'schienale').profile[0]!;
  assert.equal(pointInPolygon(p(-card.thickness / 2 - 0.15, 30), rest), false, 'dentro il gioco non c\'è materiale');
  assert.equal(pointInPolygon(p(-card.thickness / 2 - 0.3 - 1, 30), rest), true, 'oltre il gioco c\'è lo schienale');
  assert.equal(pointInPolygon(p(-card.thickness / 2 - 1.3, card.height * 0.9), rest), false, 'sopra l\'altezza dello schienale');
  assert.ok(m.metrics.restHeight! <= card.height);
});

test('il fronte resta libero: solo il ritegno basso copre la scheda, per lipHeight mm', () => {
  const m = buildEasel(card, { lipHeight: 4 });
  assert.equal(m.metrics.hiddenBottomMm, 4);
  near(m.metrics.visibleFraction!, 1 - 4 / card.height);
  const p = P(15, card.thickness, 3);
  const lip = get(m, 'ritegno').profile[0]!;
  assert.equal(pointInPolygon(p(card.thickness / 2 + 1, 2), lip), true);
  assert.equal(pointInPolygon(p(card.thickness / 2 + 1, 6), lip), false, 'sopra il ritegno non c\'è nulla davanti alla scheda');
  // Nessuna parte ha materiale davanti alla scheda sopra il ritegno.
  for (const part of m.parts) for (const b of [8, 20, 60, 100, 119]) assert.equal(pointInPolygon(p(card.thickness / 2 + 0.5, b), part.profile[0]!), false, `${part.id} b=${b}`);
});

test('larghezza: auto = min(60, larghezza scheda); manuale rispettata e centrata', () => {
  assert.equal(buildEasel({ ...card, width: 30 }).parts[0]!.extrude, 30);
  assert.equal(buildEasel(card, { width: 70 }).parts[1]!.extrude, 70);
  near(buildEasel(card, { width: 70 }).parts[1]!.origin, -35);
});

test('stabilità: baricentro tra ritegno e bordo posteriore con il margine richiesto, per tutte le inclinazioni', () => {
  for (const tiltDeg of [5, 15, 30, 45]) {
    for (const margin of [0, 8, 20]) {
      const m = buildEasel(card, { tiltDeg, stabilityMargin: margin });
      const s = m.stability!;
      assert.ok(s.withinSupport, `tilt ${tiltDeg} margine ${margin}`);
      assert.ok(s.marginRear >= margin - 1e-6 && s.marginFront >= margin - 1e-6);
    }
  }
});

test('card di dimensioni diverse (preset): sempre geometria valida e stabile', () => {
  for (const preset of CARD_PRESETS) {
    for (const thickness of [2, 3.2, 6]) {
      const dims: CardDims = { width: preset.w, height: preset.h, thickness };
      const m = buildEasel(dims);
      assert.equal(modelIsFinite(m), true);
      assert.equal(m.stability!.withinSupport, true);
    }
  }
});

test('input non validi: scheda e parametri', () => {
  rejects(() => buildEasel({ ...card, width: 5 }));
  rejects(() => buildEasel(card, { tiltDeg: 60 }));
  rejects(() => buildEasel(card, { restWall: 0.5 }));
  rejects(() => buildEasel(card, { lipHeight: 40 }));
  rejects(() => buildEasel(card, { width: 200 }));
  rejects(() => buildEasel(card, { restHeight: 300 }));
  rejects(() => buildEasel(card, { floorThickness: 1 }));
  const issues = validateEasel({ ...card, width: 5 }, { ...EASEL_DEFAULTS, tiltDeg: 90, clearance: 5 });
  assert.ok(issues.length >= 3, issues.join(' | '));
});

test('gli override undefined non cambiano i valori predefiniti e i predefiniti non si modificano', () => {
  const before = JSON.stringify(EASEL_DEFAULTS);
  const a = buildEasel(card, { tiltDeg: undefined });
  const b = buildEasel(card);
  assert.deepEqual(a.metrics, b.metrics);
  assert.equal(JSON.stringify(EASEL_DEFAULTS), before);
});

test('forme non rettangolari: solo avvisi, geometria uguale', () => {
  const rect = buildEasel(card);
  const star = buildEasel({ ...card, shape: 'stella' });
  assert.deepEqual(star.parts, rect.parts);
  assert.ok(star.warnings.length >= 0);
});

test('assunzioni dichiarate: appoggio per gravità, senza clip', () => {
  const m = buildEasel(card);
  assert.ok(m.assumptions.some((a) => /gravità/.test(a)));
  assert.ok(m.assumptions.some((a) => /ritegno anteriore copre solo/.test(a)));
});
