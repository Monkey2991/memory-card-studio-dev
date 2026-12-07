/**
 * Dalla foto o dal logo a un elemento stampabile: pixel RGBA → scala di grigi → contorni → icona vettoriale.
 * Funzioni pure (senza DOM): il ridimensionamento dell'immagine nel browser è in `src/ui/PhotoDialog.tsx`.
 */
import { type IconElement } from '../domain/types.ts';
import { iconElement } from '../domain/defaults.ts';
import { type TraceParams, type TraceResult, luminance, traceGray } from './vectorize.ts';

export const DEFAULT_TRACE: TraceParams = { threshold: 128, invert: false, detail: 0.5 };

/** Oltre questo numero di contorni la card diventa lenta da calcolare e il risultato di solito è rumore. */
export const MANY_CONTOURS = 150;

/** Scala di grigi da RGBA: i pixel trasparenti contano come bianchi (come su un foglio). */
export function rgbaToGrayOnWhite(rgba: ArrayLike<number>, width: number, height: number): Float32Array {
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const a = (rgba[i * 4 + 3] ?? 255) / 255;
    const mix = (c: number) => c * a + 255 * (1 - a);
    gray[i] = luminance(mix(rgba[i * 4]!), mix(rgba[i * 4 + 1]!), mix(rgba[i * 4 + 2]!));
  }
  return gray;
}

export type TraceOutcome = { ok: true; result: TraceResult; many: boolean } | { ok: false; error: string };

/** Vettorizza senza lanciare eccezioni: l'interfaccia mostra `error` così com'è. */
export function traceRgba(rgba: ArrayLike<number>, width: number, height: number, params: TraceParams): TraceOutcome {
  if (!(width >= 2 && height >= 2) || rgba.length < width * height * 4) return { ok: false, error: 'Immagine non valida o troppo piccola.' };
  try {
    const result = traceGray(rgbaToGrayOnWhite(rgba, width, height), width, height, params);
    return { ok: true, result, many: result.contours > MANY_CONTOURS };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Vettorizzazione non riuscita.' };
  }
}

/** Icona vettoriale (contorni con riempimento pari-dispari) di lato maggiore `size` mm, centrata in (x, y). */
export function traceToElement(result: TraceResult, name: string, x: number, y: number, size: number, color: string): IconElement {
  const longSide = Math.max(result.width, result.height);
  return iconElement('', x, y, size, color, {
    name: name.slice(0, 40) || 'Immagine',
    iconKey: undefined,
    d: result.d,
    vbW: result.width,
    vbH: result.height,
    fillRule: 'evenodd',
    width: (size * result.width) / longSide,
    height: (size * result.height) / longSide,
  });
}
