import assert from 'node:assert/strict';
import test from 'node:test';
import { addElement, newDoc } from '../../src/app/appState.ts';
import { evaluate } from '../../src/app/pipeline.ts';
import { flattenPath } from '../../src/geometry/flatten.ts';
import { IDENTITY } from '../../src/geometry/matrix.ts';
import { regionsArea, resolveFill } from '../../src/geometry/polygonOps.ts';
import { importSvg, svgIconToElement } from '../../src/import/svgImport.ts';
import { realTextPath } from '../appHelpers.ts';

const svg = (inner: string, attrs = 'viewBox="0 0 100 100"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${inner}</svg>`;
const good = (text: string) => {
  const r = importSvg(text);
  assert.equal(r.ok, true, r.ok ? '' : r.error.message);
  if (!r.ok) throw new Error('unreachable');
  return r;
};

test('anello: due cerchi concentrici diventano una regione con un foro', () => {
  const r = good(svg('<path fill-rule="evenodd" d="M50 10a40 40 0 1 0 0 80a40 40 0 1 0 0-80Z M50 30a20 20 0 1 1 0 40a20 20 0 1 1 0-40Z"/>'));
  assert.equal(r.stats.regions, 1);
  assert.equal(r.stats.holes, 1);
});

test('forma composta da tre tracciati e un gruppo trasformato: un\'unica sagoma senza fori spuri', () => {
  const r = good(svg('<rect x="10" y="10" width="40" height="40"/><circle cx="50" cy="50" r="25"/><g transform="translate(40 0) rotate(10 50 50)"><rect x="30" y="30" width="30" height="30"/></g>'));
  assert.equal(r.stats.regions, 1);
  assert.equal(r.stats.holes, 0);
});

test('forme separate restano regioni distinte', () => {
  const r = good(svg('<rect x="0" y="0" width="20" height="20"/><rect x="60" y="60" width="20" height="20"/>'));
  assert.equal(r.stats.regions, 2);
});

test('l\'area della sagoma in anteprima coincide con l\'area della geometria 3D costruita', () => {
  const r = good(svg('<path fill-rule="evenodd" d="M0 0H100V100H0Z M30 30H70V70H30Z"/><circle cx="50" cy="50" r="10"/>'));
  const el = svgIconToElement(r.icon, 'prova', 42.5, 60, 40, '#222222');
  const doc = addElement({ ...newDoc(), design: { ...newDoc().design, elements: [] } }, el);
  const ev = evaluate(doc, realTextPath());
  assert.equal(ev.canExport, true, ev.errors.join('|'));
  // area dell'anteprima (unità dell'icona) → mm²: (40 mm / lato lungo)²
  const previewArea = regionsArea(resolveFill(flattenPath(r.icon.d, IDENTITY, 0), 'evenodd'));
  const mm2 = previewArea * (40 / Math.max(r.icon.vbW, r.icon.vbH)) ** 2;
  const part = ev.card!.items.find((i) => /prova/.test(i.label));
  assert.ok(part, 'la parte dell\'icona è nella scena');
  let top = 0; // area della faccia superiore (z massimo) dalla mesh effettiva
  const { pos, tri } = part!.mesh;
  let zmax = -Infinity;
  for (let i = 2; i < pos.length; i += 3) zmax = Math.max(zmax, pos[i]!);
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t]! * 3, b = tri[t + 1]! * 3, c = tri[t + 2]! * 3;
    if (Math.abs(pos[a + 2]! - zmax) < 1e-6 && Math.abs(pos[b + 2]! - zmax) < 1e-6 && Math.abs(pos[c + 2]! - zmax) < 1e-6) {
      top += Math.abs((pos[b]! - pos[a]!) * (pos[c + 1]! - pos[a + 1]!) - (pos[c]! - pos[a]!) * (pos[b + 1]! - pos[a + 1]!)) / 2;
    }
  }
  assert.ok(Math.abs(top - mm2) / mm2 < 0.01, `anteprima ${mm2.toFixed(1)} mm² vs mesh ${top.toFixed(1)} mm²`);
});

test('file pericolosi o non validi: rifiutati senza eseguire nulla', () => {
  for (const bad of [
    svg('<script>alert(1)</script><rect width="10" height="10"/>'),
    svg('<rect width="10" height="10" onload="alert(1)"/>'),
    svg('<foreignObject><div>x</div></foreignObject>'),
    '<!DOCTYPE svg [<!ENTITY a "b">]><svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>',
    svg('<image href="https://example.com/x.png" width="10" height="10"/>'),
    'non è un svg',
    '',
  ]) {
    const r = importSvg(bad);
    assert.equal(r.ok, false, bad.slice(0, 40));
  }
});
