import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardDefaults, createDesign, iconElement, textElement } from '../../src/domain/defaults.ts';
import {
  CARD_LIMITS,
  SupportError,
  RADIUS_DEPENDENT_SHAPES,
  analyzeShapeContact,
  capsulePolygon,
  cardDimsFromDesign,
  cardDimsFromSettings,
  circlePolygon,
  combineMasses,
  keyholePolygon,
  modelIsFinite,
  profileArea,
  profileBounds,
  profileCentroid,
  rectPolygon,
  resolveParams,
  shapeWarnings,
  stabilityOf,
  throwIfIssues,
  validateCardDims,
  type SupportModel,
} from '../../src/geometry/supports/common.ts';
import { SHAPE_IDS, SHAPE_LABELS, isDefaultShape, isSimplePolygon, shapeOutline, signedArea } from '../../src/geometry/shapes.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

test('validateCardDims: valori validi, limiti inclusi, valori non validi', () => {
  assert.deepEqual(validateCardDims({ width: 85, height: 120, thickness: 3 }), []);
  assert.deepEqual(validateCardDims({ width: CARD_LIMITS.minSide, height: CARD_LIMITS.maxSide, thickness: CARD_LIMITS.maxThickness }), []);
  for (const bad of [
    { width: 19.9, height: 100, thickness: 3 },
    { width: 100, height: 180.1, thickness: 3 },
    { width: 100, height: 100, thickness: 0.99 },
    { width: 100, height: 100, thickness: 10.01 },
    { width: NaN, height: 100, thickness: 3 },
    { width: 100, height: Infinity, thickness: 3 },
    { width: '100', height: 100, thickness: 3 },
    { width: 100, height: 100, thickness: -1 },
  ]) assert.notEqual(validateCardDims(bad).length, 0, JSON.stringify(bad));
  assert.notEqual(validateCardDims(null).length, 0);
  assert.notEqual(validateCardDims(undefined).length, 0);
  assert.equal(validateCardDims({}).length, 3);
});

test('throwIfIssues lancia SupportError con codice e tutti i messaggi', () => {
  assert.doesNotThrow(() => throwIfIssues('parametro-non-valido', []));
  assert.throws(
    () => throwIfIssues('scheda-non-valida', ['uno', 'due']),
    (e: unknown) => e instanceof SupportError && e.code === 'scheda-non-valida' && e.message === 'uno\ndue' && e.name === 'SupportError',
  );
});

test('resolveParams ignora i valori undefined e non modifica i predefiniti', () => {
  const defaults: Readonly<{ a: number; b: number }> = Object.freeze({ a: 1, b: 2 });
  assert.deepEqual(resolveParams(defaults, { a: undefined, b: 5 }), { a: 1, b: 5 });
  assert.deepEqual(resolveParams(defaults, undefined), { a: 1, b: 2 });
  assert.deepEqual(defaults, { a: 1, b: 2 });
});

test('cardDimsFromSettings: spessore = base + rilievo (o rilievo indicato)', () => {
  const c = cardDefaults();
  assert.deepEqual(cardDimsFromSettings(c), {
    width: c.width,
    height: c.height,
    thickness: c.baseThickness + c.reliefHeight,
    cornerRadius: c.cornerRadius,
  });
  near(cardDimsFromSettings(c, 0.4).thickness, c.baseThickness + 0.4);
  near(cardDimsFromSettings(c, -3).thickness, c.baseThickness, 1e-12);
});

test('cardDimsFromDesign: usa il rilievo più alto effettivo (bordo, cornice, elementi visibili)', () => {
  const card = cardDefaults({ reliefHeight: 1, border: { enabled: false, width: 1.6, color: '#000000', mode: 'rilievo' } });
  const none = createDesign(card, []);
  near(cardDimsFromDesign(none).thickness, card.baseThickness, 1e-12);

  const tall = iconElement('star', 40, 40, 20, '#000000', { relief: 2.5 });
  near(cardDimsFromDesign(createDesign(card, [tall])).thickness, card.baseThickness + 2.5);

  // nascosto, inciso e foto non contano
  const hidden = { ...tall, visible: false };
  const engraved = { ...tall, mode: 'inciso' as const };
  near(cardDimsFromDesign(createDesign(card, [hidden, engraved])).thickness, card.baseThickness, 1e-12);

  // relief null = rilievo di default della scheda
  const dflt = iconElement('star', 40, 40, 20, '#000000', { relief: null });
  near(cardDimsFromDesign(createDesign(card, [dflt])).thickness, card.baseThickness + 1);

  // il bordo in rilievo conta con l'altezza di rilievo della scheda
  const withBorder = cardDefaults({ reliefHeight: 1.8 });
  const dim = cardDimsFromDesign(createDesign(withBorder, [textElement('Ciao', 40, 40, 8, 'Fredoka', '#000000')]));
  assert.ok(dim.thickness >= withBorder.baseThickness + 1.8 - 1e-9);
});

test('cardDimsFromDesign: la forma non cambia le dimensioni', () => {
  const rect = cardDimsFromDesign(createDesign(cardDefaults(), []));
  const heart = cardDimsFromDesign(createDesign(cardDefaults({ shape: 'cuore' }), []));
  assert.equal(heart.width, rect.width);
  assert.equal(heart.height, rect.height);
});

test('primitive: rettangolo, cerchio, capsula, keyhole sono poligoni semplici antiorari con area corretta', () => {
  const r = rectPolygon(0, 0, 10, 4);
  near(signedArea(r), 40);
  const c = circlePolygon(0, 0, 5, 64);
  assert.ok(signedArea(c) > 0 && Math.abs(signedArea(c) - Math.PI * 25) < 0.5);
  assert.ok(isSimplePolygon(c));
  const cap = capsulePolygon(0, 0, 10, 3);
  assert.ok(signedArea(cap) > 0 && isSimplePolygon(cap));
  assert.ok(Math.abs(signedArea(cap) - (Math.PI * 9 + 60)) < 0.5);
  const kh = keyholePolygon(0, 0, 4, 1.8, 10);
  assert.ok(signedArea(kh) > 0, 'antiorario');
  assert.ok(isSimplePolygon(kh));
  const b = profileBounds([kh]);
  // il cerchio è un poligono inscritto: gli estremi sono entro 0,05 mm dal raggio
  near(b[0], -4, 0.05);
  near(b[2], 4, 0.05);
  near(b[1], -4, 0.05);
  near(b[3], 10 + 1.8, 1e-6);
  for (const [x, y] of kh) assert.ok(Number.isFinite(x) && Number.isFinite(y));
});

test('profileArea / profileCentroid con fori', () => {
  const outer = rectPolygon(0, 0, 10, 10);
  const hole = rectPolygon(2, 2, 2, 2);
  near(profileArea([outer]), 100);
  near(profileArea([outer, hole]), 96);
  const c = profileCentroid([outer])!;
  near(c[0], 5);
  near(c[1], 5);
  const withHole = profileCentroid([outer, hole])!;
  assert.ok(withHole[0] > 5 && withHole[1] > 5, 'un foro in basso a sinistra sposta il baricentro in alto a destra');
  assert.equal(profileCentroid([[[0, 0], [1, 1], [2, 2]]]), null, 'area nulla');
});

test('massa e stabilità: baricentro pesato, margini, angoli di ribaltamento', () => {
  const m = combineMasses([{ z: 0, y: 0, grams: 1 }, { z: 10, y: 20, grams: 3 }]);
  near(m.z, 7.5);
  near(m.y, 15);
  near(m.grams, 4);
  assert.deepEqual(combineMasses([]), { z: 0, y: 0, grams: 0 });
  const s = stabilityOf({ z: 0, y: 10, grams: 5 }, -10, 10, 5);
  near(s.marginRear, 10);
  near(s.marginFront, 10);
  near(s.tipRearDeg, 45);
  assert.equal(s.withinSupport, true);
  assert.equal(stabilityOf({ z: -9, y: 10, grams: 5 }, -10, 10, 5).withinSupport, false);
  assert.ok(stabilityOf({ z: -12, y: 10, grams: 5 }, -10, 10, 0).marginRear < 0, 'baricentro fuori');
});

test('modelIsFinite riconosce NaN e Infinity ovunque nel modello', () => {
  const base: SupportModel = {
    kind: 'tavolo',
    parts: [{ id: 'a', name: 'a', plane: 'laterale', origin: 0, extrude: 1, profile: [rectPolygon(0, 0, 1, 1)] }],
    metrics: { x: 1 },
    warnings: [],
    assumptions: [],
  };
  assert.equal(modelIsFinite(base), true);
  assert.equal(modelIsFinite({ ...base, metrics: { x: NaN } }), false);
  assert.equal(modelIsFinite({ ...base, metrics: { x: Infinity } }), false);
  assert.equal(modelIsFinite({ ...base, parts: [{ ...base.parts[0]!, profile: [[[0, 0], [Infinity, 1], [1, 1]]] }] }), false);
});

test('analyzeShapeContact: lati piatti misurati sul contorno reale di ogni forma', () => {
  const all = (c: ReturnType<typeof analyzeShapeContact>) => Object.values(c.flat).every(Boolean);
  const none = (c: ReturnType<typeof analyzeShapeContact>) => Object.values(c.flat).every((v) => !v);
  assert.equal(analyzeShapeContact(80, 100, undefined).isRectangle, true);
  assert.equal(analyzeShapeContact(80, 100, 'rettangolo').isRectangle, true);
  assert.equal(analyzeShapeContact(80, 100, 'forma-inventata').isRectangle, true, 'sconosciuta = comportamento originale');
  assert.equal(all(analyzeShapeContact(80, 100, 'rettangolo')), true);
  // senza nessun tratto rettilineo sui quattro lati
  for (const shape of ['cerchio', 'ovale', 'cuore', 'stella', 'ondulata'] as const) {
    assert.equal(none(analyzeShapeContact(80, 100, shape)), true, shape);
  }
  // arco: base piana, cima curva, lati rettilinei
  const arch = analyzeShapeContact(80, 100, 'arco');
  assert.deepEqual(arch.flat, { alto: false, basso: true, sinistra: true, destra: true });
  // esagono con vertice in basso e in alto: lati verticali sì, alto e basso no
  assert.deepEqual(analyzeShapeContact(80, 100, 'esagono').flat, { alto: false, basso: false, sinistra: true, destra: true });
  // ottagono: quattro lati piani
  assert.equal(all(analyzeShapeContact(80, 100, 'ottagono')), true);
  for (const shape of SHAPE_IDS) {
    const c = analyzeShapeContact(80, 100, shape);
    for (const side of ['alto', 'basso', 'sinistra', 'destra'] as const) assert.ok(Number.isFinite(c.gap[side]) && c.gap[side] >= -1e-6, `${shape} ${side}`);
  }
});

test('analyzeShapeContact: il cerchio su una scheda non quadrata non arriva ai bordi alto e basso', () => {
  const c = analyzeShapeContact(80, 100, 'cerchio');
  near(c.gap.alto, 10, 1e-6);
  near(c.gap.basso, 10, 1e-6);
  near(c.gap.sinistra, 0, 1e-6);
  const square = analyzeShapeContact(80, 80, 'cerchio');
  for (const side of ['alto', 'basso', 'sinistra', 'destra'] as const) near(square.gap[side], 0, 1e-6);
});

test('shapeWarnings: nessun avviso per rettangolo, forma assente o sconosciuta', () => {
  for (const usage of ['tavolo', 'parete', 'cavalletto'] as const) {
    assert.deepEqual(shapeWarnings({ width: 80, height: 100 }, usage), []);
    assert.deepEqual(shapeWarnings({ width: 80, height: 100, shape: 'rettangolo' }, usage), []);
    assert.deepEqual(shapeWarnings({ width: 80, height: 100, shape: 'x' as never }, usage), []);
  }
});

test('shapeWarnings: cerchio, ovale, cuore e stella avvisano in tutti e tre i supporti', () => {
  for (const shape of ['cerchio', 'ovale', 'cuore', 'stella'] as const) {
    for (const usage of ['tavolo', 'parete', 'cavalletto'] as const) {
      const w = shapeWarnings({ width: 80, height: 100, shape }, usage);
      assert.ok(w.length >= 1, `${shape} ${usage}`);
      assert.ok(w.every((m) => m.includes('rettangolo d\'ingombro') || m.includes('rettangolo')), `${shape} ${usage}: ${w.join(' | ')}`);
      assert.ok(w[0]!.includes(`"${SHAPE_LABELS[shape]}"`), 'cita la forma con la sua etichetta');
    }
  }
});

test('shapeWarnings: ogni supporto guarda solo i lati che gli servono', () => {
  // arco: base e lati piani, cima curva → avvisa solo il cavalletto
  const arco = { width: 80, height: 100, shape: 'arco' as const, cornerRadius: 6 };
  assert.deepEqual(shapeWarnings(arco, 'tavolo'), []);
  assert.deepEqual(shapeWarnings(arco, 'parete'), []);
  assert.equal(shapeWarnings(arco, 'cavalletto').length, 1);
  // ottagono: tutto piano, nessun avviso
  for (const usage of ['tavolo', 'parete', 'cavalletto'] as const) assert.deepEqual(shapeWarnings({ width: 80, height: 100, shape: 'ottagono' }, usage), []);
  // esagono: lati verticali piani ma base a vertice → avvisa tavolo, non la parete (lati e base: la base è a punta)
  assert.equal(shapeWarnings({ width: 80, height: 100, shape: 'esagono' }, 'tavolo').length, 1);
  assert.ok(shapeWarnings({ width: 80, height: 100, shape: 'esagono' }, 'parete')[0]!.includes('basso'));
});

test('shapeWarnings: cerchio non quadrato segnala anche la distanza dal rettangolo', () => {
  const w = shapeWarnings({ width: 80, height: 100, shape: 'cerchio' }, 'tavolo');
  assert.equal(w.length, 2);
  assert.ok(w[1]!.includes('10.0 mm'));
  assert.equal(shapeWarnings({ width: 80, height: 80, shape: 'cerchio' }, 'tavolo').length, 1, 'quadrato: solo il bordo non piatto');
});

test('cardDimsFromSettings e cardDimsFromDesign portano la forma; senza forma il campo non esiste', () => {
  const heart = cardDefaults({ shape: 'cuore' });
  assert.equal(cardDimsFromSettings(heart).shape, 'cuore');
  assert.equal(cardDimsFromDesign(createDesign(heart, [])).shape, 'cuore');
  assert.equal('shape' in cardDimsFromSettings(cardDefaults()), false);
  assert.equal('shape' in cardDimsFromDesign(createDesign(cardDefaults(), [])), false);
});

// ---------------------------------------------------------------------------------------------
// cornerRadius: arco (e ondulata) dipendono dal raggio degli angoli
// ---------------------------------------------------------------------------------------------

/** Lunghezza del tratto rettilineo che poggia sul lato inferiore del rettangolo, misurata dal contorno reale. */
function straightBottom(shape: 'arco' | 'ondulata', width: number, height: number, cornerRadius: number): number {
  const o = shapeOutline({ shape, width, height, cornerRadius });
  let run = 0;
  for (let i = 0; i < o.length; i++) {
    const a = o[i]!;
    const b = o[(i + 1) % o.length]!;
    if (Math.abs(a[1] - height) <= 0.05 && Math.abs(b[1] - height) <= 0.05) run += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return run;
}

test('RADIUS_DEPENDENT_SHAPES: elenco verificato su shapeOutline (cambia con il raggio solo per queste forme)', () => {
  for (const shape of SHAPE_IDS) {
    if (isDefaultShape(shape)) continue;
    const a = shapeOutline({ shape, width: 80, height: 100, cornerRadius: 0 });
    const b = shapeOutline({ shape, width: 80, height: 100, cornerRadius: 20 });
    const changes = a.length !== b.length || a.some((p, i) => p[0] !== b[i]![0] || p[1] !== b[i]![1]);
    assert.equal(changes, RADIUS_DEPENDENT_SHAPES.includes(shape), shape);
  }
});

test('arco: raggio piccolo = bordo inferiore rettilineo abbastanza lungo (lato piatto)', () => {
  for (const r of [0, 6, 25]) {
    const len = straightBottom('arco', 80, 100, r);
    assert.ok(len >= 0.25 * 80, `r=${r}: bordo ${len.toFixed(1)} mm`); // misura indipendente: sopra la soglia
    assert.equal(analyzeShapeContact(80, 100, 'arco', r).flat.basso, true, `r=${r}`);
  }
});

test('arco: raggio grande = bordo inferiore più corto della soglia (lato non piatto)', () => {
  for (const r of [34, 38]) {
    const len = straightBottom('arco', 80, 100, r);
    assert.ok(len < 0.25 * 80, `r=${r}: bordo ${len.toFixed(1)} mm`); // misura indipendente: sotto la soglia
    assert.equal(analyzeShapeContact(80, 100, 'arco', r).flat.basso, false, `r=${r}`);
  }
  // i lati verticali restano rettilinei finché il raggio lascia un tratto sufficiente
  assert.equal(analyzeShapeContact(80, 100, 'arco', 34).flat.sinistra, true);
});

test('arco: il contorno reale è diverso da quello ottenuto ignorando il raggio', () => {
  const real = shapeOutline({ shape: 'arco', width: 80, height: 100, cornerRadius: 38 });
  const ignored = shapeOutline({ shape: 'arco', width: 80, height: 100, cornerRadius: 0 });
  assert.notDeepEqual(real, ignored);
  assert.ok(straightBottom('arco', 80, 100, 0) - straightBottom('arco', 80, 100, 38) > 50, 'il raggio accorcia il bordo inferiore di oltre 50 mm');
  // con il raggio ignorato il vecchio calcolo avrebbe dato "piatto", con il raggio reale no
  assert.equal(analyzeShapeContact(80, 100, 'arco', 0).flat.basso, true);
  assert.equal(analyzeShapeContact(80, 100, 'arco', 38).flat.basso, false);
  assert.equal(analyzeShapeContact(80, 100, 'arco', 38).cornerRadius, 38);
});

test('arco: avvisi corretti per supporto da tavolo e da parete (e cavalletto) secondo il raggio', () => {
  const dims = (cornerRadius?: number) => ({ width: 80, height: 100, shape: 'arco' as const, ...(cornerRadius === undefined ? {} : { cornerRadius }) });
  // raggio piccolo: base piatta → né tavolo né parete avvisano
  assert.deepEqual(shapeWarnings(dims(6), 'tavolo'), []);
  assert.deepEqual(shapeWarnings(dims(6), 'parete'), []);
  // raggio grande: base non piatta → avvisano entrambi
  const tavolo = shapeWarnings(dims(38), 'tavolo');
  assert.equal(tavolo.length, 1);
  assert.ok(tavolo[0]!.includes('bordo inferiore') && tavolo[0]!.includes('"Arco"'));
  const parete = shapeWarnings(dims(38), 'parete');
  assert.equal(parete.length, 1);
  assert.ok(parete[0]!.includes('basso'), String(parete[0]));
  assert.ok(!parete[0]!.includes('sinistra'), 'i lati verticali restano rettilinei a r=38');
  // il cavalletto guarda la cima (cupola): avvisa sempre, qualunque sia il raggio
  assert.equal(shapeWarnings(dims(6), 'cavalletto').length, 1);
  assert.equal(shapeWarnings(dims(38), 'cavalletto').length, 1);
});

test('arco senza cornerRadius: nessun valore inventato, esito invariato e nota esplicita', () => {
  const c = analyzeShapeContact(80, 100, 'arco');
  assert.equal(c.cornerRadius, null);
  assert.deepEqual(c.flat, analyzeShapeContact(80, 100, 'arco', 0).flat, 'stesso calcolo di prima (angoli vivi)');
  const w = shapeWarnings({ width: 80, height: 100, shape: 'arco' }, 'tavolo');
  assert.equal(w.length, 1);
  assert.ok(w[0]!.includes('raggio degli angoli non è stato indicato'));
  assert.equal(shapeWarnings({ width: 80, height: 100, shape: 'ondulata' }, 'tavolo').some((m) => m.includes('raggio degli angoli non è stato indicato')), true);
  // le forme che non dipendono dal raggio non producono la nota
  for (const shape of ['cerchio', 'ovale', 'cuore', 'stella', 'esagono', 'ottagono'] as const) {
    assert.equal(shapeWarnings({ width: 80, height: 100, shape }, 'tavolo').some((m) => m.includes('raggio degli angoli')), false, shape);
  }
  // valori non validi come raggio equivalgono a "non indicato"
  for (const bad of [NaN, Infinity, -3]) assert.equal(analyzeShapeContact(80, 100, 'arco', bad).cornerRadius, null);
});

test('rettangolo e forme non dipendenti dal raggio: risultato identico con qualsiasi cornerRadius', () => {
  for (const shape of ['rettangolo', 'cerchio', 'ovale', 'cuore', 'stella', 'esagono', 'ottagono'] as const) {
    const a = analyzeShapeContact(80, 100, shape, 0);
    const b = analyzeShapeContact(80, 100, shape, 30);
    assert.deepEqual(a.flat, b.flat, shape);
    assert.deepEqual(a.gap, b.gap, shape);
  }
});

test('cornerRadius: propagato da cardDimsFromSettings/cardDimsFromDesign solo se disponibile', () => {
  const c = cardDefaults({ shape: 'arco', cornerRadius: 12 });
  assert.equal(cardDimsFromSettings(c).cornerRadius, 12);
  assert.equal(cardDimsFromDesign(createDesign(c, [])).cornerRadius, 12);
  assert.equal(cardDimsFromDesign(createDesign(cardDefaults({ cornerRadius: 0 }), [])).cornerRadius, 0, 'zero è un valore valido');
  // dati senza il campo (progetti o chiamanti precedenti): il campo non compare, nessun default
  const { width, height, baseThickness, reliefHeight } = cardDefaults();
  assert.equal('cornerRadius' in cardDimsFromSettings({ width, height, baseThickness, reliefHeight }), false);
  assert.equal('cornerRadius' in cardDimsFromSettings({ width, height, baseThickness, reliefHeight, cornerRadius: NaN }), false);
});

test('validateCardDims: cornerRadius facoltativo; NaN, Infinity e negativi rifiutati', () => {
  const ok = { width: 80, height: 100, thickness: 3 };
  assert.deepEqual(validateCardDims(ok), []);
  assert.deepEqual(validateCardDims({ ...ok, cornerRadius: 0 }), []);
  assert.deepEqual(validateCardDims({ ...ok, cornerRadius: 6 }), []);
  assert.deepEqual(validateCardDims({ ...ok, cornerRadius: 500 }), [], 'nessun limite superiore: shapeOutline lo adatta');
  for (const bad of [NaN, Infinity, -1, '6']) assert.equal(validateCardDims({ ...ok, cornerRadius: bad }).length, 1, String(bad));
});
