/**
 * Esportazione del modello completo (Fase 5): card reale + supporti, con gli esportatori esistenti.
 *
 *  - 3MF della card: la stessa struttura del 3MF di riferimento (Base + una parte per elemento),
 *    scritta da `buildThreeMfFiles` senza modifiche;
 *  - STL per shell (nessuna unione booleana 3D: uno STL per ogni parte, non un unico solido);
 *  - ZIP: `card/…`, una cartella per supporto (come `exportSupportZip`), `piatto.3mf` con card e supporti
 *    disposti sul piatto, il progetto `.mcs.json` (formato invariato, se fornito) e `LEGGIMI.txt`.
 *
 * Prima di scrivere, ogni mesh viene ricontrollata (finita, chiusa, orientata, senza degeneri, colore
 * valido, entro il volume di stampa): se una parte non è valida l'esportazione è rifiutata.
 */
import { amsWarning, assignSlots } from '../geometry/ams.ts';
import type { CardSolid } from '../geometry/cardMesh.ts';
import { IDENTITY_BASIS, transformMesh, validateMesh } from '../geometry/meshTools.ts';
import { BED_SIZE } from '../geometry/supports/common.ts';
import { type Layout, type LayoutOptions, layoutOnBed } from '../geometry/supports/components.ts';
import { safeFileName } from './filename.ts';
import { type ImportedProject, serializeProject } from './projectFile.ts';
import { type NamedSupport, buildSupportFiles } from './supportExport.ts';
import { writeBinaryStl } from './stl.ts';
import { type ThreeMfPart, buildThreeMfFiles } from './threeMf.ts';
import { createZip } from './zip.ts';

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const pad = (n: number): string => String(n).padStart(2, '0');

/** Rifiuta una card con parti non valide. Controlla le mesh stesse, non i campi dichiarati. */
function assertCardExportable(solid: CardSolid): void {
  if (solid.parts.length === 0) throw new Error(`Card "${solid.name}": nessuna parte da esportare.`);
  if (solid.width > BED_SIZE || solid.height > BED_SIZE) {
    throw new Error(`Card "${solid.name}": ${solid.width} × ${solid.height} mm supera il piatto di ${BED_SIZE} mm, esportazione rifiutata.`);
  }
  for (const p of solid.parts) {
    const r = validateMesh(p.mesh);
    if (!(r.finite && r.watertight && r.nonManifoldEdges === 0 && r.degenerate === 0 && r.volume > 0)) {
      throw new Error(`Card "${solid.name}": la parte "${p.name}" non è una shell chiusa e valida, esportazione rifiutata.`);
    }
    if (!HEX_COLOR.test(p.color)) throw new Error(`Card "${solid.name}": colore non valido per la parte "${p.name}", esportazione rifiutata.`);
    if (r.bounds[5] > BED_SIZE) throw new Error(`Card "${solid.name}": la parte "${p.name}" supera il volume di stampa, esportazione rifiutata.`);
  }
}

const toParts = (solid: CardSolid): ThreeMfPart[] => solid.parts.map((p) => ({ name: p.name, color: p.color, mesh: p.mesh }));

/** File XML del 3MF della card: Base e una parte per elemento, centrata sul piatto. */
export function buildCardThreeMfFiles(solid: CardSolid, date?: string): Record<string, string> {
  assertCardExportable(solid);
  return buildThreeMfFiles({ name: solid.name, width: solid.width, height: solid.height, parts: toParts(solid), date });
}

/** STL binari della card, uno per shell, con nome sicuro e numerato. */
export function buildCardStls(solid: CardSolid): { name: string; data: Uint8Array<ArrayBuffer> }[] {
  assertCardExportable(solid);
  const used = new Set<string>();
  return solid.parts.map((p, i) => {
    const base = safeFileName(p.name);
    let name = base;
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base}_${k}`;
    used.add(name.toLowerCase());
    return { name: `${pad(i + 1)}_${name}.stl`, data: writeBinaryStl(p.mesh, `${solid.name} - ${p.name}`) };
  });
}

export interface PlateParts {
  parts: ThreeMfPart[];
  width: number;
  height: number;
}

/**
 * Parti di card e supporti già posizionate sul piatto secondo `layout` (l'ordine dei `placements` è
 * card, poi i supporti). È la stessa funzione per `piatto.3mf` e per l'anteprima del piatto: le due
 * viste non possono divergere.
 */
export function buildPlateParts(solid: CardSolid, supports: readonly NamedSupport[], layout: Layout): PlateParts {
  const plate: ThreeMfPart[] = [];
  let maxX = 0, maxY = 0;
  const minX = Math.min(...layout.placements.map((p) => p.x));
  const minY = Math.min(...layout.placements.map((p) => p.y));
  const put = (label: string, parts: ThreeMfPart[], x: number, y: number, w: number, d: number) => {
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + d);
    for (const p of parts) plate.push({ name: `${label} - ${p.name}`, color: p.color, mesh: transformMesh(p.mesh, IDENTITY_BASIS, [x - minX, y - minY, 0]) });
  };
  put(solid.name, toParts(solid), layout.placements[0]!.x, layout.placements[0]!.y, solid.width, solid.height);
  supports.forEach((s, i) => {
    const pl = layout.placements[i + 1]!;
    put(s.name, s.components.parts.map((p) => ({ name: p.name, color: p.color, mesh: p.mesh })), pl.x, pl.y, s.components.size[0], s.components.size[1]);
  });
  return { parts: plate, width: maxX - minX, height: maxY - minY };
}

export interface ModelZipInput {
  solid: CardSolid;
  supports?: NamedSupport[];
  /** Se presente, il progetto viene incluso come `.mcs.json` (formato invariato). */
  project?: ImportedProject;
  /** AAAA-MM-GG nei metadati del 3MF; default oggi. */
  date?: string;
  layout?: LayoutOptions;
}

export interface ModelZipResult {
  zip: Uint8Array<ArrayBuffer>;
  files: string[];
  warnings: string[];
  layout: Layout;
}

/** Crea lo ZIP del modello completo. Lancia Error se una parte non è valida. */
export async function exportModelZip(input: ModelZipInput): Promise<ModelZipResult> {
  const { solid } = input;
  const supports = input.supports ?? [];
  assertCardExportable(solid);

  const files: Record<string, Uint8Array<ArrayBuffer> | string> = {};
  const warnings: string[] = [...solid.warnings];
  const slots = assignSlots(solid.parts.map((p) => ({ name: p.name, color: p.color })));
  const ams = amsWarning(slots.slots);
  if (ams) warnings.push(ams);

  files['card/card.3mf'] = await createZip(buildCardThreeMfFiles(solid, input.date));
  for (const stl of buildCardStls(solid)) files[`card/stl/${stl.name}`] = stl.data;

  let dirs: string[] = [];
  if (supports.length > 0) {
    const sup = await buildSupportFiles(supports, { date: input.date, layout: input.layout, plate: false });
    Object.assign(files, sup.files);
    dirs = sup.dirs;
    warnings.push(...sup.warnings);
  }

  // Piatto: card e supporti disposti insieme.
  const items = [
    { id: 'card', width: solid.width, depth: solid.height },
    ...supports.map((s, i) => ({ id: `supporto-${i + 1}`, width: s.components.size[0], depth: s.components.size[1] })),
  ];
  const layout = layoutOnBed(items, input.layout);
  if (supports.length > 0) {
    if (!layout.ok) warnings.push(...layout.warnings, 'piatto.3mf non creato: card e supporti non entrano tutti nel piatto.');
    else {
      const plate = buildPlateParts(solid, supports, layout);
      files['piatto.3mf'] = await createZip(buildThreeMfFiles({ name: 'Piatto card e supporti', width: plate.width, height: plate.height, parts: plate.parts, date: input.date }));
    }
  }

  if (input.project) files[`${safeFileName(input.project.name || solid.name)}.mcs.json`] = serializeProject(input.project);

  const lines = [
    'Memory Card Studio - esportazione del modello completo',
    '',
    'IMPORTANTE: ogni parte è una shell chiusa separata (la card è la base più una parte per elemento; i supporti hanno le loro parti).',
    'Nessuna unione booleana 3D è stata eseguita: gli STL di una cartella NON formano un unico solido unito.',
    'I 3MF tengono le parti nello stesso oggetto, con colori e nomi.',
    '',
    `Card "${solid.name}": ${solid.width} × ${solid.height} mm, spessore ${solid.thickness.toFixed(2)} mm, base ${solid.baseThickness} mm, incisioni ${solid.engraveDepth} mm.`,
    ...solid.parts.map((p) => `  - ${p.name} (${p.role}): ${p.report.triangles} triangoli, ${p.report.volume.toFixed(1)} mm³`),
    '',
    ...supports.map((s, i) => `Supporto "${s.name}" (${s.components.kind}) → cartella ${dirs[i]}/`),
    supports.length > 0 ? '' : '',
    warnings.length ? 'AVVERTENZE:' : 'Nessuna avvertenza.',
    ...warnings.map((w) => `  - ${w}`),
    '',
    'Le verifiche sono geometriche e non garantiscono la stampabilità: controlla il risultato nello slicer.',
    '',
  ];
  files['LEGGIMI.txt'] = lines.join('\n');
  const zip = await createZip(files);
  return { zip, files: Object.keys(files), warnings, layout };
}
