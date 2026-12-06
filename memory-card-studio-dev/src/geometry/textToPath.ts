import type { TextElement } from '../domain/types.ts';

/** Segmento di tracciato come lo restituisce opentype.js. */
export type PathCommand =
  | { type: 'M' | 'L'; x: number; y: number }
  | { type: 'Q'; x1: number; y1: number; x: number; y: number }
  | { type: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { type: 'Z' };

export interface RenderOptions {
  kerning: boolean;
  letterSpacing: number;
  features: { liga: boolean; rlig: boolean };
}

/** Parte dell'interfaccia di opentype.js `Font` che serve qui. */
export interface FontLike {
  unitsPerEm: number;
  ascender: number;
  descender: number;
  /** Vero se il font ha un glifo per il punto di codice. Se manca, i caratteri non si possono verificare. */
  hasGlyph?(codePoint: number): boolean;
  getAdvanceWidth(text: string, fontSize: number, options: RenderOptions): number;
  getPath(
    text: string,
    x: number,
    y: number,
    fontSize: number,
    options: RenderOptions,
  ): { commands: PathCommand[] };
}

export interface TextPath {
  /** Percorso SVG, centrato sull'origine. */
  d: string;
  /** Larghezza e altezza del blocco di testo in mm. */
  w: number;
  h: number;
  /** Caratteri del testo che il font non ha (non vengono disegnati correttamente). Vuoto o assente se tutto ok. */
  missing?: string[];
}

/** Restituisce il tracciato del testo, o `null` se il font non è ancora caricato. */
export type TextPathProvider = (element: TextElement) => TextPath | null;

const r3 = (v: number): number => (Number.isFinite(v) ? +v.toFixed(3) : 0);

export function commandsToPath(commands: PathCommand[]): string {
  const out: string[] = [];
  for (const c of commands) {
    if (c.type === 'M' || c.type === 'L') out.push(`${c.type}${r3(c.x)} ${r3(c.y)}`);
    else if (c.type === 'Q') out.push(`Q${r3(c.x1)} ${r3(c.y1)} ${r3(c.x)} ${r3(c.y)}`);
    else if (c.type === 'C') {
      out.push(`C${r3(c.x1)} ${r3(c.y1)} ${r3(c.x2)} ${r3(c.y2)} ${r3(c.x)} ${r3(c.y)}`);
    } else if (c.type === 'Z') out.push('Z');
  }
  return out.join('');
}

/** Stima della dimensione quando il font non è disponibile (0,55 × corpo per carattere). */
export function estimateTextSize(element: Pick<TextElement, 'text' | 'fontSize' | 'lineHeight'>) {
  const size = element.fontSize ?? 6;
  const lines = (element.text ?? '').split('\n');
  return {
    w: Math.max(1, ...lines.map((l) => l.length)) * size * 0.55,
    h: size * (element.lineHeight ?? 1.2) * lines.length,
  };
}

/**
 * Converte un elemento di testo in un tracciato SVG, centrato sull'origine, riga per riga.
 * Kerning attivo, legature disattivate: così il risultato è lo stesso su ogni dispositivo.
 */
export function makeTextToPath(
  getFont: (id: string) => FontLike | undefined,
  cacheLimit = 500,
): TextPathProvider {
  const cache = new Map<string, TextPath>();
  return (element) => {
    const font = getFont(element.font ?? 'Nunito');
    const size = element.fontSize ?? 6;
    const text = element.text ?? '';
    const align = element.align ?? 'center';
    const lineHeight = element.lineHeight ?? 1.2;
    const letterSpacing = element.letterSpacing ?? 0;
    if (!font) return null;

    const key = `${element.font}|${text}|${size}|${align}|${lineHeight}|${letterSpacing}`;
    const hit = cache.get(key);
    if (hit) return hit;

    const upm = font.unitsPerEm;
    const ascent = (font.ascender / upm) * size;
    const descent = (-font.descender / upm) * size;
    const lines = text.split('\n');
    const options: RenderOptions = {
      kerning: true,
      letterSpacing,
      features: { liga: false, rlig: false },
    };
    const widths = lines.map((line) => {
      try {
        return font.getAdvanceWidth(line, size, options);
      } catch {
        return line.length * size * 0.55;
      }
    });
    const maxWidth = Math.max(1, ...widths);
    const height = size * lineHeight * (lines.length - 1) + ascent + descent;
    const firstBaseline = -height / 2 + ascent;

    const parts: string[] = [];
    lines.forEach((line, i) => {
      if (!line.trim()) return;
      const w = widths[i]!;
      const x = align === 'center' ? -w / 2 : align === 'left' ? -maxWidth / 2 : maxWidth / 2 - w;
      try {
        parts.push(commandsToPath(font.getPath(line, x, firstBaseline + i * size * lineHeight, size, options).commands));
      } catch {
        // riga non rappresentabile con questo font: viene saltata
      }
    });

    const missing: string[] = [];
    if (font.hasGlyph) {
      for (const ch of text) {
        const cp = ch.codePointAt(0)!;
        if (cp <= 0x20 || (cp >= 0x7f && cp <= 0x9f) || cp === 0xa0 || cp === 0x200b) continue; // spazi e controlli
        if (!font.hasGlyph(cp) && !missing.includes(ch)) missing.push(ch);
      }
    }
    const result: TextPath = { d: parts.join(' '), w: maxWidth, h: height, ...(missing.length > 0 ? { missing } : {}) };
    if (cache.size > cacheLimit) cache.clear();
    cache.set(key, result);
    return result;
  };
}
