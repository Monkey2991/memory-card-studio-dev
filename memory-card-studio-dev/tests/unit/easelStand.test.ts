import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_PRESETS } from '../../src/domain/defaults.ts';
import { EASEL_DEFAULTS, buildEasel, validateEasel, type EaselParams } from '../../src/geometry/supports/easelStand.ts';
import { SupportError, modelIsFinite, profileBounds, tiltedPoint, toRad, type CardDims } from '../../src/geometry/supports/common.ts';
import { isSimplePolygon, pointInPolygon, signedArea } from '../../src/geometry/shapes.ts';

const card: CardDims = { width: 85, height: 120, thickness: 3.2 };
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const rejects = (fn: () => unknown, code = 'parametro-non-valido') =>
  assert.throws(fn, (e: unknown) => e instanceof SupportError && e.code === code && e.message.length > 0);
const get = (m: ReturnType<typeof buildEasel>, id: string) => m.parts.find((p) => p.id === id)!;

test('valori iniziali approvati: 15°, gioco 0,3 mm, parete minima 1,2 mm; aggancio rimovibile', () => {
  assert.equal(EASEL_DEFAULTS.tiltDeg, 15);
  assert.equal(EASEL_DEFAULTS.clearance, 0.3);
  assert.equal(EASEL_DEFAULTS.minWall, 1.2);
  assert.equal(EASEL_DEFAULTS.attachment, 'clip-superiore');
});

test('genera pinza, puntone e piedino: profili laterali semplici, antiorari, sopra il piano', () => {
  const m = buildEasel(card);
  assert.equal(m.kind, 'cavalletto');
  assert.deepEqual(m.parts.map((p) => p.id), ['pinza', 'puntone', 'piedino']);
  for (const p of m.parts) {
    assert.equal(p.plane, 'laterale');
    assert.equal(p.profile.length, 1);
    assert.ok(signedArea(p.profile[0]!) > 0, `${p.id} antiorario`);
    assert.ok(isSimplePolygon(p.profile[0]!), `${p.id} semplice`);
    assert.ok(profileBounds(p.profile)[1] >= -1e-9, `${p.id} sopra il piano`);
    assert.equal(p.extrude, 40);
    near(p.origin, -20);
  }
  assert.equal(modelIsFinite(m), true);
  assert.ok(m.assumptions.some((a) => a.includes('rimovibile')));
});

test('larghezza: auto = min(40, larghezza scheda); manuale rispettata e centrata', () => {
  assert.equal(buildEasel({ ...card, width: 30 }).parts[0]!.extrude, 30);
  assert.equal(buildEasel(card, { width: 60 }).parts[1]!.extrude, 60);
  near(buildEasel(card, { width: 60 }).parts[1]!.origin, -30);
});

test('la pinza abbraccia il bordo superiore con il gioco su entrambi i lati e sopra', () => {
  for (const tiltDeg of [5, 15, 30, 45]) {
    const m = buildEasel(card, { tiltDeg });
    const clip = get(m, 'pinza').profile[0]!;
    const th = toRad(tiltDeg);
    const shift = (card.thickness / 2) * Math.sin(th);
    const P = (a: number, b: number) => tiltedPoint(a, b, th, shift);
    const slot = card.thickness + 0.6;
    for (const b of [card.height - 9, card.height - 5, card.height - 0.5]) {
      assert.equal(pointInPolygon(P(-card.thickness / 2, b), clip), false, `retro b=${b}`);
      assert.equal(pointInPolygon(P(card.thickness / 2, b), clip), false, `fronte b=${b}`);
      assert.equal(pointInPolygon(P(-(slot / 2) - 0.2, b), clip), true, `braccio posteriore b=${b}`);
      assert.equal(pointInPolygon(P(slot / 2 + 0.2, b), clip), true, `braccio anteriore b=${b}`);
    }
    assert.equal(pointInPolygon(P(0, card.height + 0.15), clip), false, 'gioco sopra il bordo');
    assert.equal(pointInPolygon(P(0, card.height + 0.3 + 1), clip), true, 'cappa');
    assert.equal(pointInPolygon(P(0, card.height - 11), clip), false, 'sotto la presa');
    near(m.metrics.slotWidth!, slot);
  }
});

test('puntone collegato alla pinza (sovrapposizione) e piedino collegato al puntone', () => {
  const m = buildEasel(card);
  const clip = get(m, 'pinza').profile[0]!;
  const strut = get(m, 'puntone').profile[0]!;
  const foot = get(m, 'piedino').profile[0]!;
  assert.equal(pointInPolygon(strut[2]!, clip), true, 'vertice alto del puntone dentro il braccio');
  const sb = profileBounds([strut]);
  const fb = profileBounds([foot]);
  near(sb[1], fb[3], 1e-9); // il puntone poggia sul piedino
  for (const v of [strut[0]!, strut[1]!]) assert.ok(v[0] >= fb[0] - 1e-9 && v[0] <= fb[2] + 1e-9, 'spigolo inferiore del puntone dentro la lunghezza del piedino');
  near(fb[1], 0, 1e-9);
});

test('il puntone non entra nella fessura né nella scheda; il piedino resta dietro il contatto', () => {
  for (const tiltDeg of [5, 15, 30, 45]) {
    for (const strutAngleDeg of [40, 65, 80]) {
      let m;
      try {
        m = buildEasel(card, { tiltDeg, strutAngleDeg });
      } catch (e) {
        assert.ok(e instanceof SupportError);
        continue;
      }
      const th = toRad(tiltDeg);
      const shift = (card.thickness / 2) * Math.sin(th);
      const toCard = ([z, y]: [number, number]) => {
        const yy = y - shift;
        return { a: z * Math.cos(th) + yy * Math.sin(th), b: -z * Math.sin(th) + yy * Math.cos(th) };
      };
      for (const v of get(m, 'puntone').profile[0]!) {
        const { a, b } = toCard(v);
        if (b >= 0 && b <= card.height) assert.ok(a <= -card.thickness / 2 + 1e-9, `vertice puntone dentro la scheda (a=${a}, b=${b}) tilt ${tiltDeg} angolo ${strutAngleDeg}`);
      }
      const fb = profileBounds(get(m, 'piedino').profile);
      assert.ok(fb[2] <= m.metrics.contactZ! - 1.2 + 1e-9, 'piedino dietro il contatto');
    }
  }
});

test('angolo del puntone: la lunghezza segue la quota di attacco e l\'angolo', () => {
  const steep = buildEasel(card, { strutAngleDeg: 80 });
  const flat = buildEasel(card, { strutAngleDeg: 45 });
  assert.ok(flat.metrics.depth! > steep.metrics.depth!, 'puntone più piatto = più ingombro in profondità');
  const strut = get(flat, 'puntone').profile[0]!;
  // direzione del lato anteriore: tan(angolo) = Δy / Δz
  const dz = strut[2]![0] - strut[1]![0];
  const dy = strut[2]![1] - strut[1]![1];
  near((Math.atan2(dy, dz) * 180) / Math.PI, 45, 1e-9);
  near(flat.metrics.strutLength!, dy / Math.sin(toRad(45)), 1e-9);
});

test('stabilità geometrica: baricentro tra piedino e contatto; ricalcolo indipendente', () => {
  const m = buildEasel(card);
  const s = m.stability!;
  assert.ok(s.marginRear > 0 && s.marginFront > 0);
  assert.equal(s.withinSupport, true);
  // coerenza con la geometria: area d'appoggio = [retro del piedino, contatto]
  const fb = profileBounds(get(m, 'piedino').profile);
  near(s.comZ - fb[0], s.marginRear, 1e-9);
  near(m.metrics.contactZ! - s.comZ, s.marginFront, 1e-9);
  // baricentro: dominato dalla card, quindi vicino al suo centro e dietro di esso (la pinza e il puntone sono dietro)
  const th = toRad(15);
  const cardCom = tiltedPoint(0, card.height / 2, th, (card.thickness / 2) * Math.sin(th));
  assert.ok(Math.abs(s.comY - cardCom[1]) < 12);
  assert.ok(s.comZ <= cardCom[0] + 1e-9, 'gli elementi del cavalletto stanno dietro il baricentro della card');
  near(m.metrics.cardTiltCheckDeg!, 15, 1e-9);
});

test('inclinazione diversa = contatto e baricentro coerenti', () => {
  const a = buildEasel(card, { tiltDeg: 10 });
  const b = buildEasel(card, { tiltDeg: 35 });
  assert.ok(b.stability!.comZ < a.stability!.comZ);
  near(b.metrics.tiltDeg!, 35);
});

test('piedino troppo corto per il margine richiesto: avviso con margine alto, nessun errore se resta positivo', () => {
  const m = buildEasel(card, { stabilityMargin: 50 });
  assert.equal(m.stability!.withinSupport, m.stability!.marginRear >= 50 - 1e-6 && m.stability!.marginFront >= 50 - 1e-6);
  if (!m.stability!.withinSupport) assert.ok(m.warnings.some((w) => w.includes('Margine di stabilità')));
});

test('puntone quasi verticale con scheda molto inclinata: piedino contro la scheda = errore chiaro', () => {
  // angolo 80°, inclinazione 5°, piedino lungo: il piedino arriva a toccare il contatto della scheda
  rejects(() => buildEasel({ width: 100, height: 25, thickness: 3 }, { strutAngleDeg: 80, footLength: 100, tiltDeg: 5, clipGrip: 4 }), 'geometria-non-realizzabile');
});

test('spessori diversi: pinza e fessura seguono lo spessore massimo', () => {
  for (const thickness of [1, 2, 3.2, 6, 10]) {
    const m = buildEasel({ ...card, thickness });
    near(m.metrics.slotWidth!, thickness + 0.6);
    near(m.metrics.clipOuterWidth!, thickness + 0.6 + 2 * 2.4);
    assert.equal(modelIsFinite(m), true);
  }
});

test('card di dimensioni diverse (preset e limiti): sempre valido, finito, stabile o errore chiaro', () => {
  const sizes: [number, number][] = [...CARD_PRESETS.map((p) => [p.w, p.h] as [number, number]), [20, 20], [180, 180], [20, 180], [180, 20], [100, 24]];
  let built = 0;
  for (const [width, height] of sizes) {
    const input = { width, height, thickness: 3 };
    if (validateEasel(input).length > 0) {
      rejects(() => buildEasel(input));
      continue;
    }
    try {
      const m = buildEasel(input);
      built++;
      assert.equal(modelIsFinite(m), true, `${width}x${height}`);
      assert.ok(m.stability!.marginRear >= -1e-6 && m.stability!.marginFront >= -1e-6);
      for (const p of m.parts) assert.ok(isSimplePolygon(p.profile[0]!), `${p.id} ${width}x${height}`);
    } catch (e) {
      assert.ok(e instanceof SupportError, `${width}x${height}: ${String(e)}`);
    }
  }
  assert.ok(built >= 4);
});

test('aggancio non supportato o parametri non validi: errore chiaro', () => {
  rejects(() => buildEasel(card, { attachment: 'colla' as unknown as EaselParams['attachment'] }));
  for (const bad of [
    { tiltDeg: 4 }, { tiltDeg: 46 }, { tiltDeg: NaN },
    { clearance: 0 }, { clearance: 1.5 }, { minWall: 0.1 },
    { clipWall: 1 }, { clipWall: 11 }, { clipGrip: 3 }, { clipGrip: 31 }, { clipGrip: 70 },
    { strutWidth: 2 }, { strutWidth: 31 }, { strutAngleDeg: 24 }, { strutAngleDeg: 81 }, { strutAngleDeg: Infinity },
    { footLength: 9 }, { footLength: 101 }, { footHeight: 0.5 }, { footHeight: 21 },
    { stabilityMargin: -1 }, { stabilityMargin: 51 }, { width: 9 }, { width: 181 }, { width: 90 }, { width: NaN },
  ] as Partial<EaselParams>[]) {
    rejects(() => buildEasel(card, bad));
  }
  for (const bad of [{ ...card, width: NaN }, { ...card, height: 10 }, { ...card, thickness: 11 }, { ...card, thickness: Infinity }]) rejects(() => buildEasel(bad));
  rejects(() => buildEasel(undefined as unknown as CardDims));
});

test('validateEasel non lancia mai e raccoglie più problemi', () => {
  assert.deepEqual(validateEasel(card), []);
  assert.ok(validateEasel({ width: 1, height: 1, thickness: 99 }, { ...EASEL_DEFAULTS, tiltDeg: 99, clearance: 9 }).length >= 5);
});

test('i parametri predefiniti non vengono modificati', () => {
  const before = JSON.stringify(EASEL_DEFAULTS);
  buildEasel(card, { tiltDeg: 30, strutAngleDeg: 50 });
  assert.equal(JSON.stringify(EASEL_DEFAULTS), before);
});

test('forme non rettangolari: avvisi, ma geometria identica (solo il rettangolo d\'ingombro)', () => {
  const base = buildEasel(card);
  assert.deepEqual(base.warnings.filter((w) => w.startsWith('Forma')), [], 'rettangolo: nessun avviso di forma');
  for (const shape of ['cerchio', 'ovale', 'cuore', 'stella'] as const) {
    const m = buildEasel({ ...card, shape });
    const forma = m.warnings.filter((w) => w.startsWith('Forma "'));
    assert.ok(forma.length >= 1, shape);
    assert.ok(forma[0]!.includes('rettangolo d\'ingombro'), shape);
    assert.deepEqual(m.parts, base.parts, `${shape}: stesse parti`);
    assert.deepEqual(m.metrics, base.metrics, `${shape}: stesse metriche`);
  }
  assert.deepEqual(buildEasel({ ...card, shape: 'ottagono' }).warnings.filter((w) => w.startsWith('Forma')), [], 'ottagono: lati piani');
  assert.deepEqual(buildEasel({ ...card, shape: 'rettangolo' }).warnings, base.warnings);
});

test('forme non rettangolari: una forma sconosciuta non cambia nulla (compatibilità con progetti vecchi)', () => {
  const m = buildEasel({ ...card, shape: 'altra' as never });
  assert.deepEqual(m.warnings, buildEasel(card).warnings);
});

test('arco: il raggio degli angoli cambia solo gli avvisi, non la geometria del supporto', () => {
  const small = buildEasel({ ...card, shape: 'arco', cornerRadius: 6 });
  const large = buildEasel({ ...card, shape: 'arco', cornerRadius: 38 });
  assert.deepEqual(large.parts, small.parts);
  assert.deepEqual(large.metrics, small.metrics);
  assert.deepEqual(large.stability, small.stability);
  assert.equal(small.warnings.filter((w) => w.startsWith('Forma "Arco"')).length, 1, 'raggio piccolo');
  assert.equal(large.warnings.filter((w) => w.startsWith('Forma "Arco"')).length, 1);
  rejects(() => buildEasel({ ...card, shape: 'arco', cornerRadius: -1 }));
  rejects(() => buildEasel({ ...card, shape: 'arco', cornerRadius: NaN }));
});
