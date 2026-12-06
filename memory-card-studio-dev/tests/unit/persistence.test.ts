import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { docFromTemplate, newDoc, setSupport } from '../../src/app/appState.ts';
import {
  clearDraft, deleteProject, docFromFileText, docToFileText, DRAFT_KEY, LIBRARY_KEY, listProjects,
  loadDraft, openProject, saveDraft, saveProject,
} from '../../src/app/persistence.ts';
import { INVALID_FILE_MESSAGE, serializeProject } from '../../src/export/projectFile.ts';
import { MemoryKv } from '../appHelpers.ts';

const golden = path.join(import.meta.dirname, '..', 'golden', 'export', 'Benvenuto_al_mondo.mcs.json');

test('file .mcs.json: salva e riapre forme, testi, icone, rilievi, incisioni e supporti', () => {
  let doc = docFromTemplate('nascita-benvenuto')!;
  doc = { ...doc, design: { ...doc.design, card: { ...doc.design.card, shape: 'cuore', cornerRadius: 9 } } };
  doc = setSupport(doc, 'cavalletto', { enabled: true, color: '#123456', params: { tiltDeg: 22 } });
  const back = docFromFileText(docToFileText(doc));
  assert.deepEqual(back.warnings, []);
  assert.deepEqual(back.doc, doc);
});

test('file .mcs.json: i file dell\'app originale e delle fasi precedenti (senza supporti) si aprono invariati', () => {
  const text = fs.readFileSync(golden, 'utf8');
  const { doc, warnings } = docFromFileText(text);
  assert.deepEqual(warnings, []);
  assert.equal(doc.supports.tavolo.enabled, false);
  const file = JSON.parse(text);
  assert.deepEqual(doc.design, file.design);
  // senza supporti il formato scritto è identico a quello esistente
  assert.equal(serializeProject({ name: file.name, category: file.category, template_id: file.template_id, design: file.design }), JSON.stringify({ app: file.app, version: 1, name: file.name, category: file.category, template_id: file.template_id, design: file.design }));
});

test('file .mcs.json: file non validi sono rifiutati con il messaggio dell\'app; supporti rovinati sono segnalati', () => {
  for (const bad of ['', 'non json', '{}', '{"app":"altro"}', JSON.stringify({ app: 'memory-card-studio', design: { card: {}, elements: [] } })]) {
    assert.throws(() => docFromFileText(bad), new RegExp(INVALID_FILE_MESSAGE.slice(0, 20)));
  }
  const file = JSON.parse(docToFileText(newDoc()));
  file.supports = { tavolo: { color: 'verde' }, strano: 1 };
  const r = docFromFileText(JSON.stringify(file));
  assert.ok(r.warnings.length >= 2);
});

test('bozza: salva, rilegge e cancella', () => {
  const kv = new MemoryKv();
  assert.equal(loadDraft(kv), null);
  const doc = docFromTemplate('eventi-laurea')!;
  assert.deepEqual(saveDraft(kv, doc, null, new Date('2026-12-05T10:00:00Z')), { ok: true });
  const d = loadDraft(kv);
  assert.ok(d && d.ok);
  if (d && d.ok) {
    assert.deepEqual(d.doc, doc);
    assert.equal(d.savedAt, '2026-12-05T10:00:00.000Z');
  }
  clearDraft(kv);
  assert.equal(loadDraft(kv), null);
});

test('bozza: errori di scrittura e dati rovinati non sono mai silenziosi', () => {
  const kv = new MemoryKv();
  kv.failWrites = true;
  const r = saveDraft(kv, newDoc());
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /Salvataggio locale non riuscito/);
  kv.failWrites = false;
  kv.silentlyDrop = true; // il browser dice ok ma non scrive
  const r2 = saveDraft(kv, newDoc());
  assert.equal(r2.ok, false);
  kv.silentlyDrop = false;
  kv.data.set(DRAFT_KEY, '{rotto');
  const d = loadDraft(kv);
  assert.ok(d && !d.ok);
});

test('archivio locale: salva, elenca, apre, aggiorna ed elimina', () => {
  const kv = new MemoryKv();
  const a = docFromTemplate('nascita-benvenuto')!;
  const b = docFromTemplate('amore-cuori')!;
  assert.deepEqual(saveProject(kv, 'a', a, new Date('2026-01-01T00:00:00Z')), { ok: true });
  assert.deepEqual(saveProject(kv, 'b', b, new Date('2026-02-01T00:00:00Z')), { ok: true });
  const l = listProjects(kv);
  assert.ok(l.ok);
  if (l.ok) assert.deepEqual(l.entries.map((e) => e.id), ['b', 'a'], 'il più recente per primo');
  const o = openProject(kv, 'a');
  assert.ok(o.ok);
  if (o.ok) assert.deepEqual(o.doc, a);
  saveProject(kv, 'a', { ...a, name: 'Rinominato' }, new Date('2026-03-01T00:00:00Z'));
  const l2 = listProjects(kv);
  if (l2.ok) assert.equal(l2.entries.length, 2);
  assert.equal(openProject(kv, 'zz').ok, false);
  assert.deepEqual(deleteProject(kv, 'a'), { ok: true });
  const l3 = listProjects(kv);
  if (l3.ok) assert.deepEqual(l3.entries.map((e) => e.id), ['b']);
});

test('archivio locale: un archivio rovinato non viene sovrascritto', () => {
  const kv = new MemoryKv();
  kv.data.set(LIBRARY_KEY, '{non valido');
  const r = saveProject(kv, 'a', newDoc());
  assert.equal(r.ok, false);
  assert.equal(kv.data.get(LIBRARY_KEY), '{non valido', 'i dati originali restano com\'erano');
  assert.equal(listProjects(kv).ok, false);
});

test('la bozza ricorda il progetto a cui appartiene: dopo il riavvio «Salva» aggiorna invece di duplicare', () => {
  const kv = new MemoryKv();
  const doc = newDoc();
  assert.deepEqual(saveProject(kv, 'p1', doc), { ok: true });
  assert.deepEqual(saveDraft(kv, { ...doc, name: 'Modificato' }, 'p1'), { ok: true });
  const d = loadDraft(kv);
  assert.ok(d && d.ok);
  assert.equal(d.projectId, 'p1');
  assert.deepEqual(saveProject(kv, d.projectId!, d.doc), { ok: true });
  const list = listProjects(kv);
  assert.ok(list.ok);
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0]!.name, 'Modificato');
  // una bozza vecchia, senza progetto, resta leggibile
  kv.setItem('mcs:draft', JSON.stringify({ savedAt: 'x', file: docToFileText(doc) }));
  const old = loadDraft(kv);
  assert.ok(old && old.ok && old.projectId === null);
});
