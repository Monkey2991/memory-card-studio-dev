import assert from 'node:assert/strict';
import test from 'node:test';
import { newDoc, addElement } from '../../src/app/appState.ts';
import { evaluate } from '../../src/app/pipeline.ts';
import { DEFAULT_TRACE, rgbaToGrayOnWhite, traceRgba, traceToElement } from '../../src/trace/traceImage.ts';
import { realTextPath } from '../appHelpers.ts';

/** Immagine sintetica: sfondo bianco, un disco nero con un foro bianco e un quadrato nero. */
function synthetic(w = 120, h = 90, alpha = 255): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - 40, y - 45);
      const disk = d < 30 && d > 12;
      const square = x > 80 && x < 110 && y > 20 && y < 50;
      const v = disk || square ? 0 : 255;
      px.set([v, v, v, alpha], (y * w + x) * 4);
    }
  }
  return px;
}

test('i pixel trasparenti contano come bianchi', () => {
  const g = rgbaToGrayOnWhite(new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255]), 2, 1);
  assert.equal(Math.round(g[0]!), 255);
  assert.equal(Math.round(g[1]!), 0);
});

test('vettorizza un disco con foro e un quadrato (3 contorni)', () => {
  const r = traceRgba(synthetic(), 120, 90, DEFAULT_TRACE);
  assert.ok(r.ok);
  assert.equal(r.result.contours, 3);
  assert.equal(r.many, false);
});

test('immagine tutta bianca: errore comprensibile, non eccezione', () => {
  const white = new Uint8ClampedArray(20 * 20 * 4).fill(255);
  const r = traceRgba(white, 20, 20, DEFAULT_TRACE);
  assert.equal(r.ok, false);
  assert.ok(!r.ok && /Nessun contorno/.test(r.error));
  assert.equal(traceRgba(new Uint8ClampedArray(4), 1, 1, DEFAULT_TRACE).ok, false);
});

test('«inverti» scambia pieno e vuoto', () => {
  const a = traceRgba(synthetic(), 120, 90, DEFAULT_TRACE);
  const b = traceRgba(synthetic(), 120, 90, { ...DEFAULT_TRACE, invert: true });
  assert.ok(a.ok && b.ok);
  assert.notEqual(a.result.d, b.result.d);
});

test('dalla vettorizzazione alla card: elemento in rilievo costruito, verificato ed esportabile', () => {
  const r = traceRgba(synthetic(), 120, 90, DEFAULT_TRACE);
  assert.ok(r.ok);
  const el = traceToElement(r.result, 'logo.png', 42.5, 60, 50, '#222222');
  assert.equal(el.type, 'icon');
  assert.equal(el.fillRule, 'evenodd');
  assert.ok(Math.abs(el.width - 50) < 1e-9 && Math.abs(el.height - 37.5) < 1e-9, 'proporzioni 4:3');
  const d = newDoc();
  const doc = addElement({ ...d, design: { ...d.design, elements: [] } }, el);
  const ev = evaluate(doc, realTextPath());
  assert.equal(ev.canExport, true, ev.errors.join(' | ') + ev.checks.filter((c) => c.status === 'errore').map((c) => c.detail).join(' | '));
  assert.ok(ev.card!.items.length >= 2, 'base + immagine');
});

test('una foto rumorosa (contorni con punti allineati) produce comunque una card valida ed esportabile', () => {
  const W = 300, H = 225;
  const px = new Uint8ClampedArray(W * H * 4);
  let seed = 7;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = 128 + 70 * Math.sin(x / 17) * Math.cos(y / 23) + 40 * Math.sin((x + y) / 9) + (rnd() - 0.5) * 60;
    px.set([v, v, v, 255], (y * W + x) * 4);
  }
  const r = traceRgba(px, W, H, { threshold: 128, invert: false, detail: 0.5 });
  assert.ok(r.ok);
  const d = newDoc();
  const doc = addElement({ ...d, design: { ...d.design, elements: [] } }, traceToElement(r.result, 'foto', 42.5, 60, 60, '#000000'));
  const ev = evaluate(doc, realTextPath());
  assert.equal(ev.canExport, true, ev.checks.filter((c) => c.status === 'errore').map((c) => c.detail).join(' | '));
});
