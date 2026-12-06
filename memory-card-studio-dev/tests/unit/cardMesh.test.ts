import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { checkCardExport } from '../../src/app/modelWorkflow.ts';
import { ICONS } from '../../src/domain/icons.ts';
import type { Design } from '../../src/domain/types.ts';
import { buildCardSolid, translateSolid, type CardSolid } from '../../src/geometry/cardMesh.ts';
import { buildModel, type CardModel, type ModelPart } from '../../src/geometry/model.ts';
import { validateMesh } from '../../src/geometry/meshTools.ts';
import { shapeOutline } from '../../src/geometry/shapes.ts';
import { profileArea } from '../../src/geometry/supports/common.ts';
import { makeTextToPath, type FontLike } from '../../src/geometry/textToPath.ts';
import { goldenDir, readGolden } from '../helpers.ts';
import { threeMfObjects, unzip } from '../zipHelpers.ts';

const stub: FontLike = {
  unitsPerEm: 1000, ascender: 800, descender: -200,
  getAdvanceWidth: (t, s) => t.length * 0.5 * s,
  getPath: (text, x, y, size) => ({
    commands: [...text].flatMap((_, i) => {
      const x0 = x + i * 0.5 * size, s = 0.5 * size;
      return [{ type: 'M' as const, x: x0, y }, { type: 'L' as const, x: x0 + s, y }, { type: 'L' as const, x: x0 + s, y: y - s }, { type: 'L' as const, x: x0, y: y - s }, { type: 'Z' as const }];
    }),
  }),
};
const textPath = makeTextToPath(() => stub);
const near = (a: number, b: number, rel = 1e-6) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

function solidOf(design: Design, name = 'prova'): CardSolid {
  const r = buildCardSolid(buildModel(design, name, textPath));
  assert.ok(r.ok, r.ok ? '' : r.errors.join(' | '));
  return (r as Extract<typeof r, { ok: true }>).solid;
}
const goldenObjects = () =>
  threeMfObjects(unzip(fs.readFileSync(path.join(goldenDir, '..', 'export', 'Benvenuto_al_mondo.3mf')))['3D/3dmodel.model']!.toString());
const nascita = () => readGolden('nascita-benvenuto').design;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

/** Modello scritto a mano: card 60 × 60 con contorno rettangolare e gli elementi indicati. */
function manual(parts: Partial<ModelPart>[], extra: Partial<CardModel> = {}): CardModel {
  return {
    name: 'manuale', width: 60, height: 60, baseThickness: 2, engraveDepth: 0.6, baseColor: '#FFFFFF',
    baseOutline: 'M0,0 H60 V60 H0 Z', warnings: [],
    parts: parts.map((p, i) => ({ id: `p${i}`, name: `Elemento ${i + 1}`, color: '#112233', mode: 'rilievo', height: 1, d: 'M10,10 H20 V20 H10 Z', transform: [1, 0, 0, 1, 0, 0], fillRule: 'nonzero', ...p }) as ModelPart),
    ...extra,
  };
}
const build = (m: CardModel) => buildCardSolid(m);
const okSolid = (m: CardModel): CardSolid => {
  const r = build(m);
  assert.ok(r.ok, r.ok ? '' : r.errors.join(' | '));
  return (r as Extract<typeof r, { ok: true }>).solid;
};

// ---------------------------------------------------------------------------------------------
// Confronto con il 3MF di riferimento dell'app originale
// ---------------------------------------------------------------------------------------------

test('3MF d\'oro: stessa struttura (nomi, ordine, quote) e base identica (triangoli e volume)', () => {
  const golden = goldenObjects();
  const solid = solidOf(nascita(), 'Benvenuto');
  assert.deepEqual(solid.parts.map((p) => p.name), golden.map((g) => g.name));
  const base = golden[0]!;
  assert.equal(solid.parts[0]!.report.triangles, base.mesh.tri.length / 3, 'triangoli della base');
  near(solid.parts[0]!.report.volume, validateMesh(base.mesh).volume, 1e-6);
  solid.parts.forEach((p, i) => {
    const g = validateMesh(golden[i]!.mesh);
    near(p.report.bounds[2], g.bounds[2], 1e-6); // quota di partenza
    if (i > 0 && p.name.includes('Leonardo')) near(p.report.bounds[5], g.bounds[5], 1e-6); // rilievo 1,4
    if (i > 0 && !/Benvenuto|Leonardo|marzo|Contorno/.test(p.name)) near(p.report.bounds[5], g.bounds[5], 1e-6);
  });
});

test('3MF d\'oro: volumi delle icone entro il 3 % (l\'originale riduce i rilievi di circa 0,01 mm per lato)', () => {
  const golden = goldenObjects();
  const solid = solidOf(nascita(), 'Benvenuto');
  for (const name of ['Carrozzina', 'Stella a 4 punte', 'Scintilla', 'Contorno']) {
    solid.parts.forEach((p, i) => {
      if (!p.name.includes(name)) return;
      const g = validateMesh(golden[i]!.mesh).volume;
      const ratio = p.report.volume / g;
      assert.ok(ratio >= 0.999 && ratio <= 1.03, `${p.name}: rapporto ${ratio.toFixed(4)}`);
    });
  }
});

test('tutti i 16 modelli d\'oro diventano solidi validi con parti e quote coerenti', () => {
  const dir = goldenDir;
  const files = fs.readdirSync(dir).filter((f: string) => f.endsWith('.mcs.json'));
  assert.equal(files.length, 16);
  for (const f of files) {
    const file = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const model = buildModel(file.design, file.name, textPath);
    const r = build(model);
    assert.ok(r.ok, `${f}: ${r.ok ? '' : r.errors.join(' | ')}`);
    if (!r.ok) continue;
    const s = r.solid;
    assert.equal(s.parts[0]!.id, 'base');
    assert.equal(s.parts.length, 1 + model.parts.filter((p) => p.mode !== 'inciso').length, `${f}: una parte per elemento`);
    for (const p of s.parts) {
      assert.ok(p.report.watertight && p.report.nonManifoldEdges === 0 && p.report.degenerate === 0 && p.report.volume > 0, `${f}/${p.name}`);
      assert.ok(p.report.bounds[0] >= -0.01 && p.report.bounds[3] <= model.width + 0.01 + 1e-9 || p.role === 'rilievo', `${f}/${p.name} dentro la larghezza`);
    }
    near(s.thickness, model.baseThickness + Math.max(0, ...model.parts.filter((p) => p.mode === 'rilievo').map((p) => p.height)), 1e-5);
  }
});

// ---------------------------------------------------------------------------------------------
// Contorno, angoli, spessore
// ---------------------------------------------------------------------------------------------

test('angoli arrotondati: area della base = (w·h − (4 − π)·r²) × spessore', () => {
  for (const r of [0, 2, 6, 15]) {
    const d = clone(nascita());
    d.card.cornerRadius = r;
    d.card.border.enabled = false;
    d.elements = [];
    const s = solidOf(d);
    const expected = (85 * 120 - (4 - Math.PI) * r * r) * d.card.baseThickness;
    assert.ok(Math.abs(s.parts[0]!.report.volume - expected) / expected < 2e-3, `r=${r}: ${s.parts[0]!.report.volume} ≠ ${expected}`);
    if (r === 0) near(s.parts[0]!.report.volume, 85 * 120 * d.card.baseThickness, 1e-6);
  }
});

test('spessori configurabili: base, rilievo e quota massima', () => {
  const d = clone(nascita());
  d.card.baseThickness = 1.2;
  d.card.reliefHeight = 0.8;
  d.elements = d.elements.map((e) => ({ ...e, relief: null }));
  const s = solidOf(d);
  const [base, ...rest] = s.parts;
  near(base!.report.bounds[5], 1.2, 1e-6);
  for (const p of rest) {
    near(p.report.bounds[2], 1.2, 1e-6);
    near(p.report.bounds[5], 2.0, 1e-6);
  }
  near(s.thickness, 2.0, 1e-6);
});

test('forme non rettangolari: base con il contorno reale, area = area del contorno × spessore', () => {
  for (const shape of ['cerchio', 'ovale', 'cuore', 'stella', 'arco'] as const) {
    const d = clone(nascita());
    d.card.shape = shape;
    d.card.border.enabled = false;
    d.elements = [];
    const s = solidOf(d, shape);
    const outline = shapeOutline({ shape, width: d.card.width, height: d.card.height, cornerRadius: d.card.cornerRadius });
    const area = Math.abs(profileArea([outline.map(([x, y]) => [x, y] as [number, number])]));
    const v = s.parts[0]!.report.volume;
    assert.ok(Math.abs(v - area * d.card.baseThickness) / v < 0.01, `${shape}: ${v} vs ${area * d.card.baseThickness}`);
    assert.ok(v < 85 * 120 * d.card.baseThickness * 0.99 || shape === 'arco', `${shape}: non è un parallelepipedo`);
    assert.ok(s.parts[0]!.report.triangles > 12, `${shape}: più di un parallelepipedo`);
  }
});

test('forma non rettangolare con elementi e bordo: tutte le parti valide', () => {
  for (const shape of ['cerchio', 'cuore', 'stella'] as const) {
    const d = clone(nascita());
    d.card.shape = shape;
    const r = buildCardSolid(buildModel(d, shape, textPath));
    assert.ok(r.ok, r.ok ? '' : r.errors.join(' | '));
  }
});

// ---------------------------------------------------------------------------------------------
// Rilievi, incisioni, filo
// ---------------------------------------------------------------------------------------------

test('rilievo: prisma sopra la base, volume = area × altezza', () => {
  const s = okSolid(manual([{ height: 1.5 }]));
  assert.equal(s.parts.length, 2);
  const p = s.parts[1]!;
  assert.equal(p.role, 'rilievo');
  near(p.report.volume, 100 * 1.5, 1e-6);
  near(p.report.bounds[2], 2, 1e-6);
  near(p.report.bounds[5], 3.5, 1e-6);
  near(s.thickness, 3.5, 1e-6);
});

test('incisione: tasca nella base (una sola shell chiusa), nessuna parte aggiunta, spessore invariato', () => {
  const s = okSolid(manual([{ mode: 'inciso' }]));
  assert.equal(s.parts.length, 1);
  const base = s.parts[0]!;
  near(base.report.volume, 60 * 60 * 2 - 100 * 0.6, 1e-6);
  assert.ok(base.report.watertight && base.report.nonManifoldEdges === 0);
  near(s.thickness, 2, 1e-6);
  // la tasca ha il fondo a base − profondità
  const zs = new Set(Array.from({ length: base.mesh.pos.length / 3 }, (_, i) => base.mesh.pos[i * 3 + 2]!.toFixed(3)));
  assert.ok(zs.has('1.400') && zs.has('2.000') && zs.has('0.000'));
});

test('incisione con isola (lettera "O"): l\'isola resta alla quota piena', () => {
  const ring = 'M10,10 H30 V30 H10 Z M15,15 V25 H25 V15 Z';
  const s = okSolid(manual([{ mode: 'inciso', d: ring, fillRule: 'evenodd' }]));
  near(s.parts[0]!.report.volume, 60 * 60 * 2 - (400 - 100) * 0.6, 1e-6);
  assert.ok(s.parts[0]!.report.watertight && s.parts[0]!.report.nonManifoldEdges === 0);
});

test('più incisioni anche sovrapposte: la tasca è l\'unione (nessun volume contato due volte)', () => {
  const s = okSolid(manual([
    { mode: 'inciso', d: 'M10,10 H30 V30 H10 Z' },
    { mode: 'inciso', d: 'M20,20 H40 V40 H20 Z' },
  ]));
  near(s.parts[0]!.report.volume, 60 * 60 * 2 - (400 + 400 - 100) * 0.6, 1e-6);
  assert.ok(s.warnings.some((w) => w.includes('incisioni') && w.includes('sovrappongono')));
});

test('a filo: tasca riempita da un intarsio a filo con la faccia superiore della base', () => {
  const s = okSolid(manual([{ mode: 'filo', color: '#ABCDEF' }]));
  assert.equal(s.parts.length, 2);
  const inlay = s.parts[1]!;
  assert.equal(inlay.role, 'intarsio');
  assert.equal(inlay.color, '#ABCDEF');
  near(inlay.report.volume, 100 * 0.6, 1e-6);
  near(inlay.report.bounds[2], 1.4, 1e-6);
  near(inlay.report.bounds[5], 2, 1e-6);
  near(s.parts[0]!.report.volume + inlay.report.volume, 60 * 60 * 2, 1e-6); // niente buchi né sovrapposizioni
  near(s.thickness, 2, 1e-6);
});

test('profondità e altezza configurabili: engraveDepth e height degli elementi', () => {
  const s = okSolid(manual([{ mode: 'inciso' }, { height: 0.4, d: 'M40,40 H50 V50 H40 Z' }], { engraveDepth: 1.1 }));
  near(s.parts[0]!.report.volume, 7200 - 100 * 1.1, 1e-6);
  near(s.parts[1]!.report.bounds[5] - s.parts[1]!.report.bounds[2], 0.4, 1e-6);
});

test('elementi con trasformazione (scala, rotazione) mantengono posizione e proporzioni', () => {
  const s = okSolid(manual([{ d: 'M0,0 H10 V10 H0 Z', transform: [2, 0, 0, 3, 20, 5] }]));
  const b = s.parts[1]!.report.bounds;
  [20, 25, 2, 40, 55, 3].forEach((v, i) => near(b[i]!, v, 1e-6)); // y ribaltata (Y verso l'alto)
  near(s.parts[1]!.report.volume, 20 * 30 * 1, 1e-6);
  const rot = okSolid(manual([{ d: 'M-5,-5 H5 V5 H-5 Z', transform: [0, 1, -1, 0, 30, 30] }]));
  near(rot.parts[1]!.report.volume, 100, 1e-6);
});

test('icone e testi come geometria 3D: tutte le 74 icone in rilievo e il testo con il font di prova', () => {
  for (const icon of ICONS) {
    const s = okSolid(manual([{ name: icon.key, d: icon.d, transform: [0.2, 0, 0, 0.2, 4.4, 4.4] }]));
    const p = s.parts[1]!;
    assert.ok(p.report.watertight && p.report.nonManifoldEdges === 0 && p.report.volume > 0, icon.key);
    assert.ok(p.report.bounds[3] <= 60 && p.report.bounds[4] <= 60 && p.report.bounds[0] >= 0, `${icon.key} dentro la card`);
  }
  const d = clone(nascita());
  const s = solidOf(d);
  assert.ok(s.parts.some((p) => p.name.includes('Benvenuto al mondo') && p.report.watertight));
});

test('alcune icone incise e a filo: tasca + intarsio chiudono i volumi', () => {
  for (const icon of ICONS.filter((_, i) => i % 9 === 0)) {
    const mode = icon.key.length % 2 ? 'inciso' : 'filo';
    const s = okSolid(manual([{ name: icon.key, mode, d: icon.d, transform: [0.2, 0, 0, 0.2, 4.4, 4.4] }]));
    for (const p of s.parts) assert.ok(p.report.watertight && p.report.nonManifoldEdges === 0 && p.report.volume > 0, `${icon.key}/${p.name}`);
    if (mode === 'filo') near(s.parts[0]!.report.volume + s.parts[1]!.report.volume, 7200, 1e-6);
  }
});

// ---------------------------------------------------------------------------------------------
// Interferenze, avvisi, errori
// ---------------------------------------------------------------------------------------------

test('avvisi: rilievi sovrapposti, rilievo sopra incisione, rilievo che sporge, parte vuota', () => {
  const s = okSolid(manual([
    { name: 'A', d: 'M10,10 H30 V30 H10 Z' },
    { name: 'B', d: 'M20,20 H40 V40 H20 Z' },
    { name: 'C', mode: 'inciso', d: 'M5,40 H25 V55 H5 Z' },
    { name: 'D', d: 'M10,45 H20 V50 H10 Z' },
    { name: 'E', d: 'M58,10 H60.2 V12 H58 Z' },
    { name: 'F', d: '' },
  ]));
  const w = s.warnings.join('\n');
  assert.ok(/"A" e "B" si sovrappongono/.test(w));
  assert.ok(/"D" \(rilievo\) copre "C"/.test(w));
  assert.ok(/"E" sporge dal contorno/.test(w));
  assert.ok(/"F": nessuna geometria/.test(w));
  assert.equal(s.parts.length, 1 + 4, 'F ignorato e l\'incisione non aggiunge parti');
});

test('errori comprensibili: incisione fuori dal contorno, profondità troppo grande, numeri non validi', () => {
  const cases: [string, CardModel, RegExp][] = [
    ['fuori', manual([{ name: 'Fuori', mode: 'inciso', d: 'M50,50 H70 V70 H50 Z' }]), /"Fuori" \(inciso\) esce dal contorno/],
    ['a filo fuori', manual([{ name: 'FuoriFilo', mode: 'filo', d: 'M-5,10 H10 V20 H-5 Z' }]), /"FuoriFilo" \(filo\) esce dal contorno/],
    ['profondità', manual([], { engraveDepth: 2 }), /Profondità delle incisioni/],
    ['profondità negativa', manual([], { engraveDepth: -1 }), /Profondità delle incisioni/],
    ['spessore base', manual([], { baseThickness: 0 }), /Spessore della base/],
    ['spessore NaN', manual([], { baseThickness: NaN }), /Spessore della base/],
    ['larghezza', manual([], { width: -3 }), /Dimensioni della card/],
    ['altezza rilievo', manual([{ name: 'Piatto', height: 0 }]), /"Piatto": altezza del rilievo/],
    ['altezza NaN', manual([{ name: 'Nan', height: NaN }]), /"Nan": altezza del rilievo/],
    ['modalità', manual([{ name: 'Strana', mode: 'scolpito' as never }]), /modalità sconosciuta/],
    ['contorno vuoto', manual([], { baseOutline: '' }), /Contorno della card non valido/],
    ['contorno doppio', manual([], { baseOutline: 'M0,0 H10 V10 H0 Z M30,30 H40 V40 H30 Z' }), /Contorno della card non valido/],
  ];
  for (const [label, model, re] of cases) {
    const r = build(model);
    assert.equal(r.ok, false, label);
    if (!r.ok) assert.ok(r.errors.some((e) => re.test(e)), `${label}: ${r.errors.join(' | ')}`);
  }
  assert.doesNotThrow(() => build(manual([{ d: 'M0,0 L10,NaN L5,5 Z' }])), 'percorso con NaN: nessuna eccezione');
});

test('fondo sottile sotto le incisioni: avviso', () => {
  const s = okSolid(manual([{ mode: 'inciso' }], { baseThickness: 1, engraveDepth: 0.8 }));
  assert.ok(s.warnings.some((w) => w.includes('fondo sotto le incisioni')));
});

test('determinismo e traslazione: stessi byte, volumi invariati', () => {
  const a = solidOf(nascita());
  const b = solidOf(nascita());
  a.parts.forEach((p, i) => {
    assert.deepEqual(Array.from(p.mesh.pos), Array.from(b.parts[i]!.mesh.pos));
    assert.deepEqual(Array.from(p.mesh.tri), Array.from(b.parts[i]!.mesh.tri));
  });
  const moved = translateSolid(a, 10, 20, 0);
  near(validateMesh(moved.parts[0]!.mesh).bounds[0], 10, 1e-6);
  near(validateMesh(moved.parts[0]!.mesh).volume, a.parts[0]!.report.volume, 1e-6);
});

test('un rilievo che sporge oltre 0,5 mm² non è un avviso ma blocca l\'esportazione (resta visibile)', () => {
  const s = okSolid(manual([{ name: 'Grande', d: 'M50,50 H70 V70 H50 Z' }]));
  assert.ok(s.blocking && s.blocking.some((b) => /"Grande" sporge dal contorno/.test(b)));
  const checks = checkCardExport(s);
  assert.equal(checks.find((c) => c.id === 'card-bloccanti')?.status, 'errore');
});
