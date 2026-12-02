import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProfileError, triangulate } from '../../src/geometry/triangulate.ts';
import { signedArea, pointInPolygon } from '../../src/geometry/shapes.ts';
import { circlePolygon, keyholePolygon, rectPolygon } from '../../src/geometry/supports/common.ts';
import type { Polygon } from '../../src/geometry/flatten.ts';

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const triArea = (pts: [number, number][], tri: number[], t: number) => {
  const [a, b, c] = [pts[tri[t]!]!, pts[tri[t + 1]!]!, pts[tri[t + 2]!]!];
  return ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
};
const profileArea = (rings: Polygon[]) => rings.reduce((s, r, i) => s + (i === 0 ? 1 : -1) * Math.abs(signedArea(r)), 0);

/** Controlli comuni: aree, orientamento, copertura dei punti, conteggio. */
function check(profile: Polygon[], label = '') {
  const r = triangulate(profile);
  let sum = 0;
  for (let t = 0; t < r.tri.length; t += 3) {
    const a = triArea(r.points, r.tri, t);
    assert.ok(a > 0, `${label} triangolo ${t / 3} non antiorario o degenere (area ${a})`);
    sum += a;
  }
  near(sum, profileArea(r.rings), 1e-6 * Math.max(1, sum));
  const used = new Set(r.tri);
  assert.equal(used.size, r.points.length, `${label} ogni punto del profilo deve comparire in un triangolo`);
  assert.equal(r.tri.length / 3, r.points.length + 2 * (profile.length - 1) - 2, `${label} numero di triangoli = N + 2·fori − 2`);
  assert.ok(signedArea(r.rings[0]!) > 0, 'contorno antiorario');
  for (const h of r.rings.slice(1)) assert.ok(signedArea(h) < 0, 'fori orari');
  return r;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('triangolo, rettangolo e quadrato: conteggio e aree', () => {
  assert.equal(check([[[0, 0], [4, 0], [0, 3]]]).tri.length, 3);
  const rect = check([rectPolygon(0, 0, 10, 4)]);
  assert.equal(rect.tri.length / 3, 2);
  near(profileArea(rect.rings), 40);
});

test('orientamento di ingresso oraria o antioraria: stesso risultato valido', () => {
  const ccw = rectPolygon(0, 0, 10, 4);
  const cw = [...ccw].reverse();
  const a = check([ccw]);
  const b = check([cw]);
  assert.equal(a.tri.length, b.tri.length);
  near(profileArea(a.rings), profileArea(b.rings));
});

test('poligoni concavi: L, U, freccia e stella a 7 punte', () => {
  check([[[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]]], 'L');
  check([[[0, 0], [9, 0], [9, 8], [6, 8], [6, 3], [3, 3], [3, 8], [0, 8]]], 'U');
  check([[[0, 0], [4, 2], [8, 0], [4, 8]]], 'freccia');
  const star: Polygon = [];
  for (let i = 0; i < 14; i++) {
    const r = i % 2 ? 4 : 10;
    star.push([r * Math.cos((Math.PI * i) / 7), r * Math.sin((Math.PI * i) / 7)]);
  }
  check([star], 'stella');
});

test('fori: quadrato con un foro, area = contorno − foro; nessun triangolo dentro il foro', () => {
  const r = check([rectPolygon(0, 0, 20, 20), rectPolygon(5, 5, 6, 6)], 'quadrato con foro');
  near(profileArea(r.rings), 400 - 36);
  const hole = r.rings[1]!;
  for (let t = 0; t < r.tri.length; t += 3) {
    const cx = (r.points[r.tri[t]!]![0] + r.points[r.tri[t + 1]!]![0] + r.points[r.tri[t + 2]!]![0]) / 3;
    const cy = (r.points[r.tri[t]!]![1] + r.points[r.tri[t + 1]!]![1] + r.points[r.tri[t + 2]!]![1]) / 3;
    assert.equal(pointInPolygon([cx, cy], hole), false, 'il baricentro di un triangolo non può stare nel foro');
  }
});

test('più fori: cerchi, asole a goccia e ordine dei fori indifferente', () => {
  const outer = rectPolygon(0, 0, 90, 120);
  const holes = [keyholePolygon(25, 20, 3.8, 2.05, 10), keyholePolygon(65, 20, 3.8, 2.05, 10), circlePolygon(45, 80, 8, 24)];
  const base = check([outer, ...holes], 'tre fori');
  const swapped = check([outer, holes[2]!, holes[0]!, holes[1]!], 'fori permutati');
  near(profileArea(base.rings), profileArea(swapped.rings), 1e-9);
  assert.equal(base.tri.length, swapped.tri.length);
});

test('foro vicino al bordo e foro allineato con un vertice del contorno', () => {
  check([rectPolygon(0, 0, 30, 30), rectPolygon(0.5, 10, 4, 4)], 'foro a 0,5 mm dal bordo');
  // la semiretta dal punto più a destra del foro passa esattamente per un vertice del contorno
  check([[[0, 0], [20, 0], [20, 10], [30, 10], [30, 20], [0, 20]], rectPolygon(5, 5, 6, 5)], 'allineato al vertice');
});

test('vertici collineari: ogni punto resta usato, nessun triangolo degenere', () => {
  const dense: Polygon = [];
  for (let x = 0; x < 10; x++) dense.push([x, 0]);
  for (let y = 0; y < 5; y++) dense.push([10, y]);
  for (let x = 10; x > 0; x--) dense.push([x, 5]);
  for (let y = 5; y > 0; y--) dense.push([0, y]);
  const r = check([dense], 'rettangolo con 30 punti sui lati');
  assert.equal(r.points.length, 30);
  check([[[0, 0], [5, 0], [10, 0], [10, 5], [10, 10], [5, 10], [5, 5], [0, 5]]], 'L con punti collineari');
  check([rectPolygon(0, 0, 20, 20), [[5, 5], [8, 5], [11, 5], [11, 8], [11, 11], [8, 11], [5, 11], [5, 8]]], 'foro con punti collineari');
});

test('punti consecutivi duplicati e punto di chiusura ripetuto vengono ignorati', () => {
  const r = check([[[0, 0], [0, 0], [10, 0], [10, 4], [10, 4], [0, 4], [0, 0]]], 'duplicati');
  assert.equal(r.points.length, 4);
});

test('profilo reale 3 fori come la piastra a goccia del supporto da parete: tutte le dimensioni dei preset', () => {
  for (const [w, h] of [[54, 86], [70, 100], [85, 120], [100, 150]] as const) {
    const plateW = w + 0.6 + 4.8;
    const plateH = 2.4 + h + 0.3;
    const spacing = Math.max(w / 2, 8.6);
    const y = plateH - 6 - 2.05 - 10;
    check(
      [rectPolygon(-plateW / 2, 0, plateW, plateH), keyholePolygon(-spacing / 2, y, 3.8, 2.05, 10), keyholePolygon(spacing / 2, y, 3.8, 2.05, 10)],
      `${w}x${h}`,
    );
  }
});

test('proprietà: poligoni a stella casuali (con e senza foro) sono sempre triangolati correttamente', () => {
  const rand = rng(12345);
  for (let n = 0; n < 150; n++) {
    const count = 3 + Math.floor(rand() * 58);
    const r0 = 6 + rand() * 4;
    const ring: Polygon = [];
    for (let i = 0; i < count; i++) {
      const angle = ((i + rand() * 0.8) / count) * 2 * Math.PI;
      const r = r0 + rand() * 10;
      ring.push([r * Math.cos(angle), r * Math.sin(angle)]);
    }
    const profile: Polygon[] = [ring];
    if (rand() < 0.6) profile.push(circlePolygon((rand() - 0.5) * 2, (rand() - 0.5) * 2, 1.5 + rand() * 2, 8 + Math.floor(rand() * 20)));
    if (rand() < 0.3) profile.push(circlePolygon(rand() * 2 - 1 + 3.5, 0, 0.8, 8));
    try {
      check(profile, `caso ${n}`);
    } catch (e) {
      // l'unico errore ammesso è un profilo generato non valido (foro che tocca un altro foro)
      assert.ok(e instanceof ProfileError && e.code === 'foro-non-valido', `caso ${n}: ${String(e)}`);
    }
  }
});

test('determinismo: stesso ingresso, stessa uscita', () => {
  const profile: Polygon[] = [rectPolygon(0, 0, 40, 40), circlePolygon(10, 10, 3, 16), circlePolygon(28, 25, 4, 20)];
  assert.deepEqual(triangulate(profile), triangulate(profile));
  assert.deepEqual(triangulate(profile).tri, triangulate(JSON.parse(JSON.stringify(profile))).tri);
});

test('input non validi: errori chiari con codice', () => {
  const bad = (profile: unknown, code: string) =>
    assert.throws(() => triangulate(profile as Polygon[]), (e: unknown) => e instanceof ProfileError && e.code === code && e.message.length > 0, code);
  bad([], 'profilo-vuoto');
  bad(undefined, 'profilo-vuoto');
  bad([[[0, 0], [1, 1]]], 'anello-non-valido');
  bad([[[0, 0], [0, 0], [1, 1]]], 'anello-non-valido');
  bad([[[0, 0], [1, 0], [NaN, 1]]], 'punti-non-finiti');
  bad([[[0, 0], [Infinity, 0], [1, 1]]], 'punti-non-finiti');
  bad([[[0, 0], [1, 0], 'x']], 'punti-non-finiti');
  bad([[[0, 0], [1, 1], [2, 2], [3, 3]]], 'area-nulla');
  bad([[[0, 0], [10, 10], [10, 0], [0, 10]]], 'autointersezione'); // farfalla simmetrica (area netta zero)
  bad([[[0, 0], [12, 10], [10, 0], [0, 6]]], 'autointersezione'); // farfalla asimmetrica
  bad([rectPolygon(0, 0, 10, 10), rectPolygon(20, 20, 2, 2)], 'foro-non-valido'); // foro fuori
  bad([rectPolygon(0, 0, 10, 10), rectPolygon(8, 4, 5, 2)], 'foro-non-valido'); // foro che esce
  bad([rectPolygon(0, 0, 10, 10), rectPolygon(0, 4, 3, 2)], 'foro-non-valido'); // foro che tocca il bordo
  bad([rectPolygon(0, 0, 20, 20), rectPolygon(2, 2, 6, 6), rectPolygon(5, 5, 6, 6)], 'foro-non-valido'); // fori che si sovrappongono
});
