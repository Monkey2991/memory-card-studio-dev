import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardDefaults, createDesign } from '../../src/domain/defaults.ts';
import type { CardShape, Design } from '../../src/domain/types.ts';
import { cardOutlinePath, edgeParts, roundedRectPath } from '../../src/geometry/cardPaths.ts';
import { flattenPath } from '../../src/geometry/flatten.ts';
import { IDENTITY } from '../../src/geometry/matrix.ts';
import { buildModel } from '../../src/geometry/model.ts';
import {
  HEART_ASPECT,
  SHAPE_IDS,
  STAR_ASPECT,
  boundsOf,
  distanceToPolygon,
  insetPolygon,
  isDefaultShape,
  isSimplePolygon,
  perimeter,
  sampleAlong,
  shapeOutline,
  signedArea,
} from '../../src/geometry/shapes.ts';
import { parseProject, serializeProject } from '../../src/export/projectFile.ts';
import { readGolden } from '../helpers.ts';
import { newDoc, setCard } from '../../src/app/appState.ts';
import { docFromFileText, docToFileText } from '../../src/app/persistence.ts';

const design = (shape: CardShape | undefined, extra: Partial<Design['card']> = {}): Design =>
  createDesign(cardDefaults({ width: 80, height: 100, cornerRadius: 6, ...(shape ? { shape } : {}), ...extra }), []);

const area = (d: string, h = 100): number => flattenPath(d, IDENTITY, h).reduce((s, poly) => {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]!;
    const [x2, y2] = poly[(i + 1) % poly.length]!;
    a += x1 * y2 - x2 * y1;
  }
  return s + a / 2;
}, 0);

const NEW_SHAPES = SHAPE_IDS.filter((s) => s !== 'rettangolo');

test('compatibilità: senza shape, con "rettangolo" o con valore ignoto il contorno è quello originale', () => {
  const original = roundedRectPath(0, 0, 80, 100, 6);
  assert.equal(cardOutlinePath(design(undefined)), original);
  assert.equal(cardOutlinePath(design('rettangolo')), original);
  const unknown = design(undefined);
  (unknown.card as { shape?: string }).shape = 'forma-del-futuro';
  assert.equal(cardOutlinePath(unknown), original);
  assert.ok(isDefaultShape(undefined) && isDefaultShape('rettangolo') && isDefaultShape('boh'));
  assert.ok(!isDefaultShape('cuore'));
});

test('compatibilità: bordo e cornice della forma originale non cambiano con shape = "rettangolo"', () => {
  const base = cardDefaults({ frame: { style: 'doppia', inset: 5, width: 0.8, color: '#C78F56', mode: 'rilievo' } });
  const a = edgeParts(createDesign(base, []));
  const b = edgeParts(createDesign({ ...base, shape: 'rettangolo' }, []));
  assert.deepEqual(a, b);
});

test('modelli golden: nessuno ha il campo shape (restano rettangoli arrotondati)', () => {
  const g = readGolden('nascita-benvenuto');
  assert.equal((g.design.card as { shape?: string }).shape, undefined);
  assert.equal(cardOutlinePath(g.design), roundedRectPath(0, 0, g.design.card.width, g.design.card.height, g.design.card.cornerRadius));
});

for (const shape of NEW_SHAPES) {
  test(`forma "${shape}": contorno valido (semplice, orario, dentro il riquadro, area positiva)`, () => {
    const d = design(shape);
    const pts = shapeOutline(d.card);
    assert.ok(pts.length >= 6, 'abbastanza punti');
    assert.ok(isSimplePolygon(pts), 'nessuna auto-intersezione');
    assert.ok(signedArea(pts) > 0, 'verso orario');
    const [x0, y0, x1, y1] = boundsOf(pts);
    assert.ok(x0 >= -1e-6 && y0 >= -1e-6 && x1 <= 80 + 1e-6 && y1 <= 100 + 1e-6, `dentro il riquadro: ${[x0, y0, x1, y1]}`);
    for (const v of pts.flat()) assert.ok(Number.isFinite(v));
  });

  test(`forma "${shape}": il contorno SVG coincide con il poligono e l'area è coerente`, () => {
    const d = design(shape);
    const pts = shapeOutline(d.card);
    const fromPath = area(cardOutlinePath(d));
    assert.ok(Math.abs(Math.abs(fromPath) - signedArea(pts)) < 0.5, `${fromPath} vs ${signedArea(pts)}`);
  });

  test(`forma "${shape}": il modello 3D usa lo stesso contorno`, () => {
    const d = design(shape);
    const model = buildModel(d, 'prova', () => ({ d: '', width: 0, height: 0 }) as never);
    assert.equal(model.baseOutline, cardOutlinePath(d));
  });
}

test('cerchio: area ≈ π r² con r = metà del lato corto', () => {
  const pts = shapeOutline(design('cerchio').card);
  const r = 40;
  assert.ok(Math.abs(signedArea(pts) - Math.PI * r * r) / (Math.PI * r * r) < 0.005);
  const [x0, y0, x1, y1] = boundsOf(pts);
  assert.ok(Math.abs((x0 + x1) / 2 - 40) < 1e-6 && Math.abs((y0 + y1) / 2 - 50) < 1e-6, 'centrato');
});

test('ovale: area ≈ π a b', () => {
  const pts = shapeOutline(design('ovale').card);
  assert.ok(Math.abs(signedArea(pts) - Math.PI * 40 * 50) / (Math.PI * 40 * 50) < 0.005);
});

test('arco: cupola semicircolare in alto; area ≈ mezzo cerchio + rettangolo sotto (angoli a raggio 0)', () => {
  const pts = shapeOutline(design('arco', { cornerRadius: 0 }).card);
  const expected = (Math.PI * 40 * 40) / 2 + 80 * (100 - 40);
  assert.ok(Math.abs(signedArea(pts) - expected) / expected < 0.005, `${signedArea(pts)} vs ${expected}`);
  const [x0, y0, x1, y1] = boundsOf(pts);
  assert.ok(Math.abs(x0) < 1e-6 && Math.abs(x1 - 80) < 1e-6 && Math.abs(y0) < 1e-6 && Math.abs(y1 - 100) < 1e-6);
});

test('cuore: simmetrico rispetto all’asse verticale e con la punta in basso', () => {
  const pts = shapeOutline(design('cuore').card);
  const left = pts.filter(([x]) => x < 40 - 1e-6).length;
  const right = pts.filter(([x]) => x > 40 + 1e-6).length;
  assert.ok(Math.abs(left - right) <= 2, `${left} vs ${right}`);
  const bottom = pts.reduce((a, p) => (p[1] > a[1] ? p : a));
  assert.ok(Math.abs(bottom[0] - 40) < 1.5, 'la punta è al centro');
});

test('stella: 10 vertici (5 punte) e area minore del rettangolo di ingombro', () => {
  const pts = shapeOutline(design('stella').card);
  assert.equal(pts.length, 10);
  assert.ok(signedArea(pts) < 80 * 100 * 0.5);
});

test('esagono e ottagono: 6 e 8 vertici', () => {
  assert.equal(shapeOutline(design('esagono').card).length, 6);
  assert.equal(shapeOutline(design('ottagono').card).length, 8);
});

test('riduzione del contorno: cerchio r=40 ridotto di 5 mm → area π·35²', () => {
  const pts = shapeOutline(design('cerchio').card);
  const inner = insetPolygon(pts, 5);
  const expected = Math.PI * 35 * 35;
  assert.ok(Math.abs(signedArea(inner) - expected) / expected < 0.01, `${signedArea(inner)} vs ${expected}`);
  assert.ok(isSimplePolygon(inner));
});

test('riduzione del contorno: rettangolo senza angoli ridotto di 3 mm → (w−6)(h−6)', () => {
  const pts = shapeOutline(design(undefined, { cornerRadius: 0 }).card);
  const inner = insetPolygon(pts, 3);
  assert.ok(Math.abs(signedArea(inner) - 74 * 94) < 1e-6);
});

test('riduzione verso l’esterno (distanza negativa) ingrandisce', () => {
  const pts = shapeOutline(design('cerchio').card);
  assert.ok(signedArea(insetPolygon(pts, -2)) > signedArea(pts));
});

test('sampleAlong: punti distanziati circa del passo richiesto', () => {
  const pts = shapeOutline(design('cerchio').card);
  const s = sampleAlong(pts, 3);
  assert.ok(Math.abs(s.length - Math.round(perimeter(pts) / 3)) <= 1);
  const gaps = s.map((p, i) => Math.hypot(p[0] - s[(i + 1) % s.length]![0], p[1] - s[(i + 1) % s.length]![1]));
  assert.ok(Math.max(...gaps) - Math.min(...gaps) < 0.1, 'spaziatura uniforme');
});

for (const shape of NEW_SHAPES) {
  test(`bordo e cornici su "${shape}": parti generate con anelli (fori di verso opposto) e area attesa`, () => {
    for (const style of ['semplice', 'doppia', 'punti', 'angoli'] as const) {
      const card = cardDefaults({
        width: 80, height: 100, cornerRadius: 6, shape,
        border: { enabled: true, width: 1.6, color: '#6FA8C9', mode: 'rilievo' },
        frame: { style, inset: 4, width: 0.8, color: '#C78F56', mode: 'rilievo' },
      });
      const parts = edgeParts(createDesign(card, []));
      const border = parts.find((p) => p.id === 'bordo');
      assert.ok(border, `${shape}/${style}: bordo presente`);
      const polys = flattenPath(border!.d, IDENTITY, 100);
      assert.equal(polys.length, 2, 'anello: contorno esterno + foro');
      const [outer, hole] = polys.map((p) => {
        let a = 0;
        for (let i = 0; i < p.length; i++) a += p[i]![0] * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * p[i]![1];
        return a / 2;
      }) as [number, number];
      assert.ok(outer * hole < 0, 'versi opposti');
      assert.ok(Math.abs(outer) > Math.abs(hole), 'il foro è più piccolo del contorno');
      const frame = parts.find((p) => p.id === 'cornice');
      assert.ok(frame && frame.d.length > 0, `${shape}/${style}: cornice presente`);
      assert.ok(flattenPath(frame!.d, IDENTITY, 100).length >= 1);
    }
  });
}

test('bordo su cerchio: area dell’anello ≈ π(40² − 38,4²)', () => {
  const card = cardDefaults({
    width: 80, height: 80, shape: 'cerchio',
    border: { enabled: true, width: 1.6, color: '#000000', mode: 'rilievo' },
  });
  const border = edgeParts(createDesign(card, [])).find((p) => p.id === 'bordo')!;
  const expected = Math.PI * (40 * 40 - 38.4 * 38.4);
  const got = flattenPath(border.d, IDENTITY, 80).reduce((s, poly) => {
    let a = 0;
    for (let i = 0; i < poly.length; i++) a += poly[i]![0] * poly[(i + 1) % poly.length]![1] - poly[(i + 1) % poly.length]![0] * poly[i]![1];
    return s + a / 2;
  }, 0);
  assert.ok(Math.abs(Math.abs(got) - expected) / expected < 0.02, `${got} vs ${expected}`);
});

test('riduzione troppo grande: la cornice viene omessa invece di produrre una forma non valida', () => {
  const card = cardDefaults({
    width: 30, height: 30, shape: 'stella',
    border: { enabled: false, width: 1, color: '#000000', mode: 'rilievo' },
    frame: { style: 'semplice', inset: 40, width: 1, color: '#000000', mode: 'rilievo' },
  });
  const parts = edgeParts(createDesign(card, []));
  assert.equal(parts.find((p) => p.id === 'cornice'), undefined);
});

test('file di progetto: il campo shape viene conservato; senza shape resta assente', () => {
  const g = readGolden('nascita-benvenuto');
  const withShape = { name: g.name, category: g.category, template_id: g.template_id, design: { ...g.design, card: { ...g.design.card, shape: 'cuore' as const } } };
  assert.equal(parseProject(serializeProject(withShape)).design.card.shape, 'cuore');
  assert.equal(parseProject(serializeProject({ ...withShape, design: g.design })).design.card.shape, undefined);
});

for (const shape of NEW_SHAPES) {
  test(`riduzione su "${shape}": ogni distanza valida dà un poligono più piccolo e a distanza corretta`, () => {
    const outline = shapeOutline(design(shape).card);
    let previous = signedArea(outline);
    for (const d of [1, 2, 3]) {
      const inner = insetPolygon(outline, d);
      assert.ok(isSimplePolygon(inner), `d=${d}: semplice`);
      const a = signedArea(inner);
      assert.ok(a > 0 && a < previous, `d=${d}: area ${a} < ${previous}`);
      previous = a;
      const nearest = Math.min(...inner.map((p) => distanceToPolygon(p, outline)));
      assert.ok(nearest >= d * 0.95 - 0.02, `d=${d}: distanza minima ${nearest}`);
    }
  });
}

// ---- Fase 8: cuore e stella ridisegnati, forma ondulata eliminata ----------------------------

test('la forma ondulata non è più nel catalogo', () => {
  assert.equal((SHAPE_IDS as readonly string[]).includes('ondulata'), false);
});

test('stella: cinque punte regolari, simmetria per rotazione di 72° e punte uguali', () => {
  const o = shapeOutline({ shape: 'stella', width: 80, height: 80 * STAR_ASPECT, cornerRadius: 0 });
  assert.equal(o.length, 10);
  assert.ok(isSimplePolygon(o));
  const cx = o.reduce((s, p) => s + p[0], 0) / 10;
  const cy = o.reduce((s, p) => s + p[1], 0) / 10;
  void cy;
  const tips = o.filter((_, i) => i % 2 === 0);
  const inner = o.filter((_, i) => i % 2 === 1);
  // centro della stella: media delle cinque punte
  const ccx = tips.reduce((s, p) => s + p[0], 0) / 5;
  const ccy = tips.reduce((s, p) => s + p[1], 0) / 5;
  const radii = tips.map((p) => Math.hypot(p[0] - ccx, p[1] - ccy));
  const innerRadii = inner.map((p) => Math.hypot(p[0] - ccx, p[1] - ccy));
  for (const r of radii) assert.ok(Math.abs(r - radii[0]!) < 1e-6, 'punte alla stessa distanza dal centro');
  for (const r of innerRadii) assert.ok(Math.abs(r - innerRadii[0]!) < 1e-6, 'incavi alla stessa distanza');
  assert.ok(Math.abs(innerRadii[0]! / radii[0]! - 0.45) < 1e-6);
  assert.ok(Math.abs(cx - 40) < 1e-6, 'simmetrica rispetto all\'asse verticale');
  const bb = [Math.min(...o.map((p) => p[0])), Math.max(...o.map((p) => p[0])), Math.min(...o.map((p) => p[1])), Math.max(...o.map((p) => p[1]))];
  assert.ok(Math.abs(bb[1]! - bb[0]! - 80) < 1e-6 && Math.abs(bb[3]! - bb[2]! - 80 * STAR_ASPECT) < 1e-6);
});

test('cuore: contorno semplice, simmetrico, con rientranza in alto e punta in basso', () => {
  const w = 80;
  const h = w * HEART_ASPECT;
  const o = shapeOutline({ shape: 'cuore', width: w, height: h, cornerRadius: 0 });
  assert.ok(isSimplePolygon(o));
  assert.ok(Math.abs(signedArea(o)) > 0.5 * w * h * 0.7 && Math.abs(signedArea(o)) < w * h, 'riempie bene il riquadro senza uscirne');
  // simmetria: per ogni punto esiste il suo speculare (tolleranza 0,05 mm)
  for (let i = 0; i < o.length; i += 7) {
    const p = o[i]!;
    const best = Math.min(...o.map((q) => Math.hypot(q[0] - (w - p[0]), q[1] - p[1])));
    assert.ok(best < 0.05, `speculare di ${p}`);
  }
  const top = o.filter((p) => Math.abs(p[0] - w / 2) < 0.5).map((p) => p[1]);
  assert.ok(Math.min(...top) > 0.05 * h, 'rientranza sotto il bordo superiore');
  assert.ok(Math.abs(Math.max(...top) - h) < 1e-6, 'punta sul bordo inferiore');
});

test('scegliere cuore o stella riporta la scheda alla proporzione naturale e la mantiene', () => {
  let d = newDoc();
  d = setCard(d, { shape: 'stella' });
  assert.ok(Math.abs(d.design.card.height / d.design.card.width - STAR_ASPECT) < 1e-9);
  d = setCard(d, { width: 100 });
  assert.ok(Math.abs(d.design.card.height - 100 * STAR_ASPECT) < 1e-9);
  d = setCard(d, { height: 70 });
  assert.ok(Math.abs(d.design.card.width - 70 / STAR_ASPECT) < 1e-9);
  d = setCard(d, { shape: 'cuore' });
  assert.ok(Math.abs(d.design.card.height / d.design.card.width - HEART_ASPECT) < 1e-9);
  d = setCard(d, { shape: 'rettangolo', width: 60, height: 90 });
  assert.equal(d.design.card.height, 90);
});

test('un vecchio progetto con la forma ondulata si apre come rettangolo, con un avviso', () => {
  const d = newDoc();
  const text = docToFileText({ ...d, design: { ...d.design, card: { ...d.design.card, shape: 'ondulata' as never } } });
  const r = docFromFileText(text);
  assert.equal(r.doc.design.card.shape, 'rettangolo');
  assert.ok(r.warnings.some((w) => /Bordo ondulato/.test(w)));
});
