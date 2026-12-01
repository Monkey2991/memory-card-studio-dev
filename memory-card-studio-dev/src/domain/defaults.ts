import type {
  CardPreset,
  CardSettings,
  Design,
  IconElement,
  ImageElement,
  TextElement,
} from './types.ts';
import { getIcon } from './icons.ts';

export const CARD_PRESETS: CardPreset[] = [
  { id: '54x86', w: 54, h: 86, label: '54 × 86 mm' },
  { id: '70x100', w: 70, h: 100, label: '70 × 100 mm' },
  { id: '85x120', w: 85, h: 120, label: '85 × 120 mm' },
  { id: '100x150', w: 100, h: 150, label: '100 × 150 mm' },
];

export const DEFAULT_INK = '#2A211D';

/** Id casuale di 8 caratteri, come nell'originale. */
export const newElementId = (): string => Math.random().toString(36).slice(2, 10);

/** Id casuale di 16 caratteri per i progetti. */
export const newProjectId = (): string =>
  (Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10)).slice(0, 16);

export function cardDefaults(overrides: Partial<CardSettings> = {}): CardSettings {
  return {
    preset: '85x120',
    width: 85,
    height: 120,
    cornerRadius: 6,
    baseThickness: 2,
    reliefHeight: 1,
    engraveDepth: 0.6,
    baseColor: '#FFFFFF',
    border: { enabled: true, width: 1.6, color: '#C78F56', mode: 'rilievo' },
    frame: { style: 'nessuna', inset: 5, width: 0.8, color: '#C78F56', mode: 'rilievo' },
    ...overrides,
  };
}

const elementBase = () => ({
  id: newElementId(),
  x: 0,
  y: 0,
  rotation: 0,
  width: 20,
  height: 20,
  color: DEFAULT_INK,
  visible: true,
  locked: false,
  mode: 'rilievo' as const,
  relief: null as number | null,
});

export function textElement(
  text: string,
  x: number,
  y: number,
  fontSize: number,
  font: string,
  color: string,
  overrides: Partial<TextElement> = {},
): TextElement {
  return {
    ...elementBase(),
    type: 'text',
    name: text.split('\n')[0]!.slice(0, 24) || 'Testo',
    layer: 'scritte',
    text,
    x,
    y,
    fontSize,
    font,
    color,
    align: 'center',
    lineHeight: 1.25,
    letterSpacing: 0,
    ...overrides,
  };
}

export function iconElement(
  key: string,
  x: number,
  y: number,
  size: number,
  color: string,
  overrides: Partial<IconElement> = {},
  layer: IconElement['layer'] = 'icone',
): IconElement {
  const icon = getIcon(key);
  return {
    ...elementBase(),
    type: 'icon',
    name: icon?.label ?? 'Icona',
    layer,
    iconKey: key,
    d: icon?.d ?? '',
    vbW: icon?.vb ?? 256,
    vbH: icon?.vb ?? 256,
    fillRule: 'nonzero',
    x,
    y,
    width: size,
    height: size,
    color,
    ...overrides,
  };
}

export function imageElement(
  x: number,
  y: number,
  width: number,
  height: number,
  overrides: Partial<ImageElement> = {},
): ImageElement {
  return {
    ...elementBase(),
    type: 'image',
    name: 'Foto',
    layer: 'foto',
    src: '',
    shape: 'rounded',
    x,
    y,
    width,
    height,
    color: '#000000',
    ...overrides,
  };
}

/** Icona usata come decorazione (livello "decorazioni"), con rotazione opzionale. */
export const decoration = (
  key: string,
  x: number,
  y: number,
  size: number,
  color: string,
  rotation = 0,
): IconElement => iconElement(key, x, y, size, color, { rotation }, 'decorazioni');

export const createDesign = (card: CardSettings, elements: Design['elements']): Design => ({
  version: 1,
  card,
  elements,
});

/** Scheda vuota con un solo testo. */
export const emptyDesign = (): Design =>
  createDesign(cardDefaults(), [
    textElement('Il tuo testo', 42.5, 60, 8, 'Fredoka', '#3B2A24'),
  ]);
