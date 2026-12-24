/**
 * Fase 8 (terza parte): font personalizzati. Formati TTF, WOFF e OTF con contorni TrueType; archivio,
 * applicazione ai testi, rimozione, persistenza, font mancanti, geometria 3D indipendente dal font.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { test } from 'node:test';
import { addElement, docFromTemplate, newDoc, setCard, updateElement } from '../../src/app/appState.ts';
import { addFontFromBytes } from '../../src/app/fontImport.ts';
import { planModel } from '../../src/app/modelWorkflow.ts';
import { evaluate } from '../../src/app/pipeline.ts';
import { docFromFileText, docToFileText } from '../../src/app/persistence.ts';
import { FONTS } from '../../src/domain/fonts.ts';
import { textElement } from '../../src/domain/defaults.ts';
import { customFontsMeta, fontOptions, isCustomFontId, missingFonts, missingFontMessage, rememberFontName } from '../../src/domain/fontRegistry.ts';
import { renderCardSvg } from '../../src/render/cardSvg.ts';
import { FontFileError, licenseVerdict, readFontFile } from '../../src/geometry/fontFile.ts';
import { makeTextToPath } from '../../src/geometry/textToPath.ts';
import { parseTtf, type TtfFont } from '../../src/geometry/ttf.ts';
import { memoryFontStore } from '../../src/ui/fontStore.ts';
import { realTextPath } from '../appHelpers.ts';

const fontBytes = (name: string): ArrayBuffer => {
  const b = readFileSync(`public/fonts/${name}.ttf`);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

/** TTF → WOFF 1 (tabelle compresse con zlib se conviene). */
function ttfToWoff(buf: ArrayBuffer): ArrayBuffer {
  const v = new DataView(buf);
  const n = v.getUint16(4);
  const tables: { tag: string; data: Buffer; comp: Buffer; checksum: number }[] = [];
  for (let i = 0; i < n; i++) {
    const r = 12 + i * 16;
    const tag = String.fromCharCode(v.getUint8(r), v.getUint8(r + 1), v.getUint8(r + 2), v.getUint8(r + 3));
    const off = v.getUint32(r + 8);
    const len = v.getUint32(r + 12);
    const data = Buffer.from(buf.slice(off, off + len));
    const z = deflateSync(data);
    tables.push({ tag, data, comp: z.length < data.length ? z : data, checksum: v.getUint32(r + 4) });
  }
  const headSize = 44 + n * 20;
  let size = headSize;
  for (const t of tables) size += (t.comp.length + 3) & ~3;
  const out = Buffer.alloc(size);
  out.write('wOFF', 0, 'ascii');
  out.writeUInt32BE(v.getUint32(0), 4);
  out.writeUInt32BE(size, 8);
  out.writeUInt16BE(n, 12);
  out.writeUInt32BE(buf.byteLength, 16);
  let pos = headSize;
  tables.forEach((t, i) => {
    const r = 44 + i * 20;
    out.write(t.tag, r, 'ascii');
    out.writeUInt32BE(pos, r + 4);
    out.writeUInt32BE(t.comp.length, r + 8);
    out.writeUInt32BE(t.data.length, r + 12);
    out.writeUInt32BE(t.checksum, r + 16);
    t.comp.copy(out, pos);
    pos += (t.comp.length + 3) & ~3;
  });
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}

/** Copia del TTF con fsType (OS/2) modificato. */
function withFsType(buf: ArrayBuffer, fsType: number): ArrayBuffer {
  const copy = buf.slice(0);
  const v = new DataView(copy);
  const n = v.getUint16(4);
  for (let i = 0; i < n; i++) {
    const r = 12 + i * 16;
    if (String.fromCharCode(v.getUint8(r), v.getUint8(r + 1), v.getUint8(r + 2), v.getUint8(r + 3)) === 'OS/2') v.setUint16(v.getUint32(r + 8) + 8, fsType);
  }
  return copy;
}

const tag = (t: string, size = 64): ArrayBuffer => {
  const b = Buffer.alloc(size);
  b.write(t, 0, 'ascii');
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

test('lettura: TTF, OTF con contorni TrueType e WOFF danno gli stessi glifi', async () => {
  const ttf = fontBytes('Pacifico');
  const a = await readFontFile(ttf, 'Pacifico.ttf');
  const b = await readFontFile(ttf, 'Pacifico.otf');
  const c = await readFontFile(ttfToWoff(ttf), 'Pacifico.woff');
  assert.deepEqual([a.format, b.format, c.format], ['ttf', 'otf', 'woff']);
  const run = (f: TtfFont) => JSON.stringify(f.getPath('Ciao, Marta!', 0, 0, 10, { kerning: true, letterSpacing: 0, features: { liga: false, rlig: false } }));
  assert.equal(run(a.font), run(b.font));
  assert.equal(run(a.font), run(c.font));
  assert.ok(c.sfnt.byteLength === ttf.byteLength);
});

test('metadati: nome della famiglia, licenza e fsType letti dal font', async () => {
  const r = await readFontFile(fontBytes('Nunito'), 'Nunito.ttf');
  assert.match(r.font.meta.family, /Nunito/);
  assert.ok(r.font.meta.fsType !== null);
  const v = licenseVerdict(r.font.meta);
  assert.equal(v.allowed, true);
  assert.ok(v.notes.some((n) => /non viene caricato su server/.test(n)));
});

test('formati non supportati: messaggi chiari (CFF, WOFF2, TTC, file qualunque, troppo piccolo)', async () => {
  await assert.rejects(readFontFile(tag('OTTO'), 'x.otf'), /CFF/);
  await assert.rejects(readFontFile(tag('wOF2'), 'x.woff2'), /WOFF2/);
  await assert.rejects(readFontFile(tag('ttcf'), 'x.ttc'), /TTC/);
  await assert.rejects(readFontFile(tag('abcd'), 'x.txt'), /non è un font riconosciuto/);
  await assert.rejects(readFontFile(new ArrayBuffer(4), 'x.ttf'), FontFileError);
  const woffCff = Buffer.from(tag('wOFF'));
  woffCff.writeUInt32BE(0x4f54544f, 4);
  await assert.rejects(readFontFile(woffCff.buffer.slice(woffCff.byteOffset, woffCff.byteOffset + woffCff.byteLength) as ArrayBuffer, 'x.woff'), /CFF/);
  // TTF troncato → errore, mai eccezione non gestita
  await assert.rejects(readFontFile(fontBytes('Nunito').slice(0, 2000), 'x.ttf'), Error);
});

test('licenza: incorporamento vietato (fsType 2) rifiutato; anteprima/modifica accettati con avviso', async () => {
  const store = memoryFontStore();
  const bad = await addFontFromBytes(withFsType(fontBytes('Lobster'), 2), 'Lobster.ttf', store);
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.error, /VIETATO/);
  assert.equal((await store.list()).length, 0, 'nulla salvato');
  for (const t of [4, 8]) {
    const ok = await addFontFromBytes(withFsType(fontBytes('Lobster'), t), 'Lobster.ttf', memoryFontStore());
    assert.ok(ok.ok);
    if (ok.ok) assert.ok(ok.notes.some((n) => /verifica/.test(n)));
  }
});

test('aggiunta, duplicato, elenco, persistenza (riapertura dell\'archivio) e rimozione', async () => {
  const store = memoryFontStore(true);
  const r = await addFontFromBytes(ttfToWoff(fontBytes('GreatVibes')), 'GreatVibes-Regular.woff', store, () => new Date('2026-12-23T10:00:00Z'));
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.ok(isCustomFontId(r.record.id) && r.record.id.length === 'custom:'.length + 16);
  assert.equal(r.already, false);
  assert.equal(r.record.format, 'woff');
  const again = await addFontFromBytes(fontBytes('GreatVibes'), 'x.ttf', store);
  assert.ok(again.ok && again.already, 'stessi contorni → stesso font');
  // «Riapertura»: si rilegge tutto dall'archivio e si ricostruiscono i font.
  const records = await store.list();
  assert.equal(records.length, 1);
  const reopened = parseTtf(records[0]!.sfnt);
  assert.ok(reopened.hasGlyph('G'.codePointAt(0)!));
  const options = fontOptions(records);
  assert.ok(options.some((o) => o.id === records[0]!.id && o.custom && /personalizzato/.test(o.label)));
  await store.remove(records[0]!.id);
  assert.equal((await store.list()).length, 0);
  const tooBig = await addFontFromBytes(new ArrayBuffer(9 * 1024 * 1024), 'x.ttf', store);
  assert.equal(tooBig.ok, false);
});

test('testo con font personalizzato: applicazione, cambio, geometria 3D indipendente dal font, esportazione', async () => {
  const store = memoryFontStore(true);
  const r = await addFontFromBytes(fontBytes('Lobster'), 'Lobster.ttf', store);
  assert.ok(r.ok);
  if (!r.ok) return;
  const id = r.record.id;
  rememberFontName(id, r.record.name);
  const custom = new Map([[id, r.font]]);
  const builtin = realTextPath();
  const textPath = (el: Parameters<typeof builtin>[0]) => makeTextToPath((fid) => custom.get(fid))(el) ?? builtin(el);
  let doc = setCard(newDoc(), { baseThickness: 3 });
  const el = textElement('Ciao Marta', doc.design.card.width / 2, doc.design.card.height / 2, 9, id, '#112233');
  doc = addElement(doc, el);
  const ev = evaluate(doc, textPath);
  assert.ok(ev.ok && ev.canExport, ev.errors.join(';') + ev.summary);
  assert.ok(ev.plan.ok && ev.plan.solid.parts.some((p) => p.id === el.id), 'il testo è geometria reale');
  // Cambio di font: il solido cambia (altro profilo) ma resta valido.
  const doc2 = updateElement(doc, el.id, { font: 'Nunito' } as never);
  const ev2 = evaluate(doc2, textPath);
  assert.ok(ev2.ok && ev2.canExport);
  const vol = (e: typeof ev) => e.plan.ok ? e.plan.solid.parts.find((p) => p.id === el.id)!.report.volume : 0;
  assert.notEqual(Math.round(vol(ev) * 10), Math.round(vol(ev2) * 10), 'font diversi → geometrie diverse');
  // La geometria esportata non dipende dal font sul PC di destinazione: sono solo triangoli.
  assert.ok(ev.plan.ok && ev.plan.solid.parts.find((p) => p.id === el.id)!.mesh.tri.length > 100);
  // Rendering 2D (usato per anteprima/immagini): i testi sono tracciati, non <text> che dipendono dal font installato.
  const svg = renderCardSvg(doc.design, { forExport: true, uid: 'x', textPath, className: 'c' });
  assert.ok(!/<text /.test(svg) && /<path /.test(svg));
});

test('font mancante: avviso chiaro con il nome, esportazione 3D bloccata; il progetto si apre e salva senza il file del font', async () => {
  const store = memoryFontStore();
  const r = await addFontFromBytes(fontBytes('Cinzel'), 'Cinzel.ttf', store);
  assert.ok(r.ok);
  if (!r.ok) return;
  const id = r.record.id;
  rememberFontName(id, 'Cinzel personale');
  let doc = setCard(newDoc(), { baseThickness: 3 });
  doc = addElement(doc, textElement('Ciao', 40, 30, 8, id, '#000000'));
  const text = docToFileText(doc);
  assert.ok(text.length < 20000, 'nessun byte di font nel progetto');
  assert.ok(!/sfnt|glyf/.test(text));
  const parsed = JSON.parse(text) as { fonts?: { id: string; name: string }[] };
  assert.deepEqual(parsed.fonts, [{ id, name: 'Cinzel personale' }]);
  assert.deepEqual(customFontsMeta(doc.design), [{ id, name: 'Cinzel personale' }]);
  // Riapertura in un browser senza il font
  const reopened = docFromFileText(text);
  assert.deepEqual(reopened.fonts, [{ id, name: 'Cinzel personale' }]);
  const missing = missingFonts(reopened.doc.design, new Set(FONTS.map((f) => f.id)));
  assert.deepEqual(missing, [id]);
  assert.match(missingFontMessage(id, 'Cinzel personale'), /Cinzel personale.*non è installato/);
  const ev = evaluate(reopened.doc, realTextPath());
  assert.equal(ev.canExport, false, 'esportazione bloccata');
  assert.match([...ev.errors, ev.summary, ...(ev.plan.ok ? [] : ev.plan.errors)].join(' ') + JSON.stringify(ev.plan.ok ? ev.plan.solid.blocking ?? [] : []), /font|carattere|Cinzel|non è installato|problem/i);
  const plan = planModel({ design: reopened.doc.design, name: 'x', textPath: realTextPath(), supports: [] });
  assert.ok(!plan.ok || (plan.solid.blocking?.length ?? 0) > 0 || !plan.readiness.canExport, 'il solido non viene costruito senza il font');
  // Un progetto di versioni precedenti (senza campo fonts) resta valido
  const legacy = JSON.parse(text) as Record<string, unknown>;
  delete legacy.fonts;
  assert.doesNotThrow(() => docFromFileText(JSON.stringify(legacy)));
  void docFromTemplate;
});
