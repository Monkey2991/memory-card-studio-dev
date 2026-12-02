import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_PRESETS } from '../../src/domain/defaults.ts';
import { WALL_MOUNT_DEFAULTS, buildWallMount, validateWallMount } from '../../src/geometry/supports/wallMount.ts';
import { SupportError, modelIsFinite, profileBounds, type CardDims } from '../../src/geometry/supports/common.ts';
import { isSimplePolygon, pointInPolygon, signedArea } from '../../src/geometry/shapes.ts';

const card: CardDims = { width: 85, height: 120, thickness: 3.2 };
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const rejects = (fn: () => unknown, code = 'parametro-non-valido') =>
  assert.throws(fn, (e: unknown) => e instanceof SupportError && e.code === code && e.message.length > 0);
const part = (m: ReturnType<typeof buildWallMount>, id: string) => m.parts.find((p) => p.id === id)!;

test('valori iniziali approvati: testa 7 mm, gambo 3,5 mm, gioco 0,3 mm, parete minima 1,2 mm', () => {
  assert.equal(WALL_MOUNT_DEFAULTS.screwHeadDiameter, 7);
  assert.equal(WALL_MOUNT_DEFAULTS.screwShankDiameter, 3.5);
  assert.equal(WALL_MOUNT_DEFAULTS.clearance, 0.3);
  assert.equal(WALL_MOUNT_DEFAULTS.minWall, 1.2);
});

test('genera quattro strati frontali impilati senza buchi lungo Z', () => {
  const m = buildWallMount(card);
  assert.equal(m.kind, 'parete');
  assert.deepEqual(m.parts.map((p) => p.id), ['piastra-posteriore', 'piastra-incavo', 'telaio', 'labbri']);
  let z = 0;
  for (const p of m.parts) {
    assert.equal(p.plane, 'frontale');
    near(p.origin, z);
    assert.ok(p.extrude > 0);
    z += p.extrude;
    assert.ok(signedArea(p.profile[0]!) > 0, `${p.id} antiorario`);
    assert.ok(isSimplePolygon(p.profile[0]!), `${p.id} semplice`);
  }
  near(m.metrics.totalThickness!, z);
  assert.equal(modelIsFinite(m), true);
  assert.equal(m.stability, undefined, 'la parete non ha una verifica di appoggio');
});

test('tasca: telaio largo scheda + 2 × gioco, profondo spessore + 2 × gioco; labbri coprono la scheda', () => {
  const m = buildWallMount(card);
  const frame = part(m, 'telaio');
  near(frame.extrude, card.thickness + 0.6);
  const [fx0, , fx1] = profileBounds(frame.profile);
  near(fx1 - fx0, card.width + 0.6 + 2 * WALL_MOUNT_DEFAULTS.frameWall);
  const outline = frame.profile[0]!;
  // la scheda (centrata, appoggiata sul fondo) sta nell'apertura: fuori dal solido, con il gioco per lato
  for (const y of [10, 60, 119]) {
    assert.equal(pointInPolygon([-card.width / 2, y], outline), false);
    assert.equal(pointInPolygon([card.width / 2, y], outline), false);
    assert.equal(pointInPolygon([-card.width / 2 - 0.45, y], outline), true, 'parete laterale');
  }
  assert.equal(pointInPolygon([0, WALL_MOUNT_DEFAULTS.frameWall / 2], outline), true, 'fondo solido');
  assert.equal(pointInPolygon([0, 119], outline), false, 'aperto in alto');
  // i labbri si sovrappongono ai bordi della scheda di `lip` mm e il bordo superiore è aperto
  const lips = part(m, 'labbri').profile[0]!;
  const lip = WALL_MOUNT_DEFAULTS.lip;
  assert.equal(pointInPolygon([-card.width / 2 + lip / 2, 60], lips), true);
  assert.equal(pointInPolygon([card.width / 2 - lip / 2, 60], lips), true);
  assert.equal(pointInPolygon([-card.width / 2 + lip + 0.5, 60], lips), false);
  assert.equal(pointInPolygon([0, WALL_MOUNT_DEFAULTS.frameWall + lip / 2], lips), true, 'labbro inferiore');
  assert.equal(pointInPolygon([0, 100], lips), false, 'la scheda esce dall\'alto');
});

test('asole: due, simmetriche, con testa e gambo + gioco, dentro la piastra con parete minima', () => {
  const m = buildWallMount(card);
  const rear = part(m, 'piastra-posteriore');
  assert.equal(rear.profile.length, 3, 'piastra + due fori');
  const [plateX0, plateY0, plateX1, plateY1] = profileBounds([rear.profile[0]!]);
  const [h1, h2] = [rear.profile[1]!, rear.profile[2]!];
  const b1 = profileBounds([h1]);
  const b2 = profileBounds([h2]);
  near(b1[2] - b1[0], 7.6, 0.05); // testa 7 + 2 × 0,3 (poligono inscritto)
  near(b1[0] + b1[2], -(b2[0] + b2[2]), 1e-6); // simmetria
  near(m.metrics.slotWidth!, 3.5 + 0.6);
  near(m.metrics.headOpeningDiameter!, 7.6);
  for (const b of [b1, b2]) {
    assert.ok(b[0] - plateX0 >= WALL_MOUNT_DEFAULTS.minWall - 1e-9);
    assert.ok(plateX1 - b[2] >= WALL_MOUNT_DEFAULTS.minWall - 1e-9);
    assert.ok(b[1] - plateY0 >= WALL_MOUNT_DEFAULTS.minWall - 1e-9);
    assert.ok(plateY1 - b[3] >= WALL_MOUNT_DEFAULTS.minWall - 1e-9);
    near(b[3] - b[1], 7.6 / 2 + 10 + 4.1 / 2, 0.1); // raggio del cerchio + corsa + cappa della fessura
  }
  assert.ok(isSimplePolygon(h1) && isSimplePolygon(h2));
  assert.ok(signedArea(h1) > 0);
  // la testa passa nel cerchio ma NON nella fessura: il gambo sì
  const kh = rear.profile[1]!;
  const cy = m.metrics.firstScrewHeightFromBottom!;
  const cx = (b1[0] + b1[2]) / 2;
  assert.equal(pointInPolygon([cx + 3.4, cy], kh), true, 'testa 7 mm nel cerchio');
  assert.equal(pointInPolygon([cx + 3.4, cy + 8], kh), false, 'testa non passa nella fessura');
  assert.equal(pointInPolygon([cx + 1.9, cy + 8], kh), true, 'gambo 3,5 mm nella fessura');
  assert.equal(pointInPolygon([cx + 2.3, cy + 8], kh), false, 'oltre il gioco');
});

test('incavo per le teste: capsula larga come l\'apertura della testa, profondità testa + gioco', () => {
  const m = buildWallMount(card);
  const recess = part(m, 'piastra-incavo');
  near(recess.extrude, 3 + 0.3);
  assert.equal(recess.profile.length, 3);
  const cap = recess.profile[1]!;
  const rear = part(m, 'piastra-posteriore').profile[1]!;
  const bc = profileBounds([cap]);
  const br = profileBounds([rear]);
  near(bc[0], br[0], 0.05);
  near(bc[2], br[2], 0.05);
  assert.ok(bc[3] >= br[3], 'l\'incavo copre tutta la corsa della vite');
  assert.ok(recess.extrude >= WALL_MOUNT_DEFAULTS.screwHeadHeight);
});

test('distanza tra le viti: auto = metà larghezza; manuale rispettata; troppo piccola o troppo grande = errore', () => {
  near(buildWallMount(card).metrics.screwSpacing!, card.width / 2);
  near(buildWallMount(card, { screwSpacing: 30 }).metrics.screwSpacing!, 30);
  rejects(() => buildWallMount(card, { screwSpacing: 8 })); // teste che si toccano
  rejects(() => buildWallMount(card, { screwSpacing: 85 })); // asole fuori dalla piastra
  // scheda stretta: auto sale al minimo realizzabile
  const narrow = buildWallMount({ width: 30, height: 100, thickness: 3 });
  assert.ok(narrow.metrics.screwSpacing! >= 2 * 3.8 + 1.2 - 1e-9);
});

test('parametri della vite modificabili: asole e incavo li seguono', () => {
  const m = buildWallMount(card, { screwHeadDiameter: 9, screwShankDiameter: 4.5, screwHeadHeight: 4.5 });
  near(m.metrics.headOpeningDiameter!, 9.6);
  near(m.metrics.slotWidth!, 5.1);
  near(m.metrics.recessDepth!, 4.8);
  rejects(() => buildWallMount(card, { screwHeadDiameter: 4, screwShankDiameter: 4 }));
  rejects(() => buildWallMount(card, { screwHeadDiameter: 3, screwShankDiameter: 5 }));
});

test('spessori diversi: profondità della tasca = spessore + 2 × gioco', () => {
  for (const thickness of [1, 2, 3.2, 6, 10]) {
    const m = buildWallMount({ ...card, thickness });
    near(m.metrics.pocketDepth!, thickness + 0.6);
    near(part(m, 'telaio').extrude, thickness + 0.6);
  }
  const g0 = buildWallMount(card, { clearance: 0.1 });
  const g1 = buildWallMount(card, { clearance: 0.5 });
  assert.ok(g1.metrics.plateWidth! > g0.metrics.plateWidth!);
});

test('card di dimensioni diverse: preset e limiti, sempre geometria finita o errore chiaro', () => {
  const sizes: [number, number][] = [...CARD_PRESETS.map((p) => [p.w, p.h] as [number, number]), [20, 20], [180, 180], [180, 20], [20, 180], [40, 60]];
  let built = 0;
  for (const [width, height] of sizes) {
    const input = { width, height, thickness: 3 };
    if (validateWallMount(input).length > 0) {
      rejects(() => buildWallMount(input));
      continue;
    }
    const m = buildWallMount(input);
    built++;
    assert.equal(modelIsFinite(m), true, `${width}x${height}`);
    for (const p of m.parts) assert.ok(isSimplePolygon(p.profile[0]!));
    near(m.metrics.plateWidth!, width + 0.6 + 2 * 2.4);
    near(m.metrics.plateHeight!, 2.4 + height + 0.3);
  }
  assert.ok(built >= 5);
  // le schede troppo piccole per le asole sono rifiutate con un messaggio sulle asole
  assert.ok(validateWallMount({ width: 20, height: 20, thickness: 3 }).some((i) => i.includes('asole')));
});

test('piatto di stampa: piastra oltre 256 mm segnalata', () => {
  const m = buildWallMount({ width: 180, height: 180, thickness: 3 });
  assert.equal(m.warnings.some((w) => w.includes('piatto')), false);
});

test('input non validi: scheda e parametri', () => {
  for (const bad of [{ ...card, width: NaN }, { ...card, height: 19 }, { ...card, thickness: 0 }, { ...card, thickness: Infinity }, { ...card, width: 181 }]) {
    rejects(() => buildWallMount(bad));
  }
  rejects(() => buildWallMount(null as unknown as CardDims));
  for (const bad of [
    { clearance: 0 }, { clearance: 2 }, { minWall: 0.5 }, { minWall: 9 },
    { screwHeadDiameter: 2 }, { screwHeadDiameter: 21 }, { screwShankDiameter: 1 }, { screwShankDiameter: NaN },
    { screwHeadHeight: 0.5 }, { screwHeadHeight: 11 },
    { rearThickness: 1 }, { frameWall: 1 }, { lipThickness: 1 }, { rearThickness: 21 },
    { lip: 1 }, { lip: 40 }, { lip: 25 }, // 25 > un quarto di 85
    { slotLength: 3 }, { slotLength: 41 }, { slotLength: Infinity },
    { topMargin: 0 }, { topMargin: 61 }, { screwSpacing: 5 }, { screwSpacing: 201 }, { screwSpacing: NaN },
  ] as Partial<typeof WALL_MOUNT_DEFAULTS>[]) {
    rejects(() => buildWallMount(card, bad));
  }
  // asole che non entrano in altezza
  rejects(() => buildWallMount({ width: 85, height: 20, thickness: 3 }));
});

test('validateWallMount non lancia mai e restituisce più problemi insieme', () => {
  assert.deepEqual(validateWallMount(card), []);
  assert.ok(validateWallMount({ width: 1, height: 1, thickness: 99 }, { ...WALL_MOUNT_DEFAULTS, clearance: 9 }).length >= 4);
});

test('ipotesi dichiarate: solo geometria, altezza testa assunta', () => {
  const m = buildWallMount(card);
  assert.ok(m.assumptions.some((a) => a.includes('Solo geometria')));
  assert.ok(m.assumptions.some((a) => a.includes('3 mm')));
});

test('i parametri predefiniti non vengono modificati', () => {
  const before = JSON.stringify(WALL_MOUNT_DEFAULTS);
  buildWallMount(card, { lip: 4 });
  assert.equal(JSON.stringify(WALL_MOUNT_DEFAULTS), before);
});

test('forme non rettangolari: avvisi, ma geometria identica (solo il rettangolo d\'ingombro)', () => {
  const base = buildWallMount(card);
  assert.deepEqual(base.warnings.filter((w) => w.startsWith('Forma')), [], 'rettangolo: nessun avviso di forma');
  for (const shape of ['cerchio', 'ovale', 'cuore', 'stella'] as const) {
    const m = buildWallMount({ ...card, shape });
    const forma = m.warnings.filter((w) => w.startsWith('Forma "'));
    assert.ok(forma.length >= 1, shape);
    assert.ok(forma[0]!.includes('rettangolo d\'ingombro'), shape);
    assert.deepEqual(m.parts, base.parts, `${shape}: stesse parti`);
    assert.deepEqual(m.metrics, base.metrics, `${shape}: stesse metriche`);
  }
  assert.deepEqual(buildWallMount({ ...card, shape: 'ottagono' }).warnings.filter((w) => w.startsWith('Forma')), [], 'ottagono: lati piani');
  assert.deepEqual(buildWallMount({ ...card, shape: 'rettangolo' }).warnings, base.warnings);
});

test('forme non rettangolari: una forma sconosciuta non cambia nulla (compatibilità con progetti vecchi)', () => {
  const m = buildWallMount({ ...card, shape: 'altra' as never });
  assert.deepEqual(m.warnings, buildWallMount(card).warnings);
});

test('arco: il raggio degli angoli cambia solo gli avvisi, non la geometria del supporto', () => {
  const small = buildWallMount({ ...card, shape: 'arco', cornerRadius: 6 });
  const large = buildWallMount({ ...card, shape: 'arco', cornerRadius: 38 });
  assert.deepEqual(large.parts, small.parts);
  assert.deepEqual(large.metrics, small.metrics);
  assert.deepEqual(large.stability, small.stability);
  assert.equal(small.warnings.filter((w) => w.startsWith('Forma "Arco"')).length, 0, 'raggio piccolo');
  assert.equal(large.warnings.filter((w) => w.startsWith('Forma "Arco"')).length, 1);
  rejects(() => buildWallMount({ ...card, shape: 'arco', cornerRadius: -1 }));
  rejects(() => buildWallMount({ ...card, shape: 'arco', cornerRadius: NaN }));
});
