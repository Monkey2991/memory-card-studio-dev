import type { FontInfo } from './types.ts';

/** Font disponibili per i testi. I file TTF stanno in `public/fonts/<id>.ttf`. */
export const FONTS: FontInfo[] = [
  { id: 'Fredoka', label: 'Fredoka', style: 'Morbido' },
  { id: 'Nunito', label: 'Nunito', style: 'Moderno' },
  { id: 'Pacifico', label: 'Pacifico', style: 'Corsivo' },
  { id: 'GreatVibes', label: 'Great Vibes', style: 'Calligrafico' },
  { id: 'DancingScript', label: 'Dancing Script', style: 'Scritto a mano' },
  { id: 'Lobster', label: 'Lobster', style: 'Retrò' },
  { id: 'PlayfairDisplay', label: 'Playfair Display', style: 'Elegante' },
  { id: 'Cinzel', label: 'Cinzel', style: 'Classico' },
  { id: 'Comfortaa', label: 'Comfortaa', style: 'Arrotondato' },
  { id: 'AmaticSC', label: 'Amatic SC', style: 'Disegnato' },
];

export const DEFAULT_FONT = 'Nunito';

export const fontUrl = (id: string, base = './'): string => `${base}fonts/${id}.ttf`;
