/**
 * Flusso del modello completo (Fase 5): progetto → card 3D reale → supporti montati → verifiche.
 *
 * Compone moduli esistenti, senza nuova geometria: `buildModel` (Fase 1), `buildCardSolid` (card reale),
 * `planSupport` (Fase 4, che usa i moduli della Fase 2), `checkSupportFit` (interferenze) e `checkExport`.
 * Non lancia eccezioni: restituisce `ok: false` con errori comprensibili. Le verifiche sono GEOMETRICHE e
 * non garantiscono la stampabilità.
 */
import type { Design } from '../domain/types.ts';
import { buildCardSolid, type CardSolid } from '../geometry/cardMesh.ts';
import { buildModel } from '../geometry/model.ts';
import { checkSupportFit, type FitReport } from '../geometry/supports/assembly.ts';
import { SupportError } from '../geometry/supports/common.ts';
import { type WallSlotPockets, buildWallSlot } from '../geometry/supports/wallSlot.ts';
import { PEG_DEFAULTS, planPegLayout } from '../geometry/supports/easelPegs.ts';
import { BED_SIZE, type CardDims, type SupportKind, cardDimsFromDesign } from '../geometry/supports/common.ts';
import type { PrintOrientation } from '../geometry/supports/components.ts';
import type { TextPathProvider } from '../geometry/textToPath.ts';
import { type ExportCheck, type ExportReadiness, type ParamValue, type SupportOutcome, checkSupportParams, planSupport } from './supportWorkflow.ts';

export interface SupportChoice {
  kind: SupportKind;
  params?: Readonly<Record<string, ParamValue>>;
  /** Colore "#RRGGBB" obbligatorio, nessun valore predefinito. */
  color: string;
  orientation?: PrintOrientation;
}

export interface ModelRequest {
  design: Design;
  name: string;
  textPath: TextPathProvider;
  supports?: readonly SupportChoice[];
}

export type PlannedSupport = Extract<SupportOutcome, { ok: true }> & { kind: SupportKind; fit: FitReport };

export type ModelOutcome =
  | {
      ok: true;
      solid: CardSolid;
      /** Dimensioni con cui sono stati costruiti i supporti (spessore massimo effettivo della card). */
      cardDims: CardDims;
      supports: PlannedSupport[];
      /** Misure dell'asola da parete scavata nella card (se scelta). */
      wallSlot?: WallSlotPockets['metrics'];
      readiness: ExportReadiness;
      warnings: string[];
    }
  | { ok: false; errors: string[] };

/** Verifiche geometriche della sola card. */
export function checkCardExport(solid: CardSolid): ExportCheck[] {
  const checks: ExportCheck[] = [];
  const add = (id: string, label: string, ok: boolean, detail: string, status: ExportCheck['status'] = ok ? 'ok' : 'errore') => checks.push({ id: `card-${id}`, label: `Card: ${label}`, status, detail });
  const names = (f: (p: CardSolid['parts'][number]) => boolean) => solid.parts.filter(f).map((p) => p.name).join(', ');

  add('parti', 'parti presenti', solid.parts.length > 0 && solid.parts[0]!.role === 'base', `${solid.parts.length} parti: base${solid.parts.length > 1 ? ` e ${solid.parts.length - 1} elementi` : ''}.`);
  const nonFinite = solid.parts.filter((p) => !p.report.finite);
  add('finito', 'coordinate valide', nonFinite.length === 0, nonFinite.length === 0 ? 'Tutte le coordinate sono finite.' : `Coordinate non valide in: ${names((p) => !p.report.finite)}.`);
  const open = solid.parts.filter((p) => !p.report.watertight || p.report.nonManifoldEdges !== 0);
  add('chiusa', 'shell chiuse', open.length === 0, open.length === 0 ? 'Ogni parte è una superficie chiusa e manifold.' : `Parti non chiuse o non manifold: ${names((p) => !p.report.watertight || p.report.nonManifoldEdges !== 0)}.`);
  const degenerate = solid.parts.filter((p) => p.report.degenerate !== 0);
  add('degeneri', 'triangoli degeneri', degenerate.length === 0, degenerate.length === 0 ? 'Nessun triangolo degenere.' : `Triangoli degeneri in: ${names((p) => p.report.degenerate !== 0)}.`);
  const inverted = solid.parts.filter((p) => !(p.report.volume > 0));
  add('orientamento', 'orientamento delle facce', inverted.length === 0, inverted.length === 0 ? 'Volume positivo: facce verso l\'esterno.' : `Volume nullo o negativo in: ${names((p) => !(p.report.volume > 0))}.`);
  const fits = solid.width <= BED_SIZE && solid.height <= BED_SIZE && solid.thickness <= BED_SIZE;
  add('piatto', 'ingombro sul piatto', fits, `${solid.width.toFixed(1)} × ${solid.height.toFixed(1)} × ${solid.thickness.toFixed(2)} mm (piatto ${BED_SIZE} mm).`);
  if (solid.blocking && solid.blocking.length > 0) add('bloccanti', 'elementi non stampabili', false, solid.blocking.join(' '));
  if (solid.warnings.length > 0) add('avvisi', 'avvisi', false, solid.warnings.join(' '), 'avviso');
  return checks;
}

const summarize = (checks: ExportCheck[]): ExportReadiness => {
  const canExport = checks.every((c) => c.status !== 'errore');
  const warn = checks.some((c) => c.status === 'avviso');
  return {
    checks,
    canExport,
    summary: canExport
      ? `Verifiche geometriche superate${warn ? ' con avvisi' : ''}. Non è una garanzia di stampabilità: controlla il risultato nello slicer.`
      : 'Esportazione bloccata: almeno una verifica geometrica è fallita.',
  };
};

/** Costruisce la card reale e i supporti scelti, li monta e li verifica. */
export function planModel(req: ModelRequest): ModelOutcome {
  let solidOutcome: ReturnType<typeof buildCardSolid>;
  let dims: CardDims;
  let slot: WallSlotPockets | undefined;
  const slotChoice = (req.supports ?? []).find((c) => c.kind === 'parete');
  if (slotChoice) {
    const bad = checkSupportParams('parete', slotChoice.params ?? {});
    if (bad.length > 0) return { ok: false, errors: bad.map((m) => `Supporto parete: ${m}`) };
    try {
      const c = req.design.card;
      slot = buildWallSlot({ width: c.width, height: c.height, baseThickness: c.baseThickness }, slotChoice.params as never);
    } catch (e) {
      if (e instanceof SupportError) return { ok: false, errors: e.message.split('\n').map((m) => `Supporto parete: ${m}`) };
      throw e;
    }
  }
  let pegLayout: ReturnType<typeof planPegLayout> | undefined;
  const pegChoice = (req.supports ?? []).find((c) => c.kind === 'incastro');
  if (pegChoice) {
    const bad = checkSupportParams('incastro', pegChoice.params ?? {});
    if (bad.length > 0) return { ok: false, errors: bad.map((x) => `Supporto incastro: ${x}`) };
    try {
      const d0 = cardDimsFromDesign(req.design);
      pegLayout = planPegLayout(d0, pegChoice.params as never);
    } catch (e) {
      if (e instanceof SupportError) return { ok: false, errors: e.message.split('\n').map((x) => `Supporto incastro: ${x}`) };
      throw e;
    }
  }
  try {
    const model = buildModel(req.design, req.name, req.textPath);
    if (pegLayout) {
      const rw = (pegChoice!.params as { residualWall?: number } | undefined)?.residualWall;
      model.backSockets = { layers: pegLayout.sockets.layers, guard: pegLayout.sockets.guard, minResidual: typeof rw === 'number' ? rw : PEG_DEFAULTS.residualWall };
    }
    if (slot) model.backPockets = { lip: slot.lip, channel: slot.channel, guard: slot.guard, lipThickness: slot.lipThickness, channelDepth: slot.channelDepth };
    solidOutcome = buildCardSolid(model);
    dims = cardDimsFromDesign(req.design);
  } catch (e) {
    return { ok: false, errors: [`Progetto non convertibile in 3D: ${e instanceof Error ? e.message : String(e)}`] };
  }
  if (!solidOutcome.ok) return { ok: false, errors: solidOutcome.errors };
  const solid = solidOutcome.solid;

  const warnings = [...solid.warnings];
  // I supporti si costruiscono sulle dimensioni reali: lo spessore è quello massimo del solido.
  if (Math.abs(solid.thickness - dims.thickness) > 1e-4) {
    warnings.push(`Spessore del progetto (${dims.thickness.toFixed(2)} mm) diverso da quello del solido (${solid.thickness.toFixed(2)} mm): i supporti usano quello del solido.`);
  }
  const cardDims: CardDims = { ...dims, thickness: solid.thickness };

  const errors: string[] = [];
  const supports: PlannedSupport[] = [];
  for (const choice of req.supports ?? []) {
    if (choice.kind === 'parete') continue; // scavato nella card, nessun pezzo separato
    const plan = planSupport({ kind: choice.kind, card: cardDims, params: choice.params, color: choice.color, orientation: choice.orientation });
    if (!plan.ok) {
      errors.push(...plan.errors.map((e) => `Supporto ${choice.kind}: ${e}`));
      continue;
    }
    const fit = checkSupportFit(solid, cardDims, plan.model);
    if (!fit.fits) errors.push(...fit.errors.map((e) => `Supporto ${choice.kind}: ${e}`));
    supports.push({ ...plan, kind: choice.kind, fit });
  }
  if (errors.length > 0) return { ok: false, errors };

  const checks: ExportCheck[] = [...checkCardExport(solid)];
  if (slot) {
    const m = slot.metrics;
    checks.push({
      id: 'parete-asole',
      label: 'parete: asole nel retro della card',
      status: 'ok',
      detail: `Due asole a goccia nel retro: apertura testa ${m.headOpening.toFixed(1)} mm, fessura ${m.slotWidth.toFixed(1)} × ${m.slotLength} mm, interasse ${m.spacing.toFixed(1)} mm, profondità ${m.totalDepth.toFixed(1)} mm su ${solid.baseThickness} mm di base. Nessun supporto posteriore. Il soffitto del canale (${m.headOpening.toFixed(1)} mm) è un ponte da stampare con la card a faccia in su: controlla nello slicer. La tenuta di muro e vite non è valutata.`,
    });
  }
  for (const s of supports) {
    checks.push(...s.readiness.checks.map((c) => ({ ...c, id: `${s.kind}-${c.id}`, label: `${s.kind}: ${c.label}` })));
    checks.push({
      id: `${s.kind}-interferenze`,
      label: `${s.kind}: interferenza con la card`,
      status: 'ok',
      detail: s.model.interlock
        ? s.model.kind === 'incastro'
          ? `Spine e incavi: ${s.model.metrics.variant === 1 ? 'serratura a fungo (gravità)' : 'spine con nervature (attrito)'}, incavo profondo ${s.model.metrics.socketDepth!.toFixed(1)} mm su base ${solid.baseThickness} mm, parete residua davanti all'incavo ${s.model.metrics.residualFront!.toFixed(1)} mm (nessun foro sul fronte), tolleranza ${s.model.metrics.tolerance!.toFixed(2)} mm per lato. L'accoppiamento è verificato sulla geometria; la tenuta reale dipende dalla stampante e va provata sul pezzo stampato.`
          : 'La card si inserisce nella fessura con il gioco previsto; la base è un solido a sé (verifica geometrica).'
        : 'La card sta nello spazio del supporto e non interferisce con nessuna parte (verifica sull\'ingombro prismatico, prudente).',
    });
    for (const w of s.fit.warnings) warnings.push(`${s.kind}: ${w}`);
    for (const w of s.warnings) warnings.push(`${s.kind}: ${w}`);
  }
  return { ok: true, solid, cardDims, supports, ...(slot ? { wallSlot: slot.metrics } : {}), readiness: summarize(checks), warnings };
}
