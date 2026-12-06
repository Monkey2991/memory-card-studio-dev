/**
 * Esportazione dalla valutazione corrente (STL, 3MF, 3MF del piatto, ZIP completo).
 *
 * Tutti i file partono da `Evaluation`, la stessa mostrata nell'anteprima, e sono rifiutati se le
 * verifiche geometriche non sono superate. Gli esportatori sono quelli delle Fasi 3–5, invariati.
 */
import { safeFileName } from '../export/filename.ts';
import { buildCardStls, buildCardThreeMfFiles, buildPlateParts, exportModelZip } from '../export/modelExport.ts';
import { writeBinaryStl } from '../export/stl.ts';
import { buildThreeMfFiles } from '../export/threeMf.ts';
import { createZip } from '../export/zip.ts';
import { mergeMeshes } from '../geometry/meshTools.ts';
import { layoutOnBed } from '../geometry/supports/components.ts';
import { type Doc, SUPPORT_LABELS } from './appState.ts';
import { type Evaluation, zipInputOf } from './pipeline.ts';

export interface DownloadFile {
  name: string;
  data: Uint8Array<ArrayBuffer>;
  mime: string;
  /** Avvertenze da mostrare insieme al download. */
  warnings: string[];
}

export type ExportKind = 'stl' | '3mf' | '3mf-piatto' | 'zip';

function ready(ev: Evaluation): Extract<Evaluation['plan'], { ok: true }> {
  if (!ev.canExport || !ev.plan.ok) throw new Error('Esportazione non consentita: le verifiche geometriche non sono superate.');
  return ev.plan;
}

const base = (doc: Doc): string => safeFileName(doc.name) || 'card';

/**
 * STL della card: tutte le shell (base e una per elemento) in un solo file, SENZA unione booleana.
 * Per un file per parte c'è lo ZIP completo.
 */
export function exportStl(ev: Evaluation, doc: Doc): DownloadFile {
  const plan = ready(ev);
  buildCardStls(plan.solid); // stesso controllo delle mesh dell'esportazione per parti
  const data = writeBinaryStl(mergeMeshes(plan.solid.parts.map((p) => p.mesh)), plan.solid.name);
  return {
    name: `${base(doc)}.stl`,
    data,
    mime: 'model/stl',
    warnings: [...plan.solid.warnings, 'Lo STL contiene tutte le parti come shell separate (nessuna unione booleana): per colori e parti distinte usa il 3MF.'],
  };
}

export async function exportCard3mf(ev: Evaluation, doc: Doc, date?: string): Promise<DownloadFile> {
  const plan = ready(ev);
  return { name: `${base(doc)}.3mf`, data: await createZip(buildCardThreeMfFiles(plan.solid, date)), mime: 'model/3mf', warnings: plan.solid.warnings };
}

/** 3MF con card e supporti scelti disposti sul piatto (come `piatto.3mf` dello ZIP). */
export async function exportPlate3mf(ev: Evaluation, doc: Doc, date?: string): Promise<DownloadFile> {
  const plan = ready(ev);
  if (plan.supports.length === 0) throw new Error('Nessun supporto abilitato: usa il 3MF della card.');
  const supports = plan.supports.map((s) => ({ name: SUPPORT_LABELS[s.kind], components: s.components }));
  const layout = layoutOnBed([
    { id: 'card', width: plan.solid.width, depth: plan.solid.height },
    ...supports.map((s, i) => ({ id: `supporto-${i + 1}`, width: s.components.size[0], depth: s.components.size[1] })),
  ]);
  if (!layout.ok) throw new Error(`Card e supporti non entrano insieme nel piatto. ${layout.warnings.join(' ')}`);
  const plate = buildPlateParts(plan.solid, supports, layout);
  const zip = await createZip(buildThreeMfFiles({ name: 'Piatto card e supporti', width: plate.width, height: plate.height, parts: plate.parts, date }));
  return { name: `${base(doc)}-piatto.3mf`, data: zip, mime: 'model/3mf', warnings: [...plan.solid.warnings] };
}

export async function exportZip(ev: Evaluation, doc: Doc, date?: string): Promise<DownloadFile> {
  const r = await exportModelZip(zipInputOf(ev, doc, date));
  return { name: `${base(doc)}.zip`, data: r.zip, mime: 'application/zip', warnings: r.warnings };
}

export function exportFile(kind: ExportKind, ev: Evaluation, doc: Doc, date?: string): Promise<DownloadFile> {
  switch (kind) {
    case 'stl':
      return Promise.resolve().then(() => exportStl(ev, doc));
    case '3mf':
      return exportCard3mf(ev, doc, date);
    case '3mf-piatto':
      return exportPlate3mf(ev, doc, date);
    case 'zip':
      return exportZip(ev, doc, date);
  }
}
