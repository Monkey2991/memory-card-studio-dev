import assert from 'node:assert/strict';
import test from 'node:test';
import { cardDefaults, createDesign, textElement } from '../../src/domain/defaults.ts';
import { buildCardSolid } from '../../src/geometry/cardMesh.ts';
import { buildModel } from '../../src/geometry/model.ts';
import { realTextPath } from '../appHelpers.ts';

const tp = realTextPath();
const solidOf = (text: string, font: string, size: number) =>
  buildCardSolid(buildModel(createDesign(cardDefaults(), [textElement(text, 42.5, 60, size, font, '#112233')]), 'prova', tp));

// Regressioni trovate con i contorni reali dei font (Fase 6): lati di pochi nanometri e vertici
// quasi sopra un lato facevano fallire l'unione dei contorni o la triangolazione.
test('font reali: lettere che si sfiorano ("au" in Nunito) producono un solido chiuso', () => {
  for (const text of ['au', 'ur', 'Laurea']) {
    const r = solidOf(text, 'Nunito', 4.5);
    assert.ok(r.ok, `${text}: ${r.ok ? '' : r.errors.join('; ')}`);
    if (r.ok) assert.ok(r.solid.parts.every((p) => p.report.watertight && p.report.volume > 0));
  }
});

test('font reali: la "M" di Cinzel e la "w" di GreatVibes producono un solido chiuso', () => {
  for (const [text, font] of [['M', 'Cinzel'], ['w', 'GreatVibes'], ['q', 'AmaticSC']] as const) {
    const r = solidOf(text, font, 14);
    assert.ok(r.ok, `${font} ${text}: ${r.ok ? '' : r.errors.join('; ')}`);
  }
});

test('font reali: ogni carattere comune di ogni font dell\'app si converte in un solido chiuso', () => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789&àèéìòù,.!?-';
  const fonts = ['Fredoka', 'Nunito', 'Pacifico', 'GreatVibes', 'DancingScript', 'Lobster', 'PlayfairDisplay', 'Cinzel', 'Comfortaa', 'AmaticSC'];
  const bad: string[] = [];
  for (const font of fonts) for (const ch of chars) if (!solidOf(ch, font, 14).ok) bad.push(`${font}:${ch}`);
  assert.deepEqual(bad, []);
});
