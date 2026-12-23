/**
 * Stato del documento (Fase 6): progetto, impostazioni dei supporti e operazioni di modifica.
 *
 * Funzioni pure e senza DOM: ogni operazione restituisce un nuovo `Doc` e non modifica l'ingresso.
 * L'interfaccia chiama queste funzioni e la geometria (Fasi 1–5) legge solo `Doc`: non esiste uno
 * stato parallelo per l'anteprima.
 */
import { cardDefaults, CARD_PRESETS, emptyDesign, newElementId } from '../domain/defaults.ts';
import { TEMPLATES } from '../domain/templates.ts';
import type { BorderSettings, CardSettings, Design, DesignElement, FrameSettings } from '../domain/types.ts';
import { HEART_ASPECT, STAR_ASPECT } from '../geometry/shapes.ts';
import type { SupportKind } from '../geometry/supports/common.ts';
import { CARD_LIMITS } from '../geometry/supports/common.ts';
import type { PrintOrientation } from '../geometry/supports/components.ts';
import { SUPPORT_PARAMS, type ParamValue } from './supportWorkflow.ts';

export const SUPPORT_KINDS: readonly SupportKind[] = ['tavolo', 'fessura', 'parete', 'cavalletto', 'incastro'];

export const SUPPORT_LABELS: Readonly<Record<SupportKind, string>> = {
  tavolo: 'Supporto da tavolo',
  parete: 'Fissaggio a parete',
  cavalletto: 'Cavalletto rimovibile',
  fessura: 'Base con fessura inclinata',
  incastro: 'Cavalletti a incastro',
};

/** Impostazioni di un supporto. Il colore è sempre esplicito: i moduli geometrici non ne hanno uno predefinito. */
export interface SupportSetting {
  enabled: boolean;
  color: string;
  /** Solo i parametri cambiati rispetto ai valori iniziali del modulo geometrico. */
  params: Record<string, ParamValue>;
  orientation?: PrintOrientation;
}

export type SupportSettings = Record<SupportKind, SupportSetting>;

/** Colore iniziale proposto dall'interfaccia (scelta dell'app, non dei moduli geometrici). */
export const INITIAL_SUPPORT_COLOR = '#6B7280';

export const defaultSupports = (): SupportSettings => ({
  tavolo: { enabled: false, color: INITIAL_SUPPORT_COLOR, params: {} },
  parete: { enabled: false, color: INITIAL_SUPPORT_COLOR, params: {} },
  cavalletto: { enabled: false, color: INITIAL_SUPPORT_COLOR, params: {} },
  fessura: { enabled: false, color: INITIAL_SUPPORT_COLOR, params: {} },
  incastro: { enabled: false, color: INITIAL_SUPPORT_COLOR, params: {} },
});

export interface Doc {
  name: string;
  category: string;
  templateId: string | null;
  design: Design;
  supports: SupportSettings;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

// ---------------------------------------------------------------------------------------------
// Supporti: lettura sicura da un file
// ---------------------------------------------------------------------------------------------

/**
 * Legge le impostazioni dei supporti da un valore sconosciuto (campo `supports` del `.mcs.json`).
 * Ciò che non è valido viene scartato SEGNALANDOLO: nulla sparisce in silenzio.
 */
export function sanitizeSupports(raw: unknown): { supports: SupportSettings; warnings: string[] } {
  const supports = defaultSupports();
  const warnings: string[] = [];
  if (raw === undefined || raw === null) return { supports, warnings };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { supports, warnings: ['Impostazioni dei supporti non leggibili: usati i valori iniziali.'] };
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!SUPPORT_KINDS.includes(key as SupportKind)) warnings.push(`Supporto sconosciuto nel file: "${key}" ignorato.`);
  }
  for (const kind of SUPPORT_KINDS) {
    const entry = record[kind];
    if (entry === undefined) continue;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      warnings.push(`Supporto "${kind}": impostazioni non leggibili, usati i valori iniziali.`);
      continue;
    }
    const e = entry as Record<string, unknown>;
    const target = supports[kind];
    if (typeof e.enabled === 'boolean') target.enabled = e.enabled;
    else if (e.enabled !== undefined) warnings.push(`Supporto "${kind}": "enabled" non valido, ignorato.`);
    if (typeof e.color === 'string' && HEX.test(e.color)) target.color = e.color.toUpperCase();
    else if (e.color !== undefined) warnings.push(`Supporto "${kind}": colore non valido, usato quello iniziale.`);
    if (e.orientation === 'in-uso' || e.orientation === 'di-fianco') target.orientation = e.orientation;
    else if (e.orientation !== undefined) warnings.push(`Supporto "${kind}": orientamento non valido, ignorato.`);
    if (e.params !== undefined) {
      if (typeof e.params !== 'object' || e.params === null || Array.isArray(e.params)) {
        warnings.push(`Supporto "${kind}": parametri non leggibili, usati i valori iniziali.`);
      } else {
        const specs = new Map(SUPPORT_PARAMS[kind].map((s) => [s.key, s]));
        for (const [k, v] of Object.entries(e.params as Record<string, unknown>)) {
          const spec = specs.get(k);
          if (!spec) warnings.push(`Supporto "${kind}": parametro sconosciuto "${k}" ignorato.`);
          else if (typeof v === 'number' && Number.isFinite(v)) target.params[k] = v;
          else if (typeof v === 'string' && (spec.options?.includes(v) || (v === 'auto' && spec.allowAuto))) target.params[k] = v;
          else warnings.push(`Supporto "${kind}": valore non valido per "${spec.label}", usato quello iniziale.`);
        }
      }
    }
  }
  return { supports, warnings };
}

// ---------------------------------------------------------------------------------------------
// Documenti
// ---------------------------------------------------------------------------------------------

export function newDoc(): Doc {
  return { name: 'Nuova card', category: 'eventi', templateId: null, design: emptyDesign(), supports: defaultSupports() };
}

export function docFromTemplate(id: string): Doc | null {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return null;
  return { name: t.name, category: t.category, templateId: t.id, design: t.build(), supports: defaultSupports() };
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const finite = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Applica una modifica alle impostazioni della card, limitando i valori a intervalli sensati. */
export function setCard(doc: Doc, patch: Partial<CardSettings>): Doc {
  const c = doc.design.card;
  const next: CardSettings = { ...c, ...patch };
  next.width = clamp(finite(next.width, c.width), CARD_LIMITS.minSide, CARD_LIMITS.maxSide);
  next.height = clamp(finite(next.height, c.height), CARD_LIMITS.minSide, CARD_LIMITS.maxSide);
  next.baseThickness = clamp(finite(next.baseThickness, c.baseThickness), 0.8, 8);
  next.reliefHeight = clamp(finite(next.reliefHeight, c.reliefHeight), 0.2, 4);
  next.engraveDepth = clamp(finite(next.engraveDepth, c.engraveDepth), 0.1, Math.max(0.1, next.baseThickness - 0.4));
  next.cornerRadius = clamp(finite(next.cornerRadius, c.cornerRadius), 0, Math.min(next.width, next.height) / 2);
  // Cuore e stella restano proporzionati: la dimensione modificata decide l'altra (la stella è regolare solo così).
  const aspect = next.shape === 'cuore' ? HEART_ASPECT : next.shape === 'stella' ? STAR_ASPECT : null;
  if (aspect !== null && ('shape' in patch || 'width' in patch || 'height' in patch)) {
    if ('height' in patch && !('width' in patch) && !('shape' in patch)) next.width = clamp(next.height / aspect, CARD_LIMITS.minSide, CARD_LIMITS.maxSide);
    next.height = clamp(next.width * aspect, CARD_LIMITS.minSide, CARD_LIMITS.maxSide);
    next.width = next.height / aspect;
    next.cornerRadius = clamp(finite(next.cornerRadius, c.cornerRadius), 0, Math.min(next.width, next.height) / 2);
  }
  if ('width' in patch || 'height' in patch) {
    next.preset = CARD_PRESETS.find((p) => p.w === next.width && p.h === next.height)?.id ?? 'custom';
  }
  const resized = next.width !== c.width || next.height !== c.height || next.shape !== c.shape;
  const wall = doc.supports.parete;
  const hasSlotPos = ['slot1X', 'slot1Y', 'slot2X', 'slot2Y'].some((k) => k in wall.params);
  if (resized && hasSlotPos) {
    // Cambio di formato: le asole tornano alla posizione automatica (proporzionata alla nuova card).
    const params = { ...wall.params };
    for (const k of ['slot1X', 'slot1Y', 'slot2X', 'slot2Y']) delete params[k];
    return { ...doc, design: { ...doc.design, card: next }, supports: { ...doc.supports, parete: { ...wall, params } } };
  }
  return { ...doc, design: { ...doc.design, card: next } };
}

export function setBorder(doc: Doc, patch: Partial<BorderSettings>): Doc {
  const b = { ...doc.design.card.border, ...patch };
  b.width = clamp(finite(b.width, doc.design.card.border.width), 0.4, 6);
  return setCard(doc, { border: b });
}

export function setFrame(doc: Doc, patch: Partial<FrameSettings>): Doc {
  const f = { ...doc.design.card.frame, ...patch };
  f.width = clamp(finite(f.width, doc.design.card.frame.width), 0.4, 4);
  f.inset = clamp(finite(f.inset, doc.design.card.frame.inset), 1, 20);
  return setCard(doc, { frame: f });
}

const withElements = (doc: Doc, elements: DesignElement[]): Doc => ({ ...doc, design: { ...doc.design, elements } });

export function addElement(doc: Doc, el: DesignElement): Doc {
  return withElements(doc, [...doc.design.elements, el]);
}

/** Aggiorna un elemento. Numeri non finiti vengono rifiutati (il campo resta com'era). */
export function updateElement(doc: Doc, id: string, patch: Partial<DesignElement> & Record<string, unknown>): Doc {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    clean[k] = v;
  }
  return withElements(doc, doc.design.elements.map((el) => (el.id === id ? ({ ...el, ...clean } as DesignElement) : el)));
}

export const removeElement = (doc: Doc, id: string): Doc => withElements(doc, doc.design.elements.filter((el) => el.id !== id));

export function duplicateElement(doc: Doc, id: string): { doc: Doc; newId: string | null } {
  const el = doc.design.elements.find((e) => e.id === id);
  if (!el) return { doc, newId: null };
  const copy = { ...el, id: newElementId(), name: `${el.name} (copia)`, x: el.x + 4, y: el.y + 4 } as DesignElement;
  return { doc: withElements(doc, [...doc.design.elements, copy]), newId: copy.id };
}

/** Sposta l'elemento di una posizione nell'elenco (−1 = prima, +1 = dopo). */
export function moveElement(doc: Doc, id: string, delta: -1 | 1): Doc {
  const list = [...doc.design.elements];
  const i = list.findIndex((e) => e.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return doc;
  [list[i], list[j]] = [list[j]!, list[i]!];
  return withElements(doc, list);
}

export function setSupport(doc: Doc, kind: SupportKind, patch: Partial<SupportSetting>): Doc {
  const cur = doc.supports[kind];
  return { ...doc, supports: { ...doc.supports, [kind]: { ...cur, ...patch, params: { ...(patch.params ?? cur.params) } } } };
}

export function setSupportParam(doc: Doc, kind: SupportKind, key: string, value: ParamValue | null): Doc {
  const params = { ...doc.supports[kind].params };
  if (value === null) delete params[key];
  else params[key] = value;
  return setSupport(doc, kind, { params });
}
