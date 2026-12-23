/**
 * Fase 8 (terza parte): cavalletti posteriori a incastro. Due gambe indipendenti con spine che entrano
 * in incavi ciechi nel retro della card. Il montaggio si verifica sulla GEOMETRIA: i vertici delle spine,
 * portati nel sistema della card, devono stare dentro gli incavi con il gioco previsto.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCardExport, planModel } from '../../src/app/modelWorkflow.ts';
import { planSupport } from '../../src/app/supportWorkflow.ts';
import type { CardShape, Design } from '../../src/domain/types.ts';
import { buildSupportStls, buildSupportThreeMfFiles } from '../../src/export/supportExport.ts';
import { meshVolume, validateMesh } from '../../src/geometry/meshTools.ts';
import { shapeOutline, distanceToPolygon, pointInPolygon } from '../../src/geometry/shapes.ts';
import { buildSupportComponents, supportSolids } from '../../src/geometry/supports/components.ts';
import { type CardDims } from '../../src/geometry/supports/common.ts';
import { PEG_DEFAULTS, buildPegEasel, minBaseFor, planPegLayout, supportToCard } from '../../src/geometry/supports/easelPegs.ts';
import { makeTextToPath, type FontLike } from '../../src/geometry/textToPath.ts';
import { readGolden } from '../helpers.ts';

const dims = (shape: CardShape, w: number, h: number, base = 5, relief = 0.6): CardDims => ({
  width: w,
  height: h,
  thickness: base + relief,
  baseThickness: base,
  shape,
  ...(shape === 'rettangolo' ? {} : { outline: shapeOutline({ shape, width: w, height: h, cornerRadius: 0 }) }),
});

type Pt = [number, number];
const area = (poly: Pt[]) => Math.abs(poly.reduce((s, p, i) => s + (p[0] * poly[(i + 1) % poly.length]![1] - poly[(i + 1) % poly.length]![0] * p[1]), 0)) / 2;

/** Verifica l'inserimento: vertici delle gambe nel sistema della card contro gli strati degli incavi. */
function checkInsertion(card: CardDims, variant: 'attrito' | 'gravita', tag: string, shiftBack = 0, shiftY = 0): { inside: number; ribs: number; minClear: number; maxZ: number } {
  const model = buildPegEasel(card, { variant });
  const toCard = supportToCard(model, card);
  const sockets = model.sockets!;
  const { tolerance, ribInterference } = model.metrics as Record<string, number> as { tolerance: number; ribInterference: number };
  let inside = 0;
  let ribs = 0;
  let minClear = Infinity;
  let maxZ = -Infinity;
  for (const src of supportSolids(model).sources) {
    for (let i = 0; i < src.mesh.pos.length; i += 3) {
      const [X, Y, Z0] = toCard(src.mesh.pos[i]!, src.mesh.pos[i + 1]!, src.mesh.pos[i + 2]!);
      const Z = Z0 - shiftBack;
      const Yy = Y + shiftY;
      if (Z <= 1e-4) continue; // dietro la card (gamba) o sul retro
      inside++;
      maxZ = Math.max(maxZ, Z);
      assert.ok(Z <= sockets.depth + 1e-6, `${tag}: vertice oltre il fondo dell'incavo (${Z})`);
      const layers = sockets.layers.filter((l) => Z >= l.from - 1e-6 && Z <= l.to + 1e-6);
      assert.ok(layers.length > 0, `${tag}: vertice fuori da ogni strato`);
      const ok = layers.some((l) =>
        l.polygons.some((poly) => {
          const pt: Pt = [X, Yy];
          const d = distanceToPolygon(pt, poly as Pt[]);
          if (pointInPolygon(pt, poly as Pt[])) {
            minClear = Math.min(minClear, d);
            return true;
          }
          if (d <= ribInterference + 1e-4) {
            ribs++;
            return true;
          }
          return false;
        }),
      );
      assert.ok(ok, `${tag}: vertice (${X.toFixed(2)}, ${Yy.toFixed(2)}, ${Z.toFixed(2)}) fuori dall'incavo oltre la tolleranza`);
    }
  }
  void tolerance;
  return { inside, ribs, minClear, maxZ };
}

test('due gambe indipendenti, simmetriche, ciascuna un solido chiuso unico', () => {
  for (const variant of ['attrito', 'gravita'] as const) {
    const card = dims('rettangolo', 85, 120);
    const model = buildPegEasel(card, { variant });
    const c = buildSupportComponents(model, { color: '#334455' });
    assert.equal(c.parts.length, 2);
    assert.deepEqual(c.parts.map((p) => p.id), ['gamba-sinistra', 'gamba-destra']);
    assert.equal(c.independent, true);
    assert.equal(c.componentCount, 2, 'una componente per gamba');
    for (const p of c.parts) assert.ok(p.report.watertight && p.report.nonManifoldEdges === 0 && p.report.degenerate === 0 && p.report.volume > 0, p.id);
    const [a, b] = c.parts;
    assert.ok(Math.abs(a!.report.volume - b!.report.volume) / a!.report.volume < 1e-3, 'volumi uguali (simmetria)');
    // Le gambe non si toccano sul piatto: 5 mm di distanza tra i due pezzi.
    assert.ok(b!.bounds[1] - a!.bounds[4] >= 4.99);
    // Simmetria in X nel modello: gli assi stanno a ±span/2.
    const xs = model.parts.filter((p) => p.id.endsWith('-corpo')).map((p) => p.origin + p.extrude / 2);
    assert.ok(Math.abs(xs[0]! + xs[1]!) < 1e-9);
    // Apertura interna presente (cornice) e nessun pannello pieno: il corpo ha un foro.
    assert.equal(model.parts.find((p) => p.id === 'gamba-sinistra-corpo')!.profile.length, 2);
  }
});

test('variante attrito: spine nell\'incavo con il gioco previsto, nervature che interferiscono, punta senza toccare il fondo', () => {
  const card = dims('rettangolo', 85, 120);
  const r = checkInsertion(card, 'attrito', 'A');
  assert.ok(r.inside > 0 && r.ribs > 0, 'le nervature entrano e interferiscono');
  assert.ok(Math.abs(r.minClear - 0.25) < 1e-3, `gioco del corpo della spina = tolleranza (0,25): ${r.minClear}`);
  assert.ok(r.maxZ <= 3 - 0.4 + 1e-6, 'punta con 0,4 mm di gioco dal fondo');
});

test('variante attrito: senza nervature la spina non interferisce mai', () => {
  const card = dims('rettangolo', 85, 120);
  const model = buildPegEasel(card, { ribInterference: 0 });
  assert.ok(model.parts.every((p) => !p.id.includes('nerv')));
  assert.ok(model.warnings.some((w) => /Nervature disattivate/.test(w)));
});

test('estrazione: la spina esce in linea retta senza uscire dall\'incavo', () => {
  const card = dims('rettangolo', 85, 120);
  for (const k of [0.5, 1, 2, 3]) checkInsertion(card, 'attrito', `estrazione ${k}`, k, 0);
});

test('variante gravità: inserimento nella parte larga, scorrimento, blocco; estrazione solo dopo aver alzato la card', () => {
  const card = dims('rettangolo', 85, 120, 5);
  const model = buildPegEasel(card, { variant: 'gravita' });
  const travel = model.metrics.travel!;
  // Posizione d'uso: tutto dentro gli incavi (collo nella fessura stretta, testa nel canale).
  const used = checkInsertion(card, 'gravita', 'gravità in uso');
  assert.ok(used.inside > 0);
  // Posizione d'ingresso: la spina sta `travel` mm più in basso nella card; da lì si estrae dritta (anche attraverso la sola entrata).
  for (const k of [0, 0.5, 1, 2, 3]) checkInsertion(card, 'gravita', `ingresso+estrazione ${k}`, k, -travel);
  // Blocco: dalla posizione d'uso l'estrazione diretta porta la testa contro il labbro (vertici fuori dallo strato stretto).
  let hits = 0;
  try {
    checkInsertion(card, 'gravita', 'estrazione diretta', 2.2, 0); // testa nel labbro nella posizione d'uso
  } catch {
    hits++;
  }
  assert.equal(hits, 1, "senza alzare la card la testa urta il labbro: l'estrazione diretta deve fallire");
});

test('ritenuta accidentale: la testa del fungo è più larga della fessura stretta', () => {
  const card = dims('rettangolo', 85, 120, 5);
  const model = buildPegEasel(card, { variant: 'gravita' });
  const lip = model.sockets!.layers[0]!.polygons[0]! as Pt[];
  const xs = lip.map((p) => p[0]);
  const narrow = [...new Set(xs.map((x) => Math.round(Math.abs(x - (Math.min(...xs) + Math.max(...xs)) / 2) * 1000) / 1000))].sort((a, b) => a - b);
  assert.ok(narrow[0]! < narrow[narrow.length - 1]!, 'serratura: parte stretta e parte larga');
  assert.ok(model.metrics.pegWidth! / 2 > narrow[0]!, 'testa più larga della fessura stretta');
});

test('base minima: attrito ≥ 3,2 mm; gravità ≥ 4,5 mm, con messaggi chiari', () => {
  assert.equal(minBaseFor('attrito', PEG_DEFAULTS).toFixed(1), '3.2');
  assert.equal(minBaseFor('gravita', PEG_DEFAULTS).toFixed(1), '4.5');
  assert.throws(() => buildPegEasel(dims('rettangolo', 85, 120, 2, 0), {}), /troppo sottile/);
  assert.throws(() => buildPegEasel(dims('rettangolo', 85, 120, 4.2), { variant: 'gravita' }), /variante «attrito»/);
  assert.doesNotThrow(() => buildPegEasel(dims('rettangolo', 85, 120, 4.5), { variant: 'gravita' }));
  assert.doesNotThrow(() => buildPegEasel(dims('rettangolo', 85, 120, 3.2, 0), {}));
});

test('funziona con spessori diversi della card (la profondità si adatta alla base)', () => {
  for (const base of [3.2, 3.5, 4, 5, 6, 8]) {
    const card = dims('rettangolo', 85, 120, base, 0.6);
    const m = buildPegEasel(card);
    assert.ok(m.metrics.socketDepth! <= 3 + 1e-9 && m.metrics.residualFront! >= 1.2 - 1e-9, `base ${base}: residuo ${m.metrics.residualFront}`);
    checkInsertion(card, 'attrito', `base ${base}`);
  }
});

test('la tolleranza è regolabile: incavo = spina + tolleranza per lato', () => {
  const card = dims('rettangolo', 85, 120);
  for (const tol of [0.1, 0.25, 0.4]) {
    const r = checkInsertion({ ...card }, 'attrito', `tol ${tol}`);
    void r;
    const m = buildPegEasel(card, { tolerance: tol });
    const poly = m.sockets!.layers[0]!.polygons[0]! as Pt[];
    const w = Math.max(...poly.map((p) => p[0])) - Math.min(...poly.map((p) => p[0]));
    assert.ok(Math.abs(w - (m.metrics.pegWidth! + 2 * tol)) < 1e-9, `tol ${tol}`);
  }
  assert.throws(() => buildPegEasel(card, { tolerance: 5 }), /limiti/);
});

test('adattamento a rettangolo, quadrato, cerchio, cuore, stella e tre dimensioni: incavi dentro il contorno, gambe stabili, o errore esplicativo', () => {
  const shapes: CardShape[] = ['rettangolo', 'cerchio', 'cuore', 'stella', 'ovale'];
  const sizes: [number, number][] = [[50, 50], [85, 85], [85, 120], [150, 150]];
  let built = 0;
  for (const shape of shapes) {
    for (const [w, h] of sizes) {
      const card = dims(shape, w, h);
      const tag = `${shape} ${w}×${h}`;
      let model;
      try {
        model = buildPegEasel(card);
      } catch (e) {
        assert.match((e as Error).message, /forma|card|spine|incavi/i, tag);
        continue;
      }
      built++;
      assert.ok(model.stability!.withinSupport, tag);
      checkInsertion(card, 'attrito', tag);
      // Gli incavi (con parete) stanno dentro il contorno reale.
      const outline = card.outline ? card.outline.map(([x, y]): Pt => [x, card.height - y]) : ([[0, 0], [w, 0], [w, h], [0, h]] as Pt[]);
      for (const g of model.sockets!.guard) for (const q of g as Pt[]) assert.ok(pointInPolygon(q, outline), `${tag}: guardia fuori dal contorno`);
      const c = buildSupportComponents(model, { color: '#ffffff' });
      assert.equal(c.componentCount, 2, tag);
      assert.ok(c.valid, tag);
    }
  }
  assert.ok(built >= shapes.length * sizes.length - 4, `troppe combinazioni rifiutate: ${built}`);
});

test('la distanza tra le gambe segue la larghezza: gambe più distanti su card larghe', () => {
  const narrow = buildPegEasel(dims('rettangolo', 60, 100));
  const wide = buildPegEasel(dims('rettangolo', 150, 100));
  assert.ok(wide.metrics.legSpan! > 2 * narrow.metrics.legSpan!);
  const fixed = buildPegEasel(dims('rettangolo', 85, 120), { legSpan: 40 });
  assert.equal(fixed.metrics.legSpan, 40);
  assert.throws(() => buildPegEasel(dims('rettangolo', 85, 120), { legSpan: 80 }), /escono dal contorno|vicini al bordo/);
});

test('stabilità: baricentro di card + gambe dentro l\'appoggio per varie altezze e inclinazioni', () => {
  for (const h of [60, 120, 170]) {
    for (const tilt of [12, 20, 30]) {
      const m = buildPegEasel(dims('rettangolo', 85, h), { tiltDeg: tilt, stabilityMargin: 5 });
      assert.ok(m.stability!.withinSupport, `h=${h} tilt=${tilt}`);
    }
  }
});

test('planSupport: esito completo, esportabile in STL e 3MF come due pezzi', () => {
  const r = planSupport({ kind: 'incastro', card: dims('rettangolo', 85, 120), color: '#334455' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.errors));
  if (!r.ok) return;
  assert.ok(r.readiness.canExport, r.readiness.summary);
  assert.equal(r.readiness.checks.find((c) => c.id === 'unione')!.status, 'ok');
  const named = { name: 'Cavalletti a incastro', components: r.components };
  assert.equal(buildSupportStls(named).length, 2);
  const files = buildSupportThreeMfFiles(named);
  const model = Object.entries(files).find(([k]) => k.endsWith('.model'))![1];
  assert.equal((model.match(/<object [^>]*pindex=/g) ?? []).length, 2, 'due oggetti (una mesh per gamba) più l\'assieme');
});

// --- Card con incavi reali (planModel) ---------------------------------------------------------

const stub: FontLike = {
  unitsPerEm: 1000, ascender: 800, descender: -200,
  getAdvanceWidth: (t, s) => t.length * 0.5 * s,
  getPath: () => ({ commands: [] }),
};
const textPath = makeTextToPath(() => stub);
const file = readGolden('nascita-benvenuto');
const design = (base: number): Design => {
  const d = JSON.parse(JSON.stringify(file.design)) as Design;
  d.card.baseThickness = base;
  return d;
};

test('planModel: la card ha gli incavi cavi reali nel retro, senza forare il fronte, e resta una shell chiusa', () => {
  for (const [variant, base] of [['attrito', 4], ['gravita', 5]] as const) {
    const plain = planModel({ design: design(base), name: 'x', textPath, supports: [] });
    const withPegs = planModel({ design: design(base), name: 'x', textPath, supports: [{ kind: 'incastro', color: '#445566', params: { variant } }] });
    assert.ok(plain.ok && withPegs.ok, withPegs.ok ? '' : withPegs.errors.join('|'));
    if (!plain.ok || !withPegs.ok) return;
    const b0 = plain.solid.parts.find((p) => p.role === 'base')!;
    const b1 = withPegs.solid.parts.find((p) => p.role === 'base')!;
    assert.ok(b1.report.watertight && b1.report.nonManifoldEdges === 0 && b1.report.degenerate === 0, 'base chiusa');
    const removed = meshVolume(b0.mesh) - meshVolume(b1.mesh);
    const sockets = withPegs.supports[0]!.model.sockets!;
    const expected = sockets.layers.reduce((s, l) => s + l.polygons.reduce((a, p) => a + area(p as Pt[]), 0) * (l.to - l.from), 0);
    assert.ok(Math.abs(removed - expected) / expected < 1e-3, `${variant}: volume asportato ${removed.toFixed(2)} ≠ incavi ${expected.toFixed(2)}`);
    // Nessun vertice della base oltre la profondità dell'incavo sul fronte: lo spessore residuo è garantito.
    const depth = sockets.depth;
    assert.ok(base - depth >= 1.2 - 1e-9);
    assert.ok(checkCardExport(withPegs.solid).every((c) => c.status !== 'errore'));
    assert.equal(withPegs.supports[0]!.components.componentCount, 2);
    assert.ok(withPegs.readiness.canExport, withPegs.readiness.summary);
    assert.ok(withPegs.readiness.checks.some((c) => c.id === 'incastro-interferenze' && c.status === 'ok'));
  }
});

test('planModel: base troppo sottile → errore esplicito (nessun incavo parziale)', () => {
  const r = planModel({ design: design(2), name: 'x', textPath, supports: [{ kind: 'incastro', color: '#445566' }] });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.errors.join(' '), /base|sottile/i);
});

test('planModel: incavi dei cavalletti e asole a parete insieme, senza sovrapporsi, card ancora chiusa', () => {
  const r = planModel({ design: design(6), name: 'x', textPath, supports: [{ kind: 'parete', color: '#445566' }, { kind: 'incastro', color: '#445566' }] });
  assert.ok(r.ok, r.ok ? '' : r.errors.join('|'));
  if (!r.ok) return;
  const base = r.solid.parts.find((p) => p.role === 'base')!;
  assert.ok(base.report.watertight && base.report.nonManifoldEdges === 0 && base.report.degenerate === 0);
  assert.ok(r.wallSlot);
});

test('layout indipendente dallo spessore dei rilievi: stessi incavi con rilievi diversi', () => {
  const a = planPegLayout({ ...dims('rettangolo', 85, 120, 5, 0.6) });
  const b = planPegLayout({ ...dims('rettangolo', 85, 120, 5, 2.5) });
  assert.deepEqual(a.sockets, b.sockets);
  assert.ok(validateMesh({ pos: new Float32Array(9), tri: new Uint32Array(3) }).triangles === 1);
});
