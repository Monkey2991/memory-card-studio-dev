/**
 * Store del documento: stato corrente, annulla/ripeti, modifiche non salvate e notifiche.
 * Nessun accesso al DOM: tutto ciò che serve (orologio) è iniettabile, quindi testabile in Node.
 */
import { type Doc } from './appState.ts';
import type { SupportKind } from '../geometry/supports/common.ts';

export type ViewMode = 'card' | 'uso' | 'piatto';

export interface UiState {
  selectedId: string | null;
  viewMode: ViewMode;
  /** Supporto mostrato nella vista "in uso". */
  useSupport: SupportKind;
  /** Ridimensionando con il mouse le proporzioni di icone e foto restano bloccate (come nel pannello). */
  lockAspect: boolean;
}

export interface StoreSnapshot {
  doc: Doc;
  ui: UiState;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

const HISTORY_LIMIT = 100;
const COALESCE_MS = 800;

const snapshotOf = (doc: Doc): string => JSON.stringify(doc);

export class Store {
  private doc: Doc;
  private ui: UiState = { selectedId: null, viewMode: 'card', useSupport: 'tavolo', lockAspect: true };
  private saved: string;
  private past: Doc[] = [];
  private future: Doc[] = [];
  private lastKey: string | null = null;
  private lastAt = 0;
  private readonly listeners = new Set<() => void>();

  private readonly now: () => number;

  constructor(initial: Doc, now: () => number = Date.now) {
    this.now = now;
    this.doc = initial;
    this.saved = snapshotOf(initial);
  }

  get snapshot(): StoreSnapshot {
    return { doc: this.doc, ui: this.ui, dirty: this.dirty, canUndo: this.past.length > 0, canRedo: this.future.length > 0 };
  }

  get dirty(): boolean {
    return snapshotOf(this.doc) !== this.saved;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of [...this.listeners]) fn();
  }

  /**
   * Applica una modifica. Con `coalesceKey` modifiche ravvicinate dello stesso campo (cursori, digitazione)
   * contano come un solo passo di annullamento.
   */
  commit(next: Doc, coalesceKey?: string): void {
    if (next === this.doc) return;
    const t = this.now();
    const merge = coalesceKey !== undefined && coalesceKey === this.lastKey && t - this.lastAt < COALESCE_MS && this.past.length > 0;
    if (!merge) {
      this.past.push(this.doc);
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
    }
    this.lastKey = coalesceKey ?? null;
    this.lastAt = t;
    this.future = [];
    this.doc = next;
    if (this.ui.selectedId && !next.design.elements.some((e) => e.id === this.ui.selectedId)) this.ui = { ...this.ui, selectedId: null };
    this.emit();
  }

  update(fn: (doc: Doc) => Doc, coalesceKey?: string): void {
    this.commit(fn(this.doc), coalesceKey);
  }

  undo(): void {
    const prev = this.past.pop();
    if (!prev) return;
    this.future.push(this.doc);
    this.doc = prev;
    this.lastKey = null;
    this.fixSelection();
    this.emit();
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.doc);
    this.doc = next;
    this.lastKey = null;
    this.fixSelection();
    this.emit();
  }

  private fixSelection(): void {
    if (this.ui.selectedId && !this.doc.design.elements.some((e) => e.id === this.ui.selectedId)) this.ui = { ...this.ui, selectedId: null };
  }

  /** Sostituisce il documento (nuovo, apri, importa) azzerando la cronologia. */
  load(doc: Doc, markSaved: boolean): void {
    this.doc = doc;
    this.past = [];
    this.future = [];
    this.lastKey = null;
    this.ui = { ...this.ui, selectedId: null };
    if (markSaved) this.saved = snapshotOf(doc);
    this.emit();
  }

  /** Dichiara salvato il documento corrente (dopo un salvataggio riuscito). */
  markSaved(): void {
    this.saved = snapshotOf(this.doc);
    this.emit();
  }

  setUi(patch: Partial<UiState>): void {
    this.ui = { ...this.ui, ...patch };
    this.emit();
  }
}
