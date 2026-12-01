import { applyToPoint, type Matrix } from './matrix.ts';

/** Poligono: elenco di punti [x, y] in mm, asse Y verso l'alto (come richiede Manifold). */
export type Polygon = [number, number][];

/** Distanza massima tra due punti campionati su una curva, in mm. */
const CURVE_STEP_MM = 0.2;
const MIN_CURVE_STEPS = 3;
const MAX_CURVE_STEPS = 96;
const SAME_POINT = 1e-4;

type Segment =
  | { cmd: 'M' | 'L'; x: number; y: number }
  | { cmd: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { cmd: 'Q'; x1: number; y1: number; x: number; y: number }
  | { cmd: 'Z' };

const ARG_COUNT: Record<string, number> = {
  m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0,
};

/** Legge un attributo `d` e lo riduce a segmenti assoluti M, L, C, Q, Z. */
export function parsePath(d: string): Segment[] {
  const out: Segment[] = [];
  let i = 0;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCtrl: [number, number] | null = null;
  let lastCmd = '';

  const skipSep = () => {
    while (i < d.length && /[\s,]/.test(d[i]!)) i++;
  };
  const readNumber = (): number => {
    skipSep();
    const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(d.slice(i));
    if (!m) throw new Error(`Percorso SVG non valido alla posizione ${i}`);
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const readFlag = (): number => {
    skipSep();
    const c = d[i];
    if (c !== '0' && c !== '1') throw new Error(`Flag dell'arco non valido alla posizione ${i}`);
    i++;
    return c === '1' ? 1 : 0;
  };

  let cmd = '';
  while (true) {
    skipSep();
    if (i >= d.length) break;
    const ch = d[i]!;
    let newCommand = false;
    if (/[a-zA-Z]/.test(ch)) {
      cmd = ch;
      newCommand = true;
      i++;
    } else if (!cmd) {
      throw new Error('Il percorso SVG deve iniziare con un comando');
    }
    const rel = cmd === cmd.toLowerCase();
    const lower = cmd.toLowerCase();
    if (!(lower in ARG_COUNT)) throw new Error(`Comando SVG non supportato: ${cmd}`);

    if (lower === 'z') {
      if (!newCommand) throw new Error(`Numeri inattesi dopo "Z" alla posizione ${i}`);
      out.push({ cmd: 'Z' });
      cx = sx;
      cy = sy;
      lastCtrl = null;
      lastCmd = 'z';
      continue;
    }

    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;
    switch (lower) {
      case 'm': {
        const x = readNumber() + ox;
        const y = readNumber() + oy;
        out.push({ cmd: 'M', x, y });
        cx = sx = x;
        cy = sy = y;
        cmd = rel ? 'l' : 'L'; // coppie successive = linee
        lastCtrl = null;
        break;
      }
      case 'l': {
        const x = readNumber() + ox;
        const y = readNumber() + oy;
        out.push({ cmd: 'L', x, y });
        cx = x;
        cy = y;
        lastCtrl = null;
        break;
      }
      case 'h': {
        const x = readNumber() + ox;
        out.push({ cmd: 'L', x, y: cy });
        cx = x;
        lastCtrl = null;
        break;
      }
      case 'v': {
        const y = readNumber() + oy;
        out.push({ cmd: 'L', x: cx, y });
        cy = y;
        lastCtrl = null;
        break;
      }
      case 'c': {
        const x1 = readNumber() + ox, y1 = readNumber() + oy;
        const x2 = readNumber() + ox, y2 = readNumber() + oy;
        const x = readNumber() + ox, y = readNumber() + oy;
        out.push({ cmd: 'C', x1, y1, x2, y2, x, y });
        lastCtrl = [x2, y2];
        cx = x;
        cy = y;
        break;
      }
      case 's': {
        const [px, py]: [number, number] = lastCmd === 'c' || lastCmd === 's' ? lastCtrl! : [cx, cy];
        const x1: number = 2 * cx - px, y1: number = 2 * cy - py;
        const x2 = readNumber() + ox, y2 = readNumber() + oy;
        const x = readNumber() + ox, y = readNumber() + oy;
        out.push({ cmd: 'C', x1, y1, x2, y2, x, y });
        lastCtrl = [x2, y2];
        cx = x;
        cy = y;
        break;
      }
      case 'q': {
        const x1 = readNumber() + ox, y1 = readNumber() + oy;
        const x = readNumber() + ox, y = readNumber() + oy;
        out.push({ cmd: 'Q', x1, y1, x, y });
        lastCtrl = [x1, y1];
        cx = x;
        cy = y;
        break;
      }
      case 't': {
        const [px, py]: [number, number] = lastCmd === 'q' || lastCmd === 't' ? lastCtrl! : [cx, cy];
        const x1: number = 2 * cx - px, y1: number = 2 * cy - py;
        const x = readNumber() + ox, y = readNumber() + oy;
        out.push({ cmd: 'Q', x1, y1, x, y });
        lastCtrl = [x1, y1];
        cx = x;
        cy = y;
        break;
      }
      case 'a': {
        const rx = readNumber(), ry = readNumber(), rot = readNumber();
        const large = readFlag(), sweep = readFlag();
        const x = readNumber() + ox, y = readNumber() + oy;
        for (const seg of arcToCubics(cx, cy, rx, ry, rot, large, sweep, x, y)) out.push(seg);
        lastCtrl = null;
        cx = x;
        cy = y;
        break;
      }
    }
    lastCmd = lower;
  }
  return out;
}

/** Arco SVG → curve cubiche (al massimo 90° ciascuna). Formule del capitolo F.6 di SVG 1.1. */
function arcToCubics(
  x1: number, y1: number, rxIn: number, ryIn: number, rotDeg: number,
  large: number, sweep: number, x2: number, y2: number,
): Segment[] {
  if (x1 === x2 && y1 === y2) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return [{ cmd: 'L', x: x2, y: y2 }];

  const phi = (rotDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }
  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
  const den = rx2 * y1p * y1p + ry2 * x1p * x1p;
  const coef = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;

  const n = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / n;
  const t = (4 / 3) * Math.tan(step / 4);
  const segs: Segment[] = [];
  const point = (a: number): [number, number] => {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    return [cx + rx * ca * cosPhi - ry * sa * sinPhi, cy + rx * ca * sinPhi + ry * sa * cosPhi];
  };
  const deriv = (a: number): [number, number] => {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    return [-rx * sa * cosPhi - ry * ca * sinPhi, -rx * sa * sinPhi + ry * ca * cosPhi];
  };
  let a = theta1;
  for (let k = 0; k < n; k++) {
    const b = a + step;
    const p0 = point(a);
    const p1 = point(b);
    const d0 = deriv(a);
    const d1 = deriv(b);
    segs.push({
      cmd: 'C',
      x1: p0[0] + t * d0[0],
      y1: p0[1] + t * d0[1],
      x2: p1[0] - t * d1[0],
      y2: p1[1] - t * d1[1],
      x: k === n - 1 ? x2 : p1[0],
      y: k === n - 1 ? y2 : p1[1],
    });
    a = b;
  }
  return segs;
}

/**
 * Converte un percorso SVG in poligoni (curve campionate ogni ~0,2 mm), applicando la
 * matrice e ribaltando l'asse Y (`flipHeight - y`): l'SVG ha Y verso il basso, i solidi verso l'alto.
 */
export function flattenPath(d: string, matrix: Matrix, flipHeight: number): Polygon[] {
  const segments = parsePath(d);
  const polygons: Polygon[] = [];
  let current: Polygon = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let needStart = false;

  const push = (x: number, y: number) => {
    const [tx, ty] = applyToPoint(matrix, x, y);
    const last = current[current.length - 1];
    if (!last || Math.abs(last[0] - tx) > SAME_POINT || Math.abs(last[1] - ty) > SAME_POINT) {
      current.push([tx, ty]);
    }
  };
  const finish = () => {
    if (current.length >= 3) polygons.push(current);
    current = [];
  };
  const beginIfNeeded = () => {
    if (needStart) {
      push(cx, cy);
      needStart = false;
    }
  };
  const sampleCurve = (pts: [number, number][]) => {
    const tp = pts.map(([x, y]) => applyToPoint(matrix, x, y));
    let len = 0;
    for (let k = 1; k < tp.length; k++) len += Math.hypot(tp[k]![0] - tp[k - 1]![0], tp[k]![1] - tp[k - 1]![1]);
    const steps = Math.min(MAX_CURVE_STEPS, Math.max(MIN_CURVE_STEPS, Math.ceil(len / CURVE_STEP_MM)));
    for (let k = 1; k <= steps; k++) {
      const u = k / steps;
      const v = 1 - u;
      if (pts.length === 3) {
        push(
          v * v * pts[0]![0] + 2 * v * u * pts[1]![0] + u * u * pts[2]![0],
          v * v * pts[0]![1] + 2 * v * u * pts[1]![1] + u * u * pts[2]![1],
        );
      } else {
        const a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, e = u * u * u;
        push(
          a * pts[0]![0] + b * pts[1]![0] + c * pts[2]![0] + e * pts[3]![0],
          a * pts[0]![1] + b * pts[1]![1] + c * pts[2]![1] + e * pts[3]![1],
        );
      }
    }
  };

  for (const s of segments) {
    if (s.cmd === 'M') {
      finish();
      cx = sx = s.x;
      cy = sy = s.y;
      needStart = false;
      push(cx, cy);
    } else if (s.cmd === 'L') {
      beginIfNeeded();
      cx = s.x;
      cy = s.y;
      push(cx, cy);
    } else if (s.cmd === 'C') {
      beginIfNeeded();
      sampleCurve([[cx, cy], [s.x1, s.y1], [s.x2, s.y2], [s.x, s.y]]);
      cx = s.x;
      cy = s.y;
    } else if (s.cmd === 'Q') {
      beginIfNeeded();
      sampleCurve([[cx, cy], [s.x1, s.y1], [s.x, s.y]]);
      cx = s.x;
      cy = s.y;
    } else {
      finish();
      cx = sx;
      cy = sy;
      needStart = true;
    }
  }
  finish();

  return polygons
    .map((poly) => {
      const first = poly[0]!;
      const last = poly[poly.length - 1]!;
      const closed = Math.abs(first[0] - last[0]) < SAME_POINT && Math.abs(first[1] - last[1]) < SAME_POINT;
      const pts = closed ? poly.slice(0, -1) : poly;
      return pts.map(([x, y]): [number, number] => [x, flipHeight - y]);
    })
    .filter((poly) => poly.length >= 3);
}
