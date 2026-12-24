import type { Design, DesignElement, FillRule, Mode } from '../domain/types.ts';
import { missingFontMessage } from '../domain/fontRegistry.ts';
import type { Polygon } from './flatten.ts';
import { edgeParts, cardOutlinePath } from './cardPaths.ts';
import {
  type Matrix,
  multiply,
  rotation,
  scaling,
  translation,
} from './matrix.ts';
import { estimateTextSize, type TextPathProvider } from './textToPath.ts';

/** Una parte da stampare: un percorso piano con altezza, colore e modalità. */
export interface ModelPart {
  id: string;
  name: string;
  color: string;
  mode: Mode;
  /** Altezza del rilievo in mm. */
  height: number;
  /** Percorso SVG, in coordinate locali. */
  d: string;
  /** Da coordinate locali a coordinate scheda (mm, asse Y verso il basso). */
  transform: Matrix;
  fillRule: FillRule;
}

/** Descrizione completa della scheda per il generatore dei solidi. */
export interface CardModel {
  name: string;
  width: number;
  height: number;
  baseThickness: number;
  engraveDepth: number;
  baseColor: string;
  baseOutline: string;
  parts: ModelPart[];
  /** Avvisi sul progetto (non sulla geometria): vengono mostrati con quelli del generatore. */
  warnings: string[];
  /**
   * Problemi che impediscono di costruire un solido fedele al progetto (testo con caratteri che il font non ha,
   * font non caricato): chi costruisce il solido deve rifiutarlo, non produrre una card diversa da quella scritta.
   */
  problems?: string[];
  /** Asole a goccia scavate nel retro della scheda (fissaggio a parete). */
  /**
   * Incavi ciechi nel retro per i cavalletti a incastro: strati sovrapposti a partire dal retro (z = 0).
   * `guard` è la zona che deve restare dentro il contorno (incavo + parete minima); `minResidual` è lo
   * spessore minimo che deve restare davanti all'incavo più profondo.
   */
  backSockets?: { layers: { from: number; to: number; polygons: Polygon[] }[]; guard: Polygon[]; minResidual: number };
  backPockets?: { lip: Polygon[]; channel: Polygon[]; guard: Polygon[]; lipThickness: number; channelDepth: number };
}

/** Matrice che porta l'origine locale dell'elemento al suo centro, con rotazione. */
export const elementMatrix = (el: Pick<DesignElement, 'x' | 'y' | 'rotation'>): Matrix =>
  multiply(translation(el.x, el.y), rotation(el.rotation));

/** Dimensioni dell'elemento, usate dalla selezione: per il testo contano quelle reali. */
export function elementSize(el: DesignElement, textPath: TextPathProvider): { w: number; h: number } {
  if (el.type === 'text') {
    const path = textPath(el);
    return path ? { w: path.w, h: path.h } : estimateTextSize(el);
  }
  return { w: el.width, h: el.height };
}

/** Percorso e matrice di un elemento stampabile (testo o icona); `null` per il resto. */
export function elementOutline(
  el: DesignElement,
  textPath: TextPathProvider,
): { d: string; m: Matrix } | null {
  if (el.type === 'text') {
    const path = textPath(el);
    return path && path.d ? { d: path.d, m: elementMatrix(el) } : null;
  }
  if (el.type === 'icon' && el.d) {
    const vbW = el.vbW ?? 256;
    const vbH = el.vbH ?? 256;
    return {
      d: el.d,
      m: multiply(
        elementMatrix(el),
        multiply(scaling(el.width / vbW, el.height / vbH), translation(-vbW / 2, -vbH / 2)),
      ),
    };
  }
  return null;
}

/**
 * Costruisce il modello 3D della scheda: bordo, cornice e tutti gli elementi visibili.
 * Le foto non entrano nel 3D (si stampano solo dopo la vettorizzazione): se ce ne sono di
 * visibili, il modello lo segnala in `warnings`.
 */
export function buildModel(design: Design, name: string, textPath: TextPathProvider): CardModel {
  const { card } = design;
  const warnings: string[] = [];
  const problems: string[] = [];

  const parts: ModelPart[] = edgeParts(design).map((e) => ({
    id: e.id,
    name: e.name,
    color: e.color,
    mode: e.mode,
    height: e.height,
    d: e.d,
    transform: e.m,
    fillRule: e.fillRule,
  }));

  design.elements.forEach((el, index) => {
    if (!el.visible) return;
    if (el.type === 'image') {
      problems.push(
        el.src
          ? `L'immagine "${el.name}" non può essere stampata così com'è: aprila dall'elenco e usa «Carica foto o logo» per trasformarla in una sagoma in rilievo, oppure nascondila.`
          : `"${el.name}" è un segnaposto: carica la tua foto o il tuo logo («Carica foto o logo» nel pannello dell'elemento) oppure nascondilo, altrimenti la card verrebbe stampata senza.`,
      );
      return;
    }
    if (el.type === 'text') {
      const tp = textPath(el);
      if (el.text.trim() === '') {
        warnings.push(`Il testo "${el.name}" è vuoto: non verrà stampato.`);
        return;
      }
      if (!tp) {
        problems.push(`Testo "${el.name}": ${missingFontMessage(el.font)}`);
        return;
      }
      if (tp.missing && tp.missing.length > 0) {
        problems.push(`Il testo "${el.name}" contiene caratteri che il carattere "${el.font}" non ha (${tp.missing.join(' ')}): verrebbero stampati sbagliati o mancherebbero. Toglili o scegli un altro carattere.`);
        return;
      }
    }
    if (el.type === 'icon' && !el.d) {
      warnings.push(`L'icona "${el.name}" non ha un disegno: non verrà stampata.`);
      return;
    }
    const outline = elementOutline(el, textPath);
    if (!outline) return;
    parts.push({
      id: el.id,
      name: `${index + 1}. ${el.name}`.slice(0, 60),
      color: el.color,
      mode: el.mode,
      height: el.relief ?? card.reliefHeight,
      d: outline.d,
      transform: outline.m,
      fillRule: el.fillRule ?? 'nonzero',
    });
  });

  return {
    name,
    width: card.width,
    height: card.height,
    baseThickness: card.baseThickness,
    engraveDepth: card.engraveDepth,
    baseColor: card.baseColor,
    baseOutline: cardOutlinePath(design),
    parts,
    warnings,
    ...(problems.length > 0 ? { problems } : {}),
  };
}
