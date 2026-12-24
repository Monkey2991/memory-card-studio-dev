/**
 * Pipeline del modello (Fase 6): documento → card reale + supporti → scene per l'anteprima.
 *
 * Esiste UN solo modello: `planModel` (Fase 5). L'anteprima legge le stesse mesh che l'esportazione
 * scrive (`plan.solid`, `plan.supports[].components`, `buildPlateParts`); qui si fanno soltanto le
 * rotazioni rigide per mostrarle (vista "in uso") e la disposizione sul piatto, senza ricalcolare la geometria.
 */
import { customFontsMeta } from '../domain/fontRegistry.ts';
import type { CardSolid } from '../geometry/cardMesh.ts';
import { bounds, type Mesh } from '../geometry/mesh.ts';
import { IDENTITY_BASIS, transformMesh } from '../geometry/meshTools.ts';
import { placeCardInSupport } from '../geometry/supports/assembly.ts';
import { BED_SIZE, type SupportKind } from '../geometry/supports/common.ts';
import { ORIENTATION_BASIS, layoutOnBed } from '../geometry/supports/components.ts';
import { supportSolids } from '../geometry/supports/components.ts';
import type { TextPathProvider } from '../geometry/textToPath.ts';
import { buildPlateParts, type ModelZipInput } from '../export/modelExport.ts';
import { type Doc, SUPPORT_KINDS, SUPPORT_LABELS } from './appState.ts';
import { type ModelOutcome, type PlannedSupport, planModel } from './modelWorkflow.ts';
import type { ExportCheck } from './supportWorkflow.ts';

export type Bounds6 = [number, number, number, number, number, number];

export interface ViewItem {
  id: string;
  label: string;
  color: string;
  group: 'card' | 'supporto';
  /** Per la card: base, rilievo o intarsio; per i supporti: l'id della parte. */
  role: string;
  /** Mesh in coordinate mondo (Z verso l'alto, mm). */
  mesh: Mesh;
}

export interface ViewScene {
  items: ViewItem[];
  bounds: Bounds6;
  /** Vero per la vista del piatto di stampa (si disegna il piatto 256 × 256 mm). */
  bed: boolean;
}

export interface Evaluation {
  /** Vero se card e supporti scelti sono stati costruiti. */
  ok: boolean;
  /** Vero se tutte le verifiche geometriche passano: l'esportazione è consentita. */
  canExport: boolean;
  summary: string;
  errors: string[];
  warnings: string[];
  checks: ExportCheck[];
  plan: ModelOutcome;
  enabledKinds: SupportKind[];
  card: ViewScene | null;
  uso: Partial<Record<SupportKind, ViewScene>>;
  piatto: ViewScene | null;
}

const sceneOf = (items: ViewItem[], bed: boolean): ViewScene => ({ items, bounds: bounds(items.map((i) => i.mesh)), bed });

function usoScene(solid: CardSolid, s: PlannedSupport): ViewScene {
  const basis = ORIENTATION_BASIS['in-uso'];
  const solids = supportSolids(s.model).sources;
  const rotated = solids.map((p) => transformMesh(p.mesh, basis));
  const b = bounds(rotated);
  const off: [number, number, number] = [-b[0], -b[1], -b[2]];
  const items: ViewItem[] = [];
  const placed = placeCardInSupport(solid, s.model);
  for (const p of placed.parts) {
    items.push({ id: `card/${p.id}`, label: p.name, color: p.color, group: 'card', role: p.role, mesh: transformMesh(p.mesh, basis, off) });
  }
  solids.forEach((part, i) => {
    items.push({ id: `${s.kind}/${part.id}`, label: `${SUPPORT_LABELS[s.kind]} – ${part.name}`, color: s.components.parts[i]!.color, group: 'supporto', role: part.id, mesh: transformMesh(rotated[i]!, IDENTITY_BASIS, off) });
  });
  return sceneOf(items, false);
}

function plateScene(plan: Extract<ModelOutcome, { ok: true }>): { scene: ViewScene | null; notes: string[] } {
  const named = plan.supports.map((s) => ({ name: SUPPORT_LABELS[s.kind], components: s.components }));
  const layout = layoutOnBed([
    { id: 'card', width: plan.solid.width, depth: plan.solid.height },
    ...named.map((s, i) => ({ id: `supporto-${i + 1}`, width: s.components.size[0], depth: s.components.size[1] })),
  ]);
  if (!layout.ok) return { scene: null, notes: [...layout.warnings, 'Card e supporti non entrano insieme nel piatto: il piatto non è mostrato né esportato.'] };
  const plate = buildPlateParts(plan.solid, named, layout);
  const ox = (BED_SIZE - plate.width) / 2;
  const oy = (BED_SIZE - plate.height) / 2;
  const items: ViewItem[] = plate.parts.map((p, i) => {
    const isCard = i < plan.solid.parts.length;
    return {
      id: `piatto/${i}`,
      label: p.name,
      color: p.color,
      group: isCard ? 'card' : 'supporto',
      role: isCard ? plan.solid.parts[i]!.role : 'supporto',
      mesh: transformMesh(p.mesh, IDENTITY_BASIS, [ox, oy, 0]),
    };
  });
  return { scene: sceneOf(items, true), notes: layout.warnings };
}

/** Valuta il documento: costruisce il modello e le scene. Non lancia eccezioni. */
export function evaluate(doc: Doc, textPath: TextPathProvider): Evaluation {
  const choices = SUPPORT_KINDS.filter((k) => doc.supports[k].enabled).map((kind) => ({
    kind,
    color: doc.supports[kind].color,
    params: doc.supports[kind].params,
    ...(doc.supports[kind].orientation ? { orientation: doc.supports[kind].orientation } : {}),
  }));
  const request = { design: doc.design, name: doc.name, textPath };
  let plan = planModel({ ...request, supports: choices });
  const errors: string[] = [];
  if (!plan.ok) {
    errors.push(...plan.errors);
    // La card si mostra comunque se sono i supporti a non essere realizzabili.
    if (choices.length > 0) plan = planModel({ ...request, supports: [] });
  }
  const failedWithSupports = errors.length > 0;
  const enabledKinds = plan.ok ? SUPPORT_KINDS.filter((k) => (k === 'parete' ? !!plan.wallSlot : plan.supports.some((s) => s.kind === k))) : [];

  if (!plan.ok) {
    return { ok: false, canExport: false, summary: 'Il modello non può essere costruito.', errors, warnings: [], checks: [], plan, enabledKinds: [], card: null, uso: {}, piatto: null };
  }

  const card = sceneOf(
    plan.solid.parts.map((p) => ({ id: `card/${p.id}`, label: p.name, color: p.color, group: 'card' as const, role: p.role, mesh: p.mesh })),
    false,
  );
  const uso: Partial<Record<SupportKind, ViewScene>> = {};
  const warnings = [...plan.warnings];
  for (const s of plan.supports) {
    try {
      uso[s.kind] = usoScene(plan.solid, s);
    } catch (e) {
      errors.push(`Vista in uso del supporto ${s.kind} non disponibile: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  let piatto: ViewScene | null = null;
  try {
    const p = plateScene(plan);
    piatto = p.scene;
    warnings.push(...p.notes);
  } catch (e) {
    errors.push(`Disposizione sul piatto non riuscita: ${e instanceof Error ? e.message : String(e)}`);
  }
  const canExport = !failedWithSupports && plan.readiness.canExport && (plan.supports.length === 0 || piatto !== null);
  return {
    ok: !failedWithSupports,
    canExport,
    summary: failedWithSupports ? 'Esportazione bloccata: i supporti scelti non sono realizzabili con questi parametri.' : plan.readiness.summary,
    errors,
    warnings,
    checks: plan.readiness.checks,
    plan,
    enabledKinds,
    card,
    uso,
    piatto,
  };
}

/** Ingresso per `exportModelZip` ricavato dalla STESSA valutazione mostrata nell'anteprima. */
export function zipInputOf(ev: Evaluation, doc: Doc, date?: string): ModelZipInput {
  if (!ev.canExport || !ev.plan.ok) throw new Error('Esportazione non consentita: le verifiche geometriche non sono superate.');
  return {
    solid: ev.plan.solid,
    supports: ev.plan.supports.map((s) => ({ name: SUPPORT_LABELS[s.kind], components: s.components })),
    project: { name: doc.name, category: doc.category, template_id: doc.templateId, design: doc.design, supports: doc.supports, fonts: customFontsMeta(doc.design) },
    ...(date ? { date } : {}),
  };
}
