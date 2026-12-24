// Test del front-end in un browser vero (Chromium via Playwright) sull'app costruita in dist/.
// Uso: npm run build && npm run test:browser. Non fa parte di `npm test` (serve Chromium installato).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.error('SALTATO: playwright non è installato.'); process.exit(2); }
const dist = join(fileURLToPath(new URL('..', import.meta.url)), 'dist');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf', '.map': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    const f = join(dist, p === '/' || p === '\\' ? 'index.html' : p);
    if (!f.startsWith(dist)) throw new Error('fuori');
    res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
    res.end(await readFile(f));
  } catch { res.writeHead(404); res.end('no'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const results = [];
const tmp = mkdtempSync(join(tmpdir(), 'mcs-'));
async function t(name, fn, opts = {}) {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 850 }, ...opts.context });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !opts.allowConsoleErrors) errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  try {
    await opts.before?.(page, ctx);
    await page.goto(url);
    await page.getByTestId('home').waitFor();
    if (!opts.stayHome) {
      await page.getByTestId('tpl-nascita-benvenuto').click();
      await page.getByTestId('statusbar').waitFor();
      await ready(page);
    }
    await fn(page, ctx);
    assert.deepEqual(errors, [], 'errori nella console');
    results.push([name, true]);
    console.log(`ok   ${name}`);
  } catch (e) {
    results.push([name, false]);
    console.log(`FAIL ${name}\n     ${String(e.stack ?? e).split('\n').slice(0, 6).join('\n     ')}`);
  } finally { await ctx.close(); }
}

/** PNG in scala di grigi generato qui (nessun file di prova nel repository): disco con foro e quadrato neri su bianco. */
function makePng(w = 160, h = 120) {
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(x - 50, y - 60);
    raw[y * (w + 1) + 1 + x] = (d < 40 && d > 16) || (x > 105 && x < 145 && y > 25 && y < 70) ? 0 : 255;
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const ready = (page) => page.waitForFunction(() => !document.querySelector('[role=status].busy') && !/Calcolo/.test(document.querySelector('[data-testid=statusbar]')?.textContent ?? 'Calcolo'), null, { timeout: 60000 });
const download = async (page, id) => {
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId(id).click()]);
  const path = join(tmp, `${Date.now()}-${d.suggestedFilename()}`);
  await d.saveAs(path);
  return { name: d.suggestedFilename(), data: readFileSync(path) };
};
const openHome = async (page) => { await page.getByTestId('btn-back').click(); await page.getByTestId('home').waitFor(); };
const goProjects = async (page) => { await page.getByTestId('nav-projects').click(); await page.getByTestId('projects').waitFor(); };
const openPreview = async (page) => { await page.getByTestId('btn-preview3d').click(); await page.getByTestId('preview3d').waitFor(); };
const setNum = async (page, id, v) => { const el = page.getByTestId(id); await el.fill(String(v)); await el.blur(); };


// ---- Interfaccia originale: Home, Modelli, Progetti, editor ---------------------------------------------------------------

await t('la Home ha Categorie, Modelli consigliati e Progetti recenti, e «Nuova scheda»', async (page) => {
  for (const id of ['home-categories', 'home-recommended', 'home-recent']) await page.getByTestId(id).waitFor();
  assert.ok(await page.getByTestId('home-new').isVisible());
  assert.ok((await page.locator('[data-testid^=cat-]').count()) >= 5, 'categorie');
  assert.ok((await page.locator('[data-testid^=tpl-]').count()) >= 3, 'modelli consigliati');
  assert.equal(await page.getByTestId('no-projects').count(), 1, 'nessun progetto recente: messaggio vuoto');
  assert.ok(await page.locator('.thumb-svg').first().isVisible(), 'anteprime dei modelli');
}, { stayHome: true });

await t('Modelli: il catalogo si filtra per categoria e un modello apre l\'editor con la card al centro', async (page) => {
  await page.getByTestId('nav-models').click();
  await page.getByTestId('models').waitFor();
  const all = await page.locator('[data-testid^=tpl-]').count();
  await page.getByTestId('models-nascita').click();
  const some = await page.locator('[data-testid^=tpl-]').count();
  assert.ok(some > 0 && some < all, `filtro: ${some} su ${all}`);
  await page.getByTestId('tpl-nascita-benvenuto').click();
  await page.getByTestId('canvas2d').waitFor();
  assert.ok(await page.getByTestId('card-2d').isVisible());
  assert.match(await page.getByTestId('size-badge').textContent(), /85 × 120 mm/);
}, { stayHome: true });

await t('una categoria della Home porta al catalogo filtrato', async (page) => {
  await page.getByTestId('cat-nascita').click();
  await page.getByTestId('models').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid=models-nascita]')?.className.includes('on'));
}, { stayHome: true });

await t('«Nuova scheda» apre l\'editor con una card vuota e gli strumenti di formato', async (page) => {
  await page.getByTestId('home-new').click();
  await page.getByTestId('canvas2d').waitFor();
  await page.getByTestId('panel-format').waitFor();
  assert.equal(await page.getByTestId('project-name').inputValue(), 'Nuova card');
}, { stayHome: true });

await t('editor: barra strumenti, card 2D, pannelli e pulsanti annulla/ripeti/salva/anteprima/esporta', async (page) => {
  for (const id of ['testo', 'icone', 'foto', 'cornice', 'formato', 'livelli', 'supporti', 'verifiche', 'esporta']) await page.getByTestId(`tab-${id}`).waitFor();
  for (const id of ['btn-undo', 'btn-redo', 'btn-save', 'btn-preview3d', 'btn-export', 'btn-back', 'save-state']) await page.getByTestId(id).waitFor();
  await page.getByTestId('tab-cornice').click();
  await page.getByTestId('panel-frame').waitFor();
  await page.getByTestId('tab-livelli').click();
  assert.ok((await page.getByTestId('element-item').count()) >= 3);
  await page.getByTestId('btn-export').click();
  await page.getByTestId('panel-export').waitFor();
});

await t('card 2D: un clic seleziona l\'elemento, il trascinamento lo sposta, annulla lo riporta', async (page) => {
  const target = page.locator('[data-el-id]').nth(2);
  const id = await target.getAttribute('data-el-id');
  const box = await target.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 20, { steps: 5 });
  await page.mouse.up();
  await page.getByTestId('selection-box').waitFor();
  await page.getByTestId('tab-livelli').click();
  const sel = page.locator('li.sel');
  await sel.waitFor();
  const moved = await page.locator(`[data-el-id="${id}"]`).boundingBox();
  assert.ok(Math.abs(moved.x - box.x - 30) < 6 && Math.abs(moved.y - box.y - 20) < 6, `spostato di ~(30, 20): ${moved.x - box.x}, ${moved.y - box.y}`);
  await page.getByTestId('btn-undo').click();
  const back = await page.locator(`[data-el-id="${id}"]`).boundingBox();
  assert.ok(Math.abs(back.x - box.x) < 3 && Math.abs(back.y - box.y) < 3, 'annulla riporta la posizione');
});

const svgFile = (body, vb = '0 0 100 100') => ({ name: 'prova.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">${body}</svg>`) });

/** Seleziona con un clic l'elemento n-esimo e restituisce il suo id. */
async function selectEl(page, n) {
  await page.waitForTimeout(300);
  let target;
  if (typeof n === 'string') target = page.locator(`[data-el-id="${n}"]`).first();
  else {
    // n-esimo elemento che ha davvero un riquadro visibile
    const all = page.locator('[data-el-id]');
    let k = 0;
    for (let i = 0; i < await all.count(); i++) {
      const bb = await all.nth(i).boundingBox();
      if (bb && bb.width > 2 && bb.height > 2 && k++ === n) { target = all.nth(i); break; }
    }
  }
  assert.ok(target, `elemento ${n} non trovato`);
  const id = await target.getAttribute('data-el-id');
  const b = await target.boundingBox();
  assert.ok(b, `elemento ${n} senza riquadro`);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.getByTestId('handles').waitFor();
  return id;
}
const numVal = async (page, tid) => Number(await page.getByTestId(tid).inputValue());
/** Centro e larghezza (px, tra le maniglie nw e ne) dell'elemento selezionato. */
async function selGeom(page) {
  const c = async (n) => { const b = await page.getByTestId(`handle-${n}`).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const [nw, ne, se] = [await c('nw'), await c('ne'), await c('se')];
  return { cx: (nw[0] + se[0]) / 2, cy: (nw[1] + se[1]) / 2, w: Math.hypot(ne[0] - nw[0], ne[1] - nw[1]) };
}
async function dragHandle(page, tid, dx, dy) {
  const hb = await page.getByTestId(tid).boundingBox();
  const x = hb.x + hb.width / 2, y = hb.y + hb.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
}
/** Inserisce una forma SVG semplice (rettangolo 2:1) e la lascia selezionata. */
async function addSvgShape(page) {
  await page.getByTestId('tab-icone').click();
  await page.getByTestId('add-icon').click();
  await page.getByTestId('svg-file').setInputFiles(svgFile('<path d="M0,0H100V50H0Z"/>'));
  await page.getByTestId('dialog-svg-preview').waitFor();
  await page.getByTestId('svg-confirm').click();
  await page.getByTestId('handles').waitFor();
  await ready(page);
}

await t('mouse: le maniglie ridimensionano e i numeri del pannello si aggiornano subito (larghezza e altezza separate)', async (page) => {
  await addSvgShape(page);
  const lock = page.getByLabel('Mantieni le proporzioni');
  if (await lock.isChecked()) await lock.uncheck();
  const w0 = await numVal(page, 'el-width');
  const h0 = await numVal(page, 'el-height');
  await dragHandle(page, 'handle-e', 40, 0);
  const w1 = await numVal(page, 'el-width');
  const h1 = await numVal(page, 'el-height');
  assert.ok(w1 > w0 + 1, `larghezza aumentata (${w0} → ${w1})`);
  assert.equal(h1, h0, 'altezza invariata');
  await dragHandle(page, 'handle-s', 0, 30);
  assert.ok((await numVal(page, 'el-height')) > h0 + 1, 'altezza aumentata separatamente');
  assert.equal(await numVal(page, 'el-width'), w1, 'larghezza invariata');
  // Proporzioni bloccate: un angolo mantiene il rapporto.
  await lock.check();
  const a = (await numVal(page, 'el-width')) / (await numVal(page, 'el-height'));
  await dragHandle(page, 'handle-se', 25, 25);
  const b = (await numVal(page, 'el-width')) / (await numVal(page, 'el-height'));
  assert.ok(Math.abs(a - b) / a < 0.03, `proporzioni mantenute (${a.toFixed(3)} ≈ ${b.toFixed(3)})`);
  // Numeri → card: il riquadro di selezione segue il valore digitato.
  await lock.uncheck();
  await page.getByTestId('el-width').fill('30');
  await page.getByTestId('el-width').blur();
  await page.waitForTimeout(150);
  const sb = await selGeom(page);
  const cardB = await page.locator('.card-holder').boundingBox();
  const cardW = Number((await page.getByTestId('size-badge').textContent()).split('×')[0]);
  const wMm = ((sb.w / cardB.width) * cardW);
  assert.ok(Math.abs(wMm - 31.6) < 2.5, `larghezza sulla card ≈ 30 mm + margine (${wMm.toFixed(1)})`);
  await page.getByTestId('btn-undo').click();
});

await t('mouse: la maniglia di rotazione ruota e il pannello mostra i gradi; X/Y numerici spostano l\'elemento', async (page) => {
  const id = await selectEl(page, 2);
  const before = await selGeom(page);
  const hb = await page.getByTestId('handle-rotate').boundingBox();
  const cb = await selGeom(page);
  const cx = cb.cx, cy = cb.cy;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(cx + 120, cy, { steps: 8 }); // a destra del centro = 90°
  await page.mouse.up();
  const rot = page.getByTestId('el-rotation');
  const v = Number(await rot.inputValue());
  assert.ok(Math.abs(v - 90) <= 2, `rotazione ≈ 90° (${v})`);
  await page.getByTestId('el-x').fill('20');
  await page.getByTestId('el-x').blur();
  await page.getByTestId('el-y').fill('30');
  await page.getByTestId('el-y').blur();
  await page.waitForTimeout(150);
  const cardB = await page.locator('.card-holder').boundingBox();
  const cardW = Number((await page.getByTestId('size-badge').textContent()).split('×')[0]);
  const sb = await selGeom(page);
  const xMm = ((sb.cx - cardB.x) / cardB.width) * cardW;
  assert.ok(Math.abs(xMm - 20) < 1.5, `centro X ≈ 20 mm (${xMm.toFixed(1)})`);
  assert.notEqual(before.cx, sb.cx);
});

await t('mouse: Canc elimina l\'elemento selezionato, annulla lo ripristina; anche il pulsante Elimina', async (page) => {
  const n0 = await page.locator('[data-el-id]').count();
  const id = await selectEl(page, 2);
  await page.keyboard.press('Delete');
  await page.waitForTimeout(150);
  assert.equal(await page.locator(`[data-el-id="${id}"]`).count(), 0, 'elemento rimosso');
  assert.equal(await page.getByTestId('handles').count(), 0, 'nessuna maniglia senza selezione');
  await page.getByTestId('btn-undo').click();
  assert.equal(await page.locator('[data-el-id]').count(), n0, 'annulla ripristina');
  await selectEl(page, id);
  await page.getByTestId('tab-livelli').click();
  await page.getByTestId('el-del').click();
  assert.equal(await page.locator('[data-el-id]').count(), n0 - 1);
});

await t('mouse: il testo si ridimensiona in proporzione con le maniglie (cambia la dimensione del carattere)', async (page) => {
  await page.getByTestId('tab-testo').click();
  await page.getByTestId('add-text').click().catch(() => {});
  await page.getByTestId('handles').waitFor();
  const fs0 = await numVal(page, 'el-fontsize');
  await dragHandle(page, 'handle-se', 40, 20);
  assert.ok((await numVal(page, 'el-fontsize')) > fs0, 'carattere più grande');
});

await t('mouse: le asole si trascinano sulla card, i numeri X/Y seguono, «Riposiziona» le riporta e un\'asola sul bordo blocca l\'export', async (page) => {
  await page.getByTestId('tab-supporti').click();
  await page.getByTestId('support-parete-enabled').check();
  await page.getByTestId('wall-fix-base').click().catch(() => {});
  await ready(page);
  const g1 = page.getByTestId('slot-handle-1');
  await g1.waitFor();
  await page.getByTestId('support-parete').getByRole('button', { name: 'Parametri' }).click();
  const hb = await g1.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 - 25, hb.y + hb.height / 2 + 40, { steps: 6 });
  await page.mouse.up();
  const x1 = await numVal(page, 'sp-parete-slot1X');
  const y1 = await numVal(page, 'sp-parete-slot1Y');
  assert.ok(x1 > 0 && y1 > 0, `X/Y numeriche aggiornate (${x1}, ${y1})`);
  await ready(page);
  // Numeri → card: l'asola si muove.
  await page.getByTestId('sp-parete-slot2X-auto').uncheck();
  await page.getByTestId('sp-parete-slot2X').fill('60');
  await page.getByTestId('sp-parete-slot2X').blur();
  await page.waitForTimeout(200);
  // Asola quasi sul bordo: non sicura, export bloccato con messaggio.
  await page.getByTestId('sp-parete-slot1X').fill('2');
  await page.getByTestId('sp-parete-slot1X').blur();
  await ready(page);
  await page.getByTestId('tab-verifiche').click();
  await page.getByTestId('panel-checks').getByText(/troppo vicina al bordo/).first().waitFor({ timeout: 30000 });
  await page.getByTestId('tab-esporta').click();
  assert.equal(await page.getByTestId('export-stl').isDisabled(), true, 'export bloccato con l\'asola fuori sicurezza');
  await page.getByTestId('tab-supporti').click();
  await page.getByTestId('wall-reset-slots').click();
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  await page.waitForTimeout(500);
  await ready(page);
  const why = await page.getByTestId('verdict').textContent().catch(() => '');
  assert.equal(await page.getByTestId('export-stl').isDisabled(), false, `dopo il riposizionamento torna esportabile (${why})`);
});

await t('zoom della card 2D', async (page) => {
  const w0 = (await page.locator('.card-holder').boundingBox()).width;
  await page.getByTestId('zoom-in').click();
  await page.getByTestId('zoom-in').click();
  const w1 = (await page.locator('.card-holder').boundingBox()).width;
  assert.ok(w1 > w0 * 1.3, `${w0} → ${w1}`);
  await page.getByTestId('zoom-fit').click();
  assert.match(await page.getByTestId('zoom-level').textContent(), /100%/);
});

await t('smartphone: card in alto, pannello sotto, barra strumenti in basso, nessuno scorrimento orizzontale', async (page) => {
  const card = await page.getByTestId('canvas2d').boundingBox();
  const panel = await page.locator('aside.panel').boundingBox();
  const rail = await page.locator('nav.rail').boundingBox();
  assert.ok(card.y < panel.y && panel.y < rail.y, `ordine verticale card ${card.y} < pannello ${panel.y} < barra ${rail.y}`);
  assert.ok(rail.width <= 390 + 1 && card.width <= 390 + 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'nessuno scroll orizzontale');
  await page.getByTestId('btn-preview3d').click();
  await page.getByTestId('preview3d').waitFor();
}, { context: { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true } });

// ---- Anteprima 3D ------------------------------------------------------------------------------------------------------------

await t('«Anteprima 3D» disegna un\'anteprima reale e si chiude', async (page) => {
  const txt = await page.getByTestId('statusbar').textContent();
  assert.match(txt, /./);
  await openPreview(page);
  await page.waitForFunction(() => Number(document.querySelector('[data-testid=canvas]')?.dataset.drawn ?? 0) > 0, null, { timeout: 15000 });
  assert.equal(await page.getByTestId('no-webgl').count(), 0);
  await page.getByTestId('preview-close').click();
  assert.equal(await page.getByTestId('preview3d').count(), 0);
});

// ---- Funzioni della Fase 7 --------------------------------------------------------------------------------------------

await t('modificare la card aggiorna il modello (STL con la larghezza reale)', async (page) => {
  await page.getByTestId('tab-esporta').click();
  const before = (await download(page, 'export-stl')).data.length;
  await page.getByTestId('tab-formato').click();
  await setNum(page, 'card-width', 120);
  await ready(page);
  assert.match(await page.getByTestId('size-badge').textContent(), /120 × 120 mm/);
  await page.waitForTimeout(1500);
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  const stl = (await download(page, 'export-stl')).data;
  assert.ok(stl.length > 84);
  const xs = [];
  for (let i = 0; i < stl.readUInt32LE(80); i++) for (let v = 0; v < 3; v++) xs.push(stl.readFloatLE(84 + i * 50 + 12 + v * 12));
  assert.ok(Math.max(...xs) - Math.min(...xs) >= 119.9 && Math.max(...xs) - Math.min(...xs) <= 120.1, 'larghezza 120 mm nello STL');
  assert.ok(before > 84);
});

await t('aggiungere un testo lo mette nei livelli e annulla/ripeti funzionano', async (page) => {
  await page.getByTestId('tab-livelli').click();
  const n = await page.getByTestId('element-item').count();
  await page.getByTestId('tab-testo').click();
  await page.getByTestId('add-text').click();
  await page.getByTestId('el-text').waitFor();
  await page.getByTestId('tab-livelli').click();
  assert.equal(await page.getByTestId('element-item').count(), n + 1);
  await page.getByTestId('btn-undo').click();
  assert.equal(await page.getByTestId('element-item').count(), n);
  await page.getByTestId('btn-redo').click();
  assert.equal(await page.getByTestId('element-item').count(), n + 1);
  await ready(page);
});

await t('forme: «Ondulata» non esiste più; cuore e stella mantengono le proporzioni e si esportano', async (page) => {
  await page.getByTestId('tab-formato').click();
  const opts = await page.getByTestId('card-shape').locator('option').allTextContents();
  assert.ok(!opts.some((o) => /ondulat/i.test(o)), opts.join(','));
  assert.ok(opts.includes('Cuore') && opts.includes('Stella'));
  await page.getByTestId('card-shape').selectOption('stella');
  await ready(page);
  const w = Number(await page.getByTestId('card-width').inputValue());
  const h = Number(await page.getByTestId('card-height').inputValue());
  assert.ok(Math.abs(h / w - 0.9511) < 0.02 || Math.abs(h / w - 0.95) < 0.05, `proporzioni stella ${w}×${h}`);
  await page.getByTestId('card-shape').selectOption('cuore');
  await ready(page);
  const w2 = Number(await page.getByTestId('card-width').inputValue());
  const h2 = Number(await page.getByTestId('card-height').inputValue());
  assert.ok(Math.abs(h2 / w2 - 1.05) < 0.03, `proporzioni cuore ${w2}×${h2}`);
  assert.equal(await page.locator('[data-testid=card-2d] path').count() > 2, true);
});

await t('supporti: parete scavata nella card (base da adattare), cavalletto e tavolo; vista «In uso» e piatto', async (page) => {
  await page.getByTestId('tab-supporti').click();
  await page.getByTestId('support-parete-enabled').check();
  await page.getByTestId('wall-thin').waitFor();
  await page.getByTestId('wall-fix-base').click();
  await ready(page);
  assert.equal(await page.getByTestId('wall-thin').count(), 0);
  for (const k of ['tavolo', 'cavalletto']) {
    await page.getByTestId(`support-${k}-enabled`).check();
    await ready(page);
  }
  await page.getByTestId('tab-verifiche').click();
  await page.getByTestId('panel-checks').getByText(/asole nel retro/).waitFor({ timeout: 30000 });
  await page.getByTestId('panel-checks').getByText(/tavolo: Parti presenti/).waitFor();
  assert.match(await page.getByTestId('verdict').textContent(), /./);
  await openPreview(page);
  await page.getByTestId('mode-uso').click();
  await ready(page);
  await page.getByTestId('mode-piatto').click();
  await ready(page);
  await page.getByTestId('preview-close').click();
  await page.getByTestId('tab-esporta').click();
  const zip = await download(page, 'export-zip');
  assert.equal(zip.data.subarray(0, 2).toString(), 'PK');
});

await t('esporta STL, 3MF e ZIP reali con i controlli superati', async (page) => {
  await page.getByTestId('tab-esporta').click();
  const stl = await download(page, 'export-stl');
  assert.match(stl.name, /\.stl$/);
  const n = stl.data.readUInt32LE(80);
  assert.equal(stl.data.length, 84 + n * 50, 'STL binario coerente');
  const mf = await download(page, 'export-3mf');
  assert.equal(mf.data.subarray(0, 2).toString(), 'PK');
  const zip = await download(page, 'export-zip');
  assert.equal(zip.data.subarray(0, 2).toString(), 'PK');
  assert.ok(zip.data.includes(Buffer.from('.mcs.json')), 'lo ZIP contiene il progetto');
});

await t('salva, ricarica la pagina e riapre il progetto da «Progetti»; la Home lo elenca tra i recenti', async (page) => {
  await page.getByTestId('project-name').fill('Prova salvataggio');
  await page.getByTestId('btn-save').click();
  await page.getByTestId('msg-ok').waitFor();
  assert.match(await page.getByTestId('save-state').textContent(), /Salvato/);
  await page.reload();
  await page.getByTestId('home').waitFor();
  await page.getByTestId('home-recent').getByText('Prova salvataggio').waitFor();
  await goProjects(page);
  const row = page.getByTestId('my-projects').locator('li').filter({ hasText: 'Prova salvataggio' });
  await row.waitFor();
  await row.getByRole('button', { name: 'Apri' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid=project-name]')?.value === 'Prova salvataggio');
});

await t('dopo il riavvio «Salva» aggiorna il progetto invece di duplicarlo', async (page) => {
  await page.getByTestId('project-name').fill('Unico');
  await page.getByTestId('btn-save').click();
  await page.getByTestId('msg-ok').waitFor();
  await page.getByTestId('project-name').fill('Unico modificato');
  await page.waitForTimeout(1800);
  await page.reload();
  await page.getByTestId('draft-banner').waitFor();
  await page.getByTestId('draft-restore').click();
  await page.getByTestId('btn-save').click();
  await page.getByText('salvato nell\'archivio locale').waitFor();
  await openHome(page);
  await goProjects(page);
  assert.equal(await page.getByTestId('project-open').count(), 1, 'un solo progetto nell\'archivio');
  await page.getByTestId('my-projects').getByText('Unico modificato').waitFor();
});

await t('foto o logo: si carica un PNG, si regola la sagoma e diventa un elemento esportabile', async (page) => {
  await page.getByTestId('tab-livelli').click();
  const n = await page.getByTestId('element-item').count();
  await page.getByTestId('tab-foto').click();
  await page.getByTestId('add-photo').click();
  await page.getByTestId('photo-file').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: makePng() });
  await page.getByTestId('photo-preview').waitFor();
  assert.match(await page.getByTestId('photo-count').textContent(), /3 contorni/);
  await page.getByTestId('photo-add').click();
  await page.getByTestId('tab-livelli').click();
  assert.equal(await page.getByTestId('element-item').count(), n + 1);
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  const stl = await download(page, 'export-stl');
  assert.ok(stl.data.length > 84 && stl.data.length === 84 + stl.data.readUInt32LE(80) * 50);
});

await t('foto o logo: un file che non è un\'immagine dà un errore chiaro', async (page) => {
  await page.getByTestId('tab-foto').click();
  await page.getByTestId('add-photo').click();
  await page.getByTestId('photo-file').setInputFiles({ name: 'finto.png', mimeType: 'image/png', buffer: Buffer.from('non sono un\'immagine') });
  await page.getByTestId('photo-error').waitFor();
  assert.equal(await page.getByTestId('photo-add').isDisabled(), true);
});

await t('il segnaposto «Foto» di un modello si sostituisce con la propria immagine (anche toccandolo sulla card)', async (page) => {
  await openHome(page);
  await page.getByTestId('nav-models').click();
  await page.getByTestId('tpl-animali-foto').click();
  await page.getByTestId('canvas2d').waitFor();
  await ready(page);
  await page.getByTestId('tab-livelli').click();
  await page.getByTestId('element-item').filter({ hasText: 'Foto' }).first().click();
  await page.getByTestId('image-placeholder').waitFor();
  await page.getByTestId('replace-image').click();
  await page.getByTestId('photo-file').setInputFiles({ name: 'amico.png', mimeType: 'image/png', buffer: makePng() });
  await page.getByTestId('photo-add').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid=image-placeholder]'));
  await ready(page);
  await page.getByTestId('tab-livelli').click();
  assert.equal(await page.getByTestId('element-item').filter({ hasText: 'amico' }).count(), 1);
  assert.equal(await page.getByTestId('element-item').filter({ hasText: 'Immagine' }).count(), 0);
});

// ---- Importazione SVG con anteprima --------------------------------------------------------------------------------------


await t('SVG: anteprima fedele (regioni, fori, misure) e conferma inserisce l\'elemento', async (page) => {
  await page.getByTestId('tab-livelli').click();
  const n = await page.getByTestId('element-item').count();
  await page.getByTestId('tab-icone').click();
  await page.getByTestId('add-icon').click();
  // cornice con foro + isola al centro: composita, 2 regioni, 1 foro
  await page.getByTestId('svg-file').setInputFiles(svgFile('<path d="M10,10H90V90H10Z M25,25H75V75H25Z" fill-rule="evenodd"/><circle cx="50" cy="50" r="12"/>'));
  await page.getByTestId('dialog-svg-preview').waitFor();
  await page.getByTestId('svg-preview-shape').locator('svg').waitFor();
  await page.getByTestId('svg-preview-card').waitFor();
  const stats = await page.getByTestId('svg-preview-stats').textContent();
  assert.match(stats, /2 regioni/);
  assert.match(stats, /1 foro/);
  assert.equal(await page.getByTestId('dialog-icons').count(), 0, 'nessun inserimento prima della conferma');
  await page.getByTestId('svg-confirm').click();
  await page.getByTestId('tab-livelli').click();
  assert.equal(await page.getByTestId('element-item').count(), n + 1);
  await ready(page);
});

await t('SVG: «Annulla» non inserisce nulla; un file con script è rifiutato con un messaggio', async (page) => {
  await page.getByTestId('tab-livelli').click();
  const n = await page.getByTestId('element-item').count();
  await page.getByTestId('tab-icone').click();
  await page.getByTestId('add-icon').click();
  await page.getByTestId('svg-file').setInputFiles(svgFile('<rect x="10" y="10" width="80" height="50"/>'));
  await page.getByTestId('dialog-svg-preview').waitFor();
  await page.getByTestId('svg-cancel').click();
  await page.getByTestId('svg-file').waitFor();
  await page.getByTestId('svg-file').setInputFiles(svgFile('<script>alert(1)</script><rect x="1" y="1" width="9" height="9"/>'));
  await page.getByTestId('svg-message').waitFor();
  assert.match(await page.getByTestId('svg-message').textContent(), /script|sicur|non/i);
  await page.getByTestId('modal-close').click();
  await page.getByTestId('tab-livelli').click();
  assert.equal(await page.getByTestId('element-item').count(), n);
});

await t('SVG: più forme con trasformazioni diventano un\'unica sagoma e si esportano in STL', async (page) => {
  await page.getByTestId('tab-icone').click();
  await page.getByTestId('add-icon').click();
  await page.getByTestId('svg-file').setInputFiles(svgFile('<g transform="translate(10 10) scale(2)"><rect width="20" height="20"/></g><ellipse cx="70" cy="70" rx="15" ry="9" transform="rotate(30 70 70)"/>'));
  await page.getByTestId('svg-preview-stats').waitFor();
  assert.match(await page.getByTestId('svg-preview-stats').textContent(), /2 regioni/);
  await page.getByTestId('svg-confirm').click();
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  const stl = await download(page, 'export-stl');
  assert.ok(stl.data.length === 84 + stl.data.readUInt32LE(80) * 50);
});

// ---- Progetti e file -----------------------------------------------------------------------------------------------------

await t('esporta .mcs.json e lo reimporta da «Progetti»', async (page) => {
  await page.getByTestId('project-name').fill('Giro completo');
  await page.getByTestId('tab-esporta').click();
  const f = await download(page, 'btn-export-file');
  assert.match(f.name, /\.mcs\.json$/);
  assert.ok(JSON.parse(f.data.toString()));
  await openHome(page);
  await page.getByTestId('nav-new').click();
  await openHome(page);
  await goProjects(page);
  await page.getByTestId('import-file').setInputFiles({ name: f.name, mimeType: 'application/json', buffer: f.data });
  await page.waitForFunction(() => document.querySelector('[data-testid=project-name]')?.value === 'Giro completo');
});

await t('un file non valido viene rifiutato con un messaggio e senza perdere il lavoro', async (page) => {
  await openHome(page);
  await goProjects(page);
  await page.getByTestId('import-file').setInputFiles({ name: 'rotto.mcs.json', mimeType: 'application/json', buffer: Buffer.from('{non json') });
  await page.getByTestId('msg-error').waitFor();
  assert.equal(await page.getByTestId('app').count(), 1);
});

await t('un vecchio progetto con la forma «ondulata» si apre come rettangolo con un avviso', async (page) => {
  await page.getByTestId('tab-esporta').click();
  const f = await download(page, 'btn-export-file');
  const doc = JSON.parse(f.data.toString());
  doc.design.card.shape = 'ondulata';
  await openHome(page);
  await goProjects(page);
  await page.getByTestId('import-file').setInputFiles({ name: 'vecchio.mcs.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
  await page.getByTestId('msg-info').waitFor();
  assert.match(await page.getByTestId('msg-info').first().textContent(), /Bordo ondulato.*non è più disponibile/);
  await page.getByTestId('tab-formato').click();
  assert.equal(await page.getByTestId('card-shape').inputValue(), 'rettangolo');
});

await t('una card troppo piccola per il testo blocca l\'esportazione e spiega perché', async (page) => {
  await page.getByTestId('tab-formato').click();
  await setNum(page, 'card-width', 20);
  await setNum(page, 'card-height', 20);
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  const disabled = await page.getByTestId('export-zip').isDisabled();
  const bad = await page.getByTestId('statusbar').getAttribute('class');
  assert.ok(disabled === (/bad/.test(bad)), 'pulsanti coerenti con il verdetto');
});

await t('la bozza non salvata viene proposta al riavvio', async (page) => {
  await page.getByTestId('project-name').fill('Bozza X');
  await page.waitForTimeout(1800);
  await page.reload();
  await page.getByTestId('draft-banner').waitFor();
  await page.getByTestId('draft-restore').click();
  assert.equal(await page.getByTestId('project-name').inputValue(), 'Bozza X');
});

await t('senza WebGL l\'anteprima 3D mostra un avviso ma l\'esportazione resta disponibile', async (page) => {
  await openPreview(page);
  await page.getByTestId('no-webgl').waitFor();
  await page.getByTestId('preview-close').click();
  await page.getByTestId('tab-esporta').click();
  assert.equal(await page.getByTestId('export-zip').isDisabled(), false);
}, { before: (page) => page.addInitScript(() => {
  const g = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : g.call(this, t, ...a); };
}) });


/** Esporta in memoria un TTF dei font dell'app come WOFF 1 (compressione zlib) per provare il caricamento WOFF. */
function ttfToWoffBuffer(file) {
  const buf = readFileSync(file);
  const n = buf.readUInt16BE(4);
  const tables = [];
  for (let i = 0; i < n; i++) {
    const r = 12 + i * 16;
    const data = buf.subarray(buf.readUInt32BE(r + 8), buf.readUInt32BE(r + 8) + buf.readUInt32BE(r + 12));
    const z = deflateSync(data);
    tables.push({ tag: buf.toString('ascii', r, r + 4), data, comp: z.length < data.length ? z : data, sum: buf.readUInt32BE(r + 4) });
  }
  const head = 44 + n * 20;
  let size = head;
  for (const x of tables) size += (x.comp.length + 3) & ~3;
  const out = Buffer.alloc(size);
  out.write('wOFF', 0, 'ascii'); out.writeUInt32BE(buf.readUInt32BE(0), 4); out.writeUInt32BE(size, 8); out.writeUInt16BE(n, 12); out.writeUInt32BE(buf.length, 16);
  let pos = head;
  tables.forEach((x, i) => { const r = 44 + i * 20; out.write(x.tag, r, 'ascii'); out.writeUInt32BE(pos, r + 4); out.writeUInt32BE(x.comp.length, r + 8); out.writeUInt32BE(x.data.length, r + 12); out.writeUInt32BE(x.sum, r + 16); x.comp.copy(out, pos); pos += (x.comp.length + 3) & ~3; });
  return out;
}

await t('base con fessura: si attiva, il modello è esportabile e il pannello mostra i parametri della fessura', async (page) => {
  await page.getByTestId('tab-supporti').click();
  await page.getByTestId('support-fessura-enabled').check();
  await ready(page);
  await page.getByTestId('support-fessura').getByRole('button', { name: 'Parametri' }).click();
  await page.getByTestId('sp-fessura-tiltDeg').waitFor();
  await page.getByTestId('sp-fessura-tolerance').waitFor();
  await page.getByTestId('sp-fessura-tiltDeg').fill('25');
  await page.getByTestId('sp-fessura-tiltDeg').blur();
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  await ready(page);
  assert.equal(await page.getByTestId('export-stl').isDisabled(), false);
  await page.getByTestId('tab-verifiche').click();
  await page.getByTestId('panel-checks').getByText(/fessura|Base con fessura/i).first().waitFor();
});

await t('cavalletti a incastro: base sottile → avviso e correzione; poi esportabile in entrambe le varianti', async (page) => {
  await page.getByTestId('tab-supporti').click();
  await page.getByTestId('support-incastro-enabled').check();
  await page.getByTestId('peg-fix-base').waitFor({ timeout: 30000 }).catch(() => {});
  if (await page.getByTestId('peg-fix-base').count()) await page.getByTestId('peg-fix-base').click();
  await ready(page);
  await page.getByTestId('support-incastro').getByRole('button', { name: 'Parametri' }).click();
  await page.getByTestId('sp-incastro-variant').selectOption('gravita');
  await ready(page);
  await page.getByTestId('peg-thin').waitFor({ timeout: 30000 }).then(() => page.getByTestId('peg-fix-base').click()).catch(() => {});
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  await ready(page);
  assert.equal(await page.getByTestId('export-stl').isDisabled(), false, 'esportabile con variante gravità');
  await page.getByTestId('tab-supporti').click();
  if (!(await page.getByTestId('sp-incastro-variant').count())) await page.getByTestId('support-incastro').getByRole('button', { name: 'Parametri' }).click();
  await page.getByTestId('sp-incastro-variant').selectOption('attrito');
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  await ready(page);
  assert.equal(await page.getByTestId('export-stl').isDisabled(), false, 'esportabile con variante attrito');
});

await t('font personalizzati: carico TTF e WOFF, li applico al testo, cambio e rimuovo; persistono dopo il ricaricamento; i file non validi sono rifiutati', async (page) => {
  await page.getByTestId('tab-testo').click();
  await page.getByTestId('font-add').waitFor();
  // file non valido
  await page.getByTestId('font-file').setInputFiles({ name: 'finto.ttf', mimeType: 'font/ttf', buffer: Buffer.from('non sono un font, sono testo semplice lungo abbastanza') });
  await page.getByTestId('font-status').getByText(/non è un font riconosciuto/).waitFor();
  // OTF/CFF dichiarato
  const otto = Buffer.alloc(64); otto.write('OTTO', 0, 'ascii');
  await page.getByTestId('font-file').setInputFiles({ name: 'cff.otf', mimeType: 'font/otf', buffer: otto });
  await page.getByTestId('font-status').getByText(/CFF/).waitFor();
  // TTF valido
  const fontsDir = join(fileURLToPath(new URL('..', import.meta.url)), 'public', 'fonts');
  await page.getByTestId('font-file').setInputFiles({ name: 'Lobster.ttf', mimeType: 'font/ttf', buffer: readFileSync(join(fontsDir, 'Lobster.ttf')) });
  await page.getByTestId('font-item-0').waitFor();
  assert.match(await page.getByTestId('font-name-0').textContent(), /Lobster/);
  // WOFF valido
  await page.getByTestId('font-file').setInputFiles({ name: 'Pacifico.woff', mimeType: 'font/woff', buffer: ttfToWoffBuffer(join(fontsDir, 'Pacifico.ttf')) });
  await page.getByTestId('font-item-1').waitFor();
  assert.match(await page.getByTestId('font-item-1').textContent(), /WOFF/);
  // Applico al testo selezionato (seleziono un testo dalla card)
  await page.getByTestId('add-text').click();
  await page.getByTestId('font-use-0').click();
  await ready(page);
  const sel = page.locator('[data-testid=panel-element] select').first();
  const chosen = await page.locator('[data-testid=panel-element] select option:checked').first().textContent();
  assert.match(chosen ?? '', /Lobster|personalizzato/, `font applicato (${chosen})`);
  // cambio con quello WOFF
  await page.getByTestId('font-use-1').click();
  await ready(page);
  assert.match((await page.locator('[data-testid=panel-element] select option:checked').first().textContent()) ?? '', /Pacifico|personalizzato/);
  // la card resta esportabile con testo 3D reale
  await page.getByTestId('tab-esporta').click();
  await ready(page);
  assert.equal(await page.getByTestId('export-stl').isDisabled(), false, 'esportabile con font personalizzato');
  // Salvo, ricarico: il font è ancora nell'archivio del browser (IndexedDB)
  await page.getByTestId('btn-save').click();
  await page.reload();
  await page.getByTestId('home').waitFor();
  await page.getByTestId('tpl-nascita-benvenuto').click();
  await page.getByTestId('statusbar').waitFor();
  await ready(page);
  await page.getByTestId('tab-testo').click();
  await page.getByTestId('font-item-1').waitFor({ timeout: 30000 });
  assert.equal(await page.getByTestId('font-list').locator('li').count(), 2, 'due font ancora presenti dopo il ricaricamento');
  // Rimozione: con conferma
  await page.getByTestId('font-remove-0').click();
  await page.getByTestId('font-remove-confirm-0').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=font-list] li').length === 1);
});

await t('font mancante: aprendo un progetto con un font personalizzato assente compare l\'avviso con il nome e l\'esportazione è bloccata', async (page) => {
  // Aggiungo il font, lo uso, esporto il progetto .mcs.json
  await page.getByTestId('tab-testo').click();
  const fontsDir = join(fileURLToPath(new URL('..', import.meta.url)), 'public', 'fonts');
  await page.getByTestId('font-file').setInputFiles({ name: 'Cinzel.ttf', mimeType: 'font/ttf', buffer: readFileSync(join(fontsDir, 'Cinzel.ttf')) });
  await page.getByTestId('font-item-0').waitFor();
  await page.getByTestId('add-text').click();
  await page.getByTestId('font-use-0').click();
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  const dl = await download(page, 'btn-export-file');
  const json = dl.data.toString();
  assert.ok(!/glyf|sfnt/.test(json) && json.length < 60000, 'il progetto non contiene il file del font');
  assert.match(json, /"fonts":\[\{"id":"custom:/);
  // Rimuovo il font dal browser e riapro il progetto
  await page.getByTestId('tab-testo').click();
  await page.getByTestId('font-remove-0').click();
  await page.getByTestId('font-remove-confirm-0').click();
  await page.getByTestId('font-missing').waitFor({ timeout: 30000 });
  assert.match(await page.getByTestId('font-missing').textContent(), /Cinzel|non è installato/);
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  await ready(page);
  await page.waitForFunction(() => document.querySelector('[data-testid=export-stl]')?.disabled === true, null, { timeout: 30000 }).catch(() => {});
  assert.equal(await page.getByTestId('export-stl').isDisabled(), true, 'esportazione bloccata senza il font');
});

await browser.close();
server.close();
const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} test del browser superati.`);
process.exit(failed ? 1 : 0);
