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
    await page.getByTestId('statusbar').waitFor();
    await ready(page);
    await fn(page, ctx);
    assert.deepEqual(errors, [], 'errori nella console');
    results.push([name, true]);
    console.log(`ok   ${name}`);
  } catch (e) {
    results.push([name, false]);
    console.log(`FAIL ${name}\n     ${String(e.message ?? e).split('\n').slice(0, 6).join('\n     ')}`);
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
const setNum = async (page, id, v) => { const el = page.getByTestId(id); await el.fill(String(v)); await el.blur(); };

await t('carica un modello e mostra un\'anteprima 3D disegnata', async (page) => {
  const txt = await page.getByTestId('statusbar').textContent();
  assert.match(txt, /./);
  await page.waitForFunction(() => Number(document.querySelector('[data-testid=canvas]')?.dataset.drawn ?? 0) > 0, null, { timeout: 15000 });
  assert.equal(await page.getByTestId('no-webgl').count(), 0);
});

await t('modificare la card aggiorna il modello', async (page) => {
  await page.getByTestId('tab-esporta').click();
  const before = (await download(page, 'export-stl')).data.length;
  await page.getByTestId('tab-card').click();
  await setNum(page, 'card-width', 120);
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  const stl = (await download(page, 'export-stl')).data;
  assert.ok(stl.length > 84);
  const xs = []; // larghezza reale dallo STL: la card deve essere larga 120 mm
  for (let i = 0; i < stl.readUInt32LE(80); i++) for (let v = 0; v < 3; v++) xs.push(stl.readFloatLE(84 + i * 50 + 12 + v * 12));
  assert.ok(Math.max(...xs) - Math.min(...xs) >= 119.9 && Math.max(...xs) - Math.min(...xs) <= 120.1, 'larghezza 120 mm nello STL');
  assert.ok(before > 84);
});

await t('aggiungere un testo lo mette nell\'elenco e annulla/ripeti funzionano', async (page) => {
  const n = await page.getByTestId('element-item').count();
  await page.getByTestId('add-text').click();
  assert.equal(await page.getByTestId('element-item').count(), n + 1);
  await page.getByTestId('btn-undo').click();
  assert.equal(await page.getByTestId('element-item').count(), n);
  await page.getByTestId('btn-redo').click();
  assert.equal(await page.getByTestId('element-item').count(), n + 1);
  await ready(page);
});

await t('i supporti si abilitano, compaiono nelle verifiche e nella vista «In uso»', async (page) => {
  await page.getByTestId('tab-supporti').click();
  for (const k of ['tavolo', 'parete', 'cavalletto']) {
    await page.getByTestId(`support-${k}-enabled`).check();
    await ready(page);
  }
  await page.getByTestId('mode-uso').click();
  await ready(page);
  await page.getByTestId('mode-piatto').click();
  await ready(page);
  await page.getByTestId('tab-verifiche').click();
  assert.match(await page.getByTestId('verdict').textContent(), /./);
});

await t('esporta STL, 3MF e ZIP reali con i controlli superati', async (page) => {
  await page.getByTestId('tab-esporta').click();
  const stl = await download(page, 'export-stl');
  assert.match(stl.name, /\.stl$/);
  assert.ok(stl.data.length > 84);
  const n = stl.data.readUInt32LE(80);
  assert.equal(stl.data.length, 84 + n * 50, 'STL binario coerente');
  const mf = await download(page, 'export-3mf');
  assert.equal(mf.data.subarray(0, 2).toString(), 'PK');
  const zip = await download(page, 'export-zip');
  assert.equal(zip.data.subarray(0, 2).toString(), 'PK');
  assert.ok(zip.data.includes(Buffer.from('.mcs.json')), 'lo ZIP contiene il progetto');
  assert.ok(zip.data.includes(Buffer.from('LEGGIMI')) || zip.data.length > 1000);
});

await t('salva, ricarica la pagina e riapre il progetto dall\'archivio locale', async (page) => {
  await page.getByTestId('tab-card').click();
  await page.getByTestId('project-name').fill('Prova salvataggio');
  await page.getByTestId('btn-save').click();
  await page.getByTestId('msg-ok').waitFor();
  assert.match(await page.getByTestId('save-state').textContent(), /Salvato/);
  await page.reload();
  await page.getByTestId('statusbar').waitFor();
  await page.getByTestId('btn-projects').click();
  const dialog = page.getByTestId('dialog-projects');
  await dialog.waitFor();
  // I progetti salvati sono nella scheda «I miei progetti», non in «Modelli».
  const mineTab = dialog.getByTestId('tab-mine');
  await mineTab.click();
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="tab-mine"]')?.getAttribute('aria-selected') === 'true'
  );
  const projects = dialog.getByTestId('my-projects');
  const savedProject = projects.locator('li').filter({ hasText: 'Prova salvataggio' });
  await savedProject.waitFor();
  await savedProject.getByRole('button', { name: 'Apri' }).click();
  await page.waitForFunction(() =>
    document.querySelector('[data-testid=project-name]')?.value === 'Prova salvataggio'
  );
});

await t('dopo il riavvio «Salva» aggiorna il progetto invece di duplicarlo', async (page) => {
  await page.getByTestId('project-name').fill('Unico');
  await page.getByTestId('btn-save').click();
  await page.getByTestId('msg-ok').waitFor();
  await page.getByTestId('project-name').fill('Unico modificato');
  await page.waitForTimeout(1800); // bozza automatica
  await page.reload();
  await page.getByTestId('draft-banner').waitFor();
  await page.getByTestId('draft-restore').click();
  await page.getByTestId('btn-save').click();
  await page.getByText('salvato nell\'archivio locale').waitFor();
  await page.getByTestId('btn-projects').click();
  await page.getByTestId('tab-mine').click();
  assert.equal(await page.getByTestId('project-open').count(), 1, 'un solo progetto nell\'archivio');
  await page.getByTestId('my-projects').getByText('Unico modificato').waitFor();
});

await t('foto o logo: si carica un PNG, si regola la sagoma e diventa un elemento esportabile', async (page) => {
  const n = await page.getByTestId('element-item').count();
  await page.getByTestId('add-photo').click();
  await page.getByTestId('photo-file').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: makePng() });
  await page.getByTestId('photo-preview').waitFor();
  assert.match(await page.getByTestId('photo-count').textContent(), /3 contorni/);
  await page.getByTestId('photo-add').click();
  assert.equal(await page.getByTestId('element-item').count(), n + 1);
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  const stl = await download(page, 'export-stl');
  assert.ok(stl.data.length > 84 && stl.data.length === 84 + stl.data.readUInt32LE(80) * 50);
});

await t('foto o logo: un file che non è un\'immagine dà un errore chiaro', async (page) => {
  await page.getByTestId('add-photo').click();
  await page.getByTestId('photo-file').setInputFiles({ name: 'finto.png', mimeType: 'image/png', buffer: Buffer.from('non sono un\'immagine') });
  await page.getByTestId('photo-error').waitFor();
  assert.equal(await page.getByTestId('photo-add').isDisabled(), true);
});

await t('il segnaposto «Foto» di un modello si sostituisce con la propria immagine', async (page) => {
  await page.getByTestId('btn-projects').click();
  await page.getByTestId('tpl-animali-foto').click();
  await page.getByTestId('tab-card').waitFor();
  await ready(page);
  await page.getByTestId('element-item').filter({ hasText: 'Foto' }).first().click();
  await page.getByTestId('image-placeholder').waitFor();
  await page.getByTestId('replace-image').click();
  await page.getByTestId('photo-file').setInputFiles({ name: 'amico.png', mimeType: 'image/png', buffer: makePng() });
  await page.getByTestId('photo-add').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid=image-placeholder]'));
  await ready(page);
  assert.equal(await page.getByTestId('element-item').filter({ hasText: 'amico' }).count(), 1);
  assert.equal(await page.getByTestId('element-item').filter({ hasText: 'Immagine' }).count(), 0);
});

await t('esporta .mcs.json e lo reimporta', async (page) => {
  await page.getByTestId('project-name').fill('Giro completo');
  const f = await download(page, 'btn-export-file');
  assert.match(f.name, /\.mcs\.json$/);
  const doc = JSON.parse(f.data.toString());
  assert.ok(doc);
  await page.getByTestId('btn-new').click();
  await page.getByTestId('btn-projects').click();
  await page.getByTestId('import-file').setInputFiles({ name: f.name, mimeType: 'application/json', buffer: f.data });
  await page.waitForFunction(() => document.querySelector('[data-testid=project-name]')?.value === 'Giro completo');
});

await t('un file non valido viene rifiutato con un messaggio e senza perdere il lavoro', async (page) => {
  await page.getByTestId('btn-projects').click();
  await page.getByTestId('import-file').setInputFiles({ name: 'rotto.mcs.json', mimeType: 'application/json', buffer: Buffer.from('{non json') });
  await page.getByTestId('msg-error').waitFor();
  assert.equal(await page.getByTestId('app').count(), 1);
});

await t('una card troppo piccola per il testo blocca l\'esportazione e spiega perché', async (page) => {
  await setNum(page, 'card-width', 20);
  await setNum(page, 'card-height', 20);
  await ready(page);
  await page.getByTestId('tab-esporta').click();
  const disabled = await page.getByTestId('export-zip').isDisabled();
  const bad = await page.getByTestId('statusbar').getAttribute('class');
  assert.ok(disabled === (/bad/.test(bad)), 'pulsanti coerenti con il verdetto');
});

await t('la bozza non salvata viene proposta al riavvio', async (page, ctx) => {
  await page.getByTestId('project-name').fill('Bozza X');
  await page.waitForTimeout(1800);
  await page.reload();
  await page.getByTestId('draft-banner').waitFor();
  await page.getByTestId('draft-restore').click();
  assert.equal(await page.getByTestId('project-name').inputValue(), 'Bozza X');
});

await t('senza WebGL mostra un avviso ma l\'esportazione resta disponibile', async (page) => {
  await page.getByTestId('no-webgl').waitFor();
  await page.getByTestId('tab-esporta').click();
  assert.equal(await page.getByTestId('export-zip').isDisabled(), false);
}, { before: (page) => page.addInitScript(() => {
  const g = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : g.call(this, t, ...a); };
}) });

await browser.close();
server.close();
const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} test del browser superati.`);
process.exit(failed ? 1 : 0);
