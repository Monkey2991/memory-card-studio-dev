import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HANDLES, resizeBox, rotationFromPointer, toLocal, fromLocal } from '../../src/ui/transform.ts';
import { newDoc, setCard, setSupportParam } from '../../src/app/appState.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const box = { x: 50, y: 40, w: 20, h: 10, rot: 0 };

test('resize: maniglia est senza blocco → solo la larghezza cambia, il bordo ovest resta fermo', () => {
  const r = resizeBox(box, HANDLES.e!, 80, 999, false);
  near(r.w, 40); near(r.h, 10); near(r.x - r.w / 2, 40); near(r.y, 40);
});

test('resize: angolo sud-est senza blocco → larghezza e altezza separate, angolo opposto fermo', () => {
  const r = resizeBox(box, HANDLES.se!, 90, 60, false);
  near(r.w, 50); near(r.h, 25); near(r.x - r.w / 2, 40); near(r.y - r.h / 2, 35);
});

test('resize: con blocco le proporzioni restano (2:1) anche dall\'angolo e dal bordo', () => {
  const a = resizeBox(box, HANDLES.se!, 90, 41, true);
  near(a.w / a.h, 2);
  const b = resizeBox(box, HANDLES.s!, 50, 65, true);
  near(b.w / b.h, 2); near(b.y - b.h / 2, 35);
});

test('resize: misura minima rispettata, mai negativa', () => {
  const r = resizeBox(box, HANDLES.w!, 500, 0, false, 2);
  assert.ok(r.w >= 2 && r.h >= 2);
});

test('resize con elemento ruotato: il bordo opposto resta fermo nel sistema ruotato', () => {
  const rot = { x: 50, y: 40, w: 20, h: 10, rot: 90 };
  const anchor = fromLocal(rot, -10, 0); // bordo ovest locale
  const [px, py] = fromLocal(rot, 30, 0); // trascino est a 30 locale
  const r = resizeBox(rot, HANDLES.e!, px, py, false);
  near(r.w, 40);
  const a2 = fromLocal(r, -r.w / 2, 0);
  near(a2[0], anchor[0], 1e-6); near(a2[1], anchor[1], 1e-6);
  const [lx, ly] = toLocal(rot, ...fromLocal(rot, 3, 4));
  near(lx, 3); near(ly, 4);
});

test('rotazione: maniglia sopra = 0°, a destra = 90°, in basso = ±180°', () => {
  near(rotationFromPointer({ x: 0, y: 0 }, 0, -10), 0);
  near(rotationFromPointer({ x: 0, y: 0 }, 10, 0), 90);
  near(Math.abs(rotationFromPointer({ x: 0, y: 0 }, 0, 10)), 180);
  near(rotationFromPointer({ x: 0, y: 0 }, 0.5, -10, 15), 0);
});

test('cambio di formato: le posizioni manuali delle asole tornano automatiche', () => {
  let d = newDoc();
  d = setSupportParam(d, 'parete', 'slot1X', 20);
  d = setSupportParam(d, 'parete', 'slot2Y', 50);
  d = setSupportParam(d, 'parete', 'slotLength', 9);
  const same = setCard(d, { baseThickness: 5 });
  assert.equal(same.supports.parete.params.slot1X, 20, 'stesso formato: restano');
  const big = setCard(d, { width: d.design.card.width + 10 });
  assert.ok(!('slot1X' in big.supports.parete.params) && !('slot2Y' in big.supports.parete.params));
  assert.equal(big.supports.parete.params.slotLength, 9, 'gli altri parametri restano');
});
