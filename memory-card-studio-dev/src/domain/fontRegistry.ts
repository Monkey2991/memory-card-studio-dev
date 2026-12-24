/**
 * Registro dei font (Fase 8, terza parte): font incorporati nell'app + font personalizzati caricati
 * dall'utente. Qui c'è solo la parte pura (identificatori, elenco, font mancanti); la lettura dei file è in
 * `geometry/fontFile.ts` e l'archivio persistente in `ui/fontStore.ts`.
 *
 * I file dei font personalizzati NON entrano mai nel progetto `.mcs.json`: il progetto contiene solo
 * l'identificatore (`custom:<impronta>`) e, per comodità, il nome visualizzato.
 */
import type { Design, FontInfo } from './types.ts';
import { FONTS } from './fonts.ts';

export const CUSTOM_PREFIX = 'custom:';

export const isCustomFontId = (id: string): boolean => id.startsWith(CUSTOM_PREFIX);

/** Identificatore stabile di un font personalizzato: impronta SHA-256 (primi 16 caratteri esadecimali) dei byte sfnt. */
export async function customFontId(sfnt: ArrayBuffer): Promise<string> {
  // Si fa l'impronta del CONTENUTO delle tabelle (ordinate per nome), non del file: lo stesso font in TTF e in WOFF
  // ha lo stesso identificatore anche se intestazione e riempimenti differiscono.
  const v = new DataView(sfnt);
  const n = v.getUint16(4);
  const parts: Uint8Array[] = [];
  const entries: { tag: string; off: number; len: number }[] = [];
  for (let i = 0; i < n; i++) {
    const r = 12 + i * 16;
    entries.push({ tag: String.fromCharCode(v.getUint8(r), v.getUint8(r + 1), v.getUint8(r + 2), v.getUint8(r + 3)), off: v.getUint32(r + 8), len: v.getUint32(r + 12) });
  }
  entries.sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const enc = new TextEncoder();
  for (const e of entries) {
    parts.push(enc.encode(`${e.tag}:${e.len};`), new Uint8Array(sfnt, e.off, e.len));
  }
  const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    all.set(p, pos);
    pos += p.length;
  }
  const digest = await crypto.subtle.digest('SHA-256', all);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return CUSTOM_PREFIX + hex.slice(0, 16);
}

/** Descrizione di un font personalizzato (senza i byte). */
export interface UserFont {
  id: string;
  /** Nome mostrato: famiglia del font, o nome del file se il font non lo dichiara. */
  name: string;
  family: string;
  format: 'ttf' | 'otf' | 'woff';
  fileName: string;
  fsType: number | null;
  license: string;
  licenseUrl: string;
  notes: string[];
  addedAt: string;
}

/** Elenco per il menu «Carattere»: prima i font incorporati, poi quelli personalizzati. */
export function fontOptions(userFonts: readonly UserFont[]): { id: string; label: string; custom: boolean }[] {
  return [
    ...FONTS.map((f: FontInfo) => ({ id: f.id, label: `${f.label} · ${f.style}`, custom: false })),
    ...userFonts.map((f) => ({ id: f.id, label: `${f.name} · personalizzato (${f.format.toUpperCase()})`, custom: true })),
  ];
}

/** Identificatori dei font usati dai testi visibili del progetto (in ordine di comparsa, senza doppioni). */
export function fontsUsed(design: Design): string[] {
  const ids: string[] = [];
  for (const el of design.elements) {
    if (el.type === 'text' && el.visible !== false && !ids.includes(el.font)) ids.push(el.font);
  }
  return ids;
}

/** Font usati dal progetto che non sono disponibili (né incorporati né personalizzati caricati). */
export function missingFonts(design: Design, available: ReadonlySet<string>): string[] {
  return fontsUsed(design).filter((id) => !available.has(id));
}

/** Nomi noti dei font personalizzati (id → nome), per scriverli nel `.mcs.json` accanto all'identificatore. */
const knownNames = new Map<string, string>();
export const rememberFontName = (id: string, name: string): void => void knownNames.set(id, name);
export const knownFontName = (id: string): string | undefined => knownNames.get(id);

/** Metadati dei font personalizzati usati dal progetto, da scrivere nel file. */
export function customFontsMeta(design: Design): { id: string; name: string }[] {
  return fontsUsed(design).filter(isCustomFontId).map((id) => ({ id, name: knownNames.get(id) ?? id }));
}

/** Messaggio per un font mancante, con il nome se noto. */
export function missingFontMessage(id: string, name?: string): string {
  return isCustomFontId(id)
    ? `Il font personalizzato «${name ?? knownNames.get(id) ?? id}» usato dal progetto non è installato in questo browser. Aggiungilo da «Testo → Aggiungi font personalizzato» (serve lo stesso file): finché manca, i testi che lo usano non si possono esportare.`
    : `Il carattere «${id}» non è disponibile: i testi che lo usano non si possono esportare.`;
}
