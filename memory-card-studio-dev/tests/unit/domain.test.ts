import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES } from '../../src/domain/catalog.ts';
import { CATEGORIES, getCategory } from '../../src/domain/categories.ts';
import { FONTS } from '../../src/domain/fonts.ts';
import { ICONS, ICON_GROUPS, getIcon } from '../../src/domain/icons.ts';
import { emptyDesign } from '../../src/domain/defaults.ts';
import { readGolden, withoutIds } from '../helpers.ts';

test('catalogo: 7 categorie, 16 template, 8 consigliati', () => {
  assert.equal(CATEGORIES.length, 7);
  assert.equal(TEMPLATES.length, 16);
  assert.equal(TEMPLATES.filter((t) => t.recommended).length, 8);
  for (const t of TEMPLATES) {
    assert.ok(CATEGORIES.some((c) => c.id === t.category), `categoria di ${t.id}`);
  }
});

test('categoria sconosciuta ricade su "eventi"', () => {
  assert.equal(getCategory('boh').id, 'eventi');
});

test('icone: 74 voci, 9 gruppi, chiavi uniche, tutte con percorso', () => {
  assert.equal(ICONS.length, 74);
  assert.equal(ICON_GROUPS.length, 9);
  assert.equal(new Set(ICONS.map((i) => i.key)).size, 74);
  for (const icon of ICONS) {
    assert.ok(icon.d.length > 10, icon.key);
    assert.equal(icon.vb, 256);
    assert.ok(ICON_GROUPS.some((g) => g.id === icon.group), `gruppo di ${icon.key}`);
  }
  for (const key of ['orsetto', 'anelli', 'piedini', 'cuori-doppi', 'baby-carriage']) {
    assert.ok(getIcon(key), key);
  }
});

test('font: 10 voci', () => {
  assert.equal(FONTS.length, 10);
  assert.deepEqual(FONTS[9], { id: 'AmaticSC', label: 'Amatic SC', style: 'Disegnato' });
});

test('ogni icona usata dai template esiste in libreria', () => {
  for (const t of TEMPLATES) {
    for (const el of t.build().elements) {
      if (el.type === 'icon') assert.ok(getIcon(el.iconKey!), `${t.id}: ${el.iconKey}`);
    }
  }
});

for (const template of TEMPLATES) {
  test(`template ${template.id} = progetto della build originale`, () => {
    const golden = readGolden(template.id);
    assert.equal(golden.template_id, template.id);
    assert.equal(golden.category, template.category);
    assert.equal(golden.name, template.name);
    assert.deepEqual(withoutIds(template.build()), withoutIds(golden.design));
  });
}

test('scheda vuota: un solo testo "Il tuo testo"', () => {
  const d = emptyDesign();
  assert.equal(d.elements.length, 1);
  assert.equal(d.elements[0]!.type, 'text');
});
