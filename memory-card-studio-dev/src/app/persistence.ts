/**
 * Persistenza locale e file `.mcs.json`.
 *
 * Il formato del file è quello di `export/projectFile.ts` (invariato per i campi esistenti; i supporti sono
 * un campo facoltativo). Il salvataggio locale usa un'interfaccia chiave/valore (localStorage nel browser) e
 * RILEGGE ciò che ha scritto: un errore (quota piena, archivio bloccato) è sempre restituito, mai taciuto.
 */
import { customFontsMeta } from '../domain/fontRegistry.ts';
import { INVALID_FILE_MESSAGE, parseProject, serializeProject } from '../export/projectFile.ts';
import { type Doc, sanitizeSupports } from './appState.ts';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export const DRAFT_KEY = 'mcs:draft';
export const LIBRARY_KEY = 'mcs:library';

export const docToFileText = (doc: Doc): string =>
  serializeProject({ name: doc.name, category: doc.category, template_id: doc.templateId, design: doc.design, supports: doc.supports, fonts: customFontsMeta(doc.design) });

/** Legge un `.mcs.json`. Lancia `Error(INVALID_FILE_MESSAGE)` se non è valido; gli avvisi riguardano i supporti scartati. */
export function docFromFileText(text: string): { doc: Doc; warnings: string[]; fonts: { id: string; name: string }[] } {
  const p = parseProject(text);
  const { supports, warnings } = sanitizeSupports(p.supports);
  let design = p.design;
  if ((design.card.shape as string | undefined) === 'ondulata') {
    // La forma ondulata non esiste più: la scheda diventa un rettangolo arrotondato e lo si dice.
    design = { ...design, card: { ...design.card, shape: 'rettangolo' } };
    warnings.push('La forma «Bordo ondulato» non è più disponibile: la scheda è stata trasformata in un rettangolo arrotondato.');
  }
  return { doc: { name: p.name, category: p.category, templateId: p.template_id, design, supports }, warnings, fonts: p.fonts ?? [] };
}

function writeVerified(kv: KeyValueStore, key: string, value: string): Result {
  try {
    kv.setItem(key, value);
    if (kv.getItem(key) !== value) return { ok: false, error: 'Il salvataggio locale non è stato confermato dal browser.' };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Salvataggio locale non riuscito (${e instanceof Error ? e.message : String(e)}). Esporta il progetto in un file .mcs.json per non perdere le modifiche.` };
  }
}

// Bozza automatica -----------------------------------------------------------------------------

/** `projectId`: il progetto dell'archivio a cui la bozza appartiene, così dopo un riavvio «Salva» lo aggiorna invece di duplicarlo. */
export const saveDraft = (kv: KeyValueStore, doc: Doc, projectId: string | null = null, now = new Date()): Result =>
  writeVerified(kv, DRAFT_KEY, JSON.stringify({ savedAt: now.toISOString(), projectId, file: docToFileText(doc) }));

export function loadDraft(kv: KeyValueStore): Result<{ doc: Doc; savedAt: string; projectId: string | null; warnings: string[] }> | null {
  let raw: string | null;
  try {
    raw = kv.getItem(DRAFT_KEY);
  } catch (e) {
    return { ok: false, error: `Bozza non leggibile (${e instanceof Error ? e.message : String(e)}).` };
  }
  if (raw === null) return null;
  try {
    const d = JSON.parse(raw) as { savedAt?: unknown; file?: unknown; projectId?: unknown };
    if (typeof d.file !== 'string') throw new Error('formato');
    const { doc, warnings } = docFromFileText(d.file);
    return { ok: true, doc, savedAt: typeof d.savedAt === 'string' ? d.savedAt : '', projectId: typeof d.projectId === 'string' ? d.projectId : null, warnings };
  } catch {
    return { ok: false, error: 'La bozza salvata è danneggiata e non può essere ripristinata.' };
  }
}

export const clearDraft = (kv: KeyValueStore): void => {
  try {
    kv.removeItem(DRAFT_KEY);
  } catch {
    // niente da fare: la bozza resterà e sarà proposta al prossimo avvio
  }
};

// Libreria dei progetti ------------------------------------------------------------------------

export interface LibraryEntry {
  id: string;
  name: string;
  updatedAt: string;
  file: string;
}

function readLibrary(kv: KeyValueStore): Result<{ entries: LibraryEntry[] }> {
  let raw: string | null;
  try {
    raw = kv.getItem(LIBRARY_KEY);
  } catch (e) {
    return { ok: false, error: `Archivio dei progetti non leggibile (${e instanceof Error ? e.message : String(e)}).` };
  }
  if (raw === null) return { ok: true, entries: [] };
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) throw new Error('formato');
    const entries = v.filter((e): e is LibraryEntry => !!e && typeof e === 'object' && typeof (e as LibraryEntry).id === 'string' && typeof (e as LibraryEntry).file === 'string');
    return { ok: true, entries };
  } catch {
    return { ok: false, error: 'L\'archivio dei progetti è danneggiato: i progetti non sono stati modificati. Esporta i file .mcs.json che ti servono.' };
  }
}

export const listProjects = (kv: KeyValueStore): Result<{ entries: Omit<LibraryEntry, 'file'>[] }> => {
  const r = readLibrary(kv);
  return r.ok ? { ok: true, entries: r.entries.map(({ id, name, updatedAt }) => ({ id, name, updatedAt })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) } : r;
};

/** Salva (o aggiorna, se `id` esiste) un progetto nell'archivio locale. */
export function saveProject(kv: KeyValueStore, id: string, doc: Doc, now = new Date()): Result {
  const lib = readLibrary(kv);
  if (!lib.ok) return lib; // non si sovrascrive un archivio che non si riesce a leggere
  const entry: LibraryEntry = { id, name: doc.name, updatedAt: now.toISOString(), file: docToFileText(doc) };
  const entries = [...lib.entries.filter((e) => e.id !== id), entry];
  return writeVerified(kv, LIBRARY_KEY, JSON.stringify(entries));
}

export function openProject(kv: KeyValueStore, id: string): Result<{ doc: Doc; warnings: string[] }> {
  const lib = readLibrary(kv);
  if (!lib.ok) return lib;
  const e = lib.entries.find((x) => x.id === id);
  if (!e) return { ok: false, error: 'Progetto non trovato nell\'archivio locale.' };
  try {
    return { ok: true, ...docFromFileText(e.file) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : INVALID_FILE_MESSAGE };
  }
}

export function deleteProject(kv: KeyValueStore, id: string): Result {
  const lib = readLibrary(kv);
  if (!lib.ok) return lib;
  return writeVerified(kv, LIBRARY_KEY, JSON.stringify(lib.entries.filter((e) => e.id !== id)));
}
