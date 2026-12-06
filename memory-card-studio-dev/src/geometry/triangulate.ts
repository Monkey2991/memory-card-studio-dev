/**
 * Triangolazione di un profilo piano (un contorno più eventuali fori), in TypeScript puro e
 * senza dipendenze. Serve a trasformare i profili dei supporti in facce di mesh chiuse.
 *
 * Metodo: i fori vengono collegati al contorno con un "ponte" (Eberly), ottenendo un unico
 * poligono debolmente semplice, poi si taglia per "orecchie" (ear clipping).
 *
 * Garanzie, verificate dai test:
 *  - ogni punto del profilo (anche collineare) compare in almeno un triangolo, quindi le pareti
 *    di un'estrusione combaciano con le facce di base senza giunzioni a T;
 *  - tutti i triangoli sono antiorari (Y verso l'alto, come `Polygon` in flatten.ts) e hanno area > 0
 *    tranne nei rarissimi casi in cui restano solo punti collineari (vedi `degenerate` in meshTools);
 *  - la somma delle aree dei triangoli è uguale all'area del profilo (controllata a ogni chiamata);
 *  - a parità di ingresso il risultato è identico (nessuna casualità, ordinamenti stabili).
 *
 * Input non validi (anelli con meno di 3 punti, NaN, area nulla, autointersezioni, fori fuori dal
 * contorno o che lo toccano) lanciano `ProfileError` con un messaggio in italiano.
 */
import type { Polygon } from './flatten.ts';
import { isSimplePolygon, pointInPolygon, signedArea } from './shapes.ts';

export type ProfileErrorCode =
  | 'profilo-vuoto'
  | 'anello-non-valido'
  | 'punti-non-finiti'
  | 'area-nulla'
  | 'autointersezione'
  | 'foro-non-valido'
  | 'altezza-non-valida'
  | 'triangolazione-fallita';

export class ProfileError extends Error {
  code: ProfileErrorCode;
  constructor(code: ProfileErrorCode, message: string) {
    super(message);
    this.name = 'ProfileError';
    this.code = code;
  }
}

export interface Triangulation {
  /** Anelli normalizzati: contorno antiorario, fori orari, senza punti consecutivi duplicati. */
  rings: Polygon[];
  /** Tutti i punti degli anelli, concatenati: prima il contorno, poi i fori nell'ordine dato. */
  points: [number, number][];
  /** Triangoli antiorari: terne di indici in `points`. */
  tri: number[];
}

/** Tolleranza (mm) per punti coincidenti e per aree nulle. */
const EPS = 1e-9;
/**
 * Prodotto vettoriale minimo (mm²) perché un'orecchia sia accettata nel passaggio normale. Sotto questa
 * soglia il triangolo è quasi allineato: nelle mesh a 32 bit (coordinate arrotondate a ~1e-5 mm a 100 mm)
 * diventerebbe a area nulla e verrebbe rifiutato come degenere. Le orecchie più sottili restano
 * possibili solo come ultima risorsa (`relaxed`). Scoperto con i contorni reali dei font.
 */
const MIN_EAR_CROSS = 1e-5;
const MIN_AREA = 1e-9;

type Pt = readonly [number, number];
const cross = (a: Pt, b: Pt, c: Pt): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const same = (a: Pt, b: Pt): boolean => Math.abs(a[0] - b[0]) <= EPS && Math.abs(a[1] - b[1]) <= EPS;

/** Vero se il punto è dentro il triangolo antiorario (a, b, c), bordo incluso. */
function inTriangle(a: Pt, b: Pt, c: Pt, p: Pt): boolean {
  return cross(a, b, p) >= -EPS && cross(b, c, p) >= -EPS && cross(c, a, p) >= -EPS;
}

/** Vero se i segmenti [a,b] e [c,d] hanno almeno un punto in comune (anche solo un estremo). */
function segmentsTouch(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  if (((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))) return true;
  const onSeg = (p: Pt, q: Pt, r: Pt) =>
    Math.min(p[0], q[0]) - EPS <= r[0] && r[0] <= Math.max(p[0], q[0]) + EPS && Math.min(p[1], q[1]) - EPS <= r[1] && r[1] <= Math.max(p[1], q[1]) + EPS;
  return (
    (Math.abs(d1) <= EPS && onSeg(a, b, c)) ||
    (Math.abs(d2) <= EPS && onSeg(a, b, d)) ||
    (Math.abs(d3) <= EPS && onSeg(c, d, a)) ||
    (Math.abs(d4) <= EPS && onSeg(c, d, b))
  );
}

function cleanRing(ring: unknown, label: string): Polygon {
  if (!Array.isArray(ring)) throw new ProfileError('anello-non-valido', `${label}: non è un elenco di punti.`);
  const out: Polygon = [];
  for (const p of ring as unknown[]) {
    if (!Array.isArray(p) || p.length < 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number' || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
      throw new ProfileError('punti-non-finiti', `${label}: contiene un punto non valido (NaN, Infinity o formato errato).`);
    }
    const pt: [number, number] = [p[0], p[1]];
    const last = out[out.length - 1];
    if (!last || !same(last, pt)) out.push(pt);
  }
  while (out.length > 1 && same(out[0]!, out[out.length - 1]!)) out.pop();
  if (out.length < 3) throw new ProfileError('anello-non-valido', `${label}: servono almeno 3 punti distinti.`);
  if (!isSimplePolygon(out)) throw new ProfileError('autointersezione', `${label}: il contorno si interseca.`);
  if (Math.abs(signedArea(out)) < MIN_AREA) throw new ProfileError('area-nulla', `${label}: area nulla (punti allineati).`);
  return out;
}

/** Normalizza e controlla il profilo: contorno antiorario, fori orari, nessun contatto tra anelli. */
function normalize(profile: Polygon[]): Polygon[] {
  if (!Array.isArray(profile) || profile.length === 0) throw new ProfileError('profilo-vuoto', 'Profilo vuoto: manca il contorno.');
  const rings = profile.map((r, i) => cleanRing(r, i === 0 ? 'Contorno' : `Foro ${i}`));
  const outer = signedArea(rings[0]!) > 0 ? rings[0]! : [...rings[0]!].reverse();
  const holes = rings.slice(1).map((h) => (signedArea(h) < 0 ? h : [...h].reverse()));
  const all = [outer, ...holes];

  for (let i = 1; i < all.length; i++) {
    if (!pointInPolygon(all[i]![0]!, outer)) throw new ProfileError('foro-non-valido', `Foro ${i}: non sta dentro il contorno.`);
    for (let j = 0; j < i; j++) {
      if (j > 0 && pointInPolygon(all[i]![0]!, all[j]!)) throw new ProfileError('foro-non-valido', `Foro ${i}: sta dentro il foro ${j}.`);
      if (j > 0 && pointInPolygon(all[j]![0]!, all[i]!)) throw new ProfileError('foro-non-valido', `Foro ${j}: sta dentro il foro ${i}.`);
      const a = all[i]!;
      const b = all[j]!;
      for (let p = 0; p < a.length; p++) {
        for (let q = 0; q < b.length; q++) {
          if (segmentsTouch(a[p]!, a[(p + 1) % a.length]!, b[q]!, b[(q + 1) % b.length]!)) {
            throw new ProfileError('foro-non-valido', `Foro ${i}: tocca o interseca ${j === 0 ? 'il contorno' : `il foro ${j}`}.`);
          }
        }
      }
    }
  }
  return all;
}

/**
 * Vero se la direzione `d` entra nell'angolo interno del vertice `v` (poligono antiorario, `a` il
 * vertice precedente e `b` il successivo). Serve a scegliere, tra più occorrenze dello stesso punto
 * (create dai ponti precedenti), quella a cui un nuovo ponte può davvero collegarsi.
 */
function inWedge(a: Pt, v: Pt, b: Pt, d: Pt): boolean {
  const u: Pt = [b[0] - v[0], b[1] - v[1]]; // verso il successivo
  const w: Pt = [a[0] - v[0], a[1] - v[1]]; // verso il precedente
  const x = (p: Pt, q: Pt) => p[0] * q[1] - p[1] * q[0];
  if (x(u, w) > EPS) return x(u, d) >= -EPS && x(d, w) >= -EPS; // convesso: interno = da u a w in senso antiorario
  if (x(u, w) < -EPS) return !(x(w, d) > EPS && x(d, u) > EPS); // riflesso: tutto tranne il settore da w a u
  return x(u, d) >= -EPS; // allineati: mezzo piano a sinistra
}

/** Tra le occorrenze dello stesso punto di `poly[pos]`, la prima il cui angolo interno contiene la direzione verso `m`. */
function pickSlot(points: readonly Pt[], poly: readonly number[], pos: number, m: Pt): number {
  const n = poly.length;
  const target = points[poly[pos]!]!;
  const d: Pt = [m[0] - target[0], m[1] - target[1]];
  let fallback = pos;
  for (let i = 0; i < n; i++) {
    if (!same(points[poly[i]!]!, target)) continue;
    if (inWedge(points[poly[(i + n - 1) % n]!]!, target, points[poly[(i + 1) % n]!]!, d)) return i;
    fallback = pos;
  }
  return fallback;
}

/** Posizione (in `poly`) del vertice del contorno a cui collegare il punto `m` del foro. */
function bridgeVertex(points: readonly Pt[], poly: readonly number[], m: Pt): number {
  const n = poly.length;
  let bestX = Infinity;
  let pos = -1;
  let hit: Pt = m;
  for (let i = 0; i < n; i++) {
    const p = points[poly[i]!]!;
    const q = points[poly[(i + 1) % n]!]!;
    if (p[1] === q[1]) continue;
    if (!((p[1] <= m[1] && q[1] >= m[1]) || (p[1] >= m[1] && q[1] <= m[1]))) continue;
    const x = p[0] + ((m[1] - p[1]) * (q[0] - p[0])) / (q[1] - p[1]);
    if (x < m[0] - EPS || x >= bestX) continue;
    bestX = x;
    hit = [x, m[1]];
    if (Math.abs(p[1] - m[1]) <= EPS) pos = i;
    else if (Math.abs(q[1] - m[1]) <= EPS) pos = (i + 1) % n;
    else pos = p[0] > q[0] ? i : (i + 1) % n;
  }
  if (pos < 0) throw new ProfileError('triangolazione-fallita', 'Impossibile collegare un foro al contorno.');
  const target = points[poly[pos]!]!;
  if (same(target, hit)) return pickSlot(points, poly, pos, m); // la semiretta colpisce un vertice: è già visibile

  // Vertici riflessi dentro il triangolo (m, hit, target): uno di essi può nascondere `target`.
  const tri: [Pt, Pt, Pt] = cross(m, hit, target) > 0 ? [m, hit, target] : [m, target, hit];
  let best = -1;
  let bestTan = Infinity;
  let bestDist = Infinity;
  for (let i = 0; i < n; i++) {
    if (i === pos) continue;
    const r = points[poly[i]!]!;
    const prev = points[poly[(i + n - 1) % n]!]!;
    const next = points[poly[(i + 1) % n]!]!;
    if (cross(prev, r, next) > EPS) continue; // convesso: non può nascondere
    if (!inTriangle(tri[0], tri[1], tri[2], r)) continue;
    const dx = r[0] - m[0];
    if (dx <= EPS) continue;
    const tan = Math.abs(r[1] - m[1]) / dx;
    const dist = Math.hypot(dx, r[1] - m[1]);
    if (tan < bestTan - EPS || (Math.abs(tan - bestTan) <= EPS && dist < bestDist)) {
      best = i;
      bestTan = tan;
      bestDist = dist;
    }
  }
  return pickSlot(points, poly, best >= 0 ? best : pos, m);
}

/** Unisce i fori al contorno con ponti; restituisce la sequenza di indici (con ripetizioni). */
function mergeHoles(points: readonly Pt[], outer: number[], holes: number[][]): number[] {
  let poly = outer.slice();
  const order = holes
    .map((indices, k) => {
      let top = 0;
      for (let i = 1; i < indices.length; i++) if (points[indices[i]!]![0] > points[indices[top]!]![0]) top = i;
      return { indices, k, top, maxX: points[indices[top]!]![0] };
    })
    .sort((a, b) => b.maxX - a.maxX || a.k - b.k);
  for (const h of order) {
    const m = points[h.indices[h.top]!]!;
    const pos = bridgeVertex(points, poly, m);
    const cycle = [...h.indices.slice(h.top), ...h.indices.slice(0, h.top), h.indices[h.top]!];
    poly = [...poly.slice(0, pos + 1), ...cycle, poly[pos]!, ...poly.slice(pos + 1)];
  }
  return poly;
}

/** Taglio delle orecchie su un poligono antiorario (indici nei punti, anche ripetuti). */
function earClip(points: readonly Pt[], poly: readonly number[]): number[] {
  const n = poly.length;
  const prev = Array.from({ length: n }, (_, i) => (i + n - 1) % n);
  const next = Array.from({ length: n }, (_, i) => (i + 1) % n);
  const P = (slot: number): Pt => points[poly[slot]!]!;
  const out: number[] = [];
  let remaining = n;
  let ear = 0;
  let sinceClip = 0;
  let relaxed = false;

  const isEar = (b: number): boolean => {
    const a = prev[b]!;
    const c = next[b]!;
    const cr = cross(P(a), P(b), P(c));
    if (relaxed ? cr < -EPS : cr <= MIN_EAR_CROSS) return false;
    for (let j = next[c]!; j !== a; j = next[j]!) {
      const p = P(j);
      if (same(p, P(a)) || same(p, P(b)) || same(p, P(c))) continue;
      if (inTriangle(P(a), P(b), P(c), p)) return false;
    }
    return true;
  };

  let guard = 0;
  const maxIterations = 8 * n * n + 64;
  while (remaining > 3) {
    if (++guard > maxIterations) throw new ProfileError('triangolazione-fallita', 'Triangolazione non riuscita: profilo troppo irregolare.');
    if (isEar(ear)) {
      const a = prev[ear]!;
      const c = next[ear]!;
      out.push(poly[a]!, poly[ear]!, poly[c]!);
      next[a] = c;
      prev[c] = a;
      remaining--;
      ear = c;
      sinceClip = 0;
    } else {
      ear = next[ear]!;
      if (++sinceClip > remaining) {
        if (relaxed) throw new ProfileError('triangolazione-fallita', 'Triangolazione non riuscita: nessuna orecchia valida.');
        relaxed = true; // ultima risorsa: ammette orecchie senza area (punti collineari)
        sinceClip = 0;
      }
    }
  }
  const a = prev[ear]!;
  const c = next[ear]!;
  out.push(poly[a]!, poly[ear]!, poly[c]!);
  return out;
}

/** Triangola un profilo (contorno + fori). Lancia `ProfileError` se il profilo non è valido. */
export function triangulate(profile: Polygon[]): Triangulation {
  const rings = normalize(profile);
  const points: [number, number][] = [];
  const indexRings: number[][] = [];
  for (const ring of rings) {
    const idx: number[] = [];
    for (const p of ring) {
      idx.push(points.length);
      points.push([p[0], p[1]]);
    }
    indexRings.push(idx);
  }
  const poly = mergeHoles(points, indexRings[0]!, indexRings.slice(1));
  const tri = earClip(points, poly);

  // Controllo interno: l'area dei triangoli deve coincidere con quella del profilo.
  let area = 0;
  for (let t = 0; t < tri.length; t += 3) area += cross(points[tri[t]!]!, points[tri[t + 1]!]!, points[tri[t + 2]!]!) / 2;
  const expected = Math.abs(signedArea(rings[0]!)) - rings.slice(1).reduce((s, h) => s + Math.abs(signedArea(h)), 0);
  if (Math.abs(area - expected) > 1e-6 * Math.max(1, expected)) {
    throw new ProfileError('triangolazione-fallita', 'Triangolazione non riuscita: le aree non coincidono.');
  }
  return { rings, points, tri };
}
