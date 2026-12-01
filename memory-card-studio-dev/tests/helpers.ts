import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Design, ProjectFile } from '../src/domain/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const goldenDir = path.join(here, 'golden', 'templates');

export const readGolden = (templateId: string): ProjectFile =>
  JSON.parse(fs.readFileSync(path.join(goldenDir, `${templateId}.mcs.json`), 'utf8'));

export const readGoldenSvg = (templateId: string): string =>
  fs.readFileSync(path.join(goldenDir, `${templateId}.svg`), 'utf8');

/** Gli id degli elementi sono casuali: li si toglie per confrontare. */
export const withoutIds = (design: Design) => ({
  ...design,
  elements: design.elements.map(({ id: _id, ...rest }) => rest),
});
