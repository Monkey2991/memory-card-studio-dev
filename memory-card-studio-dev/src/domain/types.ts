/**
 * Modello dati di Memory Card Studio.
 *
 * Le unità sono millimetri. Il formato del progetto (`Design`, `version: 1`) e il file
 * `.mcs.json` sono compatibili con quelli della versione originale.
 */

export type Mode = 'rilievo' | 'inciso' | 'filo';

/** Modalità disponibili per bordo e cornice della scheda. */
export type EdgeMode = Mode;

export type Layer = 'scritte' | 'icone' | 'decorazioni' | 'foto';

export type FrameStyle = 'nessuna' | 'semplice' | 'doppia' | 'punti' | 'angoli';

/**
 * Forma della scheda. Il campo `card.shape` è facoltativo: se manca (progetti precedenti) o ha
 * un valore sconosciuto la scheda è un rettangolo con angoli arrotondati.
 */
export type CardShape =
  | 'rettangolo'
  | 'cerchio'
  | 'ovale'
  | 'arco'
  | 'cuore'
  | 'stella'
  | 'esagono'
  | 'ottagono';

export type TextAlign = 'left' | 'center' | 'right';

export type ImageShape = 'rounded' | 'circle' | 'rect';

export type FillRule = 'nonzero' | 'evenodd';

export interface BorderSettings {
  enabled: boolean;
  width: number;
  color: string;
  mode: EdgeMode;
}

export interface FrameSettings {
  style: FrameStyle;
  inset: number;
  width: number;
  color: string;
  mode: EdgeMode;
}

export interface CardSettings {
  /** Identificatore del formato scelto (può non coincidere con width/height se la scheda è ruotata). */
  preset: string;
  width: number;
  height: number;
  cornerRadius: number;
  /** Forma del contorno; assente = rettangolo arrotondato (comportamento originale). */
  shape?: CardShape;
  baseThickness: number;
  reliefHeight: number;
  engraveDepth: number;
  baseColor: string;
  border: BorderSettings;
  frame: FrameSettings;
}

interface ElementBase {
  id: string;
  name: string;
  layer: Layer;
  /** Centro dell'elemento. */
  x: number;
  y: number;
  /** Gradi. */
  rotation: number;
  width: number;
  height: number;
  color: string;
  visible: boolean;
  locked: boolean;
  mode: Mode;
  /** Altezza del rilievo per questo elemento; `null` = usa `card.reliefHeight`. */
  relief: number | null;
}

export interface TextElement extends ElementBase {
  type: 'text';
  text: string;
  fontSize: number;
  /** Id del font (vedi `FONTS`). */
  font: string;
  align: TextAlign;
  lineHeight: number;
  letterSpacing: number;
  fillRule?: FillRule;
}

export interface IconElement extends ElementBase {
  type: 'icon';
  /** Chiave dell'icona in libreria; assente per i disegni vettorializzati da foto. */
  iconKey?: string;
  /** Percorso SVG, copiato nell'elemento. */
  d: string;
  vbW: number;
  vbH: number;
  fillRule: FillRule;
}

export interface ImageElement extends ElementBase {
  type: 'image';
  /** Data URL, ridotto a 1400 px sul lato lungo al caricamento. Stringa vuota = nessuna immagine. */
  src: string;
  shape: ImageShape;
}

export type DesignElement = TextElement | IconElement | ImageElement;

export interface Design {
  version: 1;
  card: CardSettings;
  elements: DesignElement[];
}

export type ProjectStatus = 'bozza' | 'esportato';

export interface Project {
  id: string;
  name: string;
  category: string;
  template_id: string | null;
  design: Design;
  status: ProjectStatus;
  created_at: string;
  updated_at: string;
}

/** File `.mcs.json`. */
export interface ProjectFile {
  app: 'memory-card-studio';
  version: 1;
  name: string;
  category: string;
  template_id: string | null;
  design: Design;
  /**
   * Facoltativo (aggiunto in Fase 6): scelta e parametri dei supporti. Le versioni precedenti non
   * lo scrivono e lo ignorano; i file senza questo campo restano validi.
   */
  supports?: unknown;
  /**
   * Facoltativo (Fase 8): nome dei font personalizzati usati. Il file del font NON è incluso (licenza):
   * serve solo a dire all'utente quale font aggiungere. I file senza questo campo restano validi.
   */
  fonts?: { id: string; name: string }[];
}

export interface CategoryInfo {
  id: string;
  label: string;
  short: string;
  /** Chiave dell'icona in libreria. */
  icon: string;
  bg: string;
  accent: string;
  description: string;
}

export interface TemplateDef {
  id: string;
  category: string;
  name: string;
  description: string;
  recommended?: boolean;
  build: () => Design;
}

export interface FontInfo {
  id: string;
  label: string;
  style: string;
}

export interface IconInfo {
  key: string;
  label: string;
  group: string;
  /** Lato del viewBox quadrato. */
  vb: number;
  d: string;
}

export interface CardPreset {
  id: string;
  w: number;
  h: number;
  label: string;
}
