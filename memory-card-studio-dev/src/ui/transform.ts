/**
 * Geometria dei comandi del mouse sull'editor 2D (Fase 8): ridimensionamento con le maniglie, rotazione,
 * posizione delle asole. Funzioni pure in millimetri, nel sistema della card (Y verso il basso), così
 * si provano in Node senza browser.
 */
export interface Box {
  /** Centro. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Gradi. */
  rot: number;
}

export interface HandleDir {
  sx: -1 | 0 | 1;
  sy: -1 | 0 | 1;
}

export const HANDLES: Readonly<Record<string, HandleDir>> = {
  nw: { sx: -1, sy: -1 },
  n: { sx: 0, sy: -1 },
  ne: { sx: 1, sy: -1 },
  e: { sx: 1, sy: 0 },
  se: { sx: 1, sy: 1 },
  s: { sx: 0, sy: 1 },
  sw: { sx: -1, sy: 1 },
  w: { sx: -1, sy: 0 },
};

const rad = (deg: number): number => (deg * Math.PI) / 180;

/** Da coordinate della card a coordinate locali dell'elemento (origine al centro, assi ruotati). */
export function toLocal(b: Box, px: number, py: number): [number, number] {
  const a = -rad(b.rot);
  const dx = px - b.x;
  const dy = py - b.y;
  return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)];
}

/** Da coordinate locali a coordinate della card. */
export function fromLocal(b: Box, lx: number, ly: number): [number, number] {
  const a = rad(b.rot);
  return [b.x + lx * Math.cos(a) - ly * Math.sin(a), b.y + lx * Math.sin(a) + ly * Math.cos(a)];
}

/**
 * Nuovo riquadro trascinando una maniglia verso (px, py). Il bordo o l'angolo opposto resta fermo.
 * Con `lock` le proporzioni di partenza si mantengono; `min` è la misura minima di un lato (mm).
 */
export function resizeBox(start: Box, handle: HandleDir, px: number, py: number, lock: boolean, min = 2): Box {
  const [lx, ly] = toLocal(start, px, py);
  let w = handle.sx !== 0 ? handle.sx * lx + start.w / 2 : start.w;
  let h = handle.sy !== 0 ? handle.sy * ly + start.h / 2 : start.h;
  if (lock) {
    let k: number;
    if (handle.sx !== 0 && handle.sy !== 0) k = Math.max(w / start.w, h / start.h);
    else if (handle.sx !== 0) k = w / start.w;
    else k = h / start.h;
    const kMin = min / Math.min(start.w, start.h);
    k = Math.max(k, kMin);
    w = start.w * k;
    h = start.h * k;
  } else {
    w = Math.max(w, min);
    h = Math.max(h, min);
  }
  const cx = handle.sx * (w - start.w) / 2;
  const cy = handle.sy * (h - start.h) / 2;
  const [x, y] = fromLocal(start, cx, cy);
  return { x, y, w, h, rot: start.rot };
}

/** Angolo (gradi, in [-180, 180]) che porta la maniglia di rotazione, posta sopra l'elemento, verso il puntatore. */
export function rotationFromPointer(center: { x: number; y: number }, px: number, py: number, snap = 0): number {
  let deg = (Math.atan2(py - center.y, px - center.x) * 180) / Math.PI + 90;
  if (deg > 180) deg -= 360;
  if (snap > 0) deg = Math.round(deg / snap) * snap;
  return Math.round(deg * 10) / 10;
}

export const round1 = (v: number): number => Math.round(v * 10) / 10;
