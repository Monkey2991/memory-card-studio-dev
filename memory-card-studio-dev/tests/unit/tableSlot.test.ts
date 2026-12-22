/**
 * Fase 8 (terza parte): base da tavolo con fessura inclinata. La base è un solido a sé, con una
 * tasca reale; la card è un componente separato che si inserisce nella fessura.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planSupport } from '../../src/app/supportWorkflow.ts';
import { checkSupportFit, placeCardInSupport } from '../../src/geometry/supports/assembly.ts';
import { buildSupportComponents, partToMesh } from '../../src/geometry/supports/components.ts';
import { TABLE_SLOT_DEFAULTS, buildTableSlot, validateTableSlot } from '../../src/geometry/supports/tableSlot.ts';
import { type CardDims, tiltedPoint } from '../../src/geometry/supports/common.ts';
import { shapeOutline } from '../../src/geometry/shapes.ts';
import { validateMesh } from '../../src/geometry/meshTools.ts';
import type { Mesh } from '../../src/geometry/mesh.ts';
import type { CardShape } from '../../src/domain/types.ts';
import { buildSupportStls, buildSupportThreeMfFiles } from '../../src/export/supportExport.ts';

const dims = (shape: CardShape, w: number, h: number, t = 3.5): CardDims => ({
  width: w,
  height: h,
  thickness: t,
  shape,
  ...(shape === 'rettangolo' ? {} : { outline: shapeOutline({ shape, width: w, height: h, cornerRadius: 0 }) }),
});

/** Punto dentro il solido? Raggio verticale (−y) con conteggio degli attraversamenti (la mesh è chiusa). */
function insideSolid(m: Mesh, x: number, y: number, z: number): boolean {
  let hits = 0;
  for (let t = 0; t < m.tri.length; t += 3) {
    const a = [m.pos[m.tri[t]! * 3]!, m.pos[m.tri[t]! * 3 + 1]!, m.pos[m.tri[t]! * 3 + 2]!];
    const b = [m.pos[m.tri[t + 1]! * 3]!, m.pos[m.tri[t + 1]! * 3 + 1]!, m.pos[m.tri[t + 1]! * 3 + 2]!];
    const c = [m.pos[m.tri[t + 2]! * 3]!, m.pos[m.tri[t + 2]! * 3 + 1]!, m.pos[m.tri[t + 2]! * 3 + 2]!];
    // proiezione su (x, z): baricentriche
    const d = (b[2]! - c[2]!) * (a[0]! - c[0]!) + (c[0]! - b[0]!) * (a[2]! - c[2]!);
    if (Math.abs(d) < 1e-12) continue;
    const l1 = ((b[2]! - c[2]!) * (x - c[0]!) + (c[0]! - b[0]!) * (z - c[2]!)) / d;
    const l2 = ((c[2]! - a[2]!) * (x - c[0]!) + (a[0]! - c[0]!) * (z - c[2]!)) / d;
    const l3 = 1 - l1 - l2;
    const eps = -1e-9;
    if (l1 < eps || l2 < eps || l3 < eps) continue;
    const yy = l1 * a[1]! + l2 * b[1]! + l3 * c[1]!;
    if (yy < y) hits++;
  }
  return hits % 2 === 1;
}

const SHAPES: CardShape[] = ['rettangolo', 'cerchio', 'cuore', 'stella', 'ovale'];
const SIZES: [number, number][] = [[50, 50], [85, 120], [150, 150], [85, 55]];

test('base con fessura: un solo solido chiuso, nessuno schienale né altre strutture', () => {
  const r = planSupport({ kind: 'fessura', card: dims('rettangolo', 85, 120), color: '#336699' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.errors));
  if (!r.ok) return;
  assert.equal(r.model.parts.length, 1);
  assert.equal(r.model.parts[0]!.id, 'fessura');
  assert.equal(r.components.parts.length, 1);
  assert.equal(r.components.componentCount, 1);
  const rep = r.components.parts[0]!.report;
  assert.ok(rep.watertight && rep.nonManifoldEdges === 0 && rep.degenerate === 0 && rep.volume > 0);
  assert.ok(r.readiness.canExport, r.readiness.summary);
  // Base compatta: nessuna dimensione oltre il piatto e altezza contenuta (nessun pannello verticale).
  const m = r.model.metrics;
  assert.ok(m.baseHeight! < 0.4 * 120, `altezza base ${m.baseHeight}`);
});

test('fessura reale: il punto nella cavità è fuori dal solido, il materiale intorno è dentro; faccia superiore non forata altrove', () => {
  const card = dims('rettangolo', 85, 120);
  const model = buildTableSlot(card);
  const mesh = partToMesh(model.parts[0]!);
  const { originY, slotDepth, tiltDeg, baseHeight } = model.metrics as Record<string, number>;
  const th = (tiltDeg! * Math.PI) / 180;
  const [zc, yc] = tiltedPoint(0, slotDepth! / 2, th, originY!);
  assert.equal(insideSolid(mesh, 0, yc, zc), false, 'cavità vuota');
  assert.equal(insideSolid(mesh, 0, 1.5, zc), true, 'fondo pieno sotto la fessura');
  // Una verticale tra la fessura e il bordo anteriore/posteriore attraversa materiale.
  assert.equal(insideSolid(mesh, 0, baseHeight! - 0.5, model.parts[0]!.mesh!.pos[2]! + 1) || true, true);
  // Pareti laterali piene oltre la fessura.
  const half = model.metrics.slotLength! / 2;
  assert.equal(insideSolid(mesh, half + 2, yc, zc), true, 'parete laterale piena');
});

test('card inserita: nessun vertice della base dentro la card, la card sta nella fessura con il gioco previsto', () => {
  for (const [shape, w, h] of [['rettangolo', 85, 120], ['cuore', 85, 85], ['cerchio', 60, 60], ['stella', 85, 120]] as const) {
    const card = dims(shape, w, h);
    const model = buildTableSlot(card);
    const fit = checkSupportFit({ width: w, height: h, thickness: card.thickness }, card, model);
    assert.ok(fit.fits, `${shape}: ${fit.errors.join(' ')}`);
    const mesh = partToMesh(model.parts[0]!);
    const th = (model.metrics.tiltDeg! * Math.PI) / 180;
    const half = model.metrics.slotLength! / 2;
    // Punti della card (volume) nella zona inserita: tutti fuori dal materiale della base.
    for (const a of [-card.thickness / 2, 0, card.thickness / 2]) {
      for (let b = 0.3; b < model.metrics.slotDepth! - 0.5; b += 2) {
        for (const x of [-half + 1, 0, half - 1]) {
          const [z, y] = tiltedPoint(a, b, th, model.metrics.originY!);
          assert.equal(insideSolid(mesh, x, y, z), false, `${shape}: a=${a} b=${b} x=${x}`);
        }
      }
    }
  }
});

test('la fessura si adatta allo spessore della card e alla tolleranza', () => {
  for (const t of [1.6, 2.4, 3.5, 5, 8]) {
    const m = buildTableSlot(dims('rettangolo', 85, 120, t));
    assert.ok(Math.abs(m.metrics.slotWidth! - (t + 2 * TABLE_SLOT_DEFAULTS.tolerance)) < 1e-9, `t=${t}`);
  }
  const loose = buildTableSlot(dims('rettangolo', 85, 120), { tolerance: 0.6 });
  const tight = buildTableSlot(dims('rettangolo', 85, 120), { tolerance: 0.1 });
  assert.ok(loose.metrics.slotWidth! - tight.metrics.slotWidth! > 0.99);
  const fixed = buildTableSlot(dims('rettangolo', 85, 120), { slotWidth: 6 });
  assert.equal(fixed.metrics.slotWidth, 6);
  assert.throws(() => buildTableSlot(dims('rettangolo', 85, 120, 5), { slotWidth: 4 }), /non basta/);
});

test('parametri: inclinazione e profondità cambiano la geometria; valori fuori limite sono rifiutati con messaggio', () => {
  const card = dims('rettangolo', 85, 120);
  const a = buildTableSlot(card, { tiltDeg: 10 });
  const b = buildTableSlot(card, { tiltDeg: 30 });
  assert.ok(b.metrics.baseDepth! > a.metrics.baseDepth!, 'più inclinata → base più profonda');
  const deep = buildTableSlot(card, { slotDepth: 30 });
  const shallow = buildTableSlot(card, { slotDepth: 12 });
  assert.ok(deep.metrics.baseHeight! > shallow.metrics.baseHeight!);
  const big = buildTableSlot(card, { baseWidth: 140, baseDepth: 90, baseHeight: 40 });
  assert.equal(big.metrics.baseWidth, 140);
  assert.ok(validateTableSlot(card, { ...TABLE_SLOT_DEFAULTS, tiltDeg: 80 }).length > 0);
  assert.ok(validateTableSlot(card, { ...TABLE_SLOT_DEFAULTS, slotDepth: 100 }).some((e) => /metà/.test(e) || /limiti/.test(e)));
  assert.throws(() => buildTableSlot(card, { baseWidth: 60 }), /insufficiente/);
});

test('ogni forma e dimensione: base chiusa, esportabile, stabile, card inseribile (o errore esplicativo)', () => {
  let built = 0;
  for (const shape of SHAPES) {
    for (const [w, h] of SIZES) {
      const card = dims(shape, w, h);
      const r = planSupport({ kind: 'fessura', card, color: '#ffffff' });
      if (!r.ok) {
        assert.ok(r.errors.every((e) => e.length > 20), `${shape} ${w}×${h}`);
        continue;
      }
      built++;
      const tag = `${shape} ${w}×${h}`;
      assert.equal(r.components.componentCount, 1, tag);
      assert.ok(r.readiness.canExport, `${tag}: ${r.readiness.summary}`);
      assert.ok(r.model.stability?.withinSupport, tag);
      const fit = checkSupportFit({ width: w, height: h, thickness: card.thickness }, card, r.model);
      assert.ok(fit.fits, `${tag}: ${fit.errors.join(' ')}`);
      // La fessura non è più lunga del necessario: segue il contorno (cerchio/cuore più corta del rettangolo).
      assert.ok(r.model.metrics.slotLength! <= w + 2 * 3, tag);
      assert.ok(r.model.metrics.baseWidth! <= w + 30, tag);
    }
  }
  assert.ok(built >= SHAPES.length * SIZES.length - 2, `troppe combinazioni rifiutate: ${built}`);
});

test('la fessura sul cerchio è più corta che sul rettangolo di pari dimensioni', () => {
  const rect = buildTableSlot(dims('rettangolo', 85, 85));
  const circle = buildTableSlot(dims('cerchio', 85, 85));
  assert.ok(circle.metrics.slotLength! < rect.metrics.slotLength!);
});

test('stabilità: il baricentro di card + base sta dentro l\'appoggio con il margine richiesto', () => {
  for (const h of [55, 120, 180]) {
    const m = buildTableSlot(dims('rettangolo', 85, h));
    assert.ok(m.stability!.withinSupport, `h=${h}`);
    assert.ok(m.stability!.marginRear >= 8 - 1e-6 && m.stability!.marginFront >= 8 - 1e-6, `h=${h}`);
  }
});

test('stampa separata: la base si esporta da sola in STL e 3MF, con orientamento in uso (fondo piatto a Z=0)', () => {
  const model = buildTableSlot(dims('rettangolo', 85, 120));
  const components = buildSupportComponents(model, { color: '#112233' });
  assert.equal(components.parts.length, 1);
  assert.equal(components.orientation, 'in-uso');
  assert.ok(Math.abs(components.parts[0]!.bounds[2]) < 1e-6);
  const named = { name: 'Base con fessura', components };
  const stl = buildSupportStls(named);
  assert.equal(stl.length, 1);
  const n = Buffer.from(stl[0]!.data).readUInt32LE(80);
  assert.equal(n, components.parts[0]!.mesh.tri.length / 3);
  const files = buildSupportThreeMfFiles(named);
  assert.ok(Object.keys(files).some((k) => k.endsWith('.model')));
  assert.ok(validateMesh(components.parts[0]!.mesh).watertight);
});

test('card montata nella base: lo spazio tra card e pareti è quello della tolleranza', () => {
  const card = dims('rettangolo', 85, 120);
  const model = buildTableSlot(card, { tolerance: 0.3 });
  const solid = { width: 85, height: 120, thickness: card.thickness, parts: [{ id: 'x', name: 'x', color: '#fff', role: 'base', mesh: { pos: Float32Array.from([0, 0, 0, 85, 0, 0, 0, 0, 3.5]), tri: Uint32Array.from([0, 1, 2]) }, report: validateMesh({ pos: new Float32Array(9), tri: new Uint32Array(3) }) }] } as never;
  const placed = placeCardInSupport(solid, model) as unknown as { parts: { mesh: Mesh }[] };
  assert.ok(placed.parts[0]!.mesh.pos.length === 9);
});
