/**
 * Fase 8: tavolo e cavalletto su molti formati e dimensioni. Ogni supporto deve adattarsi al contorno
 * reale della scheda, risultare UN solo solido chiuso (verificato sulla mesh) e restare esportabile;
 * se una forma non può essere sostenuta in sicurezza, l'errore deve essere esplicito.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planSupport } from '../../src/app/supportWorkflow.ts';
import { shapeOutline } from '../../src/geometry/shapes.ts';
import type { CardShape } from '../../src/domain/types.ts';
import type { CardDims } from '../../src/geometry/supports/common.ts';

const SHAPES: CardShape[] = ['rettangolo', 'cerchio', 'ovale', 'arco', 'cuore', 'stella', 'esagono', 'ottagono'];
const SIZES: [number, number][] = [[85, 120], [120, 85], [85, 85], [60, 60], [40, 40], [150, 150]];
const dimsOf = (shape: CardShape, w: number, h: number): CardDims => ({
  width: w,
  height: h,
  thickness: 3.5,
  shape,
  ...(shape === 'rettangolo' ? {} : { outline: shapeOutline({ shape, width: w, height: h, cornerRadius: 0 }) }),
});

for (const kind of ['tavolo', 'cavalletto'] as const) {
  test(`${kind}: ogni forma e dimensione → un solo solido chiuso, unione verificata, esportabile, stabile`, () => {
    let built = 0;
    for (const shape of SHAPES) {
      for (const [w, h] of SIZES) {
        const r = planSupport({ kind, card: dimsOf(shape, w, h), color: '#ffffff' });
        if (!r.ok) {
          assert.ok(r.errors.every((e) => e.length > 20), `${kind} ${shape} ${w}×${h}: errore non esplicativo`);
          continue;
        }
        built++;
        const tag = `${kind} ${shape} ${w}×${h}`;
        assert.equal(r.components.parts.length, 1, tag);
        assert.equal(r.components.componentCount, 1, tag);
        assert.ok(r.components.fused && r.components.valid, tag);
        const u = r.readiness.checks.find((c) => c.id === 'unione')!;
        assert.equal(u.status, 'ok', `${tag}: ${u.detail}`);
        assert.ok(r.readiness.canExport, `${tag}: ${r.readiness.summary}`);
        assert.ok(r.model.stability?.withinSupport, tag);
      }
    }
    assert.ok(built >= SHAPES.length * SIZES.length - 4, `${kind}: troppe combinazioni rifiutate (${built})`);
  });
}

test('il cavalletto si adatta: puntelli più larghi e distanti su schede larghe, vicini su schede strette', () => {
  const narrow = planSupport({ kind: 'cavalletto', card: dimsOf('rettangolo', 50, 100), color: '#ffffff' });
  const wide = planSupport({ kind: 'cavalletto', card: dimsOf('rettangolo', 150, 100), color: '#ffffff' });
  assert.ok(narrow.ok && wide.ok);
  if (narrow.ok && wide.ok) {
    assert.ok(wide.model.metrics.propSpan! > narrow.model.metrics.propSpan! * 2);
    assert.ok(wide.model.metrics.propWidth! >= narrow.model.metrics.propWidth!);
  }
});

test('il tavolo su forme tonde: la base segue la corda della scheda, non il rettangolo d\'ingombro', () => {
  const rect = planSupport({ kind: 'tavolo', card: dimsOf('rettangolo', 85, 85), color: '#ffffff' });
  const circle = planSupport({ kind: 'tavolo', card: dimsOf('cerchio', 85, 85), color: '#ffffff' });
  assert.ok(rect.ok && circle.ok);
  if (rect.ok && circle.ok) assert.ok(circle.model.metrics.standWidth! < rect.model.metrics.standWidth!);
});
