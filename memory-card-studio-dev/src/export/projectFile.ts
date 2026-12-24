import type { Design, Project, ProjectFile } from '../domain/types.ts';

export const INVALID_FILE_MESSAGE =
  'File non valido: usa un file .mcs.json esportato da Memory Card Studio';

export type ImportedProject = Pick<Project, 'name' | 'category' | 'template_id' | 'design'> & {
  /** Impostazioni dei supporti (campo facoltativo, vedi `ProjectFile.supports`); da validare con `sanitizeSupports`. */
  supports?: unknown;
  /** Font personalizzati usati dal progetto (solo nomi, mai i file). */
  fonts?: { id: string; name: string }[];
};

/** Contenuto del file `.mcs.json` (JSON compatto, come nella versione originale). */
export function serializeProject(project: ImportedProject): string {
  const file: ProjectFile = {
    app: 'memory-card-studio',
    version: 1,
    name: project.name,
    category: project.category,
    template_id: project.template_id,
    design: project.design,
    ...(project.supports === undefined ? {} : { supports: project.supports }),
    ...(project.fonts && project.fonts.length > 0 ? { fonts: project.fonts } : {}),
  };
  return JSON.stringify(file);
}

/** Legge un `.mcs.json`. Lancia `Error(INVALID_FILE_MESSAGE)` se non è valido. */
export function parseProject(text: string): ImportedProject {
  let data: Partial<ProjectFile> | null;
  try {
    data = JSON.parse(text) as Partial<ProjectFile> | null;
  } catch {
    throw new Error(INVALID_FILE_MESSAGE);
  }
  const design = data?.design as Design | undefined;
  if (
    !data ||
    typeof data !== 'object' ||
    data.app !== 'memory-card-studio' ||
    !design?.card ||
    typeof design.card.width !== 'number' ||
    typeof design.card.height !== 'number' ||
    !Array.isArray(design.elements)
  ) {
    throw new Error(INVALID_FILE_MESSAGE);
  }
  return {
    name: data.name ?? 'Progetto importato',
    category: data.category ?? 'eventi',
    template_id: data.template_id ?? null,
    design,
    ...(data.supports === undefined ? {} : { supports: data.supports }),
    ...(Array.isArray(data.fonts) ? { fonts: data.fonts.filter((f): f is { id: string; name: string } => !!f && typeof f.id === 'string' && typeof f.name === 'string').slice(0, 50) } : {}),
  };
}
