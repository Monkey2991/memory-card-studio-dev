/**
 * Flusso applicativo dei supporti (Fase 4), indipendente dall'interfaccia: un'UI deve solo
 * chiamare queste funzioni. Nessuna geometria nuova: riusa `buildTableStand`, `buildWallMount`,
 * `buildEasel` e `buildSupportComponents`.
 *
 *  - `SUPPORT_PARAMS`: i parametri di ogni supporto (etichetta, unità, valore iniziale) per costruire i campi.
 *  - `planSupport`: valida, costruisce e controlla; restituisce SEMPRE un esito esplicito, mai eccezioni.
 *  - `checkExport`: elenco delle verifiche geometriche prima dell'esportazione.
 *
 * Le verifiche sono GEOMETRICHE (shell chiuse, orientate, nel volume di stampa): non dicono che il
 * pezzo sia stampabile con successo; per questo il testo non parla mai di "pronto per la stampa".
 */
import { ProfileError } from '../geometry/triangulate.ts';
import {
  type CardDims,
  type SupportKind,
  type SupportModel,
  BED_SIZE,
  SupportError,
} from '../geometry/supports/common.ts';
import { EASEL_DEFAULTS, buildEasel, validateEasel } from '../geometry/supports/easelStand.ts';
import { PEG_DEFAULTS, PEG_VARIANTS, buildPegEasel, validatePegEasel } from '../geometry/supports/easelPegs.ts';
import { TABLE_SLOT_DEFAULTS, buildTableSlot, validateTableSlot } from '../geometry/supports/tableSlot.ts';
import { TABLE_STAND_DEFAULTS, buildTableStand, validateTableStand } from '../geometry/supports/tableStand.ts';
import { WALL_SLOT_DEFAULTS } from '../geometry/supports/wallSlot.ts';
import {
  type PrintOrientation,
  type SupportComponents,
  buildSupportComponents,
} from '../geometry/supports/components.ts';

// ---------------------------------------------------------------------------------------------
// Parametri esposti
// ---------------------------------------------------------------------------------------------

export type ParamValue = number | string;

export interface ParamSpec {
  key: string;
  label: string;
  unit: 'mm' | '°' | '';
  /** Valore iniziale (quello del modulo geometrico). */
  default: ParamValue;
  /** Il campo accetta anche "auto". */
  allowAuto: boolean;
  /** Valori ammessi per i parametri a scelta. */
  options?: readonly string[];
}

const labelsOf = <T extends object>(defaults: Readonly<T>, labels: Record<keyof T, [string, ParamSpec['unit']]>, options: Partial<Record<keyof T, readonly string[]>> = {}): ParamSpec[] =>
  (Object.keys(defaults) as (keyof T & string)[]).map((key) => {
    const value = defaults[key] as unknown as ParamValue;
    const [label, unit] = labels[key];
    return { key, label, unit, default: value, allowAuto: value === 'auto', ...(options[key] ? { options: options[key] } : {}) };
  });

export const SUPPORT_PARAMS: Readonly<Record<SupportKind, readonly ParamSpec[]>> = {
  tavolo: labelsOf(TABLE_STAND_DEFAULTS, {
    tiltDeg: ['Inclinazione dalla verticale', '°'],
    clearance: ['Gioco per lato', 'mm'],
    minWall: ['Parete minima', 'mm'],
    gripDepth: ['Profondità di presa', 'mm'],
    floorThickness: ['Spessore del fondo', 'mm'],
    frontWall: ['Spessore labbro anteriore', 'mm'],
    rearWall: ['Spessore parete posteriore', 'mm'],
    extraFront: ['Sporgenza anteriore', 'mm'],
    extraRear: ['Sporgenza posteriore', 'mm'],
    stabilityMargin: ['Margine di stabilità', 'mm'],
    width: ['Larghezza del supporto', 'mm'],
    restHeight: ['Altezza dello schienale', 'mm'],
    restWall: ['Spessore dello schienale', 'mm'],
    restWidth: ['Larghezza dello schienale', 'mm'],
  }),
  parete: labelsOf(WALL_SLOT_DEFAULTS, {
    screwHeadDiameter: ['Diametro testa vite', 'mm'],
    screwShankDiameter: ['Diametro gambo vite', 'mm'],
    screwHeadHeight: ['Altezza testa vite', 'mm'],
    clearance: ['Gioco per lato', 'mm'],
    lipThickness: ['Spessore strato di ritenuta', 'mm'],
    floor: ['Fondo pieno verso il fronte', 'mm'],
    slotLength: ['Lunghezza della fessura', 'mm'],
    screwSpacing: ['Distanza tra le viti', 'mm'],
    topMargin: ['Distanza dal bordo superiore', 'mm'],
    slot1X: ['Asola 1: posizione X dal bordo sinistro', 'mm'],
    slot1Y: ['Asola 1: altezza dal bordo inferiore', 'mm'],
    slot2X: ['Asola 2: posizione X dal bordo sinistro', 'mm'],
    slot2Y: ['Asola 2: altezza dal bordo inferiore', 'mm'],
    minWall: ['Parete minima dal bordo', 'mm'],
  }),
  cavalletto: labelsOf(EASEL_DEFAULTS, {
    tiltDeg: ['Inclinazione dalla verticale', '°'],
    clearance: ['Gioco per lato', 'mm'],
    minWall: ['Parete minima', 'mm'],
    propSpan: ['Distanza tra i puntelli', 'mm'],
    propWidth: ['Larghezza dei puntelli', 'mm'],
    restHeight: ['Altezza dei puntelli', 'mm'],
    floorThickness: ['Spessore del piedistallo', 'mm'],
    lipHeight: ['Altezza del ritegno anteriore', 'mm'],
    lipWall: ['Spessore del ritegno', 'mm'],
    stabilityMargin: ['Margine di stabilità', 'mm'],
  }),
  fessura: labelsOf(TABLE_SLOT_DEFAULTS, {
    tiltDeg: ['Inclinazione della fessura', '°'],
    slotWidth: ['Larghezza della fessura', 'mm'],
    tolerance: ['Tolleranza per lato', 'mm'],
    slotDepth: ['Profondità della fessura', 'mm'],
    floorThickness: ['Spessore del fondo', 'mm'],
    frontWall: ['Parete davanti alla fessura', 'mm'],
    rearWall: ['Parete dietro la fessura', 'mm'],
    sideWall: ['Pareti laterali', 'mm'],
    cornerRadius: ['Raggio degli angoli', 'mm'],
    baseWidth: ['Larghezza della base', 'mm'],
    baseDepth: ['Profondità della base', 'mm'],
    baseHeight: ['Altezza della base', 'mm'],
    minWall: ['Parete minima', 'mm'],
    stabilityMargin: ['Margine di stabilità', 'mm'],
  }),
  incastro: labelsOf(
    PEG_DEFAULTS,
    {
      variant: ['Variante (attrito / gravità)', ''],
      tiltDeg: ['Inclinazione dalla verticale', '°'],
      tolerance: ['Tolleranza per lato', 'mm'],
      ribInterference: ['Interferenza nervature', 'mm'],
      legSpan: ['Distanza tra le gambe', 'mm'],
      legThickness: ['Spessore delle gambe', 'mm'],
      pegWidth: ['Larghezza della spina', 'mm'],
      pegHeight: ['Altezza della spina', 'mm'],
      pegY: ['Quota della spina dal bordo inferiore', 'mm'],
      socketDepth: ['Profondità degli incavi', 'mm'],
      residualWall: ['Parete residua davanti all\'incavo', 'mm'],
      travel: ['Corsa della serratura (gravità)', 'mm'],
      memberWidth: ['Larghezza dei montanti', 'mm'],
      topWidth: ['Larghezza della sommità', 'mm'],
      minWall: ['Parete minima', 'mm'],
      stabilityMargin: ['Margine di stabilità', 'mm'],
    },
    { variant: PEG_VARIANTS },
  ),
};

/** Parti che devono esistere in ogni supporto (identificativi dei moduli geometrici). */
export const EXPECTED_PART_IDS: Readonly<Record<SupportKind, readonly string[]>> = {
  tavolo: ['tavolo'],
  parete: [],
  cavalletto: ['cavalletto'],
  fessura: ['fessura'],
  incastro: ['gamba-sinistra', 'gamba-destra'],
};

// ---------------------------------------------------------------------------------------------
// Verifiche prima dell'esportazione
// ---------------------------------------------------------------------------------------------

export type CheckStatus = 'ok' | 'avviso' | 'errore';
export interface ExportCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface ExportReadiness {
  checks: ExportCheck[];
  /** Vero se nessuna verifica è in errore: l'esportazione è consentita. Non significa "pronto per la stampa". */
  canExport: boolean;
  /** Testo prudente da mostrare all'utente. */
  summary: string;
}

const mm = (v: number): string => v.toFixed(1);

/** Esegue le verifiche geometriche su un supporto già convertito in parti. */
export function checkExport(c: SupportComponents): ExportReadiness {
  const checks: ExportCheck[] = [];
  const add = (id: string, label: string, status: CheckStatus, detail: string) => checks.push({ id, label, status, detail });

  const expected = EXPECTED_PART_IDS[c.kind];
  const ids = c.parts.map((p) => p.id);
  const missing = expected.filter((id) => !ids.includes(id));
  const extra = ids.filter((id) => !expected.includes(id));
  add(
    'parti',
    'Parti presenti',
    missing.length === 0 && extra.length === 0 ? 'ok' : 'errore',
    missing.length === 0 && extra.length === 0
      ? `${ids.length} parti: ${ids.join(', ')}.`
      : `Parti mancanti: ${missing.join(', ') || 'nessuna'}; non previste: ${extra.join(', ') || 'nessuna'}.`,
  );

  const finite = c.parts.every((p) => p.report.finite);
  add('finito', 'Coordinate valide', finite ? 'ok' : 'errore', finite ? 'Tutte le coordinate sono numeri finiti.' : 'Coordinate non valide (NaN o indici fuori intervallo).');
  const open = c.parts.filter((p) => !p.report.watertight || p.report.nonManifoldEdges !== 0);
  add('chiusa', 'Shell chiuse', open.length === 0 ? 'ok' : 'errore', open.length === 0 ? 'Ogni parte è una superficie chiusa.' : `Parti non chiuse o non manifold: ${open.map((p) => p.id).join(', ')}.`);
  const degenerate = c.parts.filter((p) => p.report.degenerate !== 0);
  add('degeneri', 'Triangoli degeneri', degenerate.length === 0 ? 'ok' : 'errore', degenerate.length === 0 ? 'Nessun triangolo degenere.' : `Triangoli degeneri in: ${degenerate.map((p) => p.id).join(', ')}.`);
  const inverted = c.parts.filter((p) => !(p.report.volume > 0));
  add('orientamento', 'Orientamento delle facce', inverted.length === 0 ? 'ok' : 'errore', inverted.length === 0 ? 'Volume positivo: facce verso l\'esterno.' : `Volume nullo o negativo in: ${inverted.map((p) => p.id).join(', ')}.`);

  const [w, d, h] = c.size;
  const fits = w <= BED_SIZE && d <= BED_SIZE && h <= BED_SIZE;
  add('piatto', 'Ingombro sul piatto', fits ? 'ok' : 'errore', `${mm(w)} × ${mm(d)} × ${mm(h)} mm (piatto ${BED_SIZE} × ${BED_SIZE} mm, altezza massima ${BED_SIZE} mm).`);

  // Unione: si misura sulla mesh esportata (componenti connesse per vertici condivisi), non si assume.
  if (c.independent) {
    const ok = c.componentCount === c.parts.length;
    add(
      'unione',
      'Pezzi indipendenti',
      ok ? 'ok' : 'errore',
      ok
        ? `${c.parts.length} pezzi separati, voluti dal progetto: ognuno è un solido unico chiuso (${c.componentCount} componenti connesse verificate sulla mesh). Si stampano separatamente e non vanno uniti.`
        : `Ogni pezzo dovrebbe essere un solido unico: trovate ${c.componentCount} componenti per ${c.parts.length} pezzi.`,
    );
  } else if (c.componentCount === 1 && c.parts.length === 1) {
    add('unione', 'Unione delle parti', 'ok', c.fused ? 'Le parti del supporto sono fuse in un solo solido chiuso (1 componente connessa verificata sulla mesh).' : 'Un solo pezzo (1 componente connessa).');
  } else {
    add(
      'unione',
      'Unione delle parti',
      'avviso',
      `Il supporto resta in ${c.componentCount} componenti connesse (${c.parts.length} shell): non è un unico solido${c.relation === 'sovrapposte' ? ', le shell si sovrappongono' : ''}. Nessuna unione booleana riuscita.`,
    );
  }
  if (c.modelWarnings.length > 0) add('avvisi', 'Avvisi sul supporto', 'avviso', c.modelWarnings.join(' '));

  const canExport = checks.every((k) => k.status !== 'errore');
  const warn = checks.some((k) => k.status === 'avviso');
  return {
    checks,
    canExport,
    summary: canExport
      ? `Verifiche geometriche superate${warn ? ' con avvisi' : ''}. Non è una garanzia di stampabilità: controlla il risultato nello slicer.`
      : 'Esportazione bloccata: almeno una verifica geometrica è fallita.',
  };
}

// ---------------------------------------------------------------------------------------------
// Piano del supporto
// ---------------------------------------------------------------------------------------------

export interface SupportRequest {
  kind: SupportKind;
  card: CardDims;
  /** Solo parametri noti di `SUPPORT_PARAMS[kind]`; quelli omessi usano il valore iniziale. */
  params?: Readonly<Record<string, ParamValue>>;
  /** Colore "#RRGGBB" obbligatorio. */
  color: string;
  orientation?: PrintOrientation;
}

export type SupportOutcome =
  | { ok: true; model: SupportModel; components: SupportComponents; readiness: ExportReadiness; warnings: string[] }
  | { ok: false; errors: string[] };

const VALIDATORS = { tavolo: validateTableStand, cavalletto: validateEasel, fessura: validateTableSlot, incastro: validatePegEasel } as const;
const BUILDERS = { tavolo: buildTableStand, cavalletto: buildEasel, fessura: buildTableSlot, incastro: buildPegEasel } as const;
const DEFAULTS = { tavolo: TABLE_STAND_DEFAULTS, cavalletto: EASEL_DEFAULTS, fessura: TABLE_SLOT_DEFAULTS, incastro: PEG_DEFAULTS } as const;
type BuiltKind = keyof typeof BUILDERS;

/** Errori dei parametri del fissaggio a parete (scavato nella card, quindi senza pezzo separato). */
export const checkSupportParams = checkParams;

/** Controlla i parametri contro l'elenco noto: chiavi sconosciute o tipi sbagliati sono errori esplicativi. */
function checkParams(kind: SupportKind, params: Readonly<Record<string, ParamValue>>): string[] {
  const specs = new Map(SUPPORT_PARAMS[kind].map((s) => [s.key, s]));
  const errors: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    const spec = specs.get(key);
    if (!spec) {
      errors.push(`Parametro sconosciuto: "${key}".`);
      continue;
    }
    if (spec.options) {
      if (!spec.options.includes(String(value))) errors.push(`${spec.label}: valore "${String(value)}" non ammesso (${spec.options.join(', ')}).`);
    } else if (value === 'auto') {
      if (!spec.allowAuto) errors.push(`${spec.label}: "auto" non è ammesso.`);
    } else if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push(`${spec.label}: serve un numero${spec.allowAuto ? ' oppure "auto"' : ''}.`);
    }
  }
  return errors;
}

/** Spiega un'eccezione dei moduli geometrici in modo comprensibile. Non nasconde mai il messaggio originale. */
function explain(e: unknown): string {
  if (e instanceof SupportError) {
    const head = {
      'scheda-non-valida': 'Scheda non valida',
      'parametro-non-valido': 'Parametri non validi',
      'geometria-non-realizzabile': 'Supporto non realizzabile',
      'non-stabile': 'Supporto non stabile',
    }[e.code];
    return `${head}: ${e.message}`;
  }
  if (e instanceof ProfileError) return `Profilo non triangolabile (${e.code}): ${e.message}`;
  return `Errore imprevisto: ${e instanceof Error ? e.message : String(e)}`;
}

/** Valida, costruisce e controlla un supporto. Non lancia eccezioni. */
export function planSupport(req: SupportRequest): SupportOutcome {
  if (req.kind === 'parete') return { ok: false, errors: ['Il fissaggio a parete è scavato nella card e non è un pezzo separato: si costruisce insieme alla card (planModel).'] };
  const params = req.params ?? {};
  const paramErrors = checkParams(req.kind, params);
  if (paramErrors.length > 0) return { ok: false, errors: paramErrors };
  const merged = { ...DEFAULTS[req.kind as BuiltKind], ...params } as never;
  // Problemi di scheda e parametri, tutti insieme e con le parole dei moduli geometrici.
  const issues = (VALIDATORS[req.kind as BuiltKind] as (c: CardDims, p: never) => string[])(req.card, merged);
  if (issues.length > 0) return { ok: false, errors: issues };
  try {
    const model = (BUILDERS[req.kind as BuiltKind] as (c: CardDims, p?: Record<string, ParamValue>) => SupportModel)(req.card, { ...params });
    const components = buildSupportComponents(model, { color: req.color, orientation: req.orientation });
    const readiness = checkExport(components);
    return { ok: true, model, components, readiness, warnings: components.warnings };
  } catch (e) {
    return { ok: false, errors: [explain(e)] };
  }
}
