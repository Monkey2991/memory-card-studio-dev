/**
 * Forme della tessera (contorni vettoriali chiusi).
 *
 * Coordinate della scheda: mm, origine in alto a sinistra, asse Y verso il basso.
 * Ogni forma è contenuta nel riquadro [0, width] × [0, height] e centrata in esso.
 * Il contorno è un poligono fitto (curve campionate): lo stesso poligono serve a editor (SVG),
 * anteprima, bordo, cornice, STL e 3MF, così non ci sono differenze tra anteprima ed esportazione.
 *
 * Il campo `card.shape` è facoltativo: se manca (progetti precedenti) o ha un valore sconosciuto
 * la scheda resta un rettangolo con angoli arrotondati, generato dal codice originale.
 */
import type { CardShape, CardSettings } from '../domain/types.ts';

export type Point = [number, number];

/** Forme disponibili oltre al rettangolo arrotondato. */
export const SHAPE_IDS: readonly CardShape[] = [
  'rettangolo',
  'cerchio',
  'ovale',
  'arco',
  'cuore',
  'stella',
  'ondulata',
  'esagono',
  'ottagono',
];

export const SHAPE_LABELS: Record<CardShape, string> = {
  rettangolo: 'Rettangolo arrotondato',
  cerchio: 'Cerchio',
  ovale: 'Ovale',
  arco: 'Arco',
  cuore: 'Cuore',
  stella: 'Stella',
  ondulata: 'Bordo ondulato',
  esagono: 'Esagono',
  ottagono: 'Ottagono',
};

/** Passo massimo tra due punti campionati su una curva, in mm. */
const STEP_MM = 0.4;

/** Vero se la forma è quella originale (rettangolo arrotondato): `undefined` e valori ignoti compresi. */
export const isDefaultShape = (shape: string | undefined): boolean =>
  shape === undefined || shape === 'rettangolo' || !(SHAPE_IDS as readonly string[]).includes(shape);

/** Area con segno (formula di Gauss): positiva se i punti vanno in senso orario con Y verso il basso. */
export function signedArea(points: Point[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i]!;
    const [x2, y2] = points[(i + 1) % points.length]!;
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

/** Perimetro di un poligono chiuso. */
export function perimeter(points: Point[]): number {
  let p = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i]!;
    const [x2, y2] = points[(i + 1) % points.length]!;
    p += Math.hypot(x2 - x1, y2 - y1);
  }
  return p;
}

/** Riquadro di ingombro [xmin, ymin, xmax, ymax]. */
export function boundsOf(points: Point[]): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

/** Porta il poligono a verso orario (area con segno positiva). */
const clockwise = (points: Point[]): Point[] => (signedArea(points) < 0 ? [...points].reverse() : points);

/** Scala e sposta i punti perché riempiano esattamente il riquadro [0,w]×[0,h]. */
function fitToBox(points: Point[], w: number, h: number): Point[] {
  const [x0, y0, x1, y1] = boundsOf(points);
  const sx = w / (x1 - x0);
  const sy = h / (y1 - y0);
  return points.map(([x, y]) => [(x - x0) * sx, (y - y0) * sy]);
}

/** Numero di passi per coprire una lunghezza con il passo massimo. */
const stepsFor = (length: number, min = 4): number => Math.max(min, Math.ceil(length / STEP_MM));

/** Punti di un arco di ellisse da `a0` a `a1` (radianti, Y verso il basso), estremi inclusi. */
function arcPoints(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number): Point[] {
  const length = Math.abs(a1 - a0) * Math.max(rx, ry);
  let n = stepsFor(length);
  if (n % 2 === 1) n++; // numero pari: il punto di mezzo (es. la sommità della cupola) è campionato
  const out: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}

/** Rettangolo con angoli arrotondati come poligono (verso orario). */
export function roundedRectPoints(x: number, y: number, w: number, h: number, radius: number): Point[] {
  const r = Math.max(0, Math.min(radius, w / 2 - 0.01, h / 2 - 0.01));
  if (r <= 0.01) return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const pts: Point[] = [];
  const pi = Math.PI;
  pts.push(...arcPoints(x + w - r, y + r, r, r, -pi / 2, 0));
  pts.push(...arcPoints(x + w - r, y + h - r, r, r, 0, pi / 2));
  pts.push(...arcPoints(x + r, y + h - r, r, r, pi / 2, pi));
  pts.push(...arcPoints(x + r, y + r, r, r, pi, (3 * pi) / 2));
  return pts;
}

/** Poligono regolare (o stirato nell'ellisse) con `n` lati, primo vertice in alto. */
function regularPolygon(n: number, w: number, h: number, startDeg: number): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((startDeg + (360 * i) / n) * Math.PI) / 180;
    pts.push([Math.cos(a), Math.sin(a)]);
  }
  return fitToBox(pts, w, h);
}

function circleOrEllipse(w: number, h: number, round: boolean): Point[] {
  const rx = round ? Math.min(w, h) / 2 : w / 2;
  const ry = round ? Math.min(w, h) / 2 : h / 2;
  // Multiplo di 4: i quattro punti estremi cadono esattamente sul riquadro.
  const n = Math.ceil(stepsFor(2 * Math.PI * Math.max(rx, ry), 24) / 4) * 4;
  const pts: Point[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    pts.push([w / 2 + rx * Math.cos(a), h / 2 + ry * Math.sin(a)]);
  }
  return pts;
}

/** Arco: semicerchio in alto (raggio = metà larghezza), angoli in basso arrotondati. */
function arch(w: number, h: number, cornerRadius: number): Point[] {
  const top = Math.min(w / 2, h);
  const rb = Math.max(0, Math.min(cornerRadius, w / 2 - 0.01, h - top - 0.01));
  const pts: Point[] = [];
  const pi = Math.PI;
  // Cupola: da sinistra a destra passando per l'alto.
  pts.push(...arcPoints(w / 2, top, w / 2, top, pi, 2 * pi));
  if (rb > 0.01) {
    pts.push(...arcPoints(w - rb, h - rb, rb, rb, 0, pi / 2));
    pts.push(...arcPoints(rb, h - rb, rb, rb, pi / 2, pi));
  } else {
    pts.push([w, h], [0, h]);
  }
  return dedupe(pts);
}

/** Cuore: curva parametrica classica, adattata al riquadro (verso orario, punta in basso). */
function heart(w: number, h: number): Point[] {
  const n = stepsFor(2 * (w + h), 96);
  const pts: Point[] = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    const x = 16 * Math.sin(t) ** 3;
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    pts.push([x, y]);
  }
  return fitToBox(pts, w, h);
}

/** Stella a `tips` punte (almeno 3), rapporto tra raggio interno ed esterno 0,5. */
function star(w: number, h: number, tips = 5): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < tips * 2; i++) {
    const r = i % 2 === 0 ? 1 : 0.5;
    const a = -Math.PI / 2 + (Math.PI * i) / tips;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return fitToBox(pts, w, h);
}

/**
 * Bordo ondulato: rettangolo arrotondato il cui perimetro oscilla in modo sinusoidale
 * con un numero intero di onde (la curva si chiude senza salti). Resta dentro il riquadro.
 */
function wavy(w: number, h: number, cornerRadius: number): Point[] {
  const amp = Math.max(0.4, Math.min(w, h) * 0.03);
  const base = roundedRectPoints(amp, amp, w - 2 * amp, h - 2 * amp, Math.max(cornerRadius, amp * 3));
  const total = perimeter(base);
  const waves = Math.max(8, Math.round(total / (Math.min(w, h) * 0.2)));
  const cw = clockwise(base);
  // Normali verso l'esterno: per un poligono orario con Y verso il basso è (dy, -dx).
  const dense: Point[] = [];
  const spacing = 0.4;
  for (let i = 0; i < cw.length; i++) {
    const [x1, y1] = cw[i]!;
    const [x2, y2] = cw[(i + 1) % cw.length]!;
    const len = Math.hypot(x2 - x1, y2 - y1);
    const k = Math.max(1, Math.ceil(len / spacing));
    for (let j = 0; j < k; j++) dense.push([x1 + ((x2 - x1) * j) / k, y1 + ((y2 - y1) * j) / k]);
  }
  // Ascissa curvilinea di ogni punto, per un numero intero di onde sul perimetro.
  const cum: number[] = [0];
  for (let i = 1; i < dense.length; i++) {
    const a = dense[i - 1]!;
    const b = dense[i]!;
    cum.push(cum[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const closed = perimeter(dense);
  const out: Point[] = [];
  for (let i = 0; i < dense.length; i++) {
    const prev = dense[(i - 1 + dense.length) % dense.length]!;
    const next = dense[(i + 1) % dense.length]!;
    const tx = next[0] - prev[0];
    const ty = next[1] - prev[1];
    const tl = Math.hypot(tx, ty) || 1;
    const nx = ty / tl;
    const ny = -tx / tl;
    const wave = amp * Math.sin((2 * Math.PI * waves * cum[i]!) / closed);
    const [x, y] = dense[i]!;
    out.push([x + nx * wave, y + ny * wave]);
  }
  return out;
}

/** Elimina punti consecutivi coincidenti. */
function dedupe(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) out.push(p);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (first && last && out.length > 1 && Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-6) out.pop();
  return out;
}

/** Contorno della forma, in senso orario. Per la forma originale restituisce il rettangolo arrotondato. */
export function shapeOutline(card: Pick<CardSettings, 'shape' | 'width' | 'height' | 'cornerRadius'>): Point[] {
  const { width: w, height: h, cornerRadius: r } = card;
  switch (card.shape) {
    case 'cerchio':
      return clockwise(circleOrEllipse(w, h, true));
    case 'ovale':
      return clockwise(circleOrEllipse(w, h, false));
    case 'arco':
      return clockwise(arch(w, h, r));
    case 'cuore':
      return clockwise(heart(w, h));
    case 'stella':
      return clockwise(star(w, h));
    case 'ondulata':
      return clockwise(wavy(w, h, r));
    case 'esagono':
      return clockwise(regularPolygon(6, w, h, -90));
    case 'ottagono':
      return clockwise(regularPolygon(8, w, h, -90 + 22.5));
    default:
      return clockwise(roundedRectPoints(0, 0, w, h, r));
  }
}

/**
 * Sposta il contorno verso l'interno di `distance` mm (negativo = verso l'esterno).
 * Ogni vertice si muove lungo la bisettrice dei due lati adiacenti (giunzione a spigolo con limite),
 * adatto a curve campionate fitte e a spigoli vivi; per distanze maggiori del dettaglio più
 * piccolo (es. punte della stella) il risultato può non essere valido: usare `isSimplePolygon`.
 */
export function insetPolygon(points: Point[], distance: number): Point[] {
  const pts = clockwise(points);
  if (distance === 0) return pts;
  const n = pts.length;
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n]!;
    const p1 = pts[i]!;
    const p2 = pts[(i + 1) % n]!;
    const e1x = p1[0] - p0[0];
    const e1y = p1[1] - p0[1];
    const e2x = p2[0] - p1[0];
    const e2y = p2[1] - p1[1];
    const l1 = Math.hypot(e1x, e1y) || 1;
    const l2 = Math.hypot(e2x, e2y) || 1;
    // Normali verso l'interno (orario, Y verso il basso): (-dy, dx).
    const n1x = -e1y / l1;
    const n1y = e1x / l1;
    const n2x = -e2y / l2;
    const n2y = e2x / l2;
    let bx = n1x + n2x;
    let by = n1y + n2y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-9) {
      out.push([p1[0] + n1x * distance, p1[1] + n1y * distance]);
      continue;
    }
    bx /= bl;
    by /= bl;
    // Lunghezza lungo la bisettrice perché la distanza dai due lati sia `distance`.
    const cos = bx * n1x + by * n1y;
    const k = distance / Math.max(cos, 0.05);
    out.push([p1[0] + bx * k, p1[1] + by * k]);
  }
  const cleaned = removeLoops(out);
  if (distance <= 0) return cleaned;
  // Nelle cuspidi (punta del cuore) restano vertici fuori dalla forma o troppo vicini al bordo:
  // si scartano e si ripulisce di nuovo (la corda che li sostituisce sta dentro la zona valida).
  const tol = 0.02 + distance * 0.03;
  const kept = cleaned.filter((p) => pointInPolygon(p, pts) && distanceToPolygon(p, pts) >= distance - tol);
  return kept.length === cleaned.length ? cleaned : removeLoops(kept);
}

/** Punto di incontro di due segmenti che si incrociano davvero (non solo ai vertici), altrimenti `null`. */
function crossingPoint(a: Point, b: Point, c: Point, d: Point): Point | null {
  const r: Point = [b[0] - a[0], b[1] - a[1]];
  const q: Point = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * q[1] - r[1] * q[0];
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / den;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  if (t <= 1e-9 || t >= 1 - 1e-9 || u <= 1e-9 || u >= 1 - 1e-9) return null;
  return [a[0] + r[0] * t, a[1] + r[1] * t];
}

/**
 * Elimina i cappi che la riduzione del contorno crea dove la curvatura è maggiore della distanza
 * (creste delle onde, fessura del cuore, punte della stella): a ogni incrocio si tiene il tratto
 * con area maggiore e si scarta l'altro.
 */
export function removeLoops(points: Point[]): Point[] {
  let pts = points.slice();
  let guard = 0;
  for (let i = 0; i < pts.length && guard < 20000; i++) {
    const n = pts.length;
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const p = crossingPoint(a, b, pts[j]!, pts[(j + 1) % n]!);
      if (!p) continue;
      guard++;
      const loop: Point[] = [p, ...pts.slice(i + 1, j + 1)];
      const rest: Point[] = [...pts.slice(0, i + 1), p, ...pts.slice(j + 1)];
      if (signedArea(loop) > signedArea(rest)) {
        pts = loop;
        i = -1; // gli indici sono cambiati: si riparte
      } else {
        pts = rest;
        i--; // lo stesso lato `i` ora termina in `p`: lo si riesamina
      }
      break;
    }
  }
  return pts;
}

/** Vero se il punto è dentro il poligono (regola pari-dispari). */
export function pointInPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distanza minima da un punto ai lati di un poligono chiuso. */
export function distanceToPolygon(p: Point, poly: Point[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i]!;
    const [x2, y2] = poly[(i + 1) % poly.length]!;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - x1) * dx + (p[1] - y1) * dy) / len2));
    best = Math.min(best, Math.hypot(p[0] - (x1 + t * dx), p[1] - (y1 + t * dy)));
  }
  return best;
}

/**
 * Controlla che `reduced` sia davvero il contorno `outline` ridotto di `distance` mm: poligono
 * semplice e orario, tutto dentro l'originale e a distanza non inferiore a quella richiesta
 * (con una piccola tolleranza per il campionamento).
 */
export function isValidInset(outline: Point[], reduced: Point[], distance: number): boolean {
  if (reduced.length < 3 || signedArea(reduced) <= 0 || !isSimplePolygon(reduced)) return false;
  if (distance <= 0) return true;
  const tolerance = 0.02 + distance * 0.03;
  for (const p of reduced) {
    if (!pointInPolygon(p, outline)) return false;
    if (distanceToPolygon(p, outline) < distance - tolerance) return false;
  }
  return true;
}

/** Vero se nessuna coppia di lati non adiacenti si interseca (poligono semplice). */
export function isSimplePolygon(points: Point[]): boolean {
  const n = points.length;
  if (n < 3) return false;
  const ccw = (a: Point, b: Point, c: Point) => (c[1] - a[1]) * (b[0] - a[0]) - (b[1] - a[1]) * (c[0] - a[0]);
  const cross = (a: Point, b: Point, c: Point, d: Point) =>
    ccw(a, c, d) * ccw(b, c, d) < 0 && ccw(a, b, c) * ccw(a, b, d) < 0;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (cross(a, b, points[j]!, points[(j + 1) % n]!)) return false;
    }
  }
  return true;
}

/** Punti equidistanti (passo `step` mm) lungo il perimetro, a partire dal primo vertice. */
export function sampleAlong(points: Point[], step: number): Point[] {
  const total = perimeter(points);
  const count = Math.max(3, Math.round(total / step));
  const out: Point[] = [];
  const target = total / count;
  let seg = 0;
  let segStart = 0;
  for (let k = 0; k < count; k++) {
    const d = k * target;
    for (;;) {
      const a = points[seg % points.length]!;
      const b = points[(seg + 1) % points.length]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d <= segStart + len + 1e-9 || seg > points.length * 2) {
        const t = len === 0 ? 0 : (d - segStart) / len;
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        break;
      }
      segStart += len;
      seg++;
    }
  }
  return out;
}

const r3 = (v: number): number => +v.toFixed(3);

/** Attributo `d` di un poligono chiuso. `reverse` inverte il verso (per ricavare un foro con nonzero). */
export function polygonPath(points: Point[], reverse = false): string {
  const pts = reverse ? [...points].reverse() : points;
  return pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${r3(x)},${r3(y)}`).join(' ') + ' Z';
}
