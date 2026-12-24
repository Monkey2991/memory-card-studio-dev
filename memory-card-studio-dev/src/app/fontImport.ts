/**
 * Aggiunta e rimozione dei font personalizzati (Fase 8, terza parte), senza interfaccia: legge il file,
 * controlla formato e licenza, lo salva nell'archivio e restituisce l'esito. Usata dall'app e dai test.
 */
import { type UserFont, customFontId } from '../domain/fontRegistry.ts';
import { FontFileError, licenseVerdict, readFontFile } from '../geometry/fontFile.ts';
import type { TtfFont } from '../geometry/ttf.ts';
import type { FontStore, UserFontRecord } from '../ui/fontStore.ts';

/** Dimensione massima accettata per il file del font. */
export const MAX_FONT_BYTES = 8 * 1024 * 1024;

export type AddFontResult =
  | { ok: true; record: UserFontRecord; font: TtfFont; already: boolean; notes: string[] }
  | { ok: false; error: string };

const baseName = (fileName: string): string => fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');

export async function addFontFromBytes(bytes: ArrayBuffer, fileName: string, store: FontStore, now: () => Date = () => new Date()): Promise<AddFontResult> {
  if (bytes.byteLength > MAX_FONT_BYTES) return { ok: false, error: `Il file è troppo grande (${(bytes.byteLength / 1048576).toFixed(1)} MB): il limite è ${MAX_FONT_BYTES / 1048576} MB.` };
  try {
    const read = await readFontFile(bytes, fileName);
    const verdict = licenseVerdict(read.font.meta);
    if (!verdict.allowed) return { ok: false, error: verdict.notes.join(' ') };
    const id = await customFontId(read.sfnt);
    const existing = (await store.list()).find((r) => r.id === id);
    const family = read.font.meta.family || read.font.meta.fullName || baseName(fileName);
    const name = read.font.meta.fullName && read.font.meta.fullName !== family && read.font.meta.family === '' ? read.font.meta.fullName : family;
    const notes = [...verdict.notes];
    if (!store.persistent) notes.push('Questo browser non consente l\'archivio permanente: il font resterà disponibile solo finché la pagina è aperta.');
    if (existing) return { ok: true, record: existing, font: read.font, already: true, notes: ['Questo font era già stato aggiunto.'] };
    const meta: UserFont = {
      id,
      name,
      family,
      format: read.format,
      fileName: fileName.replace(/^.*[\\/]/, ''),
      fsType: read.font.meta.fsType,
      license: read.font.meta.license,
      licenseUrl: read.font.meta.licenseUrl,
      notes,
      addedAt: now().toISOString(),
    };
    const record: UserFontRecord = { ...meta, sfnt: read.sfnt };
    await store.put(record);
    return { ok: true, record, font: read.font, already: false, notes };
  } catch (e) {
    if (e instanceof FontFileError) return { ok: false, error: e.message };
    return { ok: false, error: `Font non aggiunto: ${e instanceof Error ? e.message : String(e)}` };
  }
}
