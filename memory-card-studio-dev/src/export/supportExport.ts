/**
 * Esportazione dei supporti (Fase 3C): STL per shell, 3MF con le parti separate e ZIP organizzato.
 *
 * Usa gli esportatori esistenti senza modificarli (`writeBinaryStl`, `buildThreeMfFiles`,
 * `createZip`, `safeFileName`). Non esegue unioni booleane: ogni parte resta una shell chiusa a
 * sé, e i file lo dichiarano. Un STL per shell NON è un unico solido unito.
 */
import { BED_SIZE } from '../geometry/supports/common.ts';
import { layoutOnBed, type Layout, type LayoutOptions, type SupportComponents } from '../geometry/supports/components.ts';
import { transformMesh, validateMesh } from '../geometry/meshTools.ts';
import type { Mesh } from '../geometry/mesh.ts';
import { safeFileName } from './filename.ts';
import { writeBinaryStl } from './stl.ts';
import { buildThreeMfFiles, type ThreeMfPart } from './threeMf.ts';
import { createZip } from './zip.ts';

export interface NamedSupport {
  /** Nome leggibile del supporto (diventa il nome della cartella, in forma sicura). */
  name: string;
  components: SupportComponents;
}

export interface SupportZipOptions {
  /** Data nei metadati del 3MF (AAAA-MM-GG); default: oggi. */
  date?: string;
  layout?: LayoutOptions;
}

export interface SupportZipResult {
  zip: Uint8Array<ArrayBuffer>;
  /** Percorsi dei file dentro lo ZIP, nell'ordine di scrittura. */
  files: string[];
  /** Avvertenze di tutti i supporti, della disposizione e dell'esportazione. */
  warnings: string[];
  /** Disposizione dei supporti sul piatto (usata per il 3MF del piatto, se ce n'è più di uno). */
  layout: Layout;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** Nome file sicuro e unico: se `used` contiene già il nome, aggiunge _2, _3, … */
function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base}_${i}`;
  used.add(name.toLowerCase());
  return name;
}

/**
 * Controlla le mesh stesse, senza fidarsi del campo `valid` (che chi chiama potrebbe aver alterato):
 * finite, chiuse, senza spigoli anomali né triangoli degeneri, volume positivo, entro il piatto.
 */
function assertExportable(s: NamedSupport): void {
  if (s.components.parts.length === 0) throw new Error(`Supporto "${s.name}": nessuna parte da esportare.`);
  for (const p of s.components.parts) {
    const r = validateMesh(p.mesh);
    const ok = r.finite && r.watertight && r.nonManifoldEdges === 0 && r.degenerate === 0 && r.volume > 0;
    if (!ok) throw new Error(`Supporto "${s.name}": la parte "${p.name}" non è una shell chiusa e valida, esportazione rifiutata.`);
    if (!/^#[0-9a-fA-F]{6}$/.test(p.color)) throw new Error(`Supporto "${s.name}": colore non valido per la parte "${p.name}", esportazione rifiutata.`);
    const b = r.bounds;
    if (b[3] - b[0] > BED_SIZE || b[4] - b[1] > BED_SIZE || b[5] - b[2] > BED_SIZE) {
      throw new Error(`Supporto "${s.name}": la parte "${p.name}" supera il volume di stampa (${BED_SIZE} mm), esportazione rifiutata.`);
    }
  }
}

const toThreeMfParts = (c: SupportComponents, meshes?: Mesh[]): ThreeMfPart[] =>
  c.parts.map((p, i) => ({ name: p.name, color: p.color, mesh: meshes?.[i] ?? p.mesh }));

/** File XML del 3MF di un singolo supporto (parti separate, una per shell). */
export function buildSupportThreeMfFiles(support: NamedSupport, date?: string): Record<string, string> {
  assertExportable(support);
  const [width, height] = support.components.size;
  return buildThreeMfFiles({ name: support.name, width, height, parts: toThreeMfParts(support.components), date });
}

/** STL binari, uno per shell, con nome sicuro e numerato. */
export function buildSupportStls(support: NamedSupport): { name: string; data: Uint8Array<ArrayBuffer> }[] {
  assertExportable(support);
  const used = new Set<string>();
  return support.components.parts.map((p, i) => ({
    name: `${pad(i + 1)}_${uniqueName(safeFileName(p.id), used)}.stl`,
    data: writeBinaryStl(p.mesh, `${support.name} - ${p.name}`),
  }));
}

function readme(supports: NamedSupport[], dirs: string[], warnings: string[], plate: boolean): string {
  const lines: string[] = [
    'Memory Card Studio - esportazione supporti',
    '',
    'Per ogni supporto è indicato se le parti sono fuse in un solo solido (componenti connesse contate',
    'sulla mesh esportata) oppure restano shell separate da stampare insieme.',
    '',
  ];
  supports.forEach((s, i) => {
    const c = s.components;
    lines.push(`== ${s.name} (${c.kind}) → cartella ${dirs[i]}/`, ...c.info.map((l) => `  ${l}`));
    lines.push(
      c.parts.length === 1 && c.componentCount === 1
        ? '  Unione: un solo solido chiuso (1 componente connessa verificata sulla mesh esportata).'
        : `  Unione: le parti NON formano un unico solido unito (${c.componentCount} componenti, relazione: ${c.relation}): restano shell separate; usa il file 3MF o importa tutti gli STL insieme nello slicer.`,
      '',
    );
  });
  if (plate) lines.push('piatto.3mf: tutti i supporti disposti sul piatto 256 × 256 mm.', '');
  lines.push(warnings.length ? 'AVVERTENZE:' : 'Nessuna avvertenza.', ...warnings.map((w) => `  - ${w}`), '');
  return lines.join('\n');
}

/**
 * Crea lo ZIP con, per ogni supporto, `<cartella>/<cartella>.3mf` e `<cartella>/stl/NN_parte.stl`.
 * Con più di un supporto aggiunge `piatto.3mf` (tutto disposto sul piatto). `LEGGIMI.txt` riporta
 * informazioni e avvertenze. I supporti non validi fanno fallire l'esportazione.
 */
export async function exportSupportZip(supports: NamedSupport[], options: SupportZipOptions = {}): Promise<SupportZipResult> {
  const built = await buildSupportFiles(supports, options);
  const files = { ...built.files, 'LEGGIMI.txt': readme(supports, built.dirs, built.warnings, built.plate) };
  const zip = await createZip(files);
  return { zip, files: Object.keys(files), warnings: built.warnings, layout: built.layout };
}

export interface SupportFiles {
  files: Record<string, Uint8Array<ArrayBuffer> | string>;
  /** Cartelle (una per supporto, nell'ordine di ingresso). */
  dirs: string[];
  warnings: string[];
  layout: Layout;
  /** Vero se `piatto.3mf` è stato creato. */
  plate: boolean;
}

/**
 * Crea i file dei supporti (3MF e STL per cartella, e `piatto.3mf` se `options.plate !== false` e c'è più di
 * un supporto che entra sul piatto) senza comprimerli: serve a chi li inserisce in uno ZIP più grande.
 */
export async function buildSupportFiles(supports: NamedSupport[], options: SupportZipOptions & { plate?: boolean } = {}): Promise<SupportFiles> {
  if (supports.length === 0) throw new Error('Nessun supporto da esportare.');
  supports.forEach(assertExportable);

  const used = new Set<string>();
  const dirs = supports.map((s) => uniqueName(safeFileName(s.name), used));
  const layout = layoutOnBed(
    supports.map((s, i) => ({ id: dirs[i]!, width: s.components.size[0], depth: s.components.size[1] })),
    options.layout,
  );
  const warnings: string[] = [];
  supports.forEach((s) => {
    for (const w of s.components.warnings) warnings.push(supports.length > 1 ? `${s.name}: ${w}` : w);
  });
  warnings.push(...layout.warnings);

  const files: Record<string, Uint8Array<ArrayBuffer> | string> = {};
  for (let i = 0; i < supports.length; i++) {
    const s = supports[i]!;
    const dir = dirs[i]!;
    const [width, height] = s.components.size;
    files[`${dir}/${dir}.3mf`] = await createZip(buildThreeMfFiles({ name: s.name, width, height, parts: toThreeMfParts(s.components), date: options.date }));
    for (const stl of buildSupportStls(s)) files[`${dir}/stl/${stl.name}`] = stl.data;
  }

  const wantPlate = options.plate !== false;
  const plate = wantPlate && supports.length > 1 && layout.ok;
  if (wantPlate && supports.length > 1 && !layout.ok) warnings.push('piatto.3mf non creato: i supporti non entrano tutti nel piatto.');
  if (plate) {
    const parts: ThreeMfPart[] = [];
    let maxX = 0;
    let maxY = 0;
    supports.forEach((s, i) => {
      const p = layout.placements[i]!;
      maxX = Math.max(maxX, p.x + s.components.size[0]);
      maxY = Math.max(maxY, p.y + s.components.size[1]);
    });
    const minX = Math.min(...layout.placements.map((p) => p.x));
    const minY = Math.min(...layout.placements.map((p) => p.y));
    supports.forEach((s, i) => {
      const p = layout.placements[i]!;
      for (const part of s.components.parts) {
        parts.push({ name: `${s.name} - ${part.name}`, color: part.color, mesh: transformMesh(part.mesh, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [p.x - minX, p.y - minY, 0]) });
      }
    });
    files['piatto.3mf'] = await createZip(buildThreeMfFiles({ name: 'Piatto supporti', width: maxX - minX, height: maxY - minY, parts, date: options.date }));
  }

  return { files, dirs, warnings, layout, plate };
}
