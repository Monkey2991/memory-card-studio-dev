import { CATEGORIES } from './categories.data.ts';
import type { CategoryInfo } from './types.ts';

export { CATEGORIES };

/** Come nell'originale, una categoria sconosciuta ricade su "eventi". */
export const getCategory = (id: string): CategoryInfo =>
  CATEGORIES.find((category) => category.id === id) ?? CATEGORIES[CATEGORIES.length - 1]!;
