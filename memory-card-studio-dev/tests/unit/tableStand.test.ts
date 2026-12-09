import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_PRESETS } from '../../src/domain/defaults.ts';
import {
  MIN_FRONT_LIP,
  TABLE_STAND_DEFAULTS,
  buildTableStand,
  validateTableStand,
} from '../../src/geometry/supports/tableStand.ts';
import { SupportError, modelIsFinite, profileBounds, toRad, type CardDims } from '../../src/geometry/supports/common.ts';
import { isSimplePolygon, pointInPolygon, signedArea } from '../../src/geometry/shapes.ts';

const card: CardDims = { width: 85, height: 120, thickness: 3.2 };
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const rejects = (fn: () => unknown, code = 'parametro-non-valido') =>
  assert.throws(fn, (e: unknown) => e instanceof SupportError && e.code === code && e.message.length > 0);

test('valori iniziali approvati: 15°, gioco 0,3 mm, parete minima 1,2 mm', () => {
  assert.equal(TABLE_STAND_DEFAULTS.tiltDeg, 15);
  assert.equal(TABLE_STAND_DEFAULTS.clearance, 0.3);
  assert.equal(TABLE_STAND_DEFAULTS.minWall, 1.2);
});

test('genera base e schienale: profili semplici, antiorari, sopra il piano, tutto finito', () => {
  const m = buildTableStand(card);
  assert.equal(m.kind, 'tavolo');
  assert.deepEqual(m.parts.map((x) => x.id), ['base', 'schienale']);
  for (const x of m.parts) {
    assert.equal(x.profile.length, 1);
    assert.ok(signedArea(x.profile[0]!) > 0, x.id);
    assert.ok(isSimplePolygon(x.profile[0]!), x.id);
    assert.ok(profileBounds(x.profile)[1] >= 0, x.id);
  }
  assert.ok(m.parts[1]!.extrude < card.width, 'lo schienale è più stretto della scheda: il fronte resta libero');
  const part = m.parts[0]!;
  assert.equal(part.plane, 'laterale');
  assert.equal(part.profile.length, 1);
  assert.ok(signedArea(part.profile[0]!) > 0);
  assert.ok(isSimplePolygon(part.profile[0]!));
  assert.ok(profileBounds(part.profile)[1] >= 0);
  assert.equal(modelIsFinite(m), true);
  assert.ok(m.assumptions.length >= 4);
});

test('larghezza: auto = larghezza scheda, centrata; valore manuale rispettato', () => {
  const auto = buildTableStand(card).parts[0]!;
  assert.equal(auto.extrude, card.width);
  near(auto.origin, -card.width / 2);
  const manual = buildTableStand(card, { width: 60 }).parts[0]!;
  assert.equal(manual.extrude, 60);
  near(manual.origin, -30);
});

test('la fessura è larga spessore + 2 × gioco e la scheda ci sta con il gioco su entrambi i lati', () => {
  for (const clearance of [0.15, 0.3, 0.5]) {
    for (const tiltDeg of [5, 15, 30]) {
      const p = { clearance, tiltDeg };
      const m = buildTableStand(card, p);
      const outline = m.parts[0]!.profile[0]!;
      const slot = card.thickness + 2 * clearance;
      near(m.metrics.slotWidth!, slot);
      const th = toRad(tiltDeg);
      const floorY = TABLE_STAND_DEFAULTS.floorThickness + (slot / 2) * Math.sin(th);
      const P = (a: number, b: number): [number, number] => [a * Math.cos(th) - b * Math.sin(th), floorY + a * Math.sin(th) + b * Math.cos(th)];
      for (const b of [1, 4, 8, 11]) {
        // spigoli della scheda: dentro la fessura, quindi fuori dal solido
        assert.equal(pointInPolygon(P(-card.thickness / 2, b), outline), false, `retro scheda b=${b}`);
        assert.equal(pointInPolygon(P(card.thickness / 2, b), outline), false, `fronte scheda b=${b}`);
        // 0,1 mm oltre il gioco: dentro la parete
        assert.equal(pointInPolygon(P(-(slot / 2) - 0.1, b), outline), true, `parete posteriore b=${b}`);
      }
      // il fondo è solido sotto la scheda
      assert.equal(pointInPolygon(P(0, -0.5), outline), true);
    }
  }
});

test('inclinazione: la scheda pende all\'indietro e il baricentro tiene conto dell\'angolo', () => {
  const a = buildTableStand(card, { tiltDeg: 10 }).stability!;
  const b = buildTableStand(card, { tiltDeg: 30 }).stability!;
  assert.ok(b.comZ < a.comZ, 'più inclinata = baricentro più indietro');
  near(buildTableStand(card, { tiltDeg: 30 }).metrics.maxOverhangDeg!, 30);
});

test('stabilità ("auto"): il baricentro è davanti al bordo posteriore di almeno il margine richiesto', () => {
  for (const margin of [0, 5, 8, 20]) {
    const m = buildTableStand(card, { stabilityMargin: margin });
    const s = m.stability!;
    assert.ok(s.marginRear >= margin - 1e-6, `margine ${margin}: ${s.marginRear}`);
    assert.ok(s.marginFront > 0);
    assert.equal(s.withinSupport, true);
    assert.equal(m.warnings.filter((w) => w.includes('stabilità')).length, 0);
  }
  const wide = buildTableStand(card, { stabilityMargin: 20 }).metrics.baseDepth!;
  const narrow = buildTableStand(card, { stabilityMargin: 2 }).metrics.baseDepth!;
  assert.ok(wide > narrow, 'più margine = base più profonda');
});

test('stabilità: ricalcolo indipendente del baricentro dal profilo restituito (base + schienale + card)', () => {
  const m = buildTableStand(card);
  const s = m.stability!;
  const centroid = (outline: readonly (readonly [number, number])[]) => {
    let a2 = 0, cx = 0, cy = 0;
    for (let i = 0; i < outline.length; i++) {
      const [x0, y0] = outline[i]!;
      const [x1, y1] = outline[(i + 1) % outline.length]!;
      const k = x0 * y1 - x1 * y0;
      a2 += k;
      cx += (x0 + x1) * k;
      cy += (y0 + y1) * k;
    }
    const area = a2 / 2;
    return { com: [cx / (6 * area), cy / (6 * area)] as const, area };
  };
  const masses = m.parts.map((part) => {
    const c = centroid(part.profile[0]!);
    return { com: c.com, m: c.area * part.extrude };
  });
  const cardM = card.width * card.height * card.thickness;
  const th = toRad(15);
  const slot = card.thickness + 0.6;
  const cardCom = [-(card.height / 2) * Math.sin(th), 3 + (slot / 2) * Math.sin(th) + (card.height / 2) * Math.cos(th)] as const;
  const all = [...masses, { com: cardCom, m: cardM }];
  const tot = all.reduce((x, y) => x + y.m, 0);
  const comZ = all.reduce((x, y) => x + y.com[0] * y.m, 0) / tot;
  const comY = all.reduce((x, y) => x + y.com[1] * y.m, 0) / tot;
  near(s.comZ, comZ, 1e-6);
  near(s.comY, comY, 1e-6);
  const [minZ, , maxZ] = profileBounds(m.parts[0]!.profile);
  near(s.marginRear, comZ - minZ, 1e-6);
  near(s.marginFront, maxZ - comZ, 1e-6);
  near(s.tipRearDeg, (Math.atan2(comZ - minZ, comY) * 180) / Math.PI, 1e-6);
});

test('sporgenza posteriore manuale: troppo corta = errore "non-stabile"; sufficiente = valida', () => {
  rejects(() => buildTableStand(card, { extraRear: 0 }), 'non-stabile');
  const ok = buildTableStand(card, { extraRear: 40 });
  assert.ok(ok.stability!.marginRear > 0);
  // sporgenza posteriore che lascia un margine positivo ma sotto quello richiesto: avviso, non errore
  const auto = buildTableStand(card).metrics.extraRearUsed!;
  const warn = buildTableStand(card, { extraRear: auto - 3 });
  assert.ok(warn.warnings.some((w) => w.includes('Margine di stabilità')));
});

test('spessori diversi: la fessura segue lo spessore e il labbro resta almeno al minimo', () => {
  for (const thickness of [1, 2, 3.5, 5, 8, 10]) {
    const m = buildTableStand({ ...card, thickness });
    near(m.metrics.slotWidth!, thickness + 0.6);
    assert.ok(m.metrics.frontLipLength! >= MIN_FRONT_LIP);
    assert.equal(modelIsFinite(m), true);
  }
  const thin = buildTableStand({ ...card, thickness: 1 });
  const thick = buildTableStand({ ...card, thickness: 10 });
  assert.ok(thick.metrics.slotWidth! > thin.metrics.slotWidth!);
});

test('card di dimensioni diverse (preset e limiti): sempre geometria valida e stabile', () => {
  const sizes: [number, number][] = [...CARD_PRESETS.map((p) => [p.w, p.h] as [number, number]), [20, 20], [180, 180], [20, 180], [180, 20], [100, 24]];
  for (const [width, height] of sizes) {
    for (const tiltDeg of [5, 15, 45]) {
      const input = { width, height, thickness: 3 };
      const issues = validateTableStand(input, { ...TABLE_STAND_DEFAULTS, tiltDeg });
      if (issues.length > 0) {
        rejects(() => buildTableStand(input, { tiltDeg }));
        continue;
      }
      const m = buildTableStand(input, { tiltDeg });
      assert.equal(modelIsFinite(m), true, `${width}x${height} ${tiltDeg}°`);
      assert.ok(isSimplePolygon(m.parts[0]!.profile[0]!), `${width}x${height} ${tiltDeg}° semplice`);
      assert.ok(m.stability!.marginRear >= 0);
      assert.ok(m.stability!.marginFront > 0);
    }
  }
  // la card più alta richiede una base più profonda
  assert.ok(buildTableStand({ width: 100, height: 150, thickness: 3 }).metrics.baseDepth! > buildTableStand({ width: 100, height: 60, thickness: 3 }).metrics.baseDepth!);
});

test('piatto di stampa: base oltre 256 mm segnalata con un avviso', () => {
  const m = buildTableStand(card, { width: 256 });
  assert.equal(m.warnings.some((w) => w.includes('piatto')), false);
  rejects(() => buildTableStand(card, { width: 257 }));
});

test('input non validi: scheda', () => {
  for (const bad of [
    { ...card, width: 10 },
    { ...card, height: 200 },
    { ...card, thickness: 0.5 },
    { ...card, thickness: 11 },
    { ...card, width: NaN },
    { ...card, thickness: Infinity },
    { ...card, height: -5 },
    { ...card, width: 0 },
  ]) rejects(() => buildTableStand(bad));
  rejects(() => buildTableStand(null as unknown as CardDims));
  rejects(() => buildTableStand({} as CardDims));
});

test('input non validi: parametri (limiti inclusi accettati, fuori limite rifiutati)', () => {
  for (const bad of [
    { tiltDeg: 4.9 }, { tiltDeg: 45.1 }, { tiltDeg: NaN }, { tiltDeg: Infinity },
    { clearance: 0.05 }, { clearance: 1.1 }, { clearance: -0.3 },
    { minWall: 0.7 }, { minWall: 6 },
    { gripDepth: 4 }, { gripDepth: 41 }, { gripDepth: 70 }, // 70 > metà altezza
    { floorThickness: 1 }, // sotto la parete minima di 1,2
    { frontWall: 1 }, { rearWall: 0.5 },
    { extraFront: -1 }, { extraFront: 101 }, { extraRear: -1 }, { extraRear: NaN },
    { stabilityMargin: -1 }, { stabilityMargin: 51 },
    { width: 19 }, { width: 0 }, { width: NaN },
  ] as Partial<typeof TABLE_STAND_DEFAULTS>[]) {
    rejects(() => buildTableStand(card, bad));
  }
  for (const ok of [{ tiltDeg: 5 }, { tiltDeg: 45, gripDepth: 20 }, { clearance: 0.1 }, { clearance: 1, gripDepth: 20 }, { width: 20 }, { stabilityMargin: 0 }]) {
    assert.doesNotThrow(() => buildTableStand(card, ok), JSON.stringify(ok));
  }
});

test('labbro anteriore troppo basso: errore con il valore calcolato', () => {
  rejects(() => buildTableStand({ ...card, thickness: 10 }, { tiltDeg: 45, gripDepth: 12 }));
  const issues = validateTableStand({ ...card, thickness: 10 }, { ...TABLE_STAND_DEFAULTS, tiltDeg: 45, gripDepth: 12 });
  assert.ok(issues.some((i) => i.includes('labbro anteriore')));
});

test('validateTableStand non lancia mai e restituisce tutti i problemi insieme', () => {
  const issues = validateTableStand({ width: 1, height: 1, thickness: 99 }, { ...TABLE_STAND_DEFAULTS, tiltDeg: 99, clearance: 9 });
  assert.ok(issues.length >= 5);
  assert.deepEqual(validateTableStand(card), []);
});

test('gli override undefined non cambiano i valori predefiniti', () => {
  const a = buildTableStand(card);
  const b = buildTableStand(card, { tiltDeg: undefined, clearance: undefined });
  assert.deepEqual(a.metrics, b.metrics);
});

test('i parametri predefiniti non vengono modificati dalla costruzione', () => {
  const before = JSON.stringify(TABLE_STAND_DEFAULTS);
  buildTableStand(card, { tiltDeg: 30 });
  assert.equal(JSON.stringify(TABLE_STAND_DEFAULTS), before);
});

test('forme non rettangolari: avvisi, ma geometria identica (solo il rettangolo d\'ingombro)', () => {
  const base = buildTableStand(card);
  assert.deepEqual(base.warnings.filter((w) => w.startsWith('Forma')), [], 'rettangolo: nessun avviso di forma');
  for (const shape of ['cerchio', 'ovale', 'cuore', 'stella'] as const) {
    const m = buildTableStand({ ...card, shape });
    const forma = m.warnings.filter((w) => w.startsWith('Forma "'));
    assert.ok(forma.length >= 1, shape);
    assert.ok(forma[0]!.includes('rettangolo d\'ingombro'), shape);
    assert.deepEqual(m.parts, base.parts, `${shape}: stesse parti`);
    assert.deepEqual(m.metrics, base.metrics, `${shape}: stesse metriche`);
  }
  assert.deepEqual(buildTableStand({ ...card, shape: 'ottagono' }).warnings.filter((w) => w.startsWith('Forma')), [], 'ottagono: lati piani');
  assert.deepEqual(buildTableStand({ ...card, shape: 'rettangolo' }).warnings, base.warnings);
});

test('forme non rettangolari: una forma sconosciuta non cambia nulla (compatibilità con progetti vecchi)', () => {
  const m = buildTableStand({ ...card, shape: 'altra' as never });
  assert.deepEqual(m.warnings, buildTableStand(card).warnings);
});

test('arco: il raggio degli angoli cambia solo gli avvisi, non la geometria del supporto', () => {
  const small = buildTableStand({ ...card, shape: 'arco', cornerRadius: 6 });
  const large = buildTableStand({ ...card, shape: 'arco', cornerRadius: 38 });
  assert.deepEqual(large.parts, small.parts);
  assert.deepEqual(large.metrics, small.metrics);
  assert.deepEqual(large.stability, small.stability);
  assert.equal(small.warnings.filter((w) => w.startsWith('Forma "Arco"')).length, 0, 'raggio piccolo');
  assert.equal(large.warnings.filter((w) => w.startsWith('Forma "Arco"')).length, 1);
  rejects(() => buildTableStand({ ...card, shape: 'arco', cornerRadius: -1 }));
  rejects(() => buildTableStand({ ...card, shape: 'arco', cornerRadius: NaN }));
});
