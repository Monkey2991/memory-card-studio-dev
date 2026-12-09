import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type SupportChoice, checkCardExport, planModel } from '../../src/app/modelWorkflow.ts';
import type { Design } from '../../src/domain/types.ts';
import { buildCardStls, buildCardThreeMfFiles, exportModelZip } from '../../src/export/modelExport.ts';
import { parseProject, serializeProject } from '../../src/export/projectFile.ts';
import { crc32 } from '../../src/export/zip.ts';
import { meshVolume, validateMesh } from '../../src/geometry/meshTools.ts';
import { makeTextToPath, type FontLike } from '../../src/geometry/textToPath.ts';
import { readGolden } from '../helpers.ts';
import { stlToMesh, threeMfObjects, unzip } from '../zipHelpers.ts';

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
const COLOR = '#2255aa';
const all: SupportChoice[] = [
  { kind: 'tavolo', color: COLOR },
  { kind: 'parete', color: COLOR },
  { kind: 'cavalletto', color: COLOR },
];
const near = (a: number, b: number, rel = 1e-5) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

function plan(design: Design = file.design, supports: readonly SupportChoice[] = all) {
  const r = planModel({ design, name: 'Benvenuto', textPath, supports });
  assert.ok(r.ok, r.ok ? '' : r.errors.join(' | '));
  return r as Extract<typeof r, { ok: true }>;
}

const thick = (): Design => {
  const d = clone(file.design);
  d.card.baseThickness = 5; // l'asola da parete scavata nel retro richiede una base spessa
  return d;
};

test('planModel: card reale + i tre supporti (parete scavata nella card), montati e verificati', () => {
  const r = plan(thick());
  assert.equal(r.supports.length, 2, 'tavolo e cavalletto sono pezzi separati; la parete è nella card');
  assert.ok(r.wallSlot, 'asola da parete presente');
  assert.ok(r.readiness.checks.some((c) => c.id === 'parete-asole' && c.status === 'ok'));
  assert.equal(r.readiness.canExport, true, r.readiness.checks.filter((c) => c.status === 'errore').map((c) => c.detail).join(' | '));
  for (const s of r.supports) assert.equal(s.fit.fits, true);
  near(r.cardDims.thickness, r.solid.thickness);
  assert.equal(r.cardDims.width, 85);
  assert.equal(r.cardDims.height, 120);
  assert.ok(r.readiness.checks.some((c) => c.id === 'tavolo-interferenze'));
  assert.ok(r.readiness.checks.some((c) => c.id === 'card-chiusa' && c.status === 'ok'));
  assert.ok(!/pronto per la stampa/i.test(r.readiness.summary.replace('Non è una garanzia', '')));
  assert.ok(r.readiness.summary.includes('slicer'));
});

test('planModel: senza supporti vale solo la card; parametri dei supporti applicati', () => {
  const only = plan(file.design, []);
  assert.equal(only.supports.length, 0);
  assert.equal(only.readiness.canExport, true);
  const a = plan(file.design, [{ kind: 'tavolo', color: COLOR, params: { tiltDeg: 10 } }]);
  const b = plan(file.design, [{ kind: 'tavolo', color: COLOR, params: { tiltDeg: 30 } }]);
  assert.notDeepEqual(a.supports[0]!.components.size, b.supports[0]!.components.size);
});

test('planModel: spessore del supporto = spessore reale del solido (base + rilievo più alto)', () => {
  const d = clone(file.design);
  d.card.baseThickness = 1.5;
  d.card.reliefHeight = 0.7;
  d.elements = d.elements.map((e) => ({ ...e, relief: null }));
  const r = plan(d, [{ kind: 'tavolo', color: COLOR }]);
  near(r.solid.thickness, 2.2);
  const env = r.supports[0]!.model.cardEnvelope!.profile[0]!;
  assert.ok(env.length === 4);
});

test('planModel: parete con base troppo sottile → errore comprensibile con lo spessore necessario', () => {
  const r = planModel({ design: file.design, name: 'x', textPath, supports: [{ kind: 'parete', color: COLOR }] });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.errors.join(' '), /troppo sottile.*almeno 4\.5 mm/);
});

test('planModel: errori comprensibili e mai eccezioni', () => {
  const noColor = planModel({ design: file.design, name: 'x', textPath, supports: [{ kind: 'tavolo', color: 'rosso' }] });
  assert.equal(noColor.ok, false);
  if (!noColor.ok) assert.match(noColor.errors.join(' '), /Supporto tavolo: .*Colore/);
  const badParam = planModel({ design: file.design, name: 'x', textPath, supports: [{ kind: 'parete', color: COLOR, params: { lip: 'molto' } }] });
  assert.equal(badParam.ok, false);
  const engrave = clone(file.design);
  engrave.elements = engrave.elements.map((e) => ({ ...e, mode: 'inciso' as const, x: 500 }));
  const out = planModel({ design: engrave, name: 'x', textPath });
  assert.equal(out.ok, false);
  if (!out.ok) assert.ok(out.errors.some((e) => e.includes('esce dal contorno')), out.errors.join(' | '));
  const broken = planModel({ design: { version: 1 } as never, name: 'x', textPath });
  assert.equal(broken.ok, false);
  if (!broken.ok) assert.match(broken.errors[0]!, /Progetto non convertibile/);
});

test('planModel: elemento che esce dal contorno → esportazione bloccata ma card visibile; card troppo grande per il piatto → verifica fallita', () => {
  const d = clone(file.design);
  d.elements = d.elements.map((e, i) => (i === 0 ? { ...e, x: 80 } : e));
  const r = plan(d, []);
  assert.equal(r.readiness.canExport, false);
  assert.ok(r.readiness.checks.some((c) => c.id === 'card-bloccanti' && c.status === 'errore' && c.detail.includes('sporge dal contorno')));
  assert.ok(r.solid.parts.length > 1, 'la card resta costruita e visibile');
  const big = clone(file.design);
  big.card.width = 300;
  const out = planModel({ design: big, name: 'x', textPath });
  if (out.ok) {
    assert.equal(out.readiness.canExport, false);
    assert.equal(out.readiness.checks.find((c) => c.id === 'card-piatto')?.status, 'errore');
  } else assert.ok(out.errors.length > 0);
});

test('checkCardExport: ogni difetto della card blocca', () => {
  const { solid } = plan(file.design, []);
  const fail = (patch: Partial<typeof solid>, id: string) => {
    const c = checkCardExport({ ...solid, ...patch });
    assert.equal(c.find((k) => k.id === id)?.status, 'errore', id);
  };
  const tamper = (f: (r: (typeof solid.parts)[number]['report']) => Partial<(typeof solid.parts)[number]['report']>) =>
    solid.parts.map((p, i) => (i === 1 ? { ...p, report: { ...p.report, ...f(p.report) } } : p));
  fail({ parts: [] }, 'card-parti');
  fail({ parts: tamper(() => ({ watertight: false })) }, 'card-chiusa');
  fail({ parts: tamper(() => ({ nonManifoldEdges: 2 })) }, 'card-chiusa');
  fail({ parts: tamper(() => ({ degenerate: 1 })) }, 'card-degeneri');
  fail({ parts: tamper(() => ({ volume: -1 })) }, 'card-orientamento');
  fail({ parts: tamper(() => ({ finite: false })) }, 'card-finito');
  fail({ width: 300 }, 'card-piatto');
});

// ---------------------------------------------------------------------------------------------
// Esportazione
// ---------------------------------------------------------------------------------------------

test('3MF della card: oggetti, volumi, quote, colori e unità riletti dal file', () => {
  const { solid } = plan(file.design, []);
  const files = buildCardThreeMfFiles(solid, '2026-12-04');
  const model = files['3D/3dmodel.model']!;
  assert.ok(model.includes('unit="millimeter"'));
  const objects = threeMfObjects(model);
  assert.equal(objects.length, solid.parts.length);
  objects.forEach((o, i) => {
    assert.equal(o.name, solid.parts[i]!.name);
    near(meshVolume(o.mesh), solid.parts[i]!.report.volume, 1e-5);
    const r = validateMesh(o.mesh);
    assert.ok(r.watertight && r.nonManifoldEdges === 0 && r.degenerate === 0);
    near(r.bounds[2], solid.parts[i]!.report.bounds[2], 1e-6);
    near(r.bounds[5], solid.parts[i]!.report.bounds[5], 1e-6);
  });
  assert.equal((model.match(/<component objectid=/g) ?? []).length, solid.parts.length);
  for (const c of new Set(solid.parts.map((p) => p.color.toUpperCase()))) assert.ok(model.includes(`displaycolor="${c}FF"`), c);
  const m = /<item objectid="\d+" transform="1 0 0 0 1 0 0 0 1 ([^ ]+) ([^ ]+) 0"\/>/.exec(model)!;
  near(Number(m[1]), 128 - 85 / 2, 1e-9);
  near(Number(m[2]), 128 - 120 / 2, 1e-9);
});

test('STL della card: un file per shell, riletto chiuso e con lo stesso volume', () => {
  const { solid } = plan(file.design, []);
  const stls = buildCardStls(solid);
  assert.equal(stls.length, solid.parts.length);
  stls.forEach((f, i) => {
    assert.match(f.name, /^\d\d_[A-Za-z0-9_-]+\.stl$/);
    const back = stlToMesh(f.data);
    near(meshVolume(back), solid.parts[i]!.report.volume, 1e-5);
    assert.equal(validateMesh(back).watertight, true);
    assert.equal(Buffer.from(f.data).readUInt32LE(80), solid.parts[i]!.report.triangles);
  });
  assert.equal(new Set(stls.map((f) => f.name)).size, stls.length);
});

test('ZIP del modello completo: struttura, integrità, CRC, piatto, progetto e LEGGIMI', async () => {
  const r = plan(thick());
  const supports = r.supports.map((s) => ({ name: s.kind, components: s.components }));
  const project = { name: 'Benvenuto', category: file.category, template_id: file.template_id, design: file.design };
  const out = await exportModelZip({ solid: r.solid, supports, project, date: '2026-12-04' });
  const z = unzip(out.zip);
  assert.deepEqual(Object.keys(z), out.files);
  for (const name of out.files) assert.match(name, /^[A-Za-z0-9_\-./]+$/);
  assert.equal(new Set(out.files.map((f) => f.toLowerCase())).size, out.files.length);
  assert.ok(out.files.includes('card/card.3mf') && out.files.includes('piatto.3mf') && out.files.includes('LEGGIMI.txt'));
  assert.equal(out.files.filter((f) => f.startsWith('card/stl/')).length, r.solid.parts.length);
  for (const s of supports) {
    assert.ok(out.files.includes(`${s.name}/${s.name}.3mf`));
    assert.equal(out.files.filter((f) => f.startsWith(`${s.name}/stl/`)).length, s.components.parts.length);
  }
  // 3MF annidati leggibili
  const card3mf = unzip(z['card/card.3mf']!);
  assert.equal(threeMfObjects(card3mf['3D/3dmodel.model']!.toString()).length, r.solid.parts.length);
  const plate = threeMfObjects(unzip(z['piatto.3mf']!)['3D/3dmodel.model']!.toString());
  assert.equal(plate.length, r.solid.parts.length + supports.reduce((s, x) => s + x.components.parts.length, 0));
  // Il piatto sta dentro 256 × 256 e le parti sono appoggiate (z ≥ 0)
  const tm = /<item objectid="\d+" transform="1 0 0 0 1 0 0 0 1 ([^ ]+) ([^ ]+) 0"\/>/.exec(unzip(z['piatto.3mf']!)['3D/3dmodel.model']!.toString())!;
  for (const o of plate) {
    const b = validateMesh(o.mesh).bounds;
    assert.ok(b[0] + Number(tm[1]) >= -1e-3 && b[3] + Number(tm[1]) <= 256 + 1e-3 && b[1] + Number(tm[2]) >= -1e-3 && b[4] + Number(tm[2]) <= 256 + 1e-3, o.name);
    assert.ok(b[2] >= -1e-6);
  }
  // progetto: formato invariato e riletto uguale
  const mcs = out.files.find((f) => f.endsWith('.mcs.json'))!;
  assert.equal(z[mcs]!.toString(), serializeProject(project));
  assert.deepEqual(parseProject(z[mcs]!.toString()).design, file.design);
  const readme = z['LEGGIMI.txt']!.toString();
  assert.ok(readme.includes('NON formano un unico solido unito') && readme.includes('stampabilità'));
  assert.ok(crc32(z['LEGGIMI.txt']!) >= 0);
});

test('ZIP: solo card (senza supporti) e determinismo', async () => {
  const { solid } = plan(file.design, []);
  const a = await exportModelZip({ solid, date: '2026-12-04' });
  const b = await exportModelZip({ solid, date: '2026-12-04' });
  assert.deepEqual(Buffer.from(a.zip), Buffer.from(b.zip));
  assert.ok(!a.files.includes('piatto.3mf'));
  assert.ok(a.files.includes('card/card.3mf'));
});

test('esportazione rifiutata: mesh alterate, colore, piatto e nessuna parte', async () => {
  const { solid } = plan(file.design, []);
  const bad = (patch: (p: (typeof solid.parts)[number]) => (typeof solid.parts)[number], i = 1) => ({ ...solid, parts: solid.parts.map((p, k) => (k === i ? patch(p) : p)) });
  const variants = [
    bad((p) => ({ ...p, mesh: { pos: p.mesh.pos, tri: p.mesh.tri.slice(3) } })),
    bad((p) => { const pos = p.mesh.pos.slice(); pos[2] = NaN; return { ...p, mesh: { pos, tri: p.mesh.tri } }; }),
    bad((p) => { const tri = p.mesh.tri.slice(); for (let i = 0; i < tri.length; i += 3) [tri[i + 1], tri[i + 2]] = [tri[i + 2]!, tri[i + 1]!]; return { ...p, mesh: { pos: p.mesh.pos, tri } }; }),
    bad((p) => ({ ...p, color: 'blu' })),
    { ...solid, width: 300 },
    { ...solid, parts: [] },
  ];
  for (const v of variants) {
    assert.throws(() => buildCardThreeMfFiles(v), /rifiutata|nessuna parte/);
    assert.throws(() => buildCardStls(v), /rifiutata|nessuna parte/);
    await assert.rejects(() => exportModelZip({ solid: v }), /rifiutata|nessuna parte/);
  }
});

test('ZIP: supporto non valido blocca tutto; card e supporti che non entrano → niente piatto, con avviso', async () => {
  const r = plan(thick());
  const sup = r.supports[0]!;
  const supports = [{ name: 'tavolo', components: sup.components }];
  const badSupport = { name: 'rotto', components: { ...sup.components, parts: sup.components.parts.map((p) => ({ ...p, mesh: { pos: p.mesh.pos, tri: p.mesh.tri.slice(3) } })) } };
  await assert.rejects(() => exportModelZip({ solid: r.solid, supports: [badSupport] }), /rifiutata/);
  const wide = { name: 'largo', components: { ...sup.components, size: [250, 250, 10] as [number, number, number] } };
  const out = await exportModelZip({ solid: r.solid, supports: [...supports, wide] });
  assert.ok(!out.files.includes('piatto.3mf'));
  assert.ok(out.warnings.some((w) => w.includes('piatto.3mf non creato')));
});

test('compatibilità: i flussi della Fase 4 (planSupport, exportSupportZip) restano invariati', async () => {
  const { planSupport } = await import('../../src/app/supportWorkflow.ts');
  const { exportSupportZip } = await import('../../src/export/supportExport.ts');
  const p = planSupport({ kind: 'tavolo', card: { width: 85, height: 55, thickness: 3 }, color: COLOR });
  assert.ok(p.ok);
  if (!p.ok) return;
  const out = await exportSupportZip([{ name: 'Tavolo', components: p.components }], { date: '2026-12-04' });
  assert.ok(out.files.includes('Tavolo/Tavolo.3mf') && out.files.includes('LEGGIMI.txt'));
});
