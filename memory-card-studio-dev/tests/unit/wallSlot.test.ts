import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planModel, type SupportChoice } from '../../src/app/modelWorkflow.ts';
import type { Design } from '../../src/domain/types.ts';
import { exportModelZip } from '../../src/export/modelExport.ts';
import { meshVolume, validateMesh } from '../../src/geometry/meshTools.ts';
import { signedArea } from '../../src/geometry/shapes.ts';
import { WALL_SLOT_DEFAULTS, type WallSlotParams, buildWallSlot, defaultSlotCentres, minBaseThickness, validateWallSlot } from '../../src/geometry/supports/wallSlot.ts';
import { SupportError } from '../../src/geometry/supports/common.ts';
import { makeTextToPath, type FontLike } from '../../src/geometry/textToPath.ts';
import { readGolden } from '../helpers.ts';
import { stlToMesh, unzip } from '../zipHelpers.ts';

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
const file = readGolden('nascita-benvenuto');
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const WALL: SupportChoice[] = [{ kind: 'parete', color: '#334455' }];
const thick = (base = 5): Design => {
  const d = clone(file.design);
  d.card.baseThickness = base;
  return d;
};
const run = (d: Design, s: readonly SupportChoice[] = WALL) => planModel({ design: d, name: 'Parete', textPath, supports: s });
const ok = (r: ReturnType<typeof run>) => {
  assert.ok(r.ok, r.ok ? '' : r.errors.join(' | '));
  return r as Extract<typeof r, { ok: true }>;
};
const near = (a: number, b: number, rel = 1e-4) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const baseOf = (r: Extract<ReturnType<typeof run>, { ok: true }>) => r.solid.parts[0]!;

test('valori iniziali e spessore minimo della base: ritenuta + testa + gioco + fondo', () => {
  near(minBaseThickness(), 0.8 + 2.2 + 0.3 + 1.2);
  assert.equal(WALL_SLOT_DEFAULTS.screwSpacing, 'auto');
});

test('base troppo sottile: errore con lo spessore necessario, nessuna card alterata', () => {
  const issues = validateWallSlot({ width: 85, height: 120, baseThickness: 2 });
  assert.ok(issues.some((i) => /almeno 4\.5 mm/.test(i)), issues.join(' | '));
  const r = run(file.design);
  assert.equal(r.ok, false);
  // senza il supporto la card è identica a prima
  assert.ok(ok(run(file.design, [])).solid.parts.length > 0);
});

test('nessun supporto posteriore: niente pezzi separati, spessore della card invariato', () => {
  const a = ok(run(thick()));
  const b = ok(run(thick(), []));
  assert.equal(a.supports.length, 0);
  near(a.solid.thickness, b.solid.thickness);
  assert.equal(a.solid.parts.length, b.solid.parts.length);
  assert.ok(a.wallSlot);
});

test('geometria: due asole a goccia simmetriche, dentro la card, con le misure dichiarate', () => {
  const p = buildWallSlot({ width: 85, height: 120, baseThickness: 5 });
  assert.equal(p.lip.length, 2);
  assert.equal(p.channel.length, 2);
  const xs = p.lip.map((poly) => (Math.min(...poly.map((q) => q[0])) + Math.max(...poly.map((q) => q[0]))) / 2);
  near((xs[0]! + xs[1]!) / 2, 42.5);
  near(xs[1]! - xs[0]!, p.metrics.spacing);
  for (const poly of [...p.lip, ...p.channel, ...p.guard]) {
    assert.ok(signedArea(poly) !== 0);
    for (const [x, y] of poly) assert.ok(x > 0 && x < 85 && y > 0 && y < 120, `punto (${x}, ${y}) fuori`);
  }
  near(p.metrics.headOpening, 7.6);
  near(p.metrics.slotWidth, 4.1);
  near(p.metrics.totalDepth, 0.8 + 2.5);
  // la fessura è più stretta della testa: la testa è trattenuta
  assert.ok(p.metrics.slotWidth < 7);
  // il canale è più largo dell'apertura (la testa scorre libera) e abbastanza profondo
  const w = (poly: [number, number][]) => Math.max(...poly.map((q) => q[0])) - Math.min(...poly.map((q) => q[0]));
  assert.ok(w(p.channel[0]!) > w(p.lip[0]!));
});

test('volume: la base perde esattamente il volume delle due asole', () => {
  const withSlot = ok(run(thick()));
  const without = ok(run(thick(), []));
  const slot = buildWallSlot({ width: 85, height: 120, baseThickness: 5 });
  const area = (polys: [number, number][][]) => polys.reduce((s, q) => s + Math.abs(signedArea(q)), 0);
  const expected = area(slot.lip) * slot.lipThickness + area(slot.channel) * slot.channelDepth;
  const diff = meshVolume(baseOf(without).mesh) - meshVolume(baseOf(withSlot).mesh);
  near(diff, expected, 2e-3);
});

test('base con asole: shell chiusa, manifold, senza triangoli degeneri, retro a z = 0, fronte intatto', () => {
  const r = ok(run(thick()));
  const rep = validateMesh(baseOf(r).mesh);
  assert.ok(rep.watertight && rep.nonManifoldEdges === 0 && rep.degenerate === 0 && rep.finite && rep.volume > 0);
  near(rep.bounds[2], 0);
  near(rep.bounds[5], 5);
  assert.equal(r.readiness.canExport, true, r.readiness.checks.filter((c) => c.status === 'errore').map((c) => c.detail).join(' | '));
  assert.ok(r.readiness.checks.some((c) => c.id === 'parete-asole'));
});

test('robustezza: tra asola e bordo restano almeno la parete minima; il fondo verso il fronte è ≥ 1,2 mm', () => {
  const p = buildWallSlot({ width: 85, height: 120, baseThickness: 5 });
  const left = Math.min(...p.guard.flatMap((g) => g.map((q) => q[0])));
  const right = Math.max(...p.guard.flatMap((g) => g.map((q) => q[0])));
  assert.ok(left >= 0 && right <= 85, 'guardia (canale + parete minima) dentro la card');
  near(5 - p.metrics.totalDepth, 5 - 3.3);
  assert.ok(5 - p.metrics.totalDepth >= 1.2);
});

test('card troppo stretta o forma che non contiene le asole: errore o esportazione bloccata, mai una card sbagliata', () => {
  const narrow = { width: 20, height: 120, baseThickness: 5 };
  assert.ok(validateWallSlot(narrow).some((i) => /troppo vicina al bordo|escono dalla scheda|troppo piccola/.test(i)));
  const d = thick();
  d.card.shape = 'cerchio';
  d.card.width = 24;
  d.card.height = 24;
  const r = run(d);
  if (r.ok) {
    assert.equal(r.readiness.canExport, false, 'asole fuori dal cerchio: export bloccato');
    assert.ok(r.readiness.checks.some((c) => c.id === 'card-bloccanti' && /fissaggio a parete/.test(c.detail)));
  } else {
    assert.match(r.errors.join(' '), /Supporto parete/);
  }
});

test('parametri: personalizzati applicati, sconosciuti o fuori limite rifiutati con messaggio', () => {
  const a = ok(run(thick(6), [{ kind: 'parete', color: '#334455', params: { screwHeadDiameter: 9, slotLength: 12 } }]));
  near(a.wallSlot!.headOpening, 9.6 + 0);
  near(a.wallSlot!.slotLength, 12);
  for (const params of [{ inventato: 1 }, { slotLength: 'lunga' }, { screwHeadDiameter: 1 }] as Record<string, number | string>[]) {
    const r = run(thick(), [{ kind: 'parete', color: '#334455', params }]);
    assert.equal(r.ok, false, JSON.stringify(params));
    if (!r.ok) assert.ok(r.errors.every((e) => e.startsWith('Supporto parete:')));
  }
});

test('esportazione: STL e 3MF della base con le asole rileggono lo stesso volume', async () => {
  const r = ok(run(thick()));
  const project = { name: 'Parete', category: file.category, template_id: file.template_id, design: thick() };
  const out = await exportModelZip({ solid: r.solid, supports: [], project, date: '2026-12-09' });
  const z = unzip(out.zip);
  const stlName = out.files.find((f) => f.startsWith('card/stl/') && /base/i.test(f))!;
  assert.ok(stlName, out.files.join(','));
  const back = stlToMesh(z[stlName]!);
  const rep = validateMesh(back);
  assert.ok(rep.watertight && rep.nonManifoldEdges === 0);
  near(rep.volume, meshVolume(baseOf(r).mesh), 1e-4);
  assert.ok(out.files.includes('card/card.3mf'), out.files.join(','));
});

test('la forma cuore e quella stella: asole dentro il contorno o blocco esplicito', () => {
  for (const shape of ['cuore', 'stella'] as const) {
    const d = thick();
    d.card.shape = shape;
    d.card.height = 100;
    d.card.width = 100 / (shape === 'cuore' ? 1.05 : 1.0);
    const r = run(d);
    if (r.ok) {
      const blocked = r.readiness.checks.some((c) => c.id === 'card-bloccanti' && c.status === 'errore');
      const rep = validateMesh(baseOf(r).mesh);
      assert.ok(rep.watertight && rep.volume > 0, shape);
      if (!blocked) assert.equal(r.readiness.canExport, true, shape);
    } else assert.ok(r.errors.length > 0);
  }
});

test('asole regolabili: ogni asola ha X/Y propri; interasse = differenza delle X; i poligoni seguono la posizione', () => {
  const card = { width: 85, height: 120, baseThickness: 5 };
  const base = buildWallSlot(card);
  const moved = buildWallSlot(card, { slot1X: 20, slot2X: 70, slot1Y: 60, slot2Y: 80 });
  near(moved.metrics.spacing, 50);
  assert.deepEqual(moved.metrics.centres, [{ x: 20, y: 60 }, { x: 70, y: 80 }]);
  assert.notDeepEqual(moved.lip, base.lip);
  const xs = moved.channel.map((poly) => (Math.min(...poly.map((q) => q[0])) + Math.max(...poly.map((q) => q[0]))) / 2);
  near(xs[0]!, 20, 1e-6);
  near(xs[1]!, 70, 1e-6);
  // Predefinito invariato: simmetrico e a metà larghezza.
  near(base.metrics.spacing, 42.5);
  assert.deepEqual(defaultSlotCentres(card).x, [card.width / 2 - 21.25, card.width / 2 + 21.25]);
});

test('asole regolabili: posizioni pericolose rifiutate con messaggio (bordi, sovrapposizione, fuori scheda)', () => {
  const card = { width: 85, height: 120, baseThickness: 5 };
  const msgs = (o: Partial<WallSlotParams>) => validateWallSlot(card, { ...WALL_SLOT_DEFAULTS, ...o }).join(' | ');
  assert.match(msgs({ slot1X: 2 }), /Asola 1: troppo vicina al bordo sinistro/);
  assert.match(msgs({ slot2X: 84 }), /Asola 2: troppo vicina al bordo destro/);
  assert.match(msgs({ slot1Y: 3 }), /bordo inferiore/);
  assert.match(msgs({ slot2Y: 118 }), /esce dal bordo superiore/);
  assert.match(msgs({ slot1X: 40, slot2X: 46 }), /troppo vicine/);
  assert.equal(msgs({ slot1X: 20, slot2X: 65 }), '');
  assert.throws(() => buildWallSlot(card, { slot1X: 1 }), (e: unknown) => e instanceof SupportError);
});

test('asole regolabili: dopo il cambio di formato le posizioni automatiche si riadattano', () => {
  const small = buildWallSlot({ width: 60, height: 80, baseThickness: 5 });
  const big = buildWallSlot({ width: 120, height: 160, baseThickness: 5 });
  assert.ok(big.metrics.spacing > small.metrics.spacing);
  assert.ok(big.metrics.firstScrewHeight > small.metrics.firstScrewHeight);
});
