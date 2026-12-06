import fs from 'node:fs';
import path from 'node:path';
import { FONTS } from '../src/domain/fonts.ts';
import { makeTextToPath } from '../src/geometry/textToPath.ts';
import { parseTtf } from '../src/geometry/ttf.ts';
import type { KeyValueStore } from '../src/app/persistence.ts';

const dir = path.join(import.meta.dirname, '..', 'public', 'fonts');

/** Fornitore di testo con i font TTF reali dell'app (gli stessi che carica il browser). */
export const realTextPath = () => {
  const fonts = new Map(
    FONTS.map((f) => {
      const b = fs.readFileSync(path.join(dir, `${f.id}.ttf`));
      return [f.id, parseTtf(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)] as const;
    }),
  );
  return makeTextToPath((id) => fonts.get(id));
};

export class MemoryKv implements KeyValueStore {
  data = new Map<string, string>();
  failWrites = false;
  silentlyDrop = false;
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => {
    if (this.failWrites) throw new Error('QuotaExceededError');
    if (!this.silentlyDrop) this.data.set(k, v);
  };
  removeItem = (k: string) => void this.data.delete(k);
}
