/**
 * Lettore minimo di font TrueType (tabelle `glyf`) che implementa `FontLike`.
 *
 * Sostituisce opentype.js, che qui non è installabile. Supporta: `cmap` (formati 4 e 12), glifi
 * semplici e compositi, metriche orizzontali. NON supporta: CFF/OpenType, kerning GPOS/`kern`,
 * legature e altre feature di layout, font variabili (si usa l'istanza predefinita).
 * Non lancia mai eccezioni al di fuori di `parseTtf`, che segnala un file non valido con `Error`.
 */
import type { FontLike, PathCommand, RenderOptions } from './textToPath.ts';

interface Point {
  x: number;
  y: number;
  on: boolean;
}

interface Glyph {
  contours: Point[][];
}

const MAX_GLYPHS = 65535;
const MAX_COMPOSITE_DEPTH = 6;

/** Informazioni di denominazione e licenza lette dal font (tabelle `name` e `OS/2`), se presenti. */
export interface FontMeta {
  family: string;
  subfamily: string;
  fullName: string;
  copyright: string;
  /** nameID 13: testo della licenza (può essere lungo). */
  license: string;
  /** nameID 14: indirizzo della licenza. */
  licenseUrl: string;
  /** OS/2 fsType (bit di incorporamento); `null` se manca la tabella OS/2. */
  fsType: number | null;
}

export interface TtfFont extends FontLike {
  meta: FontMeta;
  numGlyphs: number;
  /** Indice del glifo per un punto di codice; 0 (.notdef) se assente. */
  glyphIndex(codePoint: number): number;
  hasGlyph(codePoint: number): boolean;
}

export function parseTtf(buffer: ArrayBuffer): TtfFont {
  const view = new DataView(buffer);
  const u16 = (o: number) => view.getUint16(o);
  const i16 = (o: number) => view.getInt16(o);
  const u32 = (o: number) => view.getUint32(o);
  if (buffer.byteLength < 12) throw new Error('Font non valido: file troppo corto.');
  const tag = u32(0);
  if (tag !== 0x00010000 && tag !== 0x74727565) throw new Error('Font non valido: serve un TrueType (.ttf) con contorni glyf.');

  const tables = new Map<string, { offset: number; length: number }>();
  const numTables = u16(4);
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    if (rec + 16 > buffer.byteLength) throw new Error('Font non valido: directory delle tabelle troncata.');
    const name = String.fromCharCode(view.getUint8(rec), view.getUint8(rec + 1), view.getUint8(rec + 2), view.getUint8(rec + 3));
    const offset = u32(rec + 8);
    const length = u32(rec + 12);
    if (offset + length > buffer.byteLength) throw new Error(`Font non valido: tabella ${name} fuori dal file.`);
    tables.set(name, { offset, length });
  }
  const need = (name: string) => {
    const t = tables.get(name);
    if (!t) throw new Error(`Font non valido: manca la tabella ${name}.`);
    return t;
  };

  const head = need('head').offset;
  const unitsPerEm = u16(head + 18);
  const locaLong = i16(head + 50) === 1;
  if (unitsPerEm < 16 || unitsPerEm > 16384) throw new Error('Font non valido: unitsPerEm fuori intervallo.');
  const numGlyphs = Math.min(u16(need('maxp').offset + 4), MAX_GLYPHS);
  const hhea = need('hhea').offset;
  const ascender = i16(hhea + 4);
  const descender = i16(hhea + 6);
  const numHMetrics = Math.max(1, u16(hhea + 34));
  const hmtx = need('hmtx').offset;
  const loca = need('loca');
  const glyf = need('glyf');

  const advance = (g: number): number => {
    const idx = Math.min(g, numHMetrics - 1);
    const o = hmtx + idx * 4;
    return o + 2 <= buffer.byteLength ? u16(o) : 0;
  };

  const glyphRange = (g: number): [number, number] | null => {
    if (g < 0 || g >= numGlyphs) return null;
    const a = locaLong ? u32(loca.offset + g * 4) : u16(loca.offset + g * 2) * 2;
    const b = locaLong ? u32(loca.offset + g * 4 + 4) : u16(loca.offset + g * 2 + 2) * 2;
    if (b <= a || a + 10 > glyf.length) return null;
    return [glyf.offset + a, glyf.offset + Math.min(b, glyf.length)];
  };

  const cache = new Map<number, Glyph>();
  const readGlyph = (g: number, depth: number): Glyph => {
    const cached = cache.get(g);
    if (cached) return cached;
    const result: Glyph = { contours: [] };
    const range = glyphRange(g);
    if (range && depth <= MAX_COMPOSITE_DEPTH) {
      let o = range[0];
      const nContours = i16(o);
      o += 10;
      if (nContours >= 0) {
        const ends: number[] = [];
        for (let i = 0; i < nContours; i++) ends.push(u16(o + i * 2));
        o += nContours * 2;
        const nPoints = nContours === 0 ? 0 : ends[nContours - 1]! + 1;
        const instrLen = u16(o);
        o += 2 + instrLen;
        const flags: number[] = [];
        while (flags.length < nPoints) {
          const f = view.getUint8(o++);
          flags.push(f);
          if (f & 8) {
            let rep = view.getUint8(o++);
            while (rep-- > 0 && flags.length < nPoints) flags.push(f);
          }
        }
        const xs: number[] = [];
        let x = 0;
        for (const f of flags) {
          if (f & 2) {
            const d = view.getUint8(o++);
            x += f & 16 ? d : -d;
          } else if (!(f & 16)) {
            x += i16(o);
            o += 2;
          }
          xs.push(x);
        }
        const ys: number[] = [];
        let y = 0;
        for (const f of flags) {
          if (f & 4) {
            const d = view.getUint8(o++);
            y += f & 32 ? d : -d;
          } else if (!(f & 32)) {
            y += i16(o);
            o += 2;
          }
          ys.push(y);
        }
        let start = 0;
        for (const end of ends) {
          const pts: Point[] = [];
          for (let i = start; i <= end; i++) pts.push({ x: xs[i]!, y: ys[i]!, on: (flags[i]! & 1) === 1 });
          if (pts.length > 0) result.contours.push(pts);
          start = end + 1;
        }
      } else {
        // composito
        let more = true;
        while (more) {
          const flag = u16(o);
          const child = u16(o + 2);
          o += 4;
          let dx: number;
          let dy: number;
          if (flag & 1) {
            dx = i16(o);
            dy = i16(o + 2);
            o += 4;
          } else {
            dx = view.getInt8(o);
            dy = view.getInt8(o + 1);
            o += 2;
          }
          if (!(flag & 2)) {
            dx = 0; // allineamento per punti non supportato: il glifo resta senza spostamento
            dy = 0;
          }
          let a = 1, b = 0, c = 0, d = 1;
          const f2 = (p: number) => i16(p) / 16384;
          if (flag & 8) {
            a = d = f2(o);
            o += 2;
          } else if (flag & 0x40) {
            a = f2(o);
            d = f2(o + 2);
            o += 4;
          } else if (flag & 0x80) {
            a = f2(o);
            b = f2(o + 2);
            c = f2(o + 4);
            d = f2(o + 6);
            o += 8;
          }
          const sub = readGlyph(child, depth + 1);
          for (const contour of sub.contours) {
            result.contours.push(contour.map((p) => ({ x: a * p.x + c * p.y + dx, y: b * p.x + d * p.y + dy, on: p.on })));
          }
          more = (flag & 0x20) !== 0;
        }
      }
    }
    cache.set(g, result);
    return result;
  };

  // cmap
  const cmap = need('cmap').offset;
  const nSub = u16(cmap + 2);
  let sub4 = -1;
  let sub12 = -1;
  for (let i = 0; i < nSub; i++) {
    const platform = u16(cmap + 4 + i * 8);
    const encoding = u16(cmap + 6 + i * 8);
    const off = cmap + u32(cmap + 8 + i * 8);
    const format = u16(off);
    if (format === 12 && (platform === 3 && encoding === 10 || platform === 0)) sub12 = off;
    if (format === 4 && (platform === 3 && encoding === 1 || platform === 0) && sub4 < 0) sub4 = off;
  }
  if (sub4 < 0 && sub12 < 0) throw new Error('Font non valido: nessuna mappa dei caratteri Unicode utilizzabile.');

  const glyphIndex = (cp: number): number => {
    if (sub12 >= 0) {
      const n = u32(sub12 + 12);
      let lo = 0, hi = n - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const g = sub12 + 16 + mid * 12;
        const s = u32(g), e = u32(g + 4);
        if (cp < s) hi = mid - 1;
        else if (cp > e) lo = mid + 1;
        else return u32(g + 8) + (cp - s);
      }
      if (sub4 < 0) return 0;
    }
    if (sub4 >= 0 && cp <= 0xffff) {
      const segX2 = u16(sub4 + 6);
      const endO = sub4 + 14;
      const startO = endO + segX2 + 2;
      const deltaO = startO + segX2;
      const rangeO = deltaO + segX2;
      for (let i = 0; i < segX2; i += 2) {
        if (cp > u16(endO + i)) continue;
        const start = u16(startO + i);
        if (cp < start) return 0;
        const ro = u16(rangeO + i);
        if (ro === 0) return (cp + i16(deltaO + i)) & 0xffff;
        const gi = u16(rangeO + i + ro + (cp - start) * 2);
        return gi === 0 ? 0 : (gi + i16(deltaO + i)) & 0xffff;
      }
    }
    return 0;
  };

  const glyphsOf = (text: string): number[] => Array.from(text, (ch) => glyphIndex(ch.codePointAt(0)!));

  const getAdvanceWidth = (text: string, fontSize: number, options: RenderOptions): number => {
    const scale = fontSize / unitsPerEm;
    let w = 0;
    for (const g of glyphsOf(text)) w += advance(g) * scale + options.letterSpacing * fontSize;
    return w;
  };

  const getPath = (text: string, x: number, y: number, fontSize: number, options: RenderOptions): { commands: PathCommand[] } => {
    const scale = fontSize / unitsPerEm;
    const commands: PathCommand[] = [];
    let pen = x;
    for (const g of glyphsOf(text)) {
      const px = (p: Point) => pen + p.x * scale;
      const py = (p: Point) => y - p.y * scale;
      for (const contour of readGlyph(g, 0).contours) emitContour(contour, px, py, commands);
      pen += advance(g) * scale + options.letterSpacing * fontSize;
    }
    return { commands };
  };

  const hasGlyph = (cp: number): boolean => glyphIndex(cp) > 0;
  return { unitsPerEm, ascender, descender, numGlyphs, glyphIndex, hasGlyph, getAdvanceWidth, getPath, meta: readMeta(view, tables) };
}

/** Legge nomi e licenza. Non lancia mai: le tabelle assenti o malformate danno stringhe vuote. */
function readMeta(view: DataView, tables: Map<string, { offset: number; length: number }>): FontMeta {
  const meta: FontMeta = { family: '', subfamily: '', fullName: '', copyright: '', license: '', licenseUrl: '', fsType: null };
  try {
    const os2 = tables.get('OS/2');
    if (os2 && os2.length >= 10) meta.fsType = view.getUint16(os2.offset + 8);
    const nm = tables.get('name');
    if (nm && nm.length >= 6) {
      const count = view.getUint16(nm.offset + 2);
      const storage = nm.offset + view.getUint16(nm.offset + 4);
      const best = new Map<number, { score: number; text: string }>();
      for (let i = 0; i < count; i++) {
        const r = nm.offset + 6 + i * 12;
        if (r + 12 > nm.offset + nm.length) break;
        const platform = view.getUint16(r);
        const lang = view.getUint16(r + 4);
        const id = view.getUint16(r + 6);
        const len = view.getUint16(r + 8);
        const off = storage + view.getUint16(r + 10);
        if (off + len > view.byteLength || ![0, 1, 2, 4, 5, 13, 14].includes(id)) continue;
        let text = '';
        if (platform === 3 || platform === 0) for (let k = 0; k + 1 < len; k += 2) text += String.fromCharCode(view.getUint16(off + k));
        else if (platform === 1) for (let k = 0; k < len; k++) text += String.fromCharCode(view.getUint8(off + k));
        else continue;
        // preferenza: Windows inglese (0x409), poi qualunque Windows, poi Mac
        const score = platform === 3 && lang === 0x409 ? 3 : platform === 3 ? 2 : 1;
        const cur = best.get(id);
        if (!cur || score > cur.score) best.set(id, { score, text: text.trim() });
      }
      meta.family = best.get(1)?.text ?? '';
      meta.subfamily = best.get(2)?.text ?? '';
      meta.fullName = best.get(4)?.text ?? '';
      meta.copyright = best.get(0)?.text ?? '';
      meta.license = best.get(13)?.text ?? '';
      meta.licenseUrl = best.get(14)?.text ?? '';
    }
  } catch {
    // metadati non leggibili: restano vuoti
  }
  return meta;
}

/** Converte un contorno TrueType (punti on/off-curve quadratici) in comandi M/L/Q/Z. */
function emitContour(pts: Point[], px: (p: Point) => number, py: (p: Point) => number, out: PathCommand[]): void {
  const n = pts.length;
  if (n < 2) return;
  const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
  let startIdx = pts.findIndex((p) => p.on);
  let start: Point;
  let seq: Point[];
  if (startIdx >= 0) {
    start = pts[startIdx]!;
    seq = [...pts.slice(startIdx + 1), ...pts.slice(0, startIdx)];
  } else {
    start = mid(pts[0]!, pts[n - 1]!);
    seq = pts.slice();
    startIdx = -1;
  }
  out.push({ type: 'M', x: px(start), y: py(start) });
  let ctrl: Point | null = null;
  for (const p of seq) {
    if (p.on) {
      if (ctrl) out.push({ type: 'Q', x1: px(ctrl), y1: py(ctrl), x: px(p), y: py(p) });
      else out.push({ type: 'L', x: px(p), y: py(p) });
      ctrl = null;
    } else {
      if (ctrl) {
        const m = mid(ctrl, p);
        out.push({ type: 'Q', x1: px(ctrl), y1: py(ctrl), x: px(m), y: py(m) });
      }
      ctrl = p;
    }
  }
  if (ctrl) out.push({ type: 'Q', x1: px(ctrl), y1: py(ctrl), x: px(start), y: py(start) });
  out.push({ type: 'Z' });
}
