import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES } from '../../src/domain/catalog.ts';
import { renderCardSvg, renderCardSvgDocument } from '../../src/render/cardSvg.ts';
import type { TextPathProvider } from '../../src/geometry/textToPath.ts';
import type { Design } from '../../src/domain/types.ts';
import { readGoldenSvg } from '../helpers.ts';

/**
 * I tracciati dei testi dipendono dal font (opentype.js), che qui non c'è: li si prende dal
 * file originale, elemento per elemento. Tutto il resto (contorno, bordo, cornice, icone,
 * trasformazioni, ordine) deve coincidere con l'originale carattere per carattere.
 */
function providerFromGolden(design: Design, goldenSvg: string): TextPathProvider {
  const groups = [...goldenSvg.matchAll(/<g opacity="1">(.*?)<\/g>/g)].map((m) => m[1]!);
  const visible = design.elements.filter((e) => e.visible);
  assert.equal(groups.length, visible.length, 'un gruppo per elemento visibile');
  const byId = new Map<string, string>();
  visible.forEach((el, i) => {
    const d = groups[i]!.match(/^<path d="([^"]*)"/)?.[1];
    if (el.type === 'text' && d) byId.set(el.id, d);
  });
  return (el) => (byId.has(el.id) ? { d: byId.get(el.id)!, w: 1, h: 1 } : null);
}

for (const template of TEMPLATES) {
  test(`SVG di ${template.id} = SVG della build originale`, () => {
    const golden = readGoldenSvg(template.id);
    const design = template.build();
    const svg = renderCardSvgDocument(design, providerFromGolden(design, golden), 'R0');
    assert.equal(svg, golden);
  });
}

test('editor: elementi con data-el-id, opacità ridotta per "inciso", segnaposto foto', () => {
  const design = TEMPLATES.find((t) => t.id === 'animali-foto')!.build();
  design.elements[0]!.mode = 'inciso';
  const svg = renderCardSvg(design, {
    forExport: false,
    textPath: () => null,
    testId: 'editor-card-svg',
  });
  assert.match(svg, /data-testid="editor-card-svg"/);
  assert.match(svg, /data-el-id="/);
  assert.match(svg, /opacity="0.78"/);
  assert.match(svg, /Tocca per caricare/);
  assert.match(svg, /overflow:visible/);
});

test('export: la foto senza immagine non produce nulla', () => {
  const design = TEMPLATES.find((t) => t.id === 'animali-foto')!.build();
  const svg = renderCardSvg(design, { forExport: true, textPath: () => null });
  assert.doesNotMatch(svg, /Tocca per caricare/);
  assert.doesNotMatch(svg, /data-el-id/);
});

test('foto con immagine: clipPath e image con href', () => {
  const design = TEMPLATES.find((t) => t.id === 'animali-foto')!.build();
  const img = design.elements.find((e) => e.type === 'image')!;
  if (img.type === 'image') img.src = 'data:image/png;base64,AAAA';
  const svg = renderCardSvg(design, { forExport: true, uid: 'U', textPath: () => null });
  assert.match(svg, /<clipPath id="U-clip-/);
  assert.match(svg, /<image href="data:image\/png;base64,AAAA"/);
});

test('testo con font mancante: ripiego su <text> con tspan e testo con caratteri speciali', () => {
  const design = TEMPLATES.find((t) => t.id === 'nascita-benvenuto')!.build();
  const text = design.elements.find((e) => e.type === 'text')!;
  if (text.type === 'text') text.text = 'A & B <3';
  const svg = renderCardSvg(design, { forExport: true, textPath: () => null });
  assert.match(svg, /<tspan x="0"[^>]*>A &amp; B &lt;3<\/tspan>/);
});
