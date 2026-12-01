import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { goldenDir } from '../helpers.ts';
import { writeBinaryStl } from '../../src/export/stl.ts';
import { buildThreeMfFiles, writeThreeMf, type ThreeMfPart } from '../../src/export/threeMf.ts';
import { createZip, crc32 } from '../../src/export/zip.ts';
import { safeFileName } from '../../src/export/filename.ts';
import { INVALID_FILE_MESSAGE, parseProject, serializeProject } from '../../src/export/projectFile.ts';
import { assignSlots, amsWarning } from '../../src/geometry/ams.ts';
import { isWatertight, type Mesh } from '../../src/geometry/mesh.ts';

const exportDir = path.join(path.dirname(goldenDir), 'export');
const read = (f: string) => fs.readFileSync(path.join(exportDir, f));
const NAME = 'Benvenuto al mondo';

/** Legge uno ZIP (solo per i test): restituisce nome → contenuto. */
function unzip(buf: Uint8Array): Record<string, Buffer> {
  const b = Buffer.from(buf);
  const out: Record<string, Buffer> = {};
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = b.readUInt16LE(p + 10);
    const crc = b.readUInt32LE(p + 16);
    const csize = b.readUInt32LE(p + 20);
    const nlen = b.readUInt16LE(p + 28);
    const elen = b.readUInt16LE(p + 30);
    const clen = b.readUInt16LE(p + 32);
    const lho = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nlen).toString('utf8');
    const start = lho + 30 + b.readUInt16LE(lho + 26) + b.readUInt16LE(lho + 28);
    const data = b.subarray(start, start + csize);
    const content = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
    assert.equal(crc32(content), crc, `CRC di ${name}`);
    out[name] = content;
    p += 46 + nlen + elen + clen;
  }
  return out;
}

/** STL → mesh con vertici non condivisi (come lo scrive l'app). */
function stlToMesh(buf: Buffer): Mesh {
  const n = buf.readUInt32LE(80);
  const pos = new Float32Array(n * 9);
  const tri = new Uint32Array(n * 3);
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50 + 12;
    for (let k = 0; k < 9; k++) pos[t * 9 + k] = buf.readFloatLE(o + k * 4);
    for (let k = 0; k < 3; k++) tri[t * 3 + k] = t * 3 + k;
  }
  return { pos, tri };
}

/** Parti del 3MF di riferimento. */
function goldenParts(model: string): { parts: ThreeMfPart[]; width: number; height: number; date: string } {
  const colors = [...model.matchAll(/<base name="([^"]*)" displaycolor="(#[0-9A-F]{6})FF"\/>/g)];
  const objects = [...model.matchAll(/<object id="(\d+)" type="model" pid="1"[^>]*><mesh><vertices>(.*?)<\/vertices><triangles>(.*?)<\/triangles>/g)];
  const parts = objects.map((m, i) => {
    const pos = Float32Array.from(
      [...m[2]!.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].flatMap((v) => [+v[1]!, +v[2]!, +v[3]!]),
    );
    const tri = Uint32Array.from(
      [...m[3]!.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].flatMap((v) => [+v[1]!, +v[2]!, +v[3]!]),
    );
    return { name: colors[i]![1]!.replace(/&quot;/g, '"'), color: colors[i]![2]!, mesh: { pos, tri } };
  });
  const tr = /transform="1 0 0 0 1 0 0 0 1 ([\d.-]+) ([\d.-]+) 0"/.exec(model)!;
  return {
    parts,
    width: (128 - +tr[1]!) * 2,
    height: (128 - +tr[2]!) * 2,
    date: /CreationDate">([^<]+)</.exec(model)![1]!,
  };
}

test('STL: riscrivere la mesh di riferimento dà gli stessi byte', () => {
  const golden = read('Benvenuto_al_mondo.stl');
  const mesh = stlToMesh(golden);
  const out = writeBinaryStl(mesh, NAME);
  assert.equal(out.length, golden.length);
  assert.ok(Buffer.from(out).equals(golden));
});

test('STL: intestazione tagliata a 80 caratteri e solo ASCII a 7 bit', () => {
  const out = writeBinaryStl({ pos: new Float32Array(9), tri: new Uint32Array([0, 1, 2]) }, 'x'.repeat(200));
  assert.equal(Buffer.from(out.subarray(0, 80)).toString('ascii'), `Memory Card Studio - ${'x'.repeat(59)}`);
  assert.equal(new DataView(out.buffer).getUint32(80, true), 1);
});

test('3MF: i file XML ricostruiti coincidono con quelli di riferimento', () => {
  const files = unzip(read('Benvenuto_al_mondo.3mf'));
  const model = files['3D/3dmodel.model']!.toString('utf8');
  const { parts, width, height, date } = goldenParts(model);
  assert.equal(parts.length, 9);
  const built = buildThreeMfFiles({ name: NAME, width, height, parts, date });
  for (const name of Object.keys(built)) {
    assert.equal(built[name], files[name]!.toString('utf8'), name);
  }
  assert.deepEqual(Object.keys(built), Object.keys(files));
});

test('3MF: lo ZIP si rilegge e contiene gli stessi file', async () => {
  const model = unzip(read('Benvenuto_al_mondo.3mf'))['3D/3dmodel.model']!.toString('utf8');
  const g = goldenParts(model);
  const zip = await writeThreeMf({ name: NAME, width: g.width, height: g.height, parts: g.parts, date: g.date });
  const files = unzip(zip);
  assert.equal(files['3D/3dmodel.model']!.toString('utf8'), model);
});

test('3MF: slot per colore (stesso colore = stesso estrusore)', () => {
  const settings = buildThreeMfFiles({
    name: 'a&b',
    width: 85,
    height: 120,
    parts: [
      { name: 'Base', color: '#ffffff', mesh: { pos: new Float32Array(9), tri: new Uint32Array([0, 1, 2]) } },
      { name: 'X "1"', color: '#FFFFFF', mesh: { pos: new Float32Array(9), tri: new Uint32Array([0, 1, 2]) } },
      { name: 'Y', color: '#000000', mesh: { pos: new Float32Array(9), tri: new Uint32Array([0, 1, 2]) } },
    ],
    date: '2026-01-01',
  });
  const cfg = settings['Metadata/model_settings.config']!;
  assert.match(cfg, /name" value="a&amp;b"/);
  assert.match(cfg, /name" value="X &quot;1&quot;"\/><metadata key="extruder" value="1"/);
  assert.match(cfg, /name" value="Y"\/><metadata key="extruder" value="2"/);
  assert.match(settings['3D/3dmodel.model']!, /transform="1 0 0 0 1 0 0 0 1 85.5 68 0"/);
});

test('ZIP: roundtrip con e senza compressione, nomi UTF-8, risultato deterministico', async () => {
  const files = { 'a.txt': 'ciao', 'cartella/è.bin': new Uint8Array([1, 2, 3, 4, 5]) };
  for (const compress of [true, false]) {
    const zip = await createZip(files, { compress });
    const back = unzip(zip);
    assert.equal(back['a.txt']!.toString(), 'ciao');
    assert.deepEqual([...back['cartella/è.bin']!], [1, 2, 3, 4, 5]);
  }
  assert.deepEqual(await createZip(files), await createZip(files));
});

test('crc32: valore noto ("123456789" → cbf43926)', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')).toString(16), 'cbf43926');
});

test('AMS: raggruppa per colore e avvisa oltre 4 filamenti', () => {
  const { slots, slotBy } = assignSlots([
    { name: 'A', color: '#aa0000' },
    { name: 'B', color: '#AA0000' },
    { name: 'C', color: '#00FF00' },
  ]);
  assert.equal(slots.length, 2);
  assert.deepEqual(slots[0]!.parts, ['A', 'B']);
  assert.equal(slotBy.get('#00FF00'), 2);
  assert.equal(amsWarning(slots), null);
  const many = assignSlots(['#1', '#2', '#3', '#4', '#5'].map((color, i) => ({ name: `p${i}`, color })));
  assert.match(amsWarning(many.slots)!, /Usi 5 colori/);
});

test('nome file sicuro', () => {
  assert.equal(safeFileName('Benvenuto al mondo'), 'Benvenuto_al_mondo');
  assert.equal(safeFileName('Città è così!'), 'Citta_e_cosi');
  assert.equal(safeFileName('  ***  '), 'scheda');
  assert.equal(safeFileName(''), 'scheda');
});

test('file progetto: la serializzazione riproduce il file di riferimento', () => {
  const text = read('Benvenuto_al_mondo.mcs.json').toString('utf8');
  const project = parseProject(text);
  assert.equal(project.name, NAME);
  assert.equal(serializeProject(project), text);
});

test('file progetto: errori e valori predefiniti', () => {
  for (const bad of ['', 'non json', '{}', 'null', '{"app":"altro","design":{"card":{}}}',
    '{"app":"memory-card-studio","design":{"card":{"width":1,"height":1}}}']) {
    assert.throws(() => parseProject(bad), { message: INVALID_FILE_MESSAGE }, bad);
  }
  const ok = parseProject('{"app":"memory-card-studio","design":{"card":{"width":1,"height":1},"elements":[]}}');
  assert.equal(ok.name, 'Progetto importato');
  assert.equal(ok.category, 'eventi');
  assert.equal(ok.template_id, null);
});

test('isWatertight: tetraedro chiuso sì, faccia mancante no', () => {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const closed = new Uint32Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2]);
  assert.ok(isWatertight(pos, closed));
  assert.ok(!isWatertight(pos, closed.slice(0, 9)));
});
