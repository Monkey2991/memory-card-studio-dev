import assert from 'node:assert/strict';
import test from 'node:test';
import { textElement } from '../../src/domain/defaults.ts';
import { TEMPLATES } from '../../src/domain/templates.ts';
import {
  addElement, defaultSupports, docFromTemplate, duplicateElement, moveElement, newDoc, removeElement,
  sanitizeSupports, setBorder, setCard, setFrame, setSupport, setSupportParam, updateElement,
} from '../../src/app/appState.ts';
import { Store } from '../../src/app/store.ts';

test('appState: tutti i 16 modelli si aprono come documenti', () => {
  assert.equal(TEMPLATES.length, 16);
  for (const t of TEMPLATES) {
    const doc = docFromTemplate(t.id);
    assert.ok(doc, t.id);
    assert.equal(doc.templateId, t.id);
    assert.ok(doc.design.elements.length > 0);
  }
  assert.equal(docFromTemplate('non-esiste'), null);
});

test('appState: setCard limita i valori, aggiorna il formato e non modifica l\'ingresso', () => {
  const doc = newDoc();
  const before = JSON.stringify(doc);
  const a = setCard(doc, { width: 5000, height: 1 });
  assert.equal(a.design.card.width, 180);
  assert.equal(a.design.card.height, 20);
  assert.equal(a.design.card.preset, 'custom');
  assert.equal(setCard(doc, { width: 70, height: 100 }).design.card.preset, '70x100');
  assert.equal(setCard(doc, { width: NaN }).design.card.width, doc.design.card.width);
  assert.equal(setCard(doc, { baseThickness: 3, engraveDepth: 9 }).design.card.engraveDepth, 2.6);
  assert.equal(setCard(doc, { cornerRadius: 999 }).design.card.cornerRadius, 42.5);
  assert.equal(setCard(doc, { shape: 'cuore' }).design.card.shape, 'cuore');
  assert.equal(JSON.stringify(doc), before);
});

test('appState: bordo e cornice', () => {
  const doc = newDoc();
  assert.equal(setBorder(doc, { width: 99 }).design.card.border.width, 6);
  assert.equal(setBorder(doc, { enabled: false }).design.card.border.enabled, false);
  assert.equal(setFrame(doc, { style: 'doppia', inset: 0 }).design.card.frame.inset, 1);
  assert.equal(setFrame(doc, { style: 'doppia' }).design.card.frame.style, 'doppia');
});

test('appState: elementi (aggiungi, modifica, duplica, ordina, elimina)', () => {
  let doc = newDoc();
  const first = doc.design.elements[0]!;
  const extra = textElement('Ciao', 10, 10, 6, 'Nunito', '#112233');
  doc = addElement(doc, extra);
  assert.equal(doc.design.elements.length, 2);
  doc = updateElement(doc, extra.id, { x: 33, y: NaN, color: '#ABCDEF' });
  const upd = doc.design.elements[1]!;
  assert.equal(upd.x, 33);
  assert.equal(upd.y, 10, 'un numero non finito viene rifiutato');
  assert.equal(upd.color, '#ABCDEF');
  const dup = duplicateElement(doc, extra.id);
  assert.ok(dup.newId && dup.newId !== extra.id);
  assert.equal(dup.doc.design.elements.length, 3);
  assert.equal(duplicateElement(doc, 'xx').newId, null);
  doc = moveElement(doc, extra.id, -1);
  assert.equal(doc.design.elements[0]!.id, extra.id);
  assert.equal(moveElement(doc, extra.id, -1), doc, 'già in cima: nessun cambiamento');
  doc = removeElement(doc, first.id);
  assert.equal(doc.design.elements.length, 1);
});

test('appState: impostazioni dei supporti', () => {
  let doc = newDoc();
  doc = setSupport(doc, 'tavolo', { enabled: true, color: '#112233' });
  doc = setSupportParam(doc, 'tavolo', 'tiltDeg', 20);
  assert.deepEqual(doc.supports.tavolo.params, { tiltDeg: 20 });
  assert.equal(doc.supports.parete.enabled, false);
  doc = setSupportParam(doc, 'tavolo', 'tiltDeg', null);
  assert.deepEqual(doc.supports.tavolo.params, {});
});

test('appState: sanitizeSupports accetta il valido e SEGNALA lo scartato', () => {
  assert.deepEqual(sanitizeSupports(undefined), { supports: defaultSupports(), warnings: [] });
  const ok = sanitizeSupports({ tavolo: { enabled: true, color: '#aabbcc', params: { tiltDeg: 18, width: 'auto' }, orientation: 'in-uso' } });
  assert.deepEqual(ok.warnings, []);
  assert.equal(ok.supports.tavolo.color, '#AABBCC');
  assert.equal(ok.supports.tavolo.params.width, 'auto');
  const bad = sanitizeSupports({
    tavolo: { enabled: 'si', color: 'rosso', params: { tiltDeg: 'x', foo: 1 }, orientation: 'storto' },
    lampada: {},
    cavalletto: 5,
  });
  assert.equal(bad.supports.tavolo.enabled, false);
  assert.equal(bad.supports.tavolo.color, defaultSupports().tavolo.color);
  assert.ok(bad.warnings.length >= 6, bad.warnings.join('|'));
  assert.ok(bad.warnings.some((w) => w.includes('lampada')));
  assert.equal(sanitizeSupports('ciao').warnings.length, 1);
});

test('store: annulla, ripeti, modifiche non salvate e selezione', () => {
  let t = 0;
  const store = new Store(newDoc(), () => t);
  let notified = 0;
  store.subscribe(() => notified++);
  assert.equal(store.dirty, false);
  const id = store.snapshot.doc.design.elements[0]!.id;
  store.setUi({ selectedId: id });
  store.update((d) => setCard(d, { width: 70 }));
  assert.equal(store.dirty, true);
  assert.equal(store.snapshot.canUndo, true);
  store.undo();
  assert.equal(store.snapshot.doc.design.card.width, 85);
  assert.equal(store.dirty, false, 'tornando allo stato salvato non risulta modificato');
  assert.equal(store.snapshot.canRedo, true);
  store.redo();
  assert.equal(store.snapshot.doc.design.card.width, 70);
  store.markSaved();
  assert.equal(store.dirty, false);
  store.update((d) => removeElement(d, id));
  assert.equal(store.snapshot.ui.selectedId, null, 'l\'elemento eliminato non resta selezionato');
  store.undo();
  assert.equal(store.snapshot.doc.design.elements.length, 1);
  assert.ok(notified > 5);
});

test('store: le modifiche ravvicinate dello stesso campo sono un solo passo di annullamento', () => {
  let t = 0;
  const store = new Store(newDoc(), () => t);
  for (const w of [60, 61, 62, 63]) {
    t += 100;
    store.update((d) => setCard(d, { width: w }), 'larghezza');
  }
  store.undo();
  assert.equal(store.snapshot.doc.design.card.width, 85);
  assert.equal(store.snapshot.canUndo, false);
  t += 5000;
  store.update((d) => setCard(d, { width: 70 }), 'larghezza');
  t += 5000;
  store.update((d) => setCard(d, { width: 71 }), 'larghezza');
  store.undo();
  assert.equal(store.snapshot.doc.design.card.width, 70);
});

test('store: load azzera la cronologia e la selezione', () => {
  const store = new Store(newDoc());
  store.update((d) => setCard(d, { width: 70 }));
  store.load(docFromTemplate('nascita-benvenuto')!, true);
  assert.equal(store.snapshot.canUndo, false);
  assert.equal(store.dirty, false);
  store.load(newDoc(), false);
  assert.equal(store.dirty, true, 'un documento caricato come non salvato resta "modificato"');
});
