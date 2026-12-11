import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXPECTED_PART_IDS, SUPPORT_PARAMS, checkExport, planSupport, type SupportRequest } from '../../src/app/supportWorkflow.ts';
import { buildBedScene } from '../../src/preview/scene.ts';
import { exportSupportZip } from '../../src/export/supportExport.ts';
import { validateMesh } from '../../src/geometry/meshTools.ts';
import { EASEL_DEFAULTS } from '../../src/geometry/supports/easelStand.ts';
import { TABLE_STAND_DEFAULTS } from '../../src/geometry/supports/tableStand.ts';
import { WALL_SLOT_DEFAULTS } from '../../src/geometry/supports/wallSlot.ts';

const COLOR = '#aa3322';
const card = { width: 85, height: 55, thickness: 3 };
const KINDS = ['tavolo', 'parete', 'cavalletto'] as const;
// Il fissaggio a parete è scavato nella card (nessun pezzo separato): i pezzi stampabili sono questi.
const PIECES = ['tavolo', 'cavalletto'] as const;
const req = (kind: SupportRequest['kind'], extra: Partial<SupportRequest> = {}): SupportRequest => ({ kind, card, color: COLOR, ...extra });

test('SUPPORT_PARAMS: un campo per ogni parametro dei moduli, con i valori iniziali dei moduli', () => {
  const defaults = { tavolo: TABLE_STAND_DEFAULTS, parete: WALL_SLOT_DEFAULTS, cavalletto: EASEL_DEFAULTS };
  for (const k of KINDS) {
    assert.deepEqual(SUPPORT_PARAMS[k].map((p) => p.key), Object.keys(defaults[k]));
    for (const p of SUPPORT_PARAMS[k]) {
      assert.equal(p.default, (defaults[k] as Record<string, unknown>)[p.key]);
      assert.ok(p.label.length > 3);
      assert.equal(p.allowAuto, p.default === 'auto');
    }
  }
});

test('planSupport: il fissaggio a parete non è un pezzo separato (si scava nella card)', () => {
  const r = planSupport(req('parete'));
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.errors.join(' '), /scavato nella card/);
  assert.deepEqual(EXPECTED_PART_IDS.parete, []);
});

test('planSupport con i valori iniziali: tavolo e cavalletto si generano e superano le verifiche geometriche', () => {
  for (const k of PIECES) {
    const r = planSupport(req(k));
    assert.equal(r.ok, true, k);
    if (!r.ok) continue;
    assert.deepEqual(r.components.parts.map((p) => p.id), EXPECTED_PART_IDS[k]);
    assert.equal(r.readiness.canExport, true);
    assert.ok(r.readiness.checks.every((c) => c.status !== 'errore'));
    assert.ok(!/pronto per la stampa/i.test(r.readiness.summary.replace('Non è una garanzia', '')), 'mai "pronto per la stampa"');
    assert.ok(r.readiness.summary.includes('slicer'));
  }
});

test('planSupport: unione reale: un solo solido per tavolo e cavalletto', () => {
  for (const k of PIECES) {
    const r = planSupport(req(k));
    assert.ok(r.ok);
    if (r.ok) {
      const u = r.readiness.checks.find((c) => c.id === 'unione')!;
      assert.equal(u.status, 'ok', k);
      assert.ok(u.detail.includes('1 componente'), k);
    }
  }
});

test('planSupport: parametri modificati vengono applicati', () => {
  const a = planSupport(req('tavolo', { params: { tiltDeg: 10 } }));
  const b = planSupport(req('tavolo', { params: { tiltDeg: 30 } }));
  assert.ok(a.ok && b.ok);
  if (a.ok && b.ok) assert.notDeepEqual(a.components.size, b.components.size);
  const c = planSupport(req('cavalletto', { params: { lipHeight: 5 } }));
  assert.ok(c.ok && c.model.metrics.lipHeight === 5);
});

test('planSupport: errori spiegati, mai eccezioni (scheda, parametri, tipi, chiavi sconosciute)', () => {
  const bad: [string, SupportRequest][] = [
    ['scheda troppo piccola', req('tavolo', { card: { width: 5, height: 5, thickness: 3 } })],
    ['scheda troppo spessa', req('tavolo', { card: { ...card, thickness: 50 } })],
    ['scheda con NaN', req('cavalletto', { card: { ...card, width: NaN } })],
    ['gioco fuori limite', req('tavolo', { params: { clearance: 5 } })],
    ['inclinazione fuori limite', req('cavalletto', { params: { tiltDeg: 80 } })],
    ['parametro sconosciuto', req('tavolo', { params: { inventato: 1 } })],
    ['auto non ammesso', req('tavolo', { params: { tiltDeg: 'auto' } })],
    ['testo al posto del numero', req('cavalletto', { params: { lipHeight: 'molto' } })],
    ['parametro del vecchio cavalletto', req('cavalletto', { params: { attachment: 'ventosa' } })],
    ['schienale sotto la parete minima', req('cavalletto', { params: { restWall: 0.5 } })],
  ];
  for (const [label, r] of bad) {
    let out: ReturnType<typeof planSupport> | undefined;
    assert.doesNotThrow(() => (out = planSupport(r)), label);
    assert.equal(out!.ok, false, label);
    if (!out!.ok) {
      assert.ok(out!.errors.length > 0 && out!.errors.every((e) => e.length > 10), `${label}: ${out!.errors.join(' | ')}`);
    }
  }
});

test('planSupport: colore mancante o non valido → errore spiegato', () => {
  for (const color of ['', 'rosso', '#12']) {
    const r = planSupport(req('tavolo', { color }));
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.errors[0]!, /Colore/);
  }
});

test('planSupport: le avvertenze sulle forme non rettangolari arrivano all\'utente senza bloccare', () => {
  for (const shape of ['cerchio', 'ovale', 'cuore', 'stella'] as const) {
    const r = planSupport(req('tavolo', { card: { ...card, shape } }));
    assert.ok(r.ok, shape);
    if (r.ok) {
      assert.ok(r.warnings.length > 0, `${shape}: avvisi`);
      const check = r.readiness.checks.find((c) => c.id === 'avvisi');
      assert.ok(check && check.status === 'avviso');
      assert.equal(r.readiness.canExport, true, 'non blocca');
    }
  }
});

test('checkExport: ogni difetto blocca (parte mancante, mesh aperta, volume negativo, fuori piatto)', () => {
  const r = planSupport(req('cavalletto'));
  assert.ok(r.ok);
  if (!r.ok) return;
  const c = r.components;
  const fail = (patch: Partial<typeof c>, id: string) => {
    const x = checkExport({ ...c, ...patch });
    assert.equal(x.canExport, false, id);
    assert.equal(x.checks.find((k) => k.id === id)?.status, 'errore', id);
    assert.ok(x.summary.includes('bloccata'));
  };
  fail({ parts: c.parts.slice(1) }, 'parti');
  fail({ parts: [...c.parts, { ...c.parts[0]!, id: 'extra' }] }, 'parti');
  fail({ parts: c.parts.map((p, i) => (i === 0 ? { ...p, report: { ...p.report, watertight: false } } : p)) }, 'chiusa');
  fail({ parts: c.parts.map((p, i) => (i === 0 ? { ...p, report: { ...p.report, volume: -5 } } : p)) }, 'orientamento');
  fail({ parts: c.parts.map((p, i) => (i === 0 ? { ...p, report: { ...p.report, degenerate: 2 } } : p)) }, 'degeneri');
  fail({ parts: c.parts.map((p, i) => (i === 0 ? { ...p, report: { ...p.report, finite: false } } : p)) }, 'finito');
  fail({ size: [300, 10, 10] }, 'piatto');
});

test('integrazione: richiesta → piano → ZIP; i file riletti corrispondono ai controlli', async () => {
  const supports = PIECES.map((k) => {
    const r = planSupport(req(k));
    assert.ok(r.ok);
    return { name: k, components: (r as Extract<typeof r, { ok: true }>).components };
  });
  const out = await exportSupportZip(supports, { date: '2026-12-03' });
  assert.equal(out.files.filter((f) => f.endsWith('.3mf')).length, 3, '1 per supporto + piatto');
  assert.equal(out.files.filter((f) => f.endsWith('.stl')).length, 2, 'tavolo e cavalletto: un solo STL fuso ciascuno');
});

test('scena di anteprima: card e supporti fusi sul piatto, dentro il piatto, senza sovrapposizioni, mesh valide', () => {
  const supports = PIECES.map((k) => {
    const r = planSupport(req(k));
    return { name: k, components: (r as Extract<typeof r, { ok: true }>).components };
  });
  const scene = buildBedScene({ card: { name: 'Card', dims: card, color: '#ffffff' }, supports });
  assert.equal(scene.fits, true);
  assert.equal(scene.items.filter((i) => i.kind === 'card').length, 1);
  assert.equal(scene.items.filter((i) => i.kind === 'supporto').length, 2);
  for (const it of scene.items) {
    const r = validateMesh(it.mesh);
    assert.ok(r.watertight && r.volume > 0, it.id);
    assert.ok(it.bounds[0] >= 0 && it.bounds[1] >= 0 && it.bounds[3] <= 256 && it.bounds[4] <= 256 && it.bounds[2] >= -1e-6, `${it.id} dentro il piatto`);
  }
  const cardItem = scene.items.find((i) => i.kind === 'card')!;
  assert.ok(Math.abs(cardItem.size[0] - 85) < 1e-3 && Math.abs(cardItem.size[1] - 55) < 1e-3 && Math.abs(cardItem.size[2] - 3) < 1e-3);
  assert.ok(scene.warnings.some((w) => w.includes('rettangolo')));
  // gruppi (card, ciascun supporto) non sovrapposti nel piano
  const groups = new Map<string, number[]>();
  for (const it of scene.items) {
    const g = it.kind === 'card' ? 'card' : it.id.split('/')[0]!;
    const b = groups.get(g) ?? [Infinity, Infinity, -Infinity, -Infinity];
    groups.set(g, [Math.min(b[0]!, it.bounds[0]), Math.min(b[1]!, it.bounds[1]), Math.max(b[2]!, it.bounds[3]), Math.max(b[3]!, it.bounds[4])]);
  }
  const boxes = [...groups.values()];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i]!, b = boxes[j]!;
    assert.ok(a[2]! <= b[0]! || b[2]! <= a[0]! || a[3]! <= b[1]! || b[3]! <= a[1]!, 'ingombri sovrapposti');
  }
});

test('scena: forma non rettangolare (cuore), raggio mancante segnalato; supporti troppo grandi → fits false', () => {
  const heart = buildBedScene({ card: { name: 'Cuore', dims: { ...card, shape: 'cuore' }, color: '#ff0000' }, supports: [] });
  assert.equal(heart.fits, true);
  assert.ok(heart.warnings.some((w) => w.includes('Raggio degli angoli')));
  const v = validateMesh(heart.items[0]!.mesh);
  assert.ok(v.watertight && v.volume > 0);
  const r = planSupport(req('tavolo'));
  assert.ok(r.ok);
  if (!r.ok) return;
  const big = { name: 'g', components: { ...r.components, size: [250, 250, 10] as [number, number, number] } };
  const scene = buildBedScene({ supports: [big, big] });
  assert.equal(scene.fits, false);
  assert.ok(scene.warnings.length > 0);
});
