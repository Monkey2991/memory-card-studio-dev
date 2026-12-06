/**
 * Operazioni 2D su insiemi di contorni, senza dipendenze: risolve la regola di riempimento
 * (nonzero / evenodd), unisce contorni sovrapposti, sottrae e interseca.
 *
 * Metodo (arrangiamento planare):
 *  1. i vertici sono agganciati a una griglia di 1e-6 mm;
 *  2. tutti i segmenti vengono spezzati nei punti di incrocio e di sovrapposizione (noding);
 *  3. per ogni spigolo si valuta, con il numero di avvolgimento, se un punto appena a sinistra e uno
 *     appena a destra sono "dentro" secondo un predicato scelto da chi chiama;
 *  4. si tengono gli spigoli con dentro da un solo lato, orientati con l'interno a sinistra;
 *  5. gli spigoli si concatenano in anelli (a un vertice si prende la prima uscita ruotando in senso
 *     orario dalla direzione di arrivo invertita, così i punti di contatto separano gli anelli);
 *  6. anelli antiorari = contorni esterni, orari = fori, assegnati al contorno più piccolo che li contiene.
 *
 * Limiti: scala dei dettagli ≥ ~1e-4 mm (distanza di campionamento dei lati); i fori che toccano il
 * contorno esterno in un punto sono restituiti così come sono (la triangolazione li rifiuta con un errore).
 */
import type { FillRule } from '../domain/types.ts';
import type { Polygon } from './flatten.ts';
import { pointInPolygon, signedArea } from './shapes.ts';

export interface RingSet {
  rings: readonly Polygon[];
  /** Default: 'nonzero'. */
  rule?: FillRule;
}

/** Regione: un contorno esterno antiorario e i suoi fori (orari). */
export interface Region {
  outer: Polygon;
  holes: Polygon[];
}

export class PolygonOpsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolygonOpsError';
  }
}

/**
 * Tolleranze, per livello di precisione. Il livello 0 (1 µm) è quello normale; se la risoluzione dei contorni
 * fallisce (tipico dei contorni dei font, arrotondati e quasi sovrapposti) si riprova con livelli più
 * grossolani: 3 µm, 10 µm, 33 µm e 100 µm (ultimo tentativo): sempre sotto la risoluzione di stampa (≈ 100–400 µm).
 */
const LEVELS = [
  { grid: 1e6, collinear: 3e-6, snap: 1e-4 },
  { grid: 3e5, collinear: 1e-5, snap: 3e-4 },
  { grid: 1e5, collinear: 3e-5, snap: 1e-3 },
  { grid: 3e4, collinear: 1e-4, snap: 3e-3 },
  { grid: 1e4, collinear: 3e-4, snap: 1e-2 },
] as const;
let GRID: number = LEVELS[0].grid;
let COLLINEAR_TOL: number = LEVELS[0].collinear;
let SNAP_TOL: number = LEVELS[0].snap;
const snap = (v: number): number => Math.round(v * GRID) / GRID;
/** Distanza dello scostamento usato per capire da che lato sta l'interno (mm). */
const PROBE = 1e-4;
const EPS = 1e-12;
/** Distanza (mm) entro cui due lati si considerano sulla stessa retta: poco più dell'errore dell'aggancio alla griglia. */


type Pt = [number, number];
const key = (p: Pt): string => `${p[0]},${p[1]}`;

interface Seg {
  a: Pt;
  b: Pt;
  /** Parametri t ∈ (0,1) dei punti di divisione, con il punto. */
  cuts: { t: number; p: Pt }[];
}

/** Numero di avvolgimento di `p` rispetto agli anelli (conteggio degli attraversamenti verso +x). */
function winding(p: Pt, rings: readonly Polygon[]): number {
  let w = 0;
  for (const ring of rings) {
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % n]!;
      if (a[1] <= p[1]) {
        if (b[1] > p[1] && (b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1]) > 0) w++;
      } else if (b[1] <= p[1] && (b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1]) < 0) w--;
    }
  }
  return w;
}

const insideRule = (w: number, rule: FillRule): boolean => (rule === 'evenodd' ? (w & 1) !== 0 : w !== 0);

/** Indice dei vertici: punti entro `COLLINEAR_TOL` l'uno dall'altro diventano lo stesso vertice. */
function makeVertexIndex(): (p: Pt) => Pt {
  const cell = COLLINEAR_TOL * 2;
  const cells = new Map<string, Pt[]>();
  const cellOf = (v: number) => Math.floor(v / cell);
  return (p: Pt): Pt => {
    const cx = cellOf(p[0]), cy = cellOf(p[1]);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const q of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (Math.abs(q[0] - p[0]) <= COLLINEAR_TOL && Math.abs(q[1] - p[1]) <= COLLINEAR_TOL) return q;
        }
      }
    }
    const k = `${cx},${cy}`;
    const list = cells.get(k) ?? [];
    list.push(p);
    cells.set(k, list);
    return p;
  };
}

function cleanRing(ring: Polygon, canon: (p: Pt) => Pt): Polygon {
  const out: Polygon = [];
  for (const [x, y] of ring) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new PolygonOpsError('Coordinate non finite in un contorno.');
    const p = canon([snap(x), snap(y)]);
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  while (out.length > 1 && out[0]![0] === out[out.length - 1]![0] && out[0]![1] === out[out.length - 1]![1]) out.pop();
  return out;
}

/**
 * Calcola le regioni in cui `inside(flags)` è vero, dove `flags[i]` dice se il punto sta dentro
 * l'insieme `sets[i]` (secondo la sua regola di riempimento).
 */
/**
 * Spostamenti (mm) provati, nell'ordine, quando nessun livello di tolleranza riesce a chiudere i contorni.
 * Con i font succede che due contorni quasi sovrapposti cadano male rispetto alla griglia di aggancio: un
 * piccolo spostamento rigido dell'intero insieme cambia l'aggancio senza cambiare la forma (i risultati
 * vengono riportati alla posizione originale). L'errore massimo introdotto è sotto 1 µm.
 */
const SHIFTS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.000_317, 0.000_211],
  [-0.000_149, 0.000_463],
  [0.000_523, -0.000_377],
  [0.001_117, 0.000_731],
];

const shiftSets = (sets: readonly RingSet[], dx: number, dy: number): RingSet[] =>
  sets.map((s) => ({ ...s, rings: s.rings.map((r) => r.map(([x, y]): [number, number] => [x + dx, y + dy])) }));
const shiftBack = (regions: Region[], dx: number, dy: number): Region[] => {
  const back = (r: Polygon): Polygon => r.map(([x, y]): [number, number] => [x - dx, y - dy]);
  return regions.map((r) => ({ outer: back(r.outer), holes: r.holes.map(back) }));
};

export function resolveRegions(sets: readonly RingSet[], inside: (flags: boolean[]) => boolean): Region[] {
  let lastError: unknown;
  for (const [dx, dy] of SHIFTS) {
    const input = dx === 0 && dy === 0 ? sets : shiftSets(sets, dx, dy);
    for (const level of LEVELS) {
      GRID = level.grid;
      COLLINEAR_TOL = level.collinear;
      SNAP_TOL = level.snap;
      try {
        const r = resolveRegionsAt(input, inside);
        return dx === 0 && dy === 0 ? r : shiftBack(r, dx, dy);
      } catch (e) {
        if (!(e instanceof PolygonOpsError)) throw e;
        lastError ??= e;
      } finally {
        GRID = LEVELS[0].grid;
        COLLINEAR_TOL = LEVELS[0].collinear;
        SNAP_TOL = LEVELS[0].snap;
      }
    }
  }
  throw lastError;
}

function resolveRegionsAt(sets: readonly RingSet[], inside: (flags: boolean[]) => boolean): Region[] {
  const canon = makeVertexIndex();
  const cleaned = sets.map((s) => s.rings.map((r) => cleanRing(r, canon)).filter((r) => r.length >= 3));
  const rules = sets.map((s) => s.rule ?? 'nonzero');

  // 1-2. segmenti e noding
  const segs: Seg[] = [];
  for (const rings of cleaned) {
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) segs.push({ a: ring[i]!, b: ring[(i + 1) % ring.length]!, cuts: [] });
    }
  }
  const order = segs.map((_, i) => i).sort((i, j) => Math.min(segs[i]!.a[0], segs[i]!.b[0]) - Math.min(segs[j]!.a[0], segs[j]!.b[0]));
  const maxX = (s: Seg) => Math.max(s.a[0], s.b[0]);
  const addCut = (s: Seg, t: number, raw: Pt) => {
    const p = canon(raw);
    if (t <= EPS || t >= 1 - EPS) return;
    if (key(p) === key(s.a) || key(p) === key(s.b)) return;
    s.cuts.push({ t, p });
  };
  for (let oi = 0; oi < order.length; oi++) {
    const s = segs[order[oi]!]!;
    const sMaxX = maxX(s);
    for (let oj = oi + 1; oj < order.length; oj++) {
      const u = segs[order[oj]!]!;
      if (Math.min(u.a[0], u.b[0]) > sMaxX + 1e-9) break;
      if (Math.max(s.a[1], s.b[1]) < Math.min(u.a[1], u.b[1]) - 1e-9 || Math.min(s.a[1], s.b[1]) > Math.max(u.a[1], u.b[1]) + 1e-9) continue;
      const rx = s.b[0] - s.a[0], ry = s.b[1] - s.a[1];
      const sx = u.b[0] - u.a[0], sy = u.b[1] - u.a[1];
      const den = rx * sy - ry * sx;
      const qpx = u.a[0] - s.a[0], qpy = u.a[1] - s.a[1];
      const lenR = Math.hypot(rx, ry), lenS = Math.hypot(sx, sy);
      if (lenR === 0 || lenS === 0) continue;
      // Due lati quasi sovrapposti (stessa retta entro la precisione dell'aggancio alla griglia) non si
      // trattano come un incrocio con un angolo minuscolo: si spezzano negli estremi dell'altro.
      const distToLine = (p: Pt, o: Pt, dx: number, dy: number, len: number) => Math.abs((p[0] - o[0]) * dy - (p[1] - o[1]) * dx) / len;
      const uOnS = distToLine(u.a, s.a, rx, ry, lenR) <= COLLINEAR_TOL && distToLine(u.b, s.a, rx, ry, lenR) <= COLLINEAR_TOL;
      const sOnU = distToLine(s.a, u.a, sx, sy, lenS) <= COLLINEAR_TOL && distToLine(s.b, u.a, sx, sy, lenS) <= COLLINEAR_TOL;
      if (uOnS || sOnU) {
        if (uOnS) for (const p of [u.a, u.b]) addCut(s, ((p[0] - s.a[0]) * rx + (p[1] - s.a[1]) * ry) / (lenR * lenR), p);
        if (sOnU) for (const p of [s.a, s.b]) addCut(u, ((p[0] - u.a[0]) * sx + (p[1] - u.a[1]) * sy) / (lenS * lenS), p);
      } else if (Math.abs(den) > 1e-12 * lenR * lenS) {
        const t = (qpx * sy - qpy * sx) / den;
        const v = (qpx * ry - qpy * rx) / den;
        const tol = 1e-9;
        if (t >= -tol && t <= 1 + tol && v >= -tol && v <= 1 + tol) {
          const p = canon([snap(s.a[0] + t * rx), snap(s.a[1] + t * ry)]);
          addCut(s, t, p);
          addCut(u, v, p);
        }
      }
    }
  }

  // 2b. Vertici quasi sopra un lato: un vertice a meno di SNAP_TOL da un lato (senza esserne un estremo) divide
  // quel lato. Senza questo passaggio i contorni dei font, arrotondati al micron, lasciano strisce
  // spesse pochi nanometri tra un lato e un vertice vicino e la classificazione interno/esterno si contraddice.
  {
    const verts = new Map<string, Pt>();
    for (const s of segs) {
      verts.set(key(s.a), s.a);
      for (const c of s.cuts) verts.set(key(c.p), c.p);
    }
    const sorted = [...verts.values()].sort((p, q) => p[0] - q[0]);
    for (const s of segs) {
      const rx = s.b[0] - s.a[0], ry = s.b[1] - s.a[1];
      const len2 = rx * rx + ry * ry;
      if (len2 === 0) continue;
      const lo = Math.min(s.a[0], s.b[0]) - SNAP_TOL, hi = Math.max(s.a[0], s.b[0]) + SNAP_TOL;
      const yLo = Math.min(s.a[1], s.b[1]) - SNAP_TOL, yHi = Math.max(s.a[1], s.b[1]) + SNAP_TOL;
      let a = 0, b = sorted.length;
      while (a < b) {
        const m = (a + b) >> 1;
        if (sorted[m]![0] < lo) a = m + 1;
        else b = m;
      }
      for (let i = a; i < sorted.length && sorted[i]![0] <= hi; i++) {
        const p = sorted[i]!;
        if (p[1] < yLo || p[1] > yHi) continue;
        if (key(p) === key(s.a) || key(p) === key(s.b)) continue;
        const t = ((p[0] - s.a[0]) * rx + (p[1] - s.a[1]) * ry) / len2;
        if (t <= 0 || t >= 1) continue;
        const dist = Math.abs((p[0] - s.a[0]) * ry - (p[1] - s.a[1]) * rx) / Math.sqrt(len2);
        if (dist <= SNAP_TOL && !s.cuts.some((c) => key(c.p) === key(p))) s.cuts.push({ t, p });
      }
    }
  }

  // 3. spigoli noded, unici
  const edges = new Map<string, [Pt, Pt]>();
  for (const s of segs) {
    const pts: Pt[] = [s.a, ...s.cuts.sort((x, y) => x.t - y.t).map((c) => c.p), s.b];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]!, b = pts[i + 1]!;
      if (key(a) === key(b)) continue;
      const k = key(a) < key(b) ? `${key(a)}|${key(b)}` : `${key(b)}|${key(a)}`;
      if (!edges.has(k)) edges.set(k, [a, b]);
    }
  }

  // 3b. Lati più corti della tolleranza: i loro estremi diventano un solo vertice. Un lato così corto non si
  // può classificare (interno/esterno) in modo affidabile e lascerebbe un anello aperto; accade quando due contorni
  // di un font si sfiorano (es. "au" in Nunito).
  {
    const rep = new Map<string, Pt>();
    const find = (p: Pt): Pt => {
      let cur = p;
      for (let r = rep.get(key(cur)); r; r = rep.get(key(cur))) cur = r;
      return cur;
    };
    let merged = false;
    for (const [a, b] of edges.values()) {
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= SNAP_TOL * 1.5) continue;
      const ra = find(a), rb = find(b);
      if (key(ra) !== key(rb)) {
        rep.set(key(rb), ra);
        merged = true;
      }
    }
    if (merged) {
      const old = [...edges.values()];
      edges.clear();
      for (const [a0, b0] of old) {
        const a = find(a0), b = find(b0);
        if (key(a) === key(b)) continue;
        const k = key(a) < key(b) ? `${key(a)}|${key(b)}` : `${key(b)}|${key(a)}`;
        if (!edges.has(k)) edges.set(k, [a, b]);
      }
    }
  }

  // 4. classificazione
  const flagsAt = (p: Pt): boolean[] => cleaned.map((rings, i) => insideRule(winding(p, rings), rules[i]!));
  const kept: [Pt, Pt][] = [];
  for (const [a, b] of edges.values()) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    // Per i lati molto corti lo scostamento si riduce in proporzione: oltre la loro lunghezza la prova
    // potrebbe superare un lato vicino e classificare male il lato (scoperto con i contorni dei font).
    const d = Math.min(PROBE, len / 8);
    const nx = -dy / len, ny = dx / len;
    const left = inside(flagsAt([mx + nx * d, my + ny * d]));
    const right = inside(flagsAt([mx - nx * d, my - ny * d]));
    if (left && !right) kept.push([a, b]);
    else if (right && !left) kept.push([b, a]);
  }

  // 5. anelli
  const out = new Map<string, { to: Pt; used: boolean }[]>();
  for (const [a, b] of kept) {
    const list = out.get(key(a)) ?? [];
    list.push({ to: b, used: false });
    out.set(key(a), list);
  }
  const loops: Polygon[] = [];
  for (const [startKey, startList] of out) {
    for (const first of startList) {
      if (first.used) continue;
      const [sx, sy] = startKey.split(',').map(Number) as [number, number];
      const start: Pt = [sx, sy];
      const loop: Polygon = [start];
      let cur = first;
      let from = start;
      for (let guard = 0; ; guard++) {
        if (guard > kept.length + 2) throw new PolygonOpsError('Impossibile chiudere un contorno (geometria degenere).');
        cur.used = true;
        const to = cur.to;
        if (key(to) === startKey) break;
        loop.push(to);
        const candidates = (out.get(key(to)) ?? []).filter((c) => !c.used);
        if (candidates.length === 0) throw new PolygonOpsError('Contorno aperto dopo la risoluzione (geometria degenere).');
        const rev = Math.atan2(from[1] - to[1], from[0] - to[0]);
        let best = candidates[0]!;
        let bestAngle = Infinity;
        for (const c of candidates) {
          const dir = Math.atan2(c.to[1] - to[1], c.to[0] - to[0]);
          let cw = (rev - dir) % (2 * Math.PI);
          if (cw <= 1e-12) cw += 2 * Math.PI;
          if (cw < bestAngle) {
            bestAngle = cw;
            best = c;
          }
        }
        from = to;
        cur = best;
      }
      loops.push(...splitAtRepeats(loop));
    }
  }

  separateTouching(loops);

  // 6. contorni e fori
  const outers: { ring: Polygon; area: number; holes: Polygon[] }[] = [];
  const holes: Polygon[] = [];
  for (const loop of loops) {
    const area = signedArea(loop);
    if (Math.abs(area) < 1e-9) continue;
    if (area > 0) outers.push({ ring: loop, area, holes: [] });
    else holes.push(loop);
  }
  const contains = (ring: Polygon, p: Pt): number => {
    // 1 dentro, -1 fuori, 0 sul bordo
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      if (key(a) === key(p)) return 0;
      const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      if (Math.abs(cross) < 1e-12 && p[0] >= Math.min(a[0], b[0]) - 1e-12 && p[0] <= Math.max(a[0], b[0]) + 1e-12 && p[1] >= Math.min(a[1], b[1]) - 1e-12 && p[1] <= Math.max(a[1], b[1]) + 1e-12) return 0;
    }
    return winding(p, [ring]) !== 0 ? 1 : -1;
  };
  for (const hole of holes) {
    let target: (typeof outers)[number] | undefined;
    for (const o of outers) {
      let ins = 0, outs = 0;
      for (const p of hole) {
        const c = contains(o.ring, p);
        if (c > 0) ins++;
        else if (c < 0) outs++;
      }
      if (ins > 0 && ins >= outs && (!target || o.area < target.area)) target = o;
    }
    if (!target) throw new PolygonOpsError('Un foro non appartiene a nessun contorno esterno (geometria degenere).');
    target.holes.push(hole);
  }
  return outers.map((o) => ({ outer: o.ring, holes: o.holes }));
}

/** Divide un anello che passa due volte dallo stesso vertice in anelli semplici. */
function splitAtRepeats(loop: Polygon): Polygon[] {
  const result: Polygon[] = [];
  const path: Polygon = [];
  const at = new Map<string, number>();
  for (const p of loop) {
    const k = key(p);
    const first = at.get(k);
    if (first !== undefined) {
      const sub = path.splice(first + 1); // tutto dopo la prima visita del vertice
      for (const q of sub) at.delete(key(q));
      if (sub.length >= 2) result.push([path[first]!, ...sub]);
    } else {
      at.set(k, path.length);
      path.push(p);
    }
  }
  if (path.length >= 3) result.push(path);
  return result;
}

/** Spostamento (mm) con cui si separano due anelli che si toccano in un vertice. */
const NUDGE = 2e-3;

/**
 * Due anelli che condividono un vertice (un foro che tocca il bordo, due isole che si toccano)
 * darebbero uno spigolo condiviso da quattro facce una volta estrusi: una geometria non manifold.
 * Il vertice viene spostato di 2 µm verso l'interno del proprio anello: nei fori se ce ne sono, altrimenti
 * in tutte le isole tranne la prima. Il vincolo "senza contatti" è poi verificato dalla triangolazione.
 */
function separateTouching(loops: Polygon[]): void {
  const owners = new Map<string, number[]>();
  loops.forEach((loop, li) => loop.forEach((p) => {
    const list = owners.get(key(p)) ?? [];
    if (!list.includes(li)) list.push(li);
    owners.set(key(p), list);
  }));
  for (const [k, list] of owners) {
    if (list.length < 2) continue;
    // Se tra gli anelli c'è un foro si sposta solo il foro (si restringe, lasciando un ponte di materiale);
    // se sono tutte isole si spostano tutte tranne la prima (si apre un varco).
    const holesHere = list.filter((li) => signedArea(loops[li]!) < 0);
    const toMove = holesHere.length > 0 ? holesHere : list.slice(1);
    for (const li of toMove) {
      const loop = loops[li]!;
      const i = loop.findIndex((p) => key(p) === k);
      const v = loop[i]!;
      const prev = loop[(i + loop.length - 1) % loop.length]!;
      const next = loop[(i + 1) % loop.length]!;
      const u1: Pt = [prev[0] - v[0], prev[1] - v[1]];
      const u2: Pt = [next[0] - v[0], next[1] - v[1]];
      const l1 = Math.hypot(...u1), l2 = Math.hypot(...u2);
      let dx = u1[0] / l1 + u2[0] / l2;
      let dy = u1[1] / l1 + u2[1] / l2;
      if (Math.hypot(dx, dy) < 1e-9) {
        dx = -u1[1];
        dy = u1[0]; // lati allineati: perpendicolare
      }
      const len = Math.hypot(dx, dy);
      dx /= len;
      dy /= len;
      // l'interno dell'anello sta dalla parte in cui il punto risulta dentro
      const probe: Pt = [v[0] + dx * NUDGE * 0.5, v[1] + dy * NUDGE * 0.5];
      if (winding(probe, [loop]) === 0) {
        dx = -dx;
        dy = -dy;
      }
      loop[i] = [v[0] + dx * NUDGE, v[1] + dy * NUDGE];
    }
  }
}

/** Area totale delle regioni (contorni meno fori), in mm². */
export const regionsArea = (regions: readonly Region[]): number =>
  regions.reduce((s, r) => s + signedArea(r.outer) + r.holes.reduce((h, ring) => h + signedArea(ring), 0), 0);

/** Profilo per `extrudeProfile`/`triangulate`: contorno esterno seguito dai fori. */
export const regionProfile = (r: Region): Polygon[] => [r.outer, ...r.holes];

/** Risolve la regola di riempimento di un solo insieme di contorni (anche con autointersezioni). */
export const resolveFill = (rings: readonly Polygon[], rule: FillRule = 'nonzero'): Region[] =>
  resolveRegions([{ rings, rule }], (f) => f[0]!);

/**
 * Come `resolveFill`, ma se l'insieme intero non si risolve (tipico di testi con lettere che si sfiorano a
 * pochi micron) lo risolve per "unità" (un contorno con i suoi fori, cioè una lettera o una sua parte) e le
 * unisce una alla volta. Se due unità non si riescono a unire restano regioni separate che si
 * sovrappongono di pochissimo: `overlaps` conta questi casi, e chi chiama deve segnalarli.
 * Vale solo per la regola 'nonzero'; negli altri casi l'errore originale viene rilanciato.
 */
export function resolveFillReport(rings: readonly Polygon[], rule: FillRule = 'nonzero'): { regions: Region[]; overlaps: number } {
  try {
    return { regions: resolveFill(rings, rule), overlaps: 0 };
  } catch (e) {
    if (!(e instanceof PolygonOpsError) || rule !== 'nonzero') throw e;
    const units = unitsOf(rings);
    if (units.length < 2) throw e;
    const resolved: Region[][] = [];
    for (const u of units) {
      const r = resolveFill(u, 'nonzero'); // una singola unità deve risolversi: altrimenti l'errore è reale
      if (r.length > 0) resolved.push(r);
    }
    let acc: Region[] = resolved[0] ?? [];
    let overlaps = 0;
    for (const next of resolved.slice(1)) {
      try {
        acc = resolveRegions([{ rings: acc.flatMap(regionProfile) }, { rings: next.flatMap(regionProfile) }], (f) => f[0]! || f[1]!);
      } catch (e2) {
        if (!(e2 instanceof PolygonOpsError)) throw e2;
        acc = [...acc, ...next];
        overlaps++;
      }
    }
    return { regions: acc, overlaps };
  }
}

/** Raggruppa i contorni in unità: ogni contorno "pieno" con i fori che contiene (orientamento opposto). */
function unitsOf(rings: readonly Polygon[]): Polygon[][] {
  const sign = (r: Polygon) => Math.sign(signedArea(r));
  const nonEmpty = rings.filter((r) => r.length >= 3 && sign(r) !== 0);
  if (nonEmpty.length === 0) return [];
  const total = nonEmpty.reduce((t, r) => t + signedArea(r), 0);
  const outerSign = Math.sign(total) || 1;
  const outers = nonEmpty.filter((r) => sign(r) === outerSign);
  const units = outers.map((o) => [o]);
  const areaOf = (r: Polygon) => Math.abs(signedArea(r));
  for (const h of nonEmpty.filter((r) => sign(r) !== outerSign)) {
    let best = -1;
    outers.forEach((o, i) => {
      if (pointInPolygon(h[0]!, o) && (best < 0 || areaOf(o) < areaOf(outers[best]!))) best = i;
    });
    if (best >= 0) units[best]!.push(h);
    else units.push([h]);
  }
  return units;
}

/** Area dell'intersezione di due insiemi di contorni. */
export const intersectionArea = (a: RingSet, b: RingSet): number =>
  regionsArea(resolveRegions([a, b], (f) => f[0]! && f[1]!));
