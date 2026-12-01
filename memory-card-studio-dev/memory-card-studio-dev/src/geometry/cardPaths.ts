import type { Design, FillRule, Mode } from '../domain/types.ts';
import { IDENTITY, type Matrix } from './matrix.ts';
import {
  insetPolygon,
  isDefaultShape,
  isValidInset,
  polygonPath,
  sampleAlong,
  shapeOutline,
  type Point,
} from './shapes.ts';

/** Arrotonda a 3 decimali per tenere corti i percorsi SVG. */
const r3 = (v: number): number => +v.toFixed(3);

/**
 * Rettangolo con angoli arrotondati.
 * `reverse` inverte il verso del percorso: serve a ricavare un "buco" con la regola nonzero.
 */
export function roundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  reverse = false,
): string {
  const r = Math.max(0, Math.min(radius, w / 2 - 0.01, h / 2 - 0.01));
  if (r <= 0.01) {
    return reverse
      ? `M${r3(x)},${r3(y)} V${r3(y + h)} H${r3(x + w)} V${r3(y)} Z`
      : `M${r3(x)},${r3(y)} H${r3(x + w)} V${r3(y + h)} H${r3(x)} Z`;
  }
  const a = `${r3(r)},${r3(r)}`;
  return reverse
    ? `M${r3(x + r)},${r3(y)} A${a} 0 0 0 ${r3(x)},${r3(y + r)} V${r3(y + h - r)} A${a} 0 0 0 ${r3(x + r)},${r3(y + h)} H${r3(x + w - r)} A${a} 0 0 0 ${r3(x + w)},${r3(y + h - r)} V${r3(y + r)} A${a} 0 0 0 ${r3(x + w - r)},${r3(y)} Z`
    : `M${r3(x + r)},${r3(y)} H${r3(x + w - r)} A${a} 0 0 1 ${r3(x + w)},${r3(y + r)} V${r3(y + h - r)} A${a} 0 0 1 ${r3(x + w - r)},${r3(y + h)} H${r3(x + r)} A${a} 0 0 1 ${r3(x)},${r3(y + h - r)} V${r3(y + r)} A${a} 0 0 1 ${r3(x + r)},${r3(y)} Z`;
}

/** Cerchio di centro (cx, cy) e raggio r. */
export const circlePath = (cx: number, cy: number, r: number): string =>
  `M${r3(cx - r)},${r3(cy)}a${r3(r)},${r3(r)} 0 1,1 ${r3(2 * r)},0a${r3(r)},${r3(r)} 0 1,1 ${r3(-2 * r)},0Z`;

/**
 * Anello rettangolare: rettangolo esterno a distanza `inset` dal bordo della scheda,
 * rettangolo interno ridotto di `ringWidth`.
 */
export const ringPath = (
  inset: number,
  ringWidth: number,
  cardWidth: number,
  cardHeight: number,
  cardRadius: number,
): string =>
  `${roundedRectPath(inset, inset, cardWidth - 2 * inset, cardHeight - 2 * inset, cardRadius - inset)} ${roundedRectPath(
    inset + ringWidth,
    inset + ringWidth,
    cardWidth - 2 * (inset + ringWidth),
    cardHeight - 2 * (inset + ringWidth),
    cardRadius - inset - ringWidth,
    true,
  )}`;

/** Contorno della scheda. */
export const cardOutlinePath = (design: Design): string => {
  const { width, height, cornerRadius } = design.card;
  if (!isDefaultShape(design.card.shape)) return polygonPath(shapeOutline(design.card));
  return roundedRectPath(0, 0, width, height, cornerRadius);
};

/** Contorno ridotto di `inset` mm, o `null` se la riduzione non è più una forma valida. */
function insetOutline(outline: Point[], inset: number): Point[] | null {
  if (inset === 0) return outline;
  const pts = insetPolygon(outline, inset);
  return isValidInset(outline, pts, inset) ? pts : null;
}

/** Anello a distanza `inset` dal contorno e largo `ringWidth`, per le forme non rettangolari. */
function shapedRing(outline: Point[], inset: number, ringWidth: number): string {
  const outer = insetOutline(outline, inset);
  const inner = insetOutline(outline, inset + ringWidth);
  if (!outer) return '';
  return inner ? `${polygonPath(outer)} ${polygonPath(inner, true)}` : polygonPath(outer);
}

/** Parti di bordo e cornice per le forme diverse dal rettangolo arrotondato. */
function shapedEdgeParts(design: Design): EdgePart[] {
  const { card } = design;
  const outline = shapeOutline(card);
  const parts: EdgePart[] = [];

  if (card.border.enabled && card.border.width > 0) {
    const d = shapedRing(outline, 0, card.border.width);
    if (d) {
      parts.push({
        id: 'bordo',
        name: 'Contorno',
        color: card.border.color,
        mode: card.border.mode,
        height: card.reliefHeight,
        d,
        m: IDENTITY,
        fillRule: 'nonzero',
      });
    }
  }

  const f = card.frame;
  if (f.style !== 'nessuna' && f.width > 0) {
    let d = '';
    if (f.style === 'semplice' || f.style === 'angoli') {
      // "angoli" ha senso solo con spigoli rettilinei: sulle altre forme si usa la cornice semplice.
      d = shapedRing(outline, f.inset, f.width);
    } else if (f.style === 'doppia') {
      d = [shapedRing(outline, f.inset, f.width), shapedRing(outline, f.inset + f.width * 2.6, f.width * 0.6)]
        .filter(Boolean)
        .join(' ');
    } else if (f.style === 'punti') {
      const dot = Math.max(0.5, f.width);
      const track = insetOutline(outline, f.inset + dot);
      if (track) d = sampleAlong(track, dot * 3.2).map(([x, y]) => circlePath(x, y, dot)).join(' ');
    }
    if (d) {
      parts.push({
        id: 'cornice',
        name: 'Cornice',
        color: f.color,
        mode: f.mode,
        height: card.reliefHeight,
        d,
        m: IDENTITY,
        fillRule: 'nonzero',
      });
    }
  }
  return parts;
}

/** Parte generata dalla scheda stessa (bordo o cornice), non da un elemento dell'utente. */
export interface EdgePart {
  id: 'bordo' | 'cornice';
  name: string;
  color: string;
  mode: Mode;
  height: number;
  d: string;
  m: Matrix;
  fillRule: FillRule;
}

/** Bordo e cornice della scheda, in ordine di impilamento (prima il bordo). */
export function edgeParts(design: Design): EdgePart[] {
  if (!isDefaultShape(design.card.shape)) return shapedEdgeParts(design);
  const { card } = design;
  const { width: w, height: h, cornerRadius: radius } = card;
  const parts: EdgePart[] = [];

  if (card.border.enabled && card.border.width > 0) {
    parts.push({
      id: 'bordo',
      name: 'Contorno',
      color: card.border.color,
      mode: card.border.mode,
      height: card.reliefHeight,
      d: ringPath(0, card.border.width, w, h, radius),
      m: IDENTITY,
      fillRule: 'nonzero',
    });
  }

  const f = card.frame;
  if (f.style !== 'nessuna' && f.width > 0) {
    let d = '';
    const inset = f.inset;
    if (f.style === 'semplice') d = ringPath(inset, f.width, w, h, radius);
    if (f.style === 'doppia') {
      d = `${ringPath(inset, f.width, w, h, radius)} ${ringPath(inset + f.width * 2.6, f.width * 0.6, w, h, radius)}`;
    }
    if (f.style === 'punti') d = dotsFramePath(f.width, inset, w, h);
    if (f.style === 'angoli') d = cornersFramePath(f.width, inset, w, h);
    if (d) {
      parts.push({
        id: 'cornice',
        name: 'Cornice',
        color: f.color,
        mode: f.mode,
        height: card.reliefHeight,
        d,
        m: IDENTITY,
        fillRule: 'nonzero',
      });
    }
  }
  return parts;
}

/** Cornice a puntini lungo il perimetro. */
function dotsFramePath(frameWidth: number, inset: number, w: number, h: number): string {
  const dot = Math.max(0.5, frameWidth);
  const step = dot * 3.2;
  const x0 = inset + dot;
  const y0 = inset + dot;
  const x1 = w - inset - dot;
  const y1 = h - inset - dot;
  const nx = Math.max(1, Math.round((x1 - x0) / step));
  const ny = Math.max(1, Math.round((y1 - y0) / step));
  const dots: string[] = [];
  for (let i = 0; i <= nx; i++) {
    dots.push(circlePath(x0 + ((x1 - x0) * i) / nx, y0, dot), circlePath(x0 + ((x1 - x0) * i) / nx, y1, dot));
  }
  for (let i = 1; i < ny; i++) {
    dots.push(circlePath(x0, y0 + ((y1 - y0) * i) / ny, dot), circlePath(x1, y0 + ((y1 - y0) * i) / ny, dot));
  }
  return dots.join(' ');
}

/** Cornice ad angoli: una squadra con due puntini in ognuno dei quattro angoli. */
function cornersFramePath(frameWidth: number, inset: number, w: number, h: number): string {
  const len = Math.min(w, h) * 0.22;
  const t = frameWidth;
  const corner = (x: number, y: number, sx: number, sy: number): string =>
    `M${r3(x)},${r3(y)} L${r3(x + sx * len)},${r3(y)} L${r3(x + sx * len)},${r3(y + sy * t)} L${r3(x + sx * t)},${r3(y + sy * t)} L${r3(x + sx * t)},${r3(y + sy * len)} L${r3(x)},${r3(y + sy * len)} Z` +
    circlePath(x + sx * (len + t * 1.8), y + (sy * t) / 2, t * 0.9) +
    circlePath(x + (sx * t) / 2, y + sy * (len + t * 1.8), t * 0.9);
  return [
    corner(inset, inset, 1, 1),
    corner(w - inset, inset, -1, 1),
    corner(inset, h - inset, 1, -1),
    corner(w - inset, h - inset, -1, -1),
  ].join(' ');
}
