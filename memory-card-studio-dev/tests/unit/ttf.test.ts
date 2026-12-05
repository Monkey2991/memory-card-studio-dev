import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FONTS } from '../../src/domain/fonts.ts';
import { parseTtf } from '../../src/geometry/ttf.ts';
import { makeTextToPath } from '../../src/geometry/textToPath.ts';
import { textElement } from '../../src/domain/defaults.ts';
import { createDesign, cardDefaults } from '../../src/domain/defaults.ts';
import { buildModel } from '../../src/geometry/model.ts';
import { buildCardSolid } from '../../src/geometry/cardMesh.ts';

const dir = path.join(import.meta.dirname, '..', '..', 'public', 'fonts');
const load = (id: string) => {
  const b = fs.readFileSync(path.join(dir, `${id}.ttf`));
  return parseTtf(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
};
const OPTS = { kerning: true, letterSpacing: 0, features: { liga: false, rlig: false } };

test('ttf: tutti i font dell\'app si leggono e hanno metriche sensate', () => {
  for (const f of FONTS) {
    const font = load(f.id);
    assert.ok(font.numGlyphs > 50, f.id);
    assert.ok(font.unitsPerEm >= 256, f.id);
    assert.ok(font.ascender > 0 && font.descender < 0, f.id);
    assert.ok(font.glyphIndex('A'.codePointAt(0)!) > 0, `${f.id}: manca la A`);
    assert.ok(font.getAdvanceWidth('Ciao', 10, OPTS) > 5, f.id);
  }
});

test('ttf: la "O" ha due contorni (il foro), la "I" uno; i comandi sono finiti', () => {
  const font = load('Nunito');
  const countM = (t: string) => font.getPath(t, 0, 0, 100, OPTS).commands.filter((c) => c.type === 'M').length;
  assert.equal(countM('O'), 2);
  assert.equal(countM('I'), 1);
  for (const c of font.getPath('Àgy8', 0, 0, 50, OPTS).commands) {
    if (c.type !== 'Z') assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y));
  }
});

test('ttf: gli accenti italiani sono presenti (composti o semplici)', () => {
  const font = load('Fredoka');
  for (const ch of 'àèéìòùÀÈ') assert.ok(font.glyphIndex(ch.codePointAt(0)!) > 0, ch);
  assert.ok(font.getPath('è', 0, 0, 100, OPTS).commands.length > 10);
});

test('ttf: la spaziatura tra lettere allarga il testo', () => {
  const font = load('Nunito');
  const a = font.getAdvanceWidth('abc', 10, OPTS);
  const b = font.getAdvanceWidth('abc', 10, { ...OPTS, letterSpacing: 0.1 });
  assert.ok(Math.abs(b - a - 3) < 1e-9);
});

test('ttf: un file non valido è rifiutato con un errore comprensibile', () => {
  assert.throws(() => parseTtf(new ArrayBuffer(4)), /Font non valido/);
  assert.throws(() => parseTtf(new Uint8Array(200).buffer), /Font non valido/);
});

test('ttf: il testo reale diventa geometria 3D chiusa (card con scritta in rilievo e incisa)', () => {
  const fonts = new Map(FONTS.map((f) => [f.id, load(f.id)]));
  const provider = makeTextToPath((id) => fonts.get(id));
  const design = createDesign(cardDefaults(), [
    textElement('Sofia', 42.5, 40, 14, 'Fredoka', '#E06D53'),
    textElement('Roma', 42.5, 80, 10, 'Cinzel', '#3B2A24', { mode: 'inciso' }),
  ]);
  const out = buildCardSolid(buildModel(design, 'Prova', provider));
  assert.ok(out.ok, out.ok ? '' : out.errors.join('; '));
  if (out.ok) {
    assert.equal(out.solid.parts.length, 3);
    assert.ok(out.solid.parts.every((p) => p.report.watertight && p.report.volume > 0));
  }
});
