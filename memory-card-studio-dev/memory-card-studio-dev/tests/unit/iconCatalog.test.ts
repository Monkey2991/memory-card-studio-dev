import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iconElement } from '../../src/domain/defaults.ts';
import { ICONS } from '../../src/domain/icons.ts';
import type { IconInfo } from '../../src/domain/types.ts';
import {
  CUSTOM_CATEGORY,
  ICON_CATEGORIES,
  ICON_META,
  catalogIconToElement,
  categoryCounts,
  createCatalog,
  editDistance,
  iconsByKeys,
  normalizeText,
  pushRecent,
  searchIcons,
  toggleFavorite,
  withCustomIcons,
} from '../../src/domain/iconCatalog.ts';
import { importSvg } from '../../src/import/svgImport.ts';

const catalog = createCatalog();
const keysOf = (r: ReturnType<typeof searchIcons>) => r.hits.map((h) => h.icon.key);
const first = (text: string) => keysOf(searchIcons(catalog, { text }))[0];

// --- Integrità dei dati ------------------------------------------------------------------------

test('integrità: ogni icona della libreria ha metadati, categorie valide e parole chiave', () => {
  const valid = new Set(ICON_CATEGORIES.map((c) => c.id));
  const missing = ICONS.filter((i) => !(i.key in ICON_META)).map((i) => i.key);
  assert.deepEqual(missing, [], `icone senza metadati: ${missing}`);
  const orphans = Object.keys(ICON_META).filter((k) => !ICONS.some((i) => i.key === k));
  assert.deepEqual(orphans, [], `metadati per icone inesistenti: ${orphans}`);
  for (const icon of catalog.icons) {
    assert.ok(icon.categories.length >= 1, `${icon.key}: nessuna categoria`);
    for (const c of icon.categories) assert.ok(valid.has(c), `${icon.key}: categoria sconosciuta ${c}`);
    assert.ok(icon.keywords.length >= 2, `${icon.key}: poche parole chiave`);
    for (const k of icon.keywords) assert.equal(k, normalizeText(k), `${icon.key}: parola chiave non normalizzata "${k}"`);
  }
});

test('integrità: chiavi uniche, 74 icone invariate, categorie senza duplicati', () => {
  assert.equal(catalog.icons.length, ICONS.length);
  assert.equal(new Set(catalog.icons.map((i) => i.key)).size, ICONS.length);
  assert.equal(new Set(ICON_CATEGORIES.map((c) => c.id)).size, ICON_CATEGORIES.length);
  for (const [i, icon] of ICONS.entries()) {
    const c = catalog.icons[i]!;
    assert.equal(c.key, icon.key);
    assert.equal(c.d, icon.d, `${icon.key}: il percorso non deve cambiare`);
    assert.equal(c.group, icon.group);
    assert.equal(c.vbW, icon.vb);
  }
});

test('categorie richieste: tutte presenti; quelle ancora povere sono visibili nei conteggi', () => {
  const ids = ICON_CATEGORIES.map((c) => c.id);
  for (const id of ['animali', 'orsetti', 'stelle', 'lune', 'giochi', 'simboli', 'casa-famiglia', 'neonati', 'decorazioni']) {
    assert.ok(ids.includes(id), id);
  }
  const counts = Object.fromEntries(categoryCounts(catalog).map((c) => [c.id, c.count]));
  for (const id of ['animali', 'stelle', 'lune', 'giochi', 'simboli', 'casa-famiglia', 'neonati', 'decorazioni']) {
    assert.ok(counts[id]! >= 1, `${id}: vuota`);
  }
  assert.equal(counts[CUSTOM_CATEGORY], 0, 'nessuna icona personalizzata di partenza');
  assert.ok(counts['animali']! >= 7);
});

test('icone senza metadati: categoria di ripiego dal gruppo e ricerca per etichetta', () => {
  const extra: IconInfo = { key: 'nuova-icona', label: 'Dinosauro', group: 'animali', vb: 256, d: 'M0 0H10V10Z' };
  const c = createCatalog([...ICONS, extra]);
  const hit = searchIcons(c, { text: 'dinosauro' }).hits[0]!;
  assert.equal(hit.icon.key, 'nuova-icona');
  assert.deepEqual(hit.icon.categories, ['animali']);
});

// --- Normalizzazione e distanza ---------------------------------------------------------------

test('normalizeText: maiuscole, accenti, apostrofi, punteggiatura, spazi', () => {
  assert.equal(normalizeText('  Caffè   Già! '), 'caffe gia');
  assert.equal(normalizeText("L'ÀNCORA, sì"), 'l ancora si');
  assert.equal(normalizeText('Zampetta—Ü'), 'zampetta u');
  assert.equal(normalizeText(''), '');
  assert.equal(normalizeText('???'), '');
});

test('editDistance: basi e taglio', () => {
  assert.equal(editDistance('gatto', 'gatto'), 0);
  assert.equal(editDistance('gato', 'gatto'), 1);
  assert.equal(editDistance('gatto', 'gotto'), 1);
  assert.equal(editDistance('cane', 'casa', 2), 2);
  assert.ok(editDistance('abcdefgh', 'z', 2) > 2);
});

// --- Ricerca ----------------------------------------------------------------------------------

test('ricerca: l’etichetta esatta vince, poi sinonimi italiani', () => {
  assert.equal(first('cane'), 'dog');
  assert.equal(first('gatto'), 'cat');
  assert.equal(first('luna'), 'moon');
  assert.equal(first('Carrozzina'), 'baby-carriage');
  assert.equal(first('quadrifoglio'), 'clover');
  assert.ok(keysOf(searchIcons(catalog, { text: 'cane' })).includes('paw-print'), 'la zampa è collegata al cane');
  assert.ok(keysOf(searchIcons(catalog, { text: 'cagnolino' })).includes('dog'), 'sinonimo');
  assert.ok(keysOf(searchIcons(catalog, { text: 'passeggino' })).includes('baby-carriage'));
  assert.ok(keysOf(searchIcons(catalog, { text: 'nozze' })).includes('anelli'));
});

test('ricerca: senza accenti, maiuscole e punteggiatura', () => {
  assert.equal(first('CAFFE'), 'coffee');
  assert.equal(first('caffè'), 'coffee');
  assert.equal(first('  bebè!! '), 'baby');
  assert.equal(first('tè'), 'coffee');
});

test('ricerca: più parole (tutte devono combaciare) e frasi', () => {
  assert.equal(first('fiocco di neve'), 'snowflake');
  assert.equal(first('luna stelle'), 'moon-stars');
  assert.equal(searchIcons(catalog, { text: 'cane volante spaziale' }).total, 0);
  assert.equal(first('ninna nanna'), 'moon-stars');
});

test('ricerca: prefissi, sottostringhe e piccoli errori di battitura', () => {
  assert.ok(keysOf(searchIcons(catalog, { text: 'coni' })).includes('rabbit'), 'prefisso di "coniglio"');
  assert.equal(first('gato'), 'cat', 'errore di battitura');
  assert.equal(first('farfala'), 'butterfly');
  assert.equal(first('coniglo'), 'rabbit');
  assert.equal(searchIcons(catalog, { text: 'xyzzyq' }).total, 0);
  assert.equal(searchIcons(catalog, { text: 'ab' }).hits.every((h) => h.score > 0), true);
});

test('ricerca: ordine per pertinenza stabile e punteggi decrescenti', () => {
  const r = searchIcons(catalog, { text: 'cuore' });
  const scores = r.hits.map((h) => h.score);
  assert.deepEqual([...scores].sort((a, b) => b - a), scores);
  assert.ok(r.total >= 4);
  assert.deepEqual(keysOf(r), keysOf(searchIcons(catalog, { text: 'cuore' })), 'ripetibile');
});

test('filtri: per categoria, più categorie (unione), gruppo, combinati con il testo', () => {
  const animals = searchIcons(catalog, { categories: ['animali'] });
  assert.ok(keysOf(animals).includes('dog') && keysOf(animals).includes('butterfly'));
  assert.ok(animals.hits.every((h) => h.icon.categories.includes('animali')));
  assert.ok(!keysOf(animals).includes('moon'));

  const union = searchIcons(catalog, { categories: ['lune', 'orsetti'] });
  assert.deepEqual(new Set(keysOf(union)), new Set(['moon', 'moon-stars', 'orsetto']));

  const group = searchIcons(catalog, { groups: ['nascita'] });
  assert.ok(group.total >= 5 && group.hits.every((h) => h.icon.group === 'nascita'));

  const combo = searchIcons(catalog, { text: 'cane', categories: ['animali'] });
  assert.equal(keysOf(combo)[0], 'dog');
  assert.equal(searchIcons(catalog, { text: 'luna', categories: ['animali'] }).total, 0);
  assert.equal(searchIcons(catalog, { categories: ['inesistente'] }).total, 0);
  assert.equal(searchIcons(catalog, { source: 'personalizzata' }).total, 0);
  assert.equal(searchIcons(catalog, { source: 'libreria' }).total, ICONS.length);
});

test('senza testo né filtri: tutte le icone nell’ordine del catalogo; ordine alfabetico a richiesta', () => {
  const all = searchIcons(catalog);
  assert.equal(all.total, ICONS.length);
  assert.deepEqual(keysOf(all), ICONS.map((i) => i.key));
  const alpha = searchIcons(catalog, { sort: 'alfabetico' });
  const labels = alpha.hits.map((h) => h.icon.label);
  assert.deepEqual([...labels].sort((a, b) => a.localeCompare(b, 'it')), labels);
});

test('paginazione: le pagine concatenate coincidono con l’elenco completo; valori strani sono tollerati', () => {
  const all = keysOf(searchIcons(catalog, { text: 'cuore' }));
  const p1 = searchIcons(catalog, { text: 'cuore', limit: 2, offset: 0 });
  const p2 = searchIcons(catalog, { text: 'cuore', limit: 2, offset: 2 });
  const rest = searchIcons(catalog, { text: 'cuore', offset: 4 });
  assert.equal(p1.total, all.length);
  assert.deepEqual([...keysOf(p1), ...keysOf(p2), ...keysOf(rest)], all);
  assert.equal(searchIcons(catalog, { limit: 0 }).hits.length, 0);
  assert.equal(searchIcons(catalog, { offset: 9999 }).hits.length, 0);
  assert.equal(searchIcons(catalog, { limit: -3, offset: -5 }).hits.length, 0);
  assert.equal(searchIcons(catalog, { limit: Number.NaN }).hits.length, 0);
});

test('query strane non causano errori: tipi sbagliati, simboli, testo lunghissimo', () => {
  for (const text of [undefined, '', '   ', '!!!', '\u0000', 'a'.repeat(10_000), '🙂', '((('] as (string | undefined)[]) {
    const r = searchIcons(catalog, { text });
    assert.ok(Array.isArray(r.hits));
  }
  assert.equal(searchIcons(catalog, { text: 123 as unknown as string }).total, ICONS.length);
});

test('conteggi per categoria: coerenti con la ricerca e con il testo', () => {
  const counts = categoryCounts(catalog);
  assert.equal(counts.length, ICON_CATEGORIES.length);
  for (const c of counts) assert.equal(c.count, searchIcons(catalog, { categories: [c.id] }).total);
  const dogs = categoryCounts(catalog, 'cane');
  assert.ok(dogs.find((c) => c.id === 'animali')!.count >= 2);
  assert.equal(dogs.find((c) => c.id === 'lune')!.count, 0);
});

// --- Preferiti e recenti ---------------------------------------------------------------------

test('preferiti e recenti: funzioni pure, senza duplicati, con limite', () => {
  const fav = ['dog'];
  assert.deepEqual(toggleFavorite(fav, 'cat'), ['dog', 'cat']);
  assert.deepEqual(toggleFavorite(['dog', 'cat'], 'dog'), ['cat']);
  assert.deepEqual(fav, ['dog'], 'l’originale non cambia');
  assert.deepEqual(pushRecent(['a', 'b', 'c'], 'b'), ['b', 'a', 'c']);
  assert.deepEqual(pushRecent(['a', 'b'], 'c', 2), ['c', 'a']);
  assert.deepEqual(pushRecent([], 'x', 0), []);
  assert.deepEqual(iconsByKeys(catalog, ['cat', 'boh', 'dog']).map((i) => i.key), ['cat', 'dog']);
});

// --- Icone personalizzate e inserimento ---------------------------------------------------------

const svgResult = (body: string) => {
  const r = importSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`);
  assert.ok(r.ok);
  return r.ok ? r.icon : (undefined as never);
};

test('icone personalizzate: aggiunte in modo immutabile, ricercabili, con chiavi uniche', () => {
  const icon = svgResult('<rect width="40" height="20"/>');
  const c2 = withCustomIcons(catalog, [
    { label: 'Logo Rossi', svg: icon, keywords: ['Azienda', 'caffè'] },
    { label: 'Logo Rossi', svg: icon },
  ]);
  assert.equal(catalog.icons.length, ICONS.length, 'catalogo originale intatto');
  assert.equal(c2.icons.length, ICONS.length + 2);
  const customs = searchIcons(c2, { categories: [CUSTOM_CATEGORY] });
  assert.equal(customs.total, 2);
  assert.deepEqual(keysOf(customs), ['custom-logo-rossi', 'custom-logo-rossi-2']);
  assert.equal(keysOf(searchIcons(c2, { text: 'azienda' }))[0], 'custom-logo-rossi');
  assert.equal(searchIcons(c2, { text: 'rossi', source: 'personalizzata' }).total, 2);
  assert.equal(c2.byKey.get('custom-logo-rossi')!.vbH, icon.vbH);
  // Le icone della libreria continuano a essere trovate.
  assert.equal(keysOf(searchIcons(c2, { text: 'cane' }))[0], 'dog');
  // Etichette vuote o enormi
  const c3 = withCustomIcons(catalog, [{ label: '   ', svg: icon }, { label: 'x'.repeat(500), svg: icon }]);
  assert.equal(c3.icons[ICONS.length]!.label, 'SVG personalizzato');
  assert.ok(c3.icons[ICONS.length + 1]!.label.length <= 40);
});

test('inserimento: icona della libreria = iconElement esistente; personalizzata = SVG importato', () => {
  const lib = catalogIconToElement(catalog.byKey.get('dog')!, 10, 20, 25, '#C78F56');
  const ref = iconElement('dog', 10, 20, 25, '#C78F56');
  assert.deepEqual({ ...lib, id: '' }, { ...ref, id: '' });

  const icon = svgResult('<rect width="40" height="20"/>');
  const c2 = withCustomIcons(catalog, [{ label: 'Mio', svg: icon }]);
  const el = catalogIconToElement(c2.byKey.get('custom-mio')!, 5, 6, 30, '#000000');
  assert.equal(el.d, icon.d);
  assert.equal(el.iconKey, undefined);
  assert.equal(el.width, 30);
  assert.ok(Math.abs(el.height - 15) < 1e-9);
});

// --- Scalabilità ----------------------------------------------------------------------------------

test('scalabilità: 900 icone, 60 ricerche con risultati corretti e tempi ragionevoli', () => {
  const synthetic: IconInfo[] = [];
  const names = ['Albero', 'Barca', 'Casa', 'Delfino', 'Elefante', 'Fiore', 'Giraffa', 'Hotel', 'Isola', 'Leone'];
  for (let i = 0; i < 900; i++) {
    const base = names[i % names.length]!;
    synthetic.push({ key: `syn-${i}`, label: `${base} ${i}`, group: 'natura', vb: 256, d: 'M0 0H10V10Z' });
  }
  const big = createCatalog([...ICONS, ...synthetic]);
  assert.equal(big.icons.length, ICONS.length + 900);
  const t0 = performance.now();
  let found = 0;
  for (let i = 0; i < 60; i++) found += searchIcons(big, { text: names[i % names.length]!.toLowerCase(), limit: 50 }).hits.length;
  const ms = performance.now() - t0;
  assert.equal(found, 60 * 50);
  assert.ok(searchIcons(big, { text: 'giraffa 6' }).hits[0]!.icon.key === 'syn-6');
  assert.ok(ms < 5000, `troppo lento: ${ms.toFixed(0)} ms per 60 ricerche`);
});
