/** Stato condiviso dell'interfaccia dei font personalizzati (piccolo store esterno, come `store`). */
import { useSyncExternalStore } from 'react';
import type { UserFont } from '../domain/fontRegistry.ts';

export interface FontUiState {
  userFonts: UserFont[];
  persistent: boolean;
  /** Famiglia CSS registrata per l'anteprima di ogni font personalizzato (solo interfaccia). */
  previews: Record<string, string>;
  status: { kind: 'ok' | 'error' | 'info'; lines: string[] } | null;
  /** Identificatori di font usati dal progetto ma non disponibili, con il nome se noto. */
  missing: { id: string; name: string }[];
}

let state: FontUiState = { userFonts: [], persistent: true, previews: {}, status: null, missing: [] };
const listeners = new Set<() => void>();

export const fontUi = {
  get: (): FontUiState => state,
  set(patch: Partial<FontUiState>): void {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => void listeners.delete(cb);
  },
  /** Azioni installate dall'App. */
  actions: {
    add: (_file: File): Promise<void> => Promise.resolve(),
    remove: (_id: string): void => undefined,
  },
};

export const useFontUi = (): FontUiState => useSyncExternalStore(fontUi.subscribe, fontUi.get);
