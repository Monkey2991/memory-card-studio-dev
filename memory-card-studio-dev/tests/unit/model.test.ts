import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTextToPath, commandsToPath, estimateTextSize, type FontLike } from '../../src/geometry/textToPath.ts';
import { buildModel } from '../../src/geometry/model.ts';
import { readGolden } from '../helpers.ts';

/** Font finto: ogni carattere è un quadrato di lato 0,5 em. */
const stub: FontLike = {
  unitsPerEm: 1000,
  ascender: 800,
  descender: -200,
  getAdvanceWidth: (text, size) => text.length * 0.5 * size,
  getPath: (text, x, y, size) => ({
    commands: [...text].flatMap((_, i) => {
      const x0 = x + i * 0.5 * size;
      const s = 0.5 * size;
      return [
        { type: 'M' as const, x: x0, y },
        { type: 'L' as const, x: x0 + s, y },
        { type: 'L' as const, x: x0 + s, y: y - s },
        { type: 'L' as const, x: x0, y: y - s },
        { type: 'Z' as const },
      ];
    }),
  }),
};

test('commandsToPath: arrotonda a 3 decimali e gestisce numeri non finiti', () => {
  assert.equal(
    commandsToPath([{ type: 'M', x: 1.23456, y: NaN }, { type: 'Q', x1: 1, y1: 2, x: 3, y: 4 }, { type: 'Z' }]),
    'M1.235 0Q1 2 3 4Z',
  );
});

test('testo: senza font restituisce null; con font è centrato e ha le dimensioni attese', () => {
  const el = { text: 'ABCD', fontSize: 10, font: 'Nunito' } as never;
  assert.equal(makeTextToPath(() => undefined)(el), null);
  const tp = makeTextToPath(() => stub)(el)!;
  assert.ok(Math.abs(tp.w - 20) < 1e-9);
  assert.ok(tp.h > 0 && tp.d.startsWith('M'));
});

test('testo: la cache restituisce lo stesso oggetto e le righe vuote non producono tracciato', () => {
  let calls = 0;
  const provider = makeTextToPath(() => {
    calls++;
    return stub;
  });
  const el = { text: 'A\n\nB', fontSize: 6, font: 'Nunito' } as never;
  const a = provider(el)!;
  assert.equal(provider(el), a);
  assert.equal(calls, 2);
  assert.equal((a.d.match(/M/g) ?? []).length, 2);
});

test('stima della dimensione senza font', () => {
  assert.deepEqual(estimateTextSize({ text: 'abcd\nab', fontSize: 10, lineHeight: 1.5 }), { w: 22, h: 30 });
});

test('buildModel: parti, nomi e colori come nel 3MF dell’app originale', () => {
  const file = readGolden('nascita-benvenuto');
  const model = buildModel(file.design, file.name, makeTextToPath(() => stub));
  const names = ['Base', ...model.parts.map((p) => p.name)];
  assert.deepEqual(names, [
    'Base', 'Contorno', '1. Benvenuto al mondo', '2. Carrozzina', '3. Leonardo',
    '4. 12 marzo 2025', '5. Stella a 4 punte', '6. Stella a 4 punte', '7. Scintilla',
  ]);
  assert.deepEqual(model.parts.map((p) => p.color.toUpperCase()),
    ['#6FA8C9', '#6FA8C9', '#6FA8C9', '#3B2A24', '#3B2A24', '#D4A44C', '#D4A44C', '#D4A44C']);
  assert.equal(model.width, 85);
  assert.equal(model.height, 120);
  assert.equal(model.baseColor.toUpperCase(), '#FFFFFF');
});
