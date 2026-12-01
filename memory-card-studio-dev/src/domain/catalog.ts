import { TEMPLATES } from './templates.ts';
import type { Design, TemplateDef } from './types.ts';

export { TEMPLATES };

export const getTemplate = (id: string): TemplateDef | undefined =>
  TEMPLATES.find((template) => template.id === id);

export const templatesByCategory = (categoryId: string): TemplateDef[] =>
  TEMPLATES.filter((template) => template.category === categoryId);

export const recommendedTemplates = (): TemplateDef[] =>
  TEMPLATES.filter((template) => template.recommended);

/** Costruisce un design nuovo (con id nuovi) dal template. */
export const buildTemplateDesign = (template: TemplateDef): Design => template.build();
