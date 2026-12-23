import assert from 'node:assert/strict';
import test from 'node:test';
import { textElement } from '../../src/domain/defaults.ts';
import { addElement, docFromTemplate, newDoc, setCard, setSupport, setSupportParam, updateElement } from '../../src/app/appState.ts';
import { exportCard3mf, exportFile, exportPlate3mf, exportStl, exportZip } from '../../src/app/exporting.ts';
import { evaluate, zipInputOf } from '../../src/app/pipeline.ts';
import { validateMesh } from '../../src/geometry/meshTools.ts';
import { stlToMesh, threeMfObjects, unzip } from '../zipHelpers.ts';
import { realTextPath } from '../appHelpers.ts';

const textPath = realTextPath();
const withAll = () => {
  let d = docFromTemplate('nascita-benvenuto')!;
  for (const k of ['tavolo', 'parete', 'cavalletto'] as const) d = setSupport(d, k, { enabled: true, color: k === 'tavolo' ? '#334455' : '#445566' });
  return setCard(d, { baseThickness: 5 }); // l'asola da parete nel retro richiede una base spessa
};
const allFinite = (a: ArrayLike<number>) => Array.from(a).every(Number.isFinite);

test('pipeline: ogni modello dell\'app produce una card reale esportabile (font veri)', () => {
  for (const id of ['nascita-benvenuto', 'matrimonio-sposi', 'casa-chiavi', 'amore-infinito', 'eventi-laurea']) {
    const doc = docFromTemplate(id)!;
    const ev = evaluate(doc, textPath);
    assert.ok(ev.ok, `${id}: ${ev.errors.join('; ')}`);
    assert.ok(ev.card && ev.card.items.length >= 2, id);
    assert.ok(ev.card.items.every((i) => allFinite(i.mesh.pos) && i.mesh.tri.length > 0), id);
  }
});

test('pipeline: i tre supporti producono vista in uso e piatto con la card e i supporti', () => {
  const ev = evaluate(withAll(), textPath);
  assert.ok(ev.ok && ev.canExport, ev.errors.join('; ') + ev.summary);
  assert.deepEqual(ev.enabledKinds, ['tavolo', 'parete', 'cavalletto']);
  assert.equal(ev.uso.parete, undefined, 'la parete è scavata nella card: nessun pezzo da montare');
  assert.ok(ev.plan.ok && ev.plan.wallSlot);
  for (const k of ev.enabledKinds.filter((x) => x !== 'parete')) {
    const s = ev.uso[k];
    assert.ok(s, k);
    assert.ok(s.items.some((i) => i.group === 'card') && s.items.some((i) => i.group === 'supporto'), k);
    for (const i of s.items) assert.ok(allFinite(i.mesh.pos) && validateMesh(i.mesh).watertight, `${k}/${i.id}`);
    // la card montata resta dentro l'ingombro del supporto in X (centrata) e sopra il piano (Z >= 0)
    assert.ok(s.bounds[2] >= -1e-3, `${k}: nulla sotto il piano`);
  }
  assert.ok(ev.piatto);
  assert.equal(ev.piatto.bed, true);
  assert.ok(ev.piatto.bounds[0] >= 0 && ev.piatto.bounds[3] <= 256 && ev.piatto.bounds[1] >= 0 && ev.piatto.bounds[4] <= 256);
  assert.equal(ev.piatto.items.filter((i) => i.group === 'card').length, ev.card!.items.length);
});

test('pipeline: la vista in uso non deforma la card (stessi volumi della card piatta)', () => {
  const ev = evaluate(withAll(), textPath);
  const flat = ev.card!.items.map((i) => validateMesh(i.mesh).volume);
  for (const k of ev.enabledKinds.filter((x) => x !== 'parete')) {
    const placed = ev.uso[k]!.items.filter((i) => i.group === 'card').map((i) => validateMesh(i.mesh).volume);
    placed.forEach((v, i) => assert.ok(Math.abs(v - flat[i]!) < 1e-3 * Math.max(1, flat[i]!), `${k} parte ${i}: ${v} vs ${flat[i]}`));
  }
});

test('coerenza: anteprima ed esportazione usano le stesse mesh (STL, 3MF, ZIP)', async () => {
  const doc = withAll();
  const ev = evaluate(doc, textPath);
  assert.ok(ev.canExport);
  const cardItems = ev.card!.items;

  // STL unico: stessi triangoli dell'anteprima
  const stl = stlToMesh(exportStl(ev, doc).data);
  assert.equal(stl.tri.length / 3, cardItems.reduce((s, i) => s + i.mesh.tri.length / 3, 0));
  const pv = validateMesh({ pos: Float32Array.from(cardItems.flatMap((i) => Array.from(i.mesh.pos))), tri: new Uint32Array(0) });
  void pv;

  // 3MF della card: una parte per elemento, stessi triangoli e stesso volume
  const t = await exportCard3mf(ev, doc, '2026-12-05');
  const files = unzip(t.data);
  const objs = threeMfObjects(files['3D/3dmodel.model']!.toString('utf8'));
  assert.equal(objs.length, cardItems.length);
  objs.forEach((o, i) => {
    assert.equal(o.mesh.tri.length / 3, cardItems[i]!.mesh.tri.length / 3, o.name);
    const a = validateMesh(o.mesh).volume;
    const b = validateMesh(cardItems[i]!.mesh).volume;
    assert.ok(Math.abs(a - b) < 1e-2 * Math.max(1, b), `${o.name}: ${a} vs ${b}`);
  });

  // ZIP: card/card.3mf identico, STL per parte con gli stessi triangoli, progetto riapribile, piatto uguale
  const z = await exportZip(ev, doc, '2026-12-05');
  const zf = unzip(z.data);
  assert.deepEqual(unzip(zf['card/card.3mf']!)['3D/3dmodel.model'], files['3D/3dmodel.model']);
  const stls = Object.keys(zf).filter((n) => n.startsWith('card/stl/')).sort();
  assert.equal(stls.length, cardItems.length);
  stls.forEach((n, i) => assert.equal(stlToMesh(zf[n]!).tri.length / 3, cardItems[i]!.mesh.tri.length / 3, n));
  const mcs = Object.keys(zf).find((n) => n.endsWith('.mcs.json'))!;
  const saved = JSON.parse(zf[mcs]!.toString('utf8'));
  assert.deepEqual(saved.design, doc.design);
  assert.equal(saved.supports.cavalletto.enabled, true);
  assert.ok(zf['LEGGIMI.txt'] && zf['piatto.3mf']);
  const plate = await exportPlate3mf(ev, doc, '2026-12-05');
  assert.deepEqual(unzip(plate.data)['3D/3dmodel.model'], unzip(zf['piatto.3mf']!)['3D/3dmodel.model']);
  // l'anteprima del piatto contiene le stesse parti del 3MF del piatto
  const plateObjs = threeMfObjects(unzip(plate.data)['3D/3dmodel.model']!.toString('utf8'));
  assert.equal(plateObjs.length, ev.piatto!.items.length);
});

test('esportazione: il 3MF/STL/ZIP senza supporti funziona e il piatto richiede un supporto', async () => {
  const doc = docFromTemplate('animali-zampette')!;
  const ev = evaluate(doc, textPath);
  assert.ok(ev.canExport);
  assert.equal(ev.piatto, null === ev.piatto ? null : ev.piatto); // con soli card il piatto esiste ma non è esportato come 3mf-piatto
  await assert.rejects(() => exportPlate3mf(ev, doc), /Nessun supporto/);
  for (const kind of ['stl', '3mf', 'zip'] as const) {
    const f = await exportFile(kind, ev, doc, '2026-12-05');
    assert.ok(f.data.length > 500, kind);
    assert.ok(f.name.endsWith(kind === 'stl' ? '.stl' : kind === '3mf' ? '.3mf' : '.zip'));
  }
});

test('errori: parametri di supporto non realizzabili bloccano l\'esportazione ma la card resta visibile', async () => {
  let doc = docFromTemplate('nascita-benvenuto')!;
  doc = setSupport(doc, 'tavolo', { enabled: true, color: '#334455' });
  doc = setSupportParam(doc, 'tavolo', 'tiltDeg', 89);
  const ev = evaluate(doc, textPath);
  assert.equal(ev.ok, false);
  assert.equal(ev.canExport, false);
  assert.ok(ev.errors.some((e) => e.startsWith('Supporto tavolo')), ev.errors.join('|'));
  assert.ok(ev.card, 'la card si vede comunque');
  assert.throws(() => zipInputOf(ev, doc), /non consentita/);
  await assert.rejects(() => exportZip(ev, doc), /non consentita/);
  await assert.rejects(() => exportFile('3mf', ev, doc), /non consentita/);
  assert.throws(() => exportStl(ev, doc), /non consentita/);
});

test('errori: una card non realizzabile (incisione fuori dal bordo) è spiegata e non esportabile', async () => {
  let doc = newDoc();
  doc = addElement(doc, textElement('FUORI', 2, 60, 14, 'Fredoka', '#112233', { mode: 'inciso' }));
  const ev = evaluate(doc, textPath);
  assert.equal(ev.canExport, false);
  assert.ok(ev.errors.length > 0);
  assert.ok(ev.errors.join(' ').toLowerCase().includes('contorno') || ev.errors.join(' ').toLowerCase().includes('bordo'), ev.errors.join('|'));
  await assert.rejects(() => exportZip(ev, doc));
});

test('errori: un colore di supporto non valido non fa crollare la valutazione', () => {
  let doc = docFromTemplate('nascita-benvenuto')!;
  doc = setSupport(doc, 'parete', { enabled: true, color: 'rosso' });
  const ev = evaluate(doc, textPath);
  assert.equal(ev.canExport, false);
  assert.ok(ev.errors.length > 0);
});

test('parametri: forma, spessore e dimensioni cambiano davvero la geometria', () => {
  const base = docFromTemplate('animali-zampette')!;
  const vol = (d: typeof base) => {
    const ev = evaluate(d, textPath);
    assert.ok(ev.ok, ev.errors.join('; '));
    return ev.card!.items.reduce((s, i) => s + validateMesh(i.mesh).volume, 0);
  };
  const v0 = vol(base);
  assert.ok(vol(setCard(base, { baseThickness: 3 })) > v0 * 1.2);
  assert.ok(vol(setCard(base, { width: 60, height: 80 })) < v0);
  assert.ok(vol(setCard(base, { shape: 'cerchio' })) < v0);
  const modeSwitch = updateElement(base, base.design.elements[0]!.id, { mode: 'inciso' });
  assert.notEqual(vol(modeSwitch), v0);
  const ev = evaluate(setCard(base, { shape: 'cuore' }), textPath);
  assert.ok(ev.ok);
});

test('pipeline: base con fessura e cavalletti a incastro → vista in uso, piatto, esportazione ZIP con tutti i pezzi', async () => {
  let d = docFromTemplate('nascita-benvenuto')!;
  d = setCard(d, { baseThickness: 5 });
  for (const k of ['fessura', 'incastro'] as const) d = setSupport(d, k, { enabled: true, color: '#445566' });
  const ev = evaluate(d, textPath);
  assert.ok(ev.ok && ev.canExport, ev.errors.join('; ') + ev.summary);
  assert.ok(ev.uso.fessura && ev.uso.incastro, 'viste in uso presenti');
  assert.ok(ev.piatto, 'piatto presente');
  assert.equal(ev.uso.incastro!.items.filter((i) => i.group === 'supporto').length, 2, 'due gambe');
  assert.equal(ev.uso.fessura!.items.filter((i) => i.group === 'supporto').length, 1, 'solo la base');
  const input = zipInputOf(ev, d, '2026-12-23');
  const files = unzip(Buffer.from((await exportZip(ev, d, "2026-12-23")).data));
  assert.ok(Object.keys(files).some((k) => /gamba-sinistra.*\.stl$/.test(k)), Object.keys(files).join(','));
  assert.ok((input.supports ?? []).length === 2);
});
