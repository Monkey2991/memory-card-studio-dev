/**
 * Archivio persistente dei font personalizzati (IndexedDB). I file dei font restano nel browser
 * dell'utente: non vengono inviati ad alcun server né inclusi nei progetti o negli ZIP.
 * Se IndexedDB non è disponibile (navigazione privata, politiche del browser) si ripiega su una memoria
 * volatile e `persistent` vale false: l'interfaccia lo dichiara.
 */
import type { UserFont } from '../domain/fontRegistry.ts';

export interface UserFontRecord extends UserFont {
  /** Font in formato sfnt (per i WOFF: già decompresso). */
  sfnt: ArrayBuffer;
}

export interface FontStore {
  persistent: boolean;
  list(): Promise<UserFontRecord[]>;
  put(record: UserFontRecord): Promise<void>;
  remove(id: string): Promise<void>;
}

export function memoryFontStore(persistent = false): FontStore {
  const map = new Map<string, UserFontRecord>();
  return {
    persistent,
    list: () => Promise.resolve([...map.values()].sort((a, b) => a.addedAt.localeCompare(b.addedAt))),
    put: (r) => Promise.resolve(void map.set(r.id, r)),
    remove: (id) => Promise.resolve(void map.delete(id)),
  };
}

const DB_NAME = 'mcs-fonts';
const STORE = 'fonts';

const wrap = <T,>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Errore IndexedDB'));
  });

/** Apre l'archivio IndexedDB; in caso di errore restituisce l'archivio in memoria. */
export async function openFontStore(): Promise<FontStore> {
  try {
    if (typeof indexedDB === 'undefined') return memoryFontStore();
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(STORE)) open.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    const db = await wrap(open);
    const tx = (mode: IDBTransactionMode) => db.transaction(STORE, mode).objectStore(STORE);
    // Prova di scrittura: alcuni browser aprono il database ma rifiutano le scritture.
    await wrap(tx('readwrite').put({ id: '__probe__' }));
    await wrap(tx('readwrite').delete('__probe__'));
    return {
      persistent: true,
      list: async () => ((await wrap(tx('readonly').getAll())) as UserFontRecord[]).sort((a, b) => a.addedAt.localeCompare(b.addedAt)),
      put: async (r) => void (await wrap(tx('readwrite').put(r))),
      remove: async (id) => void (await wrap(tx('readwrite').delete(id))),
    };
  } catch {
    return memoryFontStore();
  }
}
