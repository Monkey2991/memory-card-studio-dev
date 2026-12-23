import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_PRESETS } from '../../src/domain/defaults.ts';
import { validateMesh, meshVolume } from '../../src/geometry/meshTools.ts';
import { profileArea, BED_SIZE, SupportError, type SupportModel } from '../../src/geometry/supports/common.ts';
import { buildTableStand } from '../../src/geometry/supports/tableStand.ts';
import { buildWallMount } from '../../src/geometry/supports/wallMount.ts';
import { buildEasel } from '../../src/geometry/supports/easelStand.ts';
import { DEFAULT_ORIENTATION, ORIENTATION_BASIS, buildSupportComponents, layoutOnBed, partToMesh } from '../../src/geometry/supports/components.ts';
import { basisDeterminant, isRotation } from '../../src/geometry/meshTools.ts';

const COLOR = '#3366cc';
const card = (width = 85, height = 55, thickness = 3) => ({ width, height, thickness });
const near = (a: number, b: number, eps = 1e-4) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

const builders = { tavolo: buildTableStand, parete: buildWallMount, cavalletto: buildEasel } as const;

test('le due basi di orientamento sono rotazioni proprie', () => {
  for (const b of Object.values(ORIENTATION_BASIS)) {
    assert.equal(isRotation(b), true);
    assert.equal(basisDeterminant(b), 1);
  }
  assert.deepEqual({ ...DEFAULT_ORIENTATION }, { tavolo: 'in-uso', parete: 'in-uso', cavalletto: 'di-fianco', fessura: 'in-uso', incastro: 'di-fianco' });
});

test('partToMesh: volume = area × estrusione, normali verso l\'esterno, per piano laterale e frontale', () => {
  for (const kind of ['tavolo', 'parete', 'cavalletto'] as const) {
    const model = builders[kind](card());
    for (const part of model.parts) {
      const m = partToMesh(part);
      const r = validateMesh(m);
      assert.equal(r.watertight, true, `${kind}/${part.id}`);
      assert.equal(r.nonManifoldEdges, 0);
      assert.ok(r.volume > 0, `${kind}/${part.id} volume con segno positivo`);
      near(r.volume, profileArea(part.profile) * part.extrude, 1e-5);
    }
  }
});

test('partToMesh: gli estremi rispettano origin/extrude e gli assi del supporto', () => {
  const t = buildTableStand(card());
  const part = t.parts[0]!;
  assert.equal(part.plane, 'laterale');
  const b = validateMesh(partToMesh(part)).bounds;
  near(b[0], part.origin);
  near(b[3], part.origin + part.extrude);
  const xs = part.profile[0]!.map((p) => p[0]);
  const ys = part.profile[0]!.map((p) => p[1]);
  near(b[2], Math.min(...xs), 1e-5); // z dal primo valore del profilo
  near(b[5], Math.max(...xs), 1e-5);
  near(b[1], Math.min(...ys), 1e-5);
  near(b[4], Math.max(...ys), 1e-5);
  const w = buildWallMount(card()).parts[1]!;
  assert.equal(w.plane, 'frontale');
  const bw = validateMesh(partToMesh(w)).bounds;
  near(bw[2], w.origin);
  near(bw[5], w.origin + w.extrude);
});

test('orientamento: ingombro dopo la rotazione e origine a (0,0,0), per i tre supporti', () => {
  for (const kind of ['tavolo', 'parete', 'cavalletto'] as const) {
    const model = builders[kind](card());
    const c = buildSupportComponents(model, { color: COLOR });
    const all = c.parts.map((p) => p.bounds);
    assert.deepEqual([0, 1, 2].map((k) => Math.min(...all.map((b) => b[k]!))).map((v) => Math.abs(v) < 1e-6), [true, true, true], `${kind} parte da 0`);
    assert.equal(c.orientation, DEFAULT_ORIENTATION[kind]);
    for (const p of c.parts) {
      assert.equal(p.report.watertight, true);
      assert.ok(p.report.volume > 0);
    }
    assert.equal(c.valid, true, kind);
  }
});

test('in-uso: altezza di stampa = altezza Y del supporto, profondità Y di stampa = Z del supporto', () => {
  const wall = buildWallMount(card());
  const c = buildSupportComponents(wall, { color: COLOR });
  near(c.size[0], wall.metrics.plateWidth!);
  near(c.size[2], wall.metrics.plateHeight!);
  near(c.size[1], wall.metrics.totalThickness!);
  const table = buildTableStand(card());
  const ct = buildSupportComponents(table, { color: COLOR });
  const parts = table.parts[0]!;
  near(ct.size[0], parts.extrude);
  // La dimensione comprende anche lo schienale: Y e Z sono l'unione dei profili di tutte le parti.
  const ys = table.parts.flatMap((x) => x.profile[0]!.map((p) => p[1]));
  const zs = table.parts.flatMap((x) => x.profile[0]!.map((p) => p[0]));
  near(ct.size[2], Math.max(...ys) - Math.min(...ys), 1e-5);
  near(ct.size[1], Math.max(...zs) - Math.min(...zs), 1e-5);
});

test('di-fianco: il profilo laterale giace sul piatto, altezza di stampa = larghezza', () => {
  const easel = buildEasel(card());
  const c = buildSupportComponents(easel, { color: COLOR });
  assert.equal(c.orientation, 'di-fianco');
  const ext = easel.parts[0]!.extrude;
  near(c.size[2], ext);
  const zs = easel.parts.flatMap((p) => p.profile[0]!.map((q) => q[0]));
  const ys = easel.parts.flatMap((p) => p.profile[0]!.map((q) => q[1]));
  near(c.size[0], Math.max(...zs) - Math.min(...zs), 1e-5);
  near(c.size[1], Math.max(...ys) - Math.min(...ys), 1e-5);
});

test('l\'orientamento si può cambiare esplicitamente e non altera i volumi', () => {
  const model = buildTableStand(card());
  const a = buildSupportComponents(model, { color: COLOR, orientation: 'in-uso' });
  const b = buildSupportComponents(model, { color: COLOR, orientation: 'di-fianco' });
  near(a.volumeMm3, b.volumeMm3, 1e-5);
  assert.notDeepEqual(a.size, b.size);
});

test('il volume totale delle parti non dipende dall\'orientamento ed è la somma area × estrusione', () => {
  for (const kind of ['tavolo', 'parete', 'cavalletto'] as const) {
    const model = builders[kind](card(70, 100, 4));
    const c = buildSupportComponents(model, { color: COLOR });
    const sum = model.parts.reduce((s, p) => s + profileArea(p.profile) * p.extrude, 0);
    // Se le parti sono state fuse il volume è quello dell'unione (mai maggiore della somma, perché le sovrapposizioni contano una volta).
    if (c.fused) assert.ok(c.volumeMm3 > 0 && c.volumeMm3 < sum, kind);
    else near(c.volumeMm3, sum, 1e-5);
    near(c.volumeMm3, c.parts.reduce((s, p) => s + meshVolume(p.mesh), 0), 1e-9);
  }
});

test('relazione tra le parti: tavolo e cavalletto fusi in un solo solido, parete (vecchio modulo) a contatto', () => {
  const table = buildSupportComponents(buildTableStand(card()), { color: COLOR });
  assert.equal(table.relation, 'singola');
  assert.ok(table.fused && table.parts.length === 1 && table.componentCount === 1 && table.valid);
  const wall = buildSupportComponents(buildWallMount(card()), { color: COLOR });
  assert.equal(wall.relation, 'a-contatto');
  assert.ok(wall.warnings.some((w) => w.includes('impilate')));
  const easel = buildSupportComponents(buildEasel(card()), { color: COLOR });
  assert.equal(easel.relation, 'singola');
  assert.ok(easel.fused && easel.parts.length === 1 && easel.componentCount === 1 && easel.valid);
  assert.ok(!easel.warnings.some((w) => w.includes('sovrappongono')));
});

test('colore: obbligatorio ed esplicito, nessun valore predefinito', () => {
  const model = buildTableStand(card());
  for (const bad of [undefined, '', 'blue', '#12345', '#GGGGGG', 123 as unknown as string]) {
    assert.throws(() => buildSupportComponents(model, { color: bad as string }), /Colore del supporto non valido/);
  }
  assert.throws(() => buildSupportComponents(model, undefined as never), /Colore/);
  assert.equal(buildSupportComponents(model, { color: '#AbCdEf' }).parts[0]!.color, '#AbCdEf');
});

test('orientamento sconosciuto e supporto senza parti vengono rifiutati', () => {
  const model = buildTableStand(card());
  assert.throws(() => buildSupportComponents(model, { color: COLOR, orientation: 'sopra' as never }), /Orientamento/);
  assert.throws(() => buildSupportComponents({ ...model, parts: [] }, { color: COLOR }), /non ha parti/);
});

test('le avvertenze del modello (forme non rettangolari) passano invariate', () => {
  const model: SupportModel = { ...buildTableStand(card()), warnings: ['avviso di prova sulla forma'] };
  assert.ok(buildSupportComponents(model, { color: COLOR }).warnings.includes('avviso di prova sulla forma'));
});

test('la geometria dei supporti non viene modificata dalla conversione', () => {
  for (const kind of ['tavolo', 'parete', 'cavalletto'] as const) {
    const model = builders[kind](card());
    const before = JSON.stringify(model);
    buildSupportComponents(model, { color: COLOR });
    assert.equal(JSON.stringify(model), before);
  }
});

test('TUTTE le geometrie reali: preset × spessori × inclinazioni × tre supporti', () => {
  let n = 0;
  const sizes: [number, number][] = [...CARD_PRESETS.map((p) => [p.w, p.h] as [number, number]), [40, 60], [120, 90], [180, 180]];
  for (const [w, h] of sizes) {
    for (const t of [1, 3, 8]) {
      for (const tilt of [8, 15, 25]) {
        for (const kind of ['tavolo', 'parete', 'cavalletto'] as const) {
          let model: SupportModel;
          try {
            model = builders[kind](card(w, h, t), { tiltDeg: tilt } as never);
          } catch (e) {
            assert.ok(e instanceof SupportError);
            continue;
          }
          const c = buildSupportComponents(model, { color: COLOR });
          assert.equal(c.valid, true, `${kind} ${w}x${h} t=${t} tilt=${tilt}`);
          assert.ok(c.size.every((v) => v > 0 && Number.isFinite(v)));
          n++;
        }
      }
    }
  }
  assert.ok(n > 100, `casi verificati: ${n}`);
});

test('layout: ingombri affiancati, distanza e margine rispettati, nessuna sovrapposizione', () => {
  const items = [
    { id: 'a', width: 80, depth: 60 },
    { id: 'b', width: 80, depth: 40 },
    { id: 'c', width: 80, depth: 40 },
    { id: 'd', width: 100, depth: 100 },
  ];
  const l = layoutOnBed(items);
  assert.equal(l.ok, true);
  assert.deepEqual(l.placements.map((p) => p.id), ['a', 'b', 'c', 'd'], 'ordine di ingresso');
  for (const p of l.placements) {
    const it = items.find((i) => i.id === p.id)!;
    assert.ok(p.x >= 5 - 1e-9 && p.y >= 5 - 1e-9);
    assert.ok(p.x + it.width <= BED_SIZE - 5 + 1e-9 && p.y + it.depth <= BED_SIZE - 5 + 1e-9);
  }
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const p = l.placements[i]!, q = l.placements[j]!, a = items[i]!, b = items[j]!;
      const sepX = p.x + a.width + 5 <= q.x + 1e-9 || q.x + b.width + 5 <= p.x + 1e-9;
      const sepY = p.y + a.depth + 5 <= q.y + 1e-9 || q.y + b.depth + 5 <= p.y + 1e-9;
      assert.ok(sepX || sepY, `${items[i]!.id}/${items[j]!.id} si sovrappongono`);
    }
  }
  assert.deepEqual(layoutOnBed(items), l, 'deterministico');
});

test('layout: ingombro oltre l\'area utile segnalato, piatto pieno segnalato, input non validi rifiutati', () => {
  const big = layoutOnBed([{ id: 'grande', width: 250, depth: 20 }, { id: 'ok', width: 20, depth: 20 }]);
  assert.equal(big.ok, false);
  assert.equal(big.placements[0]!.fits, false);
  assert.equal(big.placements[1]!.fits, true);
  assert.ok(big.warnings[0]!.includes('grande'));
  const full = layoutOnBed([{ id: 'x', width: 240, depth: 150 }, { id: 'y', width: 240, depth: 150 }]);
  assert.equal(full.ok, false);
  assert.ok(full.warnings.some((w) => w.includes('più piatti')));
  assert.throws(() => layoutOnBed([{ id: 'a', width: 0, depth: 5 }]), /ingombro non valido/);
  assert.throws(() => layoutOnBed([{ id: 'a', width: 5, depth: 5 }, { id: 'a', width: 5, depth: 5 }]), /duplicati/);
  assert.throws(() => layoutOnBed([], { margin: 200 }), /area utile/);
  assert.throws(() => layoutOnBed([], { gap: -1 }), /non valido/);
  assert.deepEqual(layoutOnBed([]).placements, []);
});
