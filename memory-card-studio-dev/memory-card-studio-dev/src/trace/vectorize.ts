/**
 * Vettorizzazione di un'immagine in scala di grigi: marching squares + semplificazione
 * Douglas-Peucker. Porta fedele dell'algoritmo originale; non dipende dal DOM.
 * La parte che usa il canvas (ridimensionamento, sfocatura) sta in `traceImage.ts`.
 */

export type Point = [number, number];

export interface TraceParams {
  /** Soglia di luminosità 0–255. */
  threshold: number;
  /** `true`: i pixel chiari diventano "pieni". */
  invert: boolean;
  /** Livello di dettaglio 0–1 (più alto = più punti). */
  detail: number;
}

export interface TraceResult {
  /** Percorso SVG con tutti i contorni (riempimento evenodd). */
  d: string;
  width: number;
  height: number;
  contours: number;
}

export const MAX_TRACE_SIZE = 600;
export const NO_CONTOUR_MESSAGE = 'Nessun contorno trovato: prova a cambiare la soglia';

/** Douglas-Peucker su una polilinea aperta. */
export function simplifyOpen(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points;
  const a = points[0]!;
  const b = points[points.length - 1]!;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  let index = -1;
  let max = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    const dist = Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / len;
    if (dist > max) {
      max = dist;
      index = i;
    }
  }
  if (max <= tolerance) return [a, b];
  return [
    ...simplifyOpen(points.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplifyOpen(points.slice(index), tolerance),
  ];
}

/** Semplifica un contorno chiuso dividendolo nel punto più lontano dal primo. */
export function simplifyClosed(points: Point[], tolerance: number): Point[] {
  let far = 0;
  let farDist = 0;
  points.forEach((p, i) => {
    const dist = Math.hypot(p[0] - points[0]![0], p[1] - points[0]![1]);
    if (dist > farDist) {
      farDist = dist;
      far = i;
    }
  });
  const first = simplifyOpen(points.slice(0, far + 1), tolerance);
  const second = simplifyOpen([...points.slice(far), points[0]!], tolerance);
  return [...first.slice(0, -1), ...second.slice(0, -1)];
}

/** Area con segno (formula di Gauss). */
export const signedArea = (p: Point[]): number =>
  p.reduce((s, q, i) => s + q[0] * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * q[1], 0) / 2;

type Side = 't' | 'r' | 'b' | 'l';

/** Segmenti per ciascuna configurazione dei 4 angoli (come nell'originale). */
const CASES: Record<number, [Side, Side][]> = {
  1: [['l', 'b']],
  2: [['b', 'r']],
  3: [['l', 'r']],
  4: [['t', 'r']],
  5: [['t', 'r'], ['l', 'b']],
  6: [['t', 'b']],
  7: [['t', 'l']],
  8: [['t', 'l']],
  9: [['t', 'b']],
  10: [['t', 'l'], ['b', 'r']],
  11: [['t', 'r']],
  12: [['l', 'r']],
  13: [['r', 'b']],
  14: [['l', 'b']],
};

/**
 * @param gray luminosità 0–255, `width × height` valori (riga per riga)
 * @throws se non si trova nessun contorno
 */
export function traceGray(
  gray: ArrayLike<number>,
  width: number,
  height: number,
  { threshold, invert, detail }: TraceParams,
): TraceResult {
  // Maschera con un bordo vuoto di 1 pixel, così i contorni sono sempre chiusi.
  const w = width + 2;
  const h = height + 2;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      mask[(y + 1) * w + x + 1] = gray[y * width + x]! < threshold === invert ? 0 : 1;
    }
  }

  const neighbours = new Map<string, string[]>();
  const coords = new Map<string, Point>();
  const link = (a: string, pa: Point, b: string, pb: Point): void => {
    coords.set(a, pa);
    coords.set(b, pb);
    (neighbours.get(a) ?? neighbours.set(a, []).get(a)!).push(b);
    (neighbours.get(b) ?? neighbours.set(b, []).get(b)!).push(a);
  };

  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const code =
        mask[y * w + x]! * 8 + mask[y * w + x + 1]! * 4 + mask[(y + 1) * w + x + 1]! * 2 + mask[(y + 1) * w + x]!;
      if (code === 0 || code === 15) continue;
      const sides: Record<Side, [string, Point]> = {
        t: [`h${x},${y}`, [x + 0.5, y]],
        r: [`v${x + 1},${y}`, [x + 1, y + 0.5]],
        b: [`h${x},${y + 1}`, [x + 0.5, y + 1]],
        l: [`v${x},${y}`, [x, y + 0.5]],
      };
      for (const [from, to] of CASES[code]!) link(sides[from][0], sides[from][1], sides[to][0], sides[to][1]);
    }
  }

  const visited = new Set<string>();
  const tolerance = Math.max(0.3, 2 - detail * 1.7);
  const minArea = width * height * 4e-4;
  const paths: string[] = [];

  for (const start of neighbours.keys()) {
    if (visited.has(start)) continue;
    const loop: Point[] = [];
    let previous = '';
    let current: string | undefined = start;
    while (current !== undefined && !visited.has(current)) {
      visited.add(current);
      const p = coords.get(current)!;
      loop.push([p[0] - 1, p[1] - 1]);
      const next: string[] = neighbours.get(current)!;
      const following: string | undefined = next[0] === previous ? next[1] : next[0];
      previous = current;
      current = following;
    }
    if (loop.length < 4 || Math.abs(signedArea(loop)) < minArea) continue;
    const simple = simplifyClosed(loop, tolerance);
    if (simple.length < 3) continue;
    paths.push(`M${simple.map((p) => `${+p[0].toFixed(2)} ${+p[1].toFixed(2)}`).join(' L')} Z`);
  }

  if (!paths.length) throw new Error(NO_CONTOUR_MESSAGE);
  return { d: paths.join(' '), width, height, contours: paths.length };
}

/** Luminosità percepita di un pixel RGBA (stessi pesi dell'originale). */
export const luminance = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

/** Da `ImageData.data` (RGBA) a scala di grigi. */
export function rgbaToGray(rgba: ArrayLike<number>, width: number, height: number): Float32Array {
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = luminance(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!);
  return gray;
}

/** Dimensioni di lavoro: lato maggiore al massimo 600 px, minimo 2. */
export function traceSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_TRACE_SIZE / Math.max(width, height));
  return { width: Math.max(2, Math.round(width * scale)), height: Math.max(2, Math.round(height * scale)) };
}
