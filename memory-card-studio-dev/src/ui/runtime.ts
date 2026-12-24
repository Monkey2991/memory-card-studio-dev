/**
 * Servizi dell'interfaccia legati al browser: font, catalogo icone, archivio locale, download, store.
 * La logica (stato, geometria, esportazione) sta in `src/app` e `src/geometry`: qui c'è solo il collegamento.
 */
import { useSyncExternalStore } from 'react';
import { type StoreSnapshot, Store } from '../app/store.ts';
import type { KeyValueStore } from '../app/persistence.ts';
import { docFromTemplate, newDoc } from '../app/appState.ts';
import { FONTS, fontUrl } from '../domain/fonts.ts';
import { createCatalog } from '../domain/iconCatalog.ts';
import { makeTextToPath, type TextPathProvider } from '../geometry/textToPath.ts';
import { parseTtf, type TtfFont } from '../geometry/ttf.ts';
import type { DownloadFile } from '../app/exporting.ts';

/** Si parte da un modello d'esempio, così l'anteprima mostra subito un modello vero. */
export const store = new Store(docFromTemplate('nascita-benvenuto') ?? newDoc());

export function useStore(): StoreSnapshot {
  return useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => cacheSnapshot(),
  );
}

let lastSnap: StoreSnapshot | null = null;
function cacheSnapshot(): StoreSnapshot {
  const s = store.snapshot;
  if (lastSnap && lastSnap.doc === s.doc && lastSnap.ui === s.ui && lastSnap.dirty === s.dirty && lastSnap.canUndo === s.canUndo && lastSnap.canRedo === s.canRedo) return lastSnap;
  lastSnap = s;
  return s;
}

export const catalog = createCatalog();

// Font -----------------------------------------------------------------------------------------

export interface FontsState {
  textPath: TextPathProvider;
  loaded: string[];
  failed: { id: string; reason: string }[];
  /** Font incorporati letti (id → font). */
  builtin: Map<string, TtfFont>;
  /** Font personalizzati attivi (id → font). */
  custom: Map<string, TtfFont>;
  /** Identificatori di tutti i font utilizzabili. */
  available: Set<string>;
}

/** Stato dei font con i personalizzati dati: ricostruisce il convertitore testo → tracciato. */
export function withCustomFonts(prev: FontsState, custom: Map<string, TtfFont>): FontsState {
  return {
    ...prev,
    custom,
    available: new Set([...prev.builtin.keys(), ...custom.keys()]),
    textPath: makeTextToPath((id) => prev.builtin.get(id) ?? custom.get(id)),
  };
}

/** Scarica e legge i font. Un font mancante è segnalato e i testi che lo usano daranno un errore esplicito. */
export async function loadFonts(base = './', fetchFn: typeof fetch = fetch): Promise<FontsState> {
  const fonts = new Map<string, TtfFont>();
  const failed: FontsState['failed'] = [];
  await Promise.all(
    FONTS.map(async (f) => {
      try {
        const res = await fetchFn(fontUrl(f.id, base));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        fonts.set(f.id, parseTtf(await res.arrayBuffer()));
      } catch (e) {
        failed.push({ id: f.id, reason: e instanceof Error ? e.message : String(e) });
      }
    }),
  );
  return { textPath: makeTextToPath((id) => fonts.get(id)), loaded: [...fonts.keys()], failed, builtin: fonts, custom: new Map(), available: new Set(fonts.keys()) };
}

// Archivio locale ------------------------------------------------------------------------------

/** localStorage se disponibile e scrivibile; altrimenti un archivio in memoria (e l'interfaccia lo segnala). */
export function browserKv(): { kv: KeyValueStore; persistent: boolean } {
  try {
    const probe = '__mcs_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return { kv: window.localStorage, persistent: true };
  } catch {
    const mem = new Map<string, string>();
    return {
      kv: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) },
      persistent: false,
    };
  }
}

// Download / lettura file ----------------------------------------------------------------------

export function downloadFile(file: Pick<DownloadFile, 'name' | 'data' | 'mime'>): void {
  const url = URL.createObjectURL(new Blob([file.data], { type: file.mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const downloadText = (name: string, text: string): void =>
  downloadFile({ name, mime: 'application/json', data: new TextEncoder().encode(text) as Uint8Array<ArrayBuffer> });

export const readFileText = (file: File): Promise<string> => file.text();
