import assert from 'node:assert/strict';
import test from 'node:test';
import { addElement, docFromTemplate, newDoc } from '../../src/app/appState.ts';
import { evaluate } from '../../src/app/pipeline.ts';
import { exportFile } from '../../src/app/exporting.ts';
import { textElement } from '../../src/domain/defaults.ts';
import { TEMPLATES } from '../../src/domain/templates.ts';
import { resolveFill, resolveFillReport } from '../../src/geometry/polygonOps.ts';
import { realTextPath } from '../appHelpers.ts';

const textPath = realTextPath();
const empty = () => {
  const d = newDoc();
  return { ...d, design: { ...d.design, elements: [] } };
};

for (const t of TEMPLATES) {
  test(`modello «${t.name}»: costruzione ed esportazione ZIP con font reali`, async () => {
    const doc = docFromTemplate(t.id)!;
    const hasPlaceholder = doc.design.elements.some((e) => e.type === 'image');
    const ev = evaluate(doc, textPath);
    if (hasPlaceholder) {
      // Il segnaposto della foto non si stampa: l'esportazione resta bloccata finché non lo si sostituisce o nasconde.
      assert.equal(ev.canExport, false);
      assert.match(ev.checks.find((c) => c.id === 'card-bloccanti')?.detail ?? '', /segnaposto/);
      const hidden = { ...doc, design: { ...doc.design, elements: doc.design.elements.map((e) => (e.type === 'image' ? { ...e, visible: false } : e)) } };
      const ev2 = evaluate(hidden, textPath);
      assert.equal(ev2.canExport, true, ev2.errors.join(' | '));
      assert.ok((await exportFile('zip', ev2, hidden)).data.length > 1000);
      return;
    }
    assert.equal(ev.canExport, true, ev.errors.join(' | '));
    const zip = await exportFile('zip', ev, doc);
    assert.ok(zip.data.length > 1000);
  });
}

test('regressione: «Emma» e «mma» in Cinzel a 12 mm (lettere a pochi micron) si convertono', () => {
  for (const word of ['Emma', 'mma']) {
    const ev = evaluate(addElement(empty(), textElement(word, 45, 55, 12, 'Cinzel', '#000000')), textPath);
    assert.equal(ev.canExport, true, ev.errors.join(' | '));
  }
});

test('resolveFillReport coincide con resolveFill quando non serve il ripiego', () => {
  const square: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const a = resolveFill([square]);
  const b = resolveFillReport([square]);
  assert.equal(b.overlaps, 0);
  assert.deepEqual(b.regions, a);
});

test('testo con caratteri che il font non ha: card visibile ma esportazione bloccata con messaggio chiaro', () => {
  for (const txt of ['Ciao 😀', '日本語']) {
    const ev = evaluate(addElement(empty(), textElement(txt, 45, 55, 12, 'Nunito', '#000000')), textPath);
    assert.equal(ev.ok, true, 'la card resta costruita');
    assert.equal(ev.canExport, false);
    const c = ev.checks.find((k) => k.id === 'card-bloccanti');
    assert.equal(c?.status, 'errore');
    assert.match(c!.detail, /non ha/);
  }
});

test('testo vuoto: avviso e nessuna parte; testo con accenti italiani: nessun problema', () => {
  const vuoto = evaluate(addElement(empty(), textElement('', 45, 55, 12, 'Nunito', '#000000')), textPath);
  assert.equal(vuoto.canExport, true);
  assert.ok(vuoto.warnings.some((w) => /è vuoto/.test(w)));
  const it = evaluate(addElement(empty(), textElement('àèéìòù Perché? È già così', 42.5, 55, 4, 'Nunito', '#000000')), textPath);
  assert.equal(it.canExport, true, it.errors.join('|'));
});

test('elemento fuori dalla card: esportazione bloccata', () => {
  const ev = evaluate(addElement(empty(), textElement('FUORI', 500, 55, 12, 'Nunito', '#000000')), textPath);
  assert.equal(ev.canExport, false);
  assert.match(ev.checks.find((k) => k.id === 'card-bloccanti')?.detail ?? '', /sporge dal contorno/);
});
