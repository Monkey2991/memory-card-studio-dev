import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { buildSupportStls, buildSupportThreeMfFiles, exportSupportZip, type NamedSupport } from '../../src/export/supportExport.ts';
import { crc32 } from '../../src/export/zip.ts';
import { meshVolume, validateMesh } from '../../src/geometry/meshTools.ts';
import type { Mesh } from '../../src/geometry/mesh.ts';
import { buildSupportComponents } from '../../src/geometry/supports/components.ts';
import { buildTableStand } from '../../src/geometry/supports/tableStand.ts';
import { buildWallMount } from '../../src/geometry/supports/wallMount.ts';
import { buildEasel } from '../../src/geometry/supports/easelStand.ts';

const COLOR = '#2255aa';
const card = { width: 85, height: 55, thickness: 3 };
const mk = (name: string, kind: 'tavolo' | 'parete' | 'cavalletto', c = card): NamedSupport => ({
  name,
  components: buildSupportComponents({ tavolo: buildTableStand, parete: buildWallMount, cavalletto: buildEasel }[kind](c), { color: COLOR }),
});

function unzip(buf: Uint8Array): Record<string, Buffer> {
  const b = Buffer.from(buf);
  const out: Record<string, Buffer> = {};
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'fine archivio presente');
  const count = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    assert.equal(b.readUInt32LE(p), 0x02014b50, 'firma directory centrale');
    const method = b.readUInt16LE(p + 10);
    const crc = b.readUInt32LE(p + 16);
    const csize = b.readUInt32LE(p + 20);
    const usize = b.readUInt32LE(p + 24);
    const nlen = b.readUInt16LE(p + 28);
    const elen = b.readUInt16LE(p + 30);
    const clen = b.readUInt16LE(p + 32);
    const lho = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nlen).toString('utf8');
    const start = lho + 30 + b.readUInt16LE(lho + 26) + b.readUInt16LE(lho + 28);
    const data = b.subarray(start, start + csize);
    const content = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
    assert.equal(content.length, usize, `dimensione di ${name}`);
    assert.equal(crc32(content), crc, `CRC di ${name}`);
    out[name] = content;
    p += 46 + nlen + elen + clen;
  }
  return out;
}

function stlToMesh(buf: Uint8Array): Mesh {
  const b = Buffer.from(buf);
  const n = b.readUInt32LE(80);
  assert.equal(b.length, 84 + n * 50, 'dimensione STL = 84 + 50 × triangoli');
  const pos = new Float32Array(n * 9);
  const tri = new Uint32Array(n * 3);
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50 + 12;
    for (let k = 0; k < 9; k++) pos[t * 9 + k] = b.readFloatLE(o + k * 4);
    for (let k = 0; k < 3; k++) tri[t * 3 + k] = t * 3 + k;
  }
  return { pos, tri };
}

function parseThreeMfObject(model: string, id: number): Mesh {
  const m = new RegExp(`<object id="${id}"[^>]*><mesh><vertices>(.*?)</vertices><triangles>(.*?)</triangles></mesh></object>`).exec(model);
  assert.ok(m, `oggetto ${id}`);
  const v = [...m![1]!.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].flatMap((x) => [Number(x[1]), Number(x[2]), Number(x[3])]);
  const t = [...m![2]!.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].flatMap((x) => [Number(x[1]), Number(x[2]), Number(x[3])]);
  return { pos: Float32Array.from(v), tri: Uint32Array.from(t) };
}

const near = (a: number, b: number, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

test('STL: intestazione, numero di triangoli, dimensione, rilettura (volume e chiusura) per tutte le parti', () => {
  for (const kind of ['tavolo', 'parete', 'cavalletto'] as const) {
    const s = mk('Supporto di prova', kind);
    const stls = buildSupportStls(s);
    assert.equal(stls.length, s.components.parts.length);
    stls.forEach((f, i) => {
      const part = s.components.parts[i]!;
      const buf = Buffer.from(f.data);
      assert.ok(buf.subarray(0, 80).toString('latin1').startsWith('Memory Card Studio - Supporto di prova'));
      assert.equal(buf.readUInt32LE(80), part.report.triangles);
      assert.equal(buf.length, 84 + 50 * part.report.triangles);
      assert.match(f.name, /^\d\d_[A-Za-z0-9_-]+\.stl$/);
      const back = stlToMesh(f.data);
      near(meshVolume(back), part.report.volume, 1e-4);
      const r = validateMesh(back);
      assert.equal(r.watertight, true, `${kind}/${part.id} riletto chiuso`);
      assert.equal(r.nonManifoldEdges, 0);
    });
    assert.equal(new Set(stls.map((f) => f.name)).size, stls.length, 'nomi unici');
  }
});

test('3MF: XML, oggetti, componenti, trasformazione, colori e rilettura per i tre supporti', () => {
  for (const kind of ['tavolo', 'parete', 'cavalletto'] as const) {
    const s = mk('Prova & "test" <3>', kind);
    const files = buildSupportThreeMfFiles(s, '2026-12-03');
    assert.deepEqual(Object.keys(files).sort(), ['3D/3dmodel.model', 'Metadata/model_settings.config', '[Content_Types].xml', '_rels/.rels']);
    const model = files['3D/3dmodel.model']!;
    assert.ok(model.startsWith('<?xml'));
    assert.ok(model.includes('Prova &amp; &quot;test&quot; &lt;3&gt;'), 'nomi con caratteri speciali escapati');
    assert.ok(!model.includes('Prova & '), 'nessuna & non escapata');
    const n = s.components.parts.length;
    s.components.parts.forEach((p, i) => {
      const back = parseThreeMfObject(model, i + 2);
      near(meshVolume(back), p.report.volume, 1e-4);
      assert.equal(validateMesh(back).watertight, true);
      assert.equal(back.tri.length / 3, p.report.triangles);
    });
    assert.equal((model.match(/<component objectid=/g) ?? []).length, n, 'un componente per parte');
    assert.ok(model.includes(`<object id="${n + 2}" type="model" name=`), 'oggetto radice');
    assert.equal((model.match(/<base name=/g) ?? []).length, n);
    assert.ok(model.includes('displaycolor="#2255AAFF"'), 'colore esplicito');
    const [w, d] = s.components.size;
    const tx = Number((/<item objectid="\d+" transform="1 0 0 0 1 0 0 0 1 ([^ ]+) ([^ ]+) 0"\/>/.exec(model) ?? [])[1]);
    const ty = Number((/<item objectid="\d+" transform="1 0 0 0 1 0 0 0 1 ([^ ]+) ([^ ]+) 0"\/>/.exec(model) ?? [])[2]);
    near(tx, 128 - w / 2, 1e-5);
    near(ty, 128 - d / 2, 1e-5);
    assert.ok(files['Metadata/model_settings.config']!.includes('<part id="2"'));
  }
});

test('esportazione rifiutata: parti alterate, mesh non valide, colore, volume di stampa, nessuna parte', async () => {
  const s = mk('x', 'parete');
  const withPart = (i: number, patch: (m: Mesh) => Mesh | undefined, color?: string): NamedSupport => ({
    ...s,
    components: {
      ...s.components,
      valid: true, // il flag non basta: le mesh vengono ricontrollate
      parts: s.components.parts.map((p, k) => (k === i ? { ...p, mesh: patch(p.mesh) ?? p.mesh, color: color ?? p.color } : p)),
    },
  });
  const flip = (m: Mesh): Mesh => {
    const tri = m.tri.slice();
    for (let i = 0; i < tri.length; i += 3) [tri[i + 1], tri[i + 2]] = [tri[i + 2]!, tri[i + 1]!];
    return { pos: m.pos, tri };
  };
  const cases: [string, NamedSupport][] = [
    ['mesh aperta', withPart(0, (m) => ({ pos: m.pos, tri: m.tri.slice(3) }))],
    ['NaN', withPart(1, (m) => { const pos = m.pos.slice(); pos[4] = NaN; return { pos, tri: m.tri }; })],
    ['indice fuori intervallo', withPart(2, (m) => { const tri = m.tri.slice(); tri[0] = 99999; return { pos: m.pos, tri }; })],
    ['facce rovesciate', withPart(3, flip)],
    ['colore non valido', withPart(0, () => undefined, 'rosso')],
    ['fuori dal volume di stampa', withPart(0, (m) => { const pos = m.pos.slice(); for (let i = 0; i < pos.length; i += 3) pos[i] = pos[i]! * 5; return { pos, tri: m.tri }; })],
  ];
  for (const [label, bad] of cases) {
    assert.throws(() => buildSupportStls(bad), /rifiutata/, label);
    assert.throws(() => buildSupportThreeMfFiles(bad), /rifiutata/, label);
  }
  assert.throws(() => buildSupportThreeMfFiles({ ...s, components: { ...s.components, parts: [] } }), /nessuna parte/);
  await assert.rejects(() => exportSupportZip([s, cases[0]![1]]), /rifiutata/);
});

test('3MF: unità in millimetri, tutti i vertici trasformati dentro il piatto 256 × 256 e centrati', () => {
  for (const kind of ['tavolo', 'parete', 'cavalletto'] as const) {
    const s = mk('Posizione', kind);
    const model = buildSupportThreeMfFiles(s)['3D/3dmodel.model']!;
    assert.ok(model.includes('unit="millimeter"'));
    const m = /<item objectid="\d+" transform="1 0 0 0 1 0 0 0 1 ([^ ]+) ([^ ]+) ([^"]+)"\/>/.exec(model)!;
    const [tx, ty, tz] = [Number(m[1]), Number(m[2]), Number(m[3])];
    assert.equal(tz, 0, 'appoggiato sul piatto (z = 0)');
    const all = s.components.parts.map((_, i) => parseThreeMfObject(model, i + 2));
    const xs: number[] = [], ys: number[] = [], zs: number[] = [];
    for (const mesh of all) for (let i = 0; i < mesh.pos.length; i += 3) { xs.push(mesh.pos[i]! + tx); ys.push(mesh.pos[i + 1]! + ty); zs.push(mesh.pos[i + 2]!); }
    assert.ok(Math.min(...xs) >= -1e-4 && Math.max(...xs) <= 256 + 1e-4, `${kind} X nel piatto`);
    assert.ok(Math.min(...ys) >= -1e-4 && Math.max(...ys) <= 256 + 1e-4, `${kind} Y nel piatto`);
    near(Math.min(...zs), 0, 1e-6);
    near((Math.min(...xs) + Math.max(...xs)) / 2, 128, 1e-5);
    near((Math.min(...ys) + Math.max(...ys)) / 2, 128, 1e-5);
    near(Math.max(...zs), s.components.size[2], 1e-5);
  }
});

test('ZIP: integrità, CRC, struttura per supporto, nomi sicuri e unici, LEGGIMI con avvertenze', async () => {
  const supports = [mk('Tavolo àèì Città/../x', 'tavolo'), mk('Parete', 'parete'), mk('Parete', 'parete'), mk('Cavalletto', 'cavalletto')];
  const r = await exportSupportZip(supports, { date: '2026-12-03' });
  const z = unzip(r.zip);
  assert.deepEqual(Object.keys(z), r.files);
  for (const name of r.files) {
    assert.ok(!name.startsWith('/') && !name.includes('..') && !name.includes('\\') && !name.includes(':'), `nome sicuro: ${name}`);
    assert.match(name, /^[A-Za-z0-9_\-./]+$/);
  }
  assert.equal(new Set(r.files.map((f) => f.toLowerCase())).size, r.files.length, 'nessun nome duplicato');
  const dirs = [...new Set(r.files.filter((f) => f.includes('/')).map((f) => f.split('/')[0]!))];
  assert.equal(dirs.length, 4);
  assert.ok(dirs.includes('Parete') && dirs.includes('Parete_2'));
  for (const d of dirs) assert.ok(r.files.includes(`${d}/${d}.3mf`), `3MF di ${d}`);
  for (let i = 0; i < supports.length; i++) {
    const dir = dirs[i]!;
    const stls = r.files.filter((f) => f.startsWith(`${dir}/stl/`));
    assert.equal(stls.length, supports[i]!.components.parts.length);
    const inner = unzip(z[`${dir}/${dir}.3mf`]!);
    assert.ok(inner['3D/3dmodel.model']!.toString().includes('<build>'));
  }
  const readme = z['LEGGIMI.txt']!.toString('utf8');
  assert.ok(readme.includes('NON formano un unico solido unito'));
  assert.ok(readme.includes('sovrappongono'), 'avviso del cavalletto riportato');
  assert.ok(r.warnings.some((w) => w.startsWith('Cavalletto:')));
  assert.ok(r.files.includes('piatto.3mf'));
  assert.equal(r.layout.ok, true);
  const plate = unzip(z['piatto.3mf']!)['3D/3dmodel.model']!.toString();
  const total = supports.reduce((s, x) => s + x.components.parts.length, 0);
  assert.equal((plate.match(/<component objectid=/g) ?? []).length, total);
});

test('ZIP: un solo supporto → niente piatto.3mf; avvisi non bloccanti sulle forme non rettangolari passano nel LEGGIMI', async () => {
  const model = buildTableStand(card);
  const s: NamedSupport = { name: 'Cuore', components: buildSupportComponents({ ...model, warnings: [...model.warnings, 'Forma a cuore: contatto ridotto.'] }, { color: COLOR }) };
  const r = await exportSupportZip([s]);
  assert.ok(!r.files.includes('piatto.3mf'));
  assert.ok(r.warnings.includes('Forma a cuore: contatto ridotto.'));
  assert.ok(unzip(r.zip)['LEGGIMI.txt']!.toString().includes('Forma a cuore: contatto ridotto.'));
});

test('ZIP: determinismo (stessi byte) e supporti che non entrano sul piatto', async () => {
  const a = await exportSupportZip([mk('A', 'parete')], { date: '2026-12-03' });
  const b = await exportSupportZip([mk('A', 'parete')], { date: '2026-12-03' });
  assert.deepEqual(Buffer.from(a.zip), Buffer.from(b.zip));
  // Ingombro dichiarato 200 × 200 mm: due supporti non possono stare insieme sul piatto (area utile 246 mm).
  const big = mk('Grande', 'parete');
  big.components = { ...big.components, size: [200, 200, 10] };
  const r = await exportSupportZip([big, { ...big, name: 'Grande 2' }]);
  assert.equal(r.layout.ok, false);
  assert.ok(!r.files.includes('piatto.3mf'));
  assert.ok(r.warnings.some((w) => w.includes('piatto.3mf non creato')));
  await assert.rejects(() => exportSupportZip([]), /Nessun supporto/);
});
