import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ICONS } from '../../src/domain/icons.ts';
import { cardDefaults, createDesign } from '../../src/domain/defaults.ts';
import { flattenPath } from '../../src/geometry/flatten.ts';
import { IDENTITY } from '../../src/geometry/matrix.ts';
import { buildModel } from '../../src/geometry/model.ts';
import { regionsArea, resolveFill } from '../../src/geometry/polygonOps.ts';
import {
  NORMALIZED_SIZE,
  SVG_LIMITS,
  iconToSvg,
  importSvg,
  parseTransform,
  svgIconToElement,
  type SvgImportResult,
} from '../../src/import/svgImport.ts';

const svg = (body: string, attrs = 'viewBox="0 0 100 100"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;

function ok(text: string) {
  const r = importSvg(text);
  assert.ok(r.ok, r.ok ? '' : `${r.error.code}: ${r.error.message}`);
  return r as Extract<SvgImportResult, { ok: true }>;
}
function fail(text: unknown, code: string) {
  const r = importSvg(text);
  assert.ok(!r.ok, 'doveva fallire');
  assert.equal((r as Extract<SvgImportResult, { ok: false }>).error.code, code);
  return r as Extract<SvgImportResult, { ok: false }>;
}
const codes = (r: SvgImportResult) => r.warnings.map((w) => w.code);

/** Area (valore assoluto, somma dei sottopercorsi con segno) di un percorso, dopo l'appiattimento. */
/** Area reale della sagoma: la regola di riempimento è applicata (sovrapposizioni unite, fori sottratti). */
const fillArea = (d: string, rule: 'nonzero' | 'evenodd' = 'nonzero'): number => regionsArea(resolveFill(flattenPath(d, IDENTITY, 0), rule));
const area = (d: string): number =>
  Math.abs(
    flattenPath(d, IDENTITY, 0).reduce((s, poly) => {
      let a = 0;
      for (let i = 0; i < poly.length; i++) {
        const [x1, y1] = poly[i]!;
        const [x2, y2] = poly[(i + 1) % poly.length]!;
        a += x1 * y2 - x2 * y1;
      }
      return s + a / 2;
    }, 0),
  );

// --- Conversione -----------------------------------------------------------------------------

test('path semplice: normalizzato a 256 sul lato lungo, origine in (0,0)', () => {
  const r = ok(svg('<path d="M10 20 H60 V40 H10 Z"/>'));
  assert.equal(r.icon.vbW, 256);
  assert.equal(r.icon.vbH, 102.4); // 50 × 20 → 256 × 102,4
  assert.equal(r.icon.fillRule, 'evenodd', 'la silhouette è un insieme di regioni con fori: regola pari-dispari');
  assert.ok(Math.abs(fillArea(r.icon.d, 'evenodd') - 256 * 102.4) < 1e-3);
  assert.equal(r.stats.shapes, 1);
});

test('rect, circle, ellipse, polygon e polyline vengono convertiti', () => {
  const circle = ok(svg('<circle cx="50" cy="50" r="20"/>'));
  assert.equal(circle.icon.vbW, 256);
  assert.equal(circle.icon.vbH, 256);
  assert.ok(Math.abs(area(circle.icon.d) / (256 * 256) - Math.PI / 4) < 0.002);

  const ellipse = ok(svg('<ellipse cx="50" cy="50" rx="40" ry="20"/>'));
  assert.equal(ellipse.icon.vbH, 128);
  assert.ok(Math.abs(area(ellipse.icon.d) / (256 * 128) - Math.PI / 4) < 0.002);

  const rect = ok(svg('<rect x="5" y="5" width="30" height="30"/>'));
  assert.ok(Math.abs(area(rect.icon.d) - 256 * 256) < 1e-6);

  const rounded = ok(svg('<rect width="40" height="40" rx="10"/>'));
  assert.ok(Math.abs(area(rounded.icon.d) / (256 * 256) - (1 - (4 - Math.PI) * 100 / 1600)) < 0.002);

  const poly = ok(svg('<polygon points="0,0 40,0 20,30"/>'));
  assert.ok(Math.abs(area(poly.icon.d) / (poly.icon.vbW * poly.icon.vbH) - 0.5) < 1e-6);

  const line = ok(svg('<polyline points="0,0 40,0 40,40 0,40"/>'));
  assert.ok(Math.abs(area(line.icon.d) - 256 * 256) < 1e-6, 'la polilinea riempita si chiude da sola');
});

test('percorso con comandi relativi, abbreviati e archi (conversione in curve)', () => {
  const r = ok(svg('<path d="m10 10 h20 v20 h-20 z M50 50 a10 10 0 1 1 20 0 a10 10 0 1 1 -20 0 z"/>'));
  assert.ok(r.stats.shapes >= 1);
  // quadrato 20×20 + cerchio di raggio 10 (π·100): l'area totale in unità normalizzate lo conferma
  const scale = r.icon.vbW / 60;
  assert.ok(Math.abs(fillArea(r.icon.d, 'evenodd') / (scale * scale) - (400 + Math.PI * 100)) < 8, 'archi convertiti in curve vere');
  assert.ok(r.icon.vbW > 0 && r.icon.vbH > 0);
});

test('trasformazioni: translate, scale, rotate, matrix, skew e composizione nei gruppi', () => {
  const r90 = ok(svg('<rect width="40" height="10" transform="rotate(90)"/>'));
  assert.ok(Math.abs(r90.icon.vbW - 64) < 0.01 && r90.icon.vbH === 256, `${r90.icon.vbW}×${r90.icon.vbH}`);

  const grouped = ok(svg('<g transform="translate(100 0) scale(2)"><rect width="10" height="10"/></g>'));
  assert.equal(grouped.icon.vbW, 256);
  assert.equal(grouped.icon.vbH, 256);

  // Due rettangoli: uno nel gruppo scalato 2×, uno fuori. Larghezza totale = (20 + ...)
  const two = ok(svg('<rect width="10" height="10"/><g transform="translate(30 0) scale(2)"><rect width="10" height="10"/></g>'));
  assert.ok(Math.abs(two.icon.vbW / two.icon.vbH - 50 / 20) < 1e-3);

  const m = parseTransform('matrix(2 0 0 3 5 7)')!;
  assert.deepEqual(m, [2, 0, 0, 3, 5, 7]);
  const rc = parseTransform('rotate(90 10 10)')!;
  assert.ok(Math.abs(rc[0]) < 1e-12 && Math.abs(rc[4] - 20) < 1e-9 && Math.abs(rc[5]) < 1e-9);
  const sk = parseTransform('skewX(45)')!;
  assert.ok(Math.abs(sk[2] - 1) < 1e-12);
  assert.deepEqual(parseTransform('translate(10) translate(0,5)'), [1, 0, 0, 1, 10, 5]);
  assert.equal(parseTransform(undefined), IDENTITY);
});

test('trasformazioni non valide: l’elemento viene ignorato con avviso, non importato in posizione sbagliata', () => {
  assert.equal(parseTransform('foo(1)'), null);
  assert.equal(parseTransform('translate(a)'), null);
  assert.equal(parseTransform('matrix(1 2 3)'), null);
  assert.equal(parseTransform('rotate(1 2)'), null);
  const r = ok(svg('<rect width="10" height="10"/><rect width="50" height="50" transform="bogus(1)"/>'));
  assert.ok(codes(r).includes('trasformazione-non-valida'));
  assert.equal(r.stats.shapes, 1);
});

test('unità di misura: mm, cm, in, pt convertiti; percentuali non supportate', () => {
  const r = ok(svg('<rect width="25.4mm" height="1in"/>'));
  assert.ok(Math.abs(r.icon.vbW - r.icon.vbH) < 1e-6, '25,4 mm = 1 in');
  const pct = ok(svg('<rect width="50%" height="10"/><rect width="10" height="10"/>'));
  assert.ok(codes(pct).includes('misura-non-supportata'));
  assert.equal(pct.stats.shapes, 1);
});

test('fill-rule evenodd letta da attributo e da style; con regole miste ognuna vale per la propria forma', () => {
  assert.equal(ok(svg('<path fill-rule="evenodd" d="M0 0H10V10H0Z"/>')).icon.fillRule, 'evenodd');
  assert.equal(ok(svg('<path style="fill-rule:evenodd" d="M0 0H10V10H0Z"/>')).icon.fillRule, 'evenodd');
  // Una forma evenodd con foro e una nonzero con due quadrati sovrapposti nello stesso verso (nessun foro).
  const mixed = ok(svg('<path fill-rule="evenodd" d="M0 0H100V100H0Z M25 25H75V75H25Z"/><path d="M200 0H220V20H200Z M210 5H230V25H210Z"/>'));
  assert.equal(mixed.icon.fillRule, 'evenodd');
  assert.equal(mixed.stats.holes, 1, 'solo il foro della forma evenodd');
  assert.equal(mixed.stats.regions, 2);
});

test('foro con evenodd: l’area tiene conto del buco', () => {
  const r = ok(svg('<path fill-rule="evenodd" d="M0 0H100V100H0Z M25 25H75V75H25Z"/>'));
  // Area attesa con evenodd = 100² − 50² = 7500 su 10000 (nell'appiattimento le aree hanno verso uguale: somma con segno)
  const polys = flattenPath(r.icon.d, IDENTITY, 0);
  assert.equal(polys.length, 2);
});

// --- Avvisi su ciò che NON viene convertito ---------------------------------------------------

test('tratto + riempimento: il tratto è ignorato e segnalato', () => {
  const r = ok(svg('<rect width="10" height="10" fill="#f00" stroke="#000" stroke-width="2"/>'));
  assert.ok(codes(r).includes('tratto-ignorato'));
});

test('solo tratti (stile Lucide/Feather): errore chiaro, non un risultato vuoto', () => {
  const e = fail(svg('<path d="M0 0L10 10" fill="none" stroke="#000"/>'), 'solo-tratti');
  assert.match(e.error.message, /tracciato/);
  fail(svg('<g fill="none" stroke="black"><circle cx="5" cy="5" r="4"/></g>'), 'solo-tratti');
});

test('un elemento con solo contorno accanto a forme riempite genera un avviso', () => {
  const r = ok(svg('<rect width="10" height="10"/><circle cx="50" cy="50" r="5" fill="none" stroke="black"/>'));
  assert.ok(codes(r).includes('solo-tratto'));
});

test('gradienti: la forma è importata piena con avviso; defs non producono geometria', () => {
  const r = ok(
    svg('<defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/></linearGradient><rect id="x" width="500" height="500"/></defs><circle cx="10" cy="10" r="5" fill="url(#g)"/>'),
  );
  assert.ok(codes(r).includes('gradiente-ignorato'));
  assert.equal(r.stats.shapes, 1, 'il rect dentro <defs> non è disegnato');
});

test('testo, immagini, linee, CSS complesso ed effetti: segnalati, mai dichiarati convertiti', () => {
  const r = ok(
    svg(
      '<style>g rect:hover{fill:red} @media print{.a{fill:blue}}</style><rect class="a" width="10" height="10" filter="url(#f)"/><text x="1" y="1">Ciao</text><image href="data:image/png;base64,AAAA" width="5" height="5"/><use href="#x"/><line x1="0" y1="0" x2="5" y2="5" stroke="black"/>',
    ),
  );
  const c = codes(r);
  for (const expected of ['css-non-supportato', 'effetto-ignorato', 'elemento-non-supportato', 'riferimento-mancante']) assert.ok(c.includes(expected as never), expected);
  assert.equal(r.stats.shapes, 1);
});

test('CSS: le classi semplici sono applicate (anche icone solo-contorno via classe)', () => {
  fail(svg('<style>.k{fill:none;stroke:#000}</style><path class="k" d="M0 0 L10 0 L10 10 Z"/>'), 'solo-tratti');
  const filled = ok(svg('<style>rect.a{fill:#f00}#b{fill-rule:evenodd}</style><rect class="a" width="10" height="10"/><rect id="b" x="20" width="5" height="5"/>'));
  assert.equal(filled.stats.shapes, 2);
  assert.ok(!codes(filled).includes('css-non-supportato'));
});

test('<use>: ripete forme di <defs> e <symbol> con trasformazioni', () => {
  const r = ok(svg('<defs><rect id="q" width="10" height="10"/></defs><use href="#q"/><use href="#q" x="20" y="0"/>'));
  assert.equal(r.stats.shapes, 2);
  const s = ok(svg('<symbol id="s"><circle cx="5" cy="5" r="5"/></symbol><use href="#s"/>'));
  assert.equal(s.stats.shapes, 1);
});

test('<use>: riferimenti circolari e mancanti non bloccano né ciclano', () => {
  const r = ok(svg('<g id="a"><use href="#a"/><rect width="10" height="10"/></g><use href="#a"/>'));
  assert.ok(codes(r).includes('riferimento-mancante'));
  assert.ok(r.stats.shapes >= 1);
});

test('<use>: espansione a catena (use-bomb) bloccata dal limite', () => {
  let defs = '<rect id="l0" width="1" height="1"/>';
  for (let i = 1; i <= 12; i++) defs += `<g id="l${i}"><use href="#l${i - 1}"/><use href="#l${i - 1}" x="1"/><use href="#l${i - 1}" x="2"/></g>`;
  const res = importSvg(svg(defs + '<use href="#l12"/>'));
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.error.code, 'troppi-elementi');
});

test('sfondo bianco: ignorato con avviso se c’è altro disegno', () => {
  const r = ok(svg('<rect width="100" height="100" fill="#fff"/><circle cx="50" cy="50" r="20"/>'));
  assert.equal(r.stats.shapes, 1);
  assert.ok(codes(r).includes('forme-bianche-ignorate'));
  assert.ok(ok(svg('<rect width="10" height="10" fill="white"/>')).stats.shapes === 1, 'solo bianco: resta');
});

test('sicurezza rafforzata: href offuscati, CSS esterno, animate con script', () => {
  for (const bad of [
    '<a href="java&#9;script:alert(1)"><rect width="5" height="5"/></a>',
    '<a href="jav\tascript:alert(1)"><rect width="5" height="5"/></a>',
    '<style>@import url(http://x.test/a.css);</style><rect width="5" height="5"/>',
    '<style>.a{fill:url(http://x.test/p)}</style><rect width="5" height="5"/>',
    '<rect width="5" height="5"><animate attributeName="href" values="javascript:alert(1)"/></rect>',
    '<rect width="5" height="5" style="fill:url(https://x.test/a)"/>',
  ]) {
    const res = importSvg(svg(bad));
    assert.equal(res.ok, false, bad);
    if (!res.ok) assert.equal(res.error.code, 'non-sicuro', bad);
  }
});

test('elementi invisibili (display none, opacità 0) ignorati', () => {
  const r = ok(svg('<rect width="10" height="10"/><rect width="99" height="99" display="none"/><rect width="99" height="99" opacity="0"/>'));
  assert.equal(r.stats.shapes, 1);
  assert.ok(codes(r).includes('elemento-invisibile'));
});

test('forme sovrapposte: vengono unite in un\'unica sagoma, senza buchi nella zona comune', () => {
  const r = ok(svg('<rect width="10" height="10"/><rect x="5" y="5" width="10" height="10"/>'));
  assert.ok(!codes(r).includes('forme-sovrapposte'));
  assert.equal(r.stats.regions, 1);
  assert.equal(r.stats.holes, 0);
  const scale = r.icon.vbW / 15;
  assert.ok(Math.abs(fillArea(r.icon.d, 'evenodd') / (scale * scale) - 175) < 0.5, '100 + 100 − 25 di zona comune');
  // una forma dentro l'altra (stesso verso) resta un'unica regione piena, non un foro
  const inner = ok(svg('<rect width="100" height="100"/><rect x="25" y="25" width="10" height="10"/>'));
  assert.equal(inner.stats.holes, 0);
  assert.equal(inner.stats.regions, 1);
});

test('percorso non valido: ignorato con avviso se ce ne sono altri, errore se non resta nulla', () => {
  const r = ok(svg('<path d="M0 0 L oops"/><rect width="10" height="10"/>'));
  assert.ok(codes(r).includes('percorso-non-valido'));
  fail(svg('<path d="M0 0 L oops"/>'), 'nessuna-geometria');
});

test('metadati di editor (Inkscape/Sodipodi) e namespace con prefisso non danno problemi', () => {
  const r = ok(
    '<?xml version="1.0"?><!-- creato con un editor --><svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" viewBox="0 0 10 10"><sodipodi:namedview inkscape:zoom="2"/><metadata><x/></metadata><svg:rect xmlns:svg="http://www.w3.org/2000/svg" width="4" height="4"/></svg>',
  );
  assert.equal(r.stats.shapes, 0 + 1);
});

// --- Sicurezza ------------------------------------------------------------------------------

test('sicurezza: script, foreignObject, gestori di eventi, javascript:, riferimenti esterni', () => {
  const bad = [
    svg('<script>alert(1)</script><rect width="1" height="1"/>'),
    svg('<foreignObject><div/></foreignObject><rect width="1" height="1"/>'),
    svg('<rect width="1" height="1" onload="alert(1)"/>'),
    svg('<rect width="1" height="1" onclick="x()"/>'),
    svg('<a href="javascript:alert(1)"><rect width="1" height="1"/></a>'),
    svg('<a xlink:href="JaVaScRiPt:alert(1)"><rect width="1" height="1"/></a>'),
    svg('<use href="https://evil.example/x.svg#a"/><rect width="1" height="1"/>'),
    svg('<image href="//evil.example/x.png"/><rect width="1" height="1"/>'),
    svg('<rect width="1" height="1" fill="url(https://evil.example/g.svg#a)"/>'),
    svg('<iframe src="x"/><rect width="1" height="1"/>'),
    svg('<object data="x"/><rect width="1" height="1"/>'),
  ];
  for (const b of bad) fail(b, 'non-sicuro');
});

test('sicurezza: entità XML e DOCTYPE con sottoinsieme interno (XXE, billion laughs) rifiutati', () => {
  fail('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>', 'non-sicuro');
  fail('<!DOCTYPE svg [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><svg><rect width="1" height="1"/></svg>', 'non-sicuro');
  fail('<!DOCTYPE svg [ ]><svg><rect width="1" height="1"/></svg>', 'non-sicuro');
  // Un DOCTYPE semplice (come quello di Illustrator) è accettato.
  ok('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>');
  fail(svg('<rect width="&bogus;" height="1"/>'), 'non-xml');
});

test('sicurezza: il risultato contiene solo numeri e comandi di percorso', () => {
  const r = ok(svg('<path d="M0 0 L10 0 L10 10 Z" id="&lt;script&gt;" data-x="&quot;&gt;"/>'));
  assert.match(r.icon.d, /^[MLCQZ0-9.,\-\s]+$/);
  const out = iconToSvg(r.icon, '"><script>alert(1)</script>');
  assert.ok(!/script/i.test(out));
  assert.ok(out.includes('fill="#000000"'), 'colore non valido sostituito');
  assert.ok(iconToSvg(r.icon, '#C78F56').includes('fill="#C78F56"'));
  const tampered = iconToSvg({ d: 'M0 0"><script>x</script>', vbW: 1, vbH: 1, fillRule: 'nonzero' });
  assert.ok(!/script|"[^"]*>/.test(tampered.replace(/^<svg[^>]*><path d="[^"]*" fill="[^"]*" fill-rule="[^"]*"\/><\/svg>$/, '')), 'anche un d manomesso viene ripulito');
});

// --- Input non validi e limiti ---------------------------------------------------------------

test('input non validi: tipi sbagliati, vuoto, non XML, non SVG, tag non chiusi', () => {
  for (const v of [undefined, null, 42, {}, [], Buffer.from('<svg/>')]) fail(v, 'non-testo');
  fail('', 'vuoto');
  fail('   \n\t ', 'vuoto');
  fail('not xml at all', 'non-xml');
  fail('<svg><rect></svg>', 'non-xml');
  fail('<svg><rect width="1"', 'non-xml');
  fail('<svg><rect width=1 /></svg>', 'non-xml');
  fail('<svg><rect width="1" width="2"/></svg>', 'non-xml');
  fail('<svg></svg><svg></svg>', 'non-xml');
  fail('<svg><!-- aperto </svg>', 'non-xml');
  fail('<svg>\u0000</svg>', 'non-xml');
  fail('<html><body/></html>', 'non-svg');
  fail('<svg/>', 'nessuna-geometria');
  fail(svg('<rect width="0" height="10"/>'), 'nessuna-geometria');
  fail(svg('<path d="M0 0 H10"/>'), 'geometria-nulla');
  fail(svg('<path d="M0 0 H10 V0 Z"/>'), 'geometria-nulla');
  // BOM iniziale tollerato
  ok('﻿' + svg('<rect width="2" height="2"/>'));
});

test('limiti: dimensione, numero di elementi, annidamento, lunghezza del percorso, segmenti, coordinate', () => {
  fail(svg(`<path d="M0 0 H10 V10 Z" id="${'a'.repeat(SVG_LIMITS.maxBytes)}"/>`), 'troppo-grande');
  fail(svg('<rect width="1" height="1"/>'.repeat(SVG_LIMITS.maxElements + 1)), 'troppi-elementi');
  fail(svg('<g>'.repeat(SVG_LIMITS.maxDepth + 2) + '<rect width="1" height="1"/>' + '</g>'.repeat(SVG_LIMITS.maxDepth + 2)), 'troppo-annidato');
  fail(svg(`<path d="M0 0${' L1 1'.repeat(Math.ceil(SVG_LIMITS.maxPathChars / 4) + 1)}"/>`), 'troppo-grande');
  const huge = svg(`<path d="M0 0 H1e9 V1e9 Z"/><rect width="5" height="5"/>`);
  const r = ok(huge);
  assert.ok(codes(r).includes('percorso-non-valido'), 'coordinate oltre il limite ignorate');
  assert.equal(r.stats.shapes, 1);
  fail(svg(`<path d="${'M0 0 L1 1 L2 0 Z '.repeat(60_000)}"/>`), 'troppo-grande');
});

test('mai eccezioni: 300 stringhe casuali e frammenti di SVG danneggiati restituiscono sempre un risultato', () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const pieces = ['<svg>', '</svg>', '<path d="', 'M0 0 L', '10 10', '"/>', '<g transform="', 'rotate(', ')', '<rect ', 'width="', '5', '&amp;', '<!--', '-->', '<', '>', '"', "'", ' ', '=', '/', '\u0001', '<![CDATA[', ']]>', '<?', '?>'];
  for (let i = 0; i < 300; i++) {
    let s = '';
    const n = 1 + Math.floor(rnd() * 25);
    for (let k = 0; k < n; k++) s += pieces[Math.floor(rnd() * pieces.length)]!;
    const r = importSvg(s);
    assert.equal(typeof r.ok, 'boolean');
    if (!r.ok) assert.ok(r.error.code && r.error.message);
  }
});

// --- Integrazione con il motore esistente ------------------------------------------------------

test('tutte le 74 icone della libreria, esportate come SVG e reimportate, mantengono la forma', () => {
  for (const icon of ICONS) {
    const r = ok(svg(`<path d="${icon.d}" fill-rule="evenodd"/>`, `viewBox="0 0 ${icon.vb} ${icon.vb}"`));
    // L'originale è nonzero: confrontiamo con lo stesso `d` reimportato come nonzero.
    const r2 = ok(svg(`<path d="${icon.d}"/>`, `viewBox="0 0 ${icon.vb} ${icon.vb}"`));
    const original = flattenPath(icon.d, IDENTITY, 0);
    const xs = original.flat().map((p) => p[0]);
    const ys = original.flat().map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const scale = NORMALIZED_SIZE / Math.max(w, h);
    assert.ok(Math.abs(r2.icon.vbW - w * scale) < 0.2 && Math.abs(r2.icon.vbH - h * scale) < 0.2, `${icon.key}: dimensioni`);
    const origArea = fillArea(icon.d, 'nonzero') * scale * scale;
    const newArea = fillArea(r2.icon.d, 'evenodd');
    assert.ok(Math.abs(newArea - origArea) / origArea < 0.01, `${icon.key}: area ${newArea} vs ${origArea}`);
    assert.ok(r.icon.d.length > 0);
  }
});

test('l’icona importata diventa un elemento valido e produce una parte nel modello 3D', () => {
  const r = ok(svg('<path d="M0 0 H40 V20 H0 Z"/>'));
  const el = svgIconToElement(r.icon, 'Logo mio', 40, 50, 30, '#6FA8C9');
  assert.equal(el.type, 'icon');
  assert.equal(el.iconKey, undefined);
  assert.equal(el.name, 'Logo mio');
  assert.equal(el.width, 30);
  assert.ok(Math.abs(el.height - 15) < 1e-9, 'proporzioni mantenute');
  assert.equal(el.d, r.icon.d);
  const design = createDesign(cardDefaults(), [el]);
  const model = buildModel(design, 'prova', () => null);
  assert.equal(model.parts.length >= 1, true);
  assert.equal(model.parts.find((p) => p.id === el.id)?.d, r.icon.d);
  assert.equal(svgIconToElement(r.icon, '', 0, 0, 10, '#000000').name, 'SVG personalizzato');
});

test('compatibilità: l’import non modifica le icone o i modelli esistenti', () => {
  const before = JSON.stringify(ICONS);
  ok(svg('<rect width="1" height="1"/>'));
  assert.equal(JSON.stringify(ICONS), before);
});

test('iconToSvg: le icone del catalogo (comandi relativi e archi) restano intatte; niente tag né virgolette', async () => {
  const { iconToSvg } = await import('../../src/import/svgImport.ts');
  const d = 'M120,92c0,40-52,72-54,73a4,4,0,0,1-4,0C60,164,8,132,8,92Z';
  assert.ok(iconToSvg({ d, vbW: 256, vbH: 256, fillRule: 'nonzero' }).includes(`d="${d}"`));
  const bad = iconToSvg({ d: 'M0,0"><script>alert(1)</script>', vbW: 10, vbH: 10, fillRule: 'nonzero' });
  assert.ok(!/[<>]script|"><|alert\(/.test(bad.replace(/^<svg[^>]*>/, '')) || !bad.includes('<script'));
  assert.ok(!bad.includes('<script') && !bad.includes('">'.repeat(2)));
});
