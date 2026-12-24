/**
 * Lettura dei file di font caricati dall'utente (Fase 8, terza parte).
 *
 * Formati supportati: TTF, OTF con contorni TrueType (`glyf`) e WOFF (versione 1, che contiene un TTF
 * compresso con zlib). NON supportati, e segnalati come tali: OTF con contorni CFF ("OTTO"), WOFF2 e
 * raccolte TTC. Il file originale non viene mai modificato né ridistribuito: dal font si leggono solo i
 * contorni dei glifi e le informazioni di denominazione e licenza.
 */
import { type FontMeta, type TtfFont, parseTtf } from './ttf.ts';

export type FontFormat = 'ttf' | 'otf' | 'woff';

export interface ReadFont {
  font: TtfFont;
  format: FontFormat;
  /** Byte del font in formato sfnt (per WOFF: già decompressi). */
  sfnt: ArrayBuffer;
}

export class FontFileError extends Error {}

const tagOf = (v: DataView, o: number): string => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new FontFileError('Questo browser non sa leggere i font WOFF: usa un file TTF.');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Converte un WOFF 1 in sfnt (TTF/OTF). */
export async function woffToSfnt(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const v = new DataView(buffer);
  if (buffer.byteLength < 44 || tagOf(v, 0) !== 'wOFF') throw new FontFileError('File WOFF non valido.');
  const flavor = v.getUint32(4);
  const numTables = v.getUint16(12);
  const totalSfntSize = v.getUint32(16);
  if (numTables === 0 || numTables > 64 || totalSfntSize > 64 * 1024 * 1024) throw new FontFileError('File WOFF non valido: tabelle o dimensioni fuori intervallo.');
  const dirEnd = 44 + numTables * 20;
  if (dirEnd > buffer.byteLength) throw new FontFileError('File WOFF troncato.');
  const entries: { tag: string; data: Uint8Array; origLen: number; checksum: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    const r = 44 + i * 20;
    const off = v.getUint32(r + 4);
    const comp = v.getUint32(r + 8);
    const orig = v.getUint32(r + 12);
    if (off + comp > buffer.byteLength || orig > 64 * 1024 * 1024) throw new FontFileError('File WOFF non valido: tabella fuori dal file.');
    const raw = new Uint8Array(buffer, off, comp);
    let data: Uint8Array;
    if (comp < orig) {
      try {
        data = await inflate(raw);
      } catch (e) {
        if (e instanceof FontFileError) throw e;
        throw new FontFileError(`File WOFF non valido: tabella ${tagOf(v, r)} non decomprimibile.`);
      }
      if (data.length !== orig) throw new FontFileError(`File WOFF non valido: la tabella ${tagOf(v, r)} ha dimensione diversa da quella dichiarata.`);
    } else data = raw.slice();
    entries.push({ tag: tagOf(v, r), data, origLen: orig, checksum: v.getUint32(r + 16) });
  }
  entries.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const headerSize = 12 + entries.length * 16;
  let size = headerSize;
  for (const e of entries) size += (e.origLen + 3) & ~3;
  const out = new Uint8Array(size);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, flavor);
  ov.setUint16(4, entries.length);
  let pow = 1;
  let log = 0;
  while (pow * 2 <= entries.length) {
    pow *= 2;
    log++;
  }
  ov.setUint16(6, pow * 16);
  ov.setUint16(8, log);
  ov.setUint16(10, entries.length * 16 - pow * 16);
  let pos = headerSize;
  entries.forEach((e, i) => {
    const r = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[r + k] = e.tag.charCodeAt(k);
    ov.setUint32(r + 4, e.checksum);
    ov.setUint32(r + 8, pos);
    ov.setUint32(r + 12, e.origLen);
    out.set(e.data, pos);
    pos += (e.origLen + 3) & ~3;
  });
  return out.buffer;
}

/**
 * Legge un file di font. `fileName` serve solo a etichettare il formato (TTF oppure OTF con contorni
 * TrueType). Lancia `FontFileError` con un messaggio comprensibile se il file non è utilizzabile.
 */
export async function readFontFile(buffer: ArrayBuffer, fileName = ''): Promise<ReadFont> {
  if (buffer.byteLength < 12) throw new FontFileError('Il file è troppo piccolo per essere un font.');
  const v = new DataView(buffer);
  const tag = tagOf(v, 0);
  let sfnt = buffer;
  let format: FontFormat;
  if (tag === 'wOF2') throw new FontFileError('I font WOFF2 non sono supportati: convertilo in TTF o WOFF (per esempio con uno strumento di conversione online) e riprova.');
  if (tag === 'ttcf') throw new FontFileError('Le raccolte di font (TTC) non sono supportate: estrai un singolo font TTF.');
  if (tag === 'OTTO') throw new FontFileError('Questo è un font OpenType con contorni CFF (.otf PostScript): non è ancora supportato. Usa un file TTF, WOFF o un OTF con contorni TrueType.');
  if (tag === 'wOFF') {
    if (v.getUint32(4) === 0x4f54544f) throw new FontFileError('Questo WOFF contiene contorni CFF (OpenType PostScript): non è ancora supportato. Usa una versione TrueType.');
    sfnt = await woffToSfnt(buffer);
    format = 'woff';
  } else if (v.getUint32(0) === 0x00010000 || tag === 'true') {
    format = /\.otf$/i.test(fileName) ? 'otf' : 'ttf';
  } else {
    throw new FontFileError('Il file non è un font riconosciuto: sono ammessi TTF, WOFF e OTF con contorni TrueType.');
  }
  let font: TtfFont;
  try {
    font = parseTtf(sfnt);
  } catch (e) {
    throw new FontFileError(e instanceof Error ? e.message : 'Font non leggibile.');
  }
  if (font.numGlyphs < 2) throw new FontFileError('Il font non contiene glifi utilizzabili.');
  return { font, format, sfnt };
}

/** Condizioni di licenza dichiarate dal font (bit di incorporamento OS/2). */
export interface LicenseVerdict {
  /** Falso se il font vieta l'incorporamento (fsType = 2): non viene accettato. */
  allowed: boolean;
  notes: string[];
}

export function licenseVerdict(meta: FontMeta): LicenseVerdict {
  const notes: string[] = [];
  const t = meta.fsType;
  if (t === null) {
    notes.push('Il font non dichiara limiti di incorporamento (manca la tabella OS/2): verifica tu la licenza.');
  } else if ((t & 0x0f) === 0x02) {
    return { allowed: false, notes: ['Il font dichiara una licenza con incorporamento VIETATO (OS/2 fsType = 2): non viene accettato per rispettare la licenza.'] };
  } else if ((t & 0x04) !== 0) {
    notes.push('La licenza del font consente solo anteprima e stampa (fsType 4): verifica che l\'uso in un oggetto stampato in 3D sia ammesso.');
  } else if ((t & 0x08) !== 0) {
    notes.push('La licenza del font consente l\'incorporamento per modifica (fsType 8): verifica che l\'uso in un oggetto stampato in 3D sia ammesso.');
  }
  if (meta.license) notes.push(`Licenza dichiarata nel font: ${meta.license.length > 160 ? meta.license.slice(0, 157) + '…' : meta.license}`);
  if (meta.licenseUrl) notes.push(`Indirizzo della licenza: ${meta.licenseUrl}`);
  notes.push('Il file del font resta sul tuo dispositivo: non viene caricato su server, né incluso nei progetti .mcs.json o negli ZIP esportati. I testi esportati in 3D sono geometria (contorni dei glifi): verifica che la licenza consenta di distribuire gli oggetti stampati.');
  return { allowed: true, notes };
}
