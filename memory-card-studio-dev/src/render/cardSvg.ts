import type { Design, DesignElement, ImageElement } from '../domain/types.ts';
import { cardOutlinePath, edgeParts } from '../geometry/cardPaths.ts';
import { elementMatrix, elementOutline } from '../geometry/model.ts';
import { toSvgMatrix } from '../geometry/matrix.ts';
import type { TextPathProvider } from '../geometry/textToPath.ts';

export interface CardSvgOptions {
  /** `true` per il file esportato (mm reali, niente guide); `false` per l'editor. */
  forExport: boolean;
  /** Prefisso degli id interni (clipPath): deve essere unico per ogni SVG nella pagina. */
  uid?: string;
  /** Tracciati dei testi. Senza font si ricade su `<text>`. */
  textPath: TextPathProvider;
  /** Solo editor: classe CSS e attributo data-testid dell'elemento `<svg>`. */
  className?: string;
  testId?: string;
  /** Solo editor: markup aggiunto in coda (selezione, maniglie). */
  overlay?: string;
}

const escapeXml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Forma di ritaglio della foto, centrata sull'origine. */
function imageShape(el: ImageElement): string {
  const w = el.width;
  const h = el.height;
  if (el.shape === 'circle') return `<ellipse cx="0" cy="0" rx="${w / 2}" ry="${h / 2}"></ellipse>`;
  const rx = el.shape === 'rounded' ? Math.min(w, h) * 0.12 : 0;
  return `<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="${rx}"></rect>`;
}

/** Icona "fotocamera" del segnaposto (viewBox 256). */
const CAMERA_PATH =
  'M208,56H180.28L166.65,35.56A8,8,0,0,0,160,32H96a8,8,0,0,0-6.65,3.56L75.71,56H48A24,24,0,0,0,24,80V192a24,24,0,0,0,24,24H208a24,24,0,0,0,24-24V80A24,24,0,0,0,208,56Zm-44,76a36,36,0,1,1-36-36A36,36,0,0,1,164,132Z';

function renderElement(el: DesignElement, uid: string, opts: CardSvgOptions): string {
  if (el.type === 'image') {
    const clipId = `${uid}-clip-${el.id}`;
    if (!el.src) {
      if (opts.forExport) return '';
      const s = Math.min(el.width, el.height) * 0.28;
      return (
        `<g transform="${toSvgMatrix(elementMatrix(el))}">` +
        `<g fill="#F5ECE1" stroke="#C78F56" stroke-width="0.4" stroke-dasharray="1.5 1">${imageShape(el)}</g>` +
        `<path d="${CAMERA_PATH}" fill="#C78F56" transform="translate(${-s / 2} ${-s / 2 - 2}) scale(${s / 256})"></path>` +
        `<text y="${s / 2 + 2}" text-anchor="middle" font-size="${Math.max(2.4, s * 0.22)}" fill="#A66D38" font-family="Plus Jakarta Sans Variable, sans-serif">Tocca per caricare</text>` +
        `</g>`
      );
    }
    return (
      `<g transform="${toSvgMatrix(elementMatrix(el))}">` +
      `<defs><clipPath id="${clipId}">${imageShape(el)}</clipPath></defs>` +
      `<image href="${escapeXml(el.src)}" x="${-el.width / 2}" y="${-el.height / 2}" width="${el.width}" height="${el.height}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"></image>` +
      `</g>`
    );
  }

  const outline = elementOutline(el, opts.textPath);
  if (outline) {
    return `<path d="${outline.d}" transform="${toSvgMatrix(outline.m)}" fill="${el.color}" fill-rule="${el.fillRule ?? 'nonzero'}"></path>`;
  }

  if (el.type === 'text') {
    // font non ancora caricato: ripiego su testo SVG (solo anteprima)
    const size = el.fontSize ?? 6;
    const lines = (el.text ?? '').split('\n');
    const step = size * (el.lineHeight ?? 1.2);
    const spans = lines
      .map(
        (line, i) =>
          `<tspan x="0" y="${(i - (lines.length - 1) / 2) * step + size * 0.35}">${escapeXml(line)}</tspan>`,
      )
      .join('');
    return `<text transform="${toSvgMatrix(elementMatrix(el))}" font-family="'${el.font}'" font-size="${size}" fill="${el.color}" text-anchor="middle">${spans}</text>`;
  }
  return '';
}

/**
 * Disegna la scheda come stringa SVG. È l'unico punto che trasforma il progetto in SVG:
 * l'editor e tutti i file esportati (SVG, PNG, PDF) partono da qui.
 */
export function renderCardSvg(design: Design, opts: CardSvgOptions): string {
  const { card } = design;
  const uid = opts.uid ?? 'card';
  const outline = cardOutlinePath(design);

  const edges = edgeParts(design)
    .map((e) => `<path d="${e.d}" fill="${e.color}" fill-rule="${e.fillRule}" pointer-events="none"></path>`)
    .join('');

  const elements = design.elements
    .map((el) => {
      if (!el.visible) return '';
      const data = opts.forExport ? '' : ` data-el-id="${el.id}"`;
      const opacity = !opts.forExport && el.mode === 'inciso' ? 0.78 : 1;
      return `<g${data} opacity="${opacity}">${renderElement(el, uid, opts)}</g>`;
    })
    .join('');

  const svgAttrs = opts.forExport
    ? `xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${card.width} ${card.height}" width="${card.width}mm" height="${card.height}mm"`
    : `xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${card.width} ${card.height}"` +
      (opts.className ? ` class="${opts.className}"` : '') +
      (opts.testId ? ` data-testid="${opts.testId}"` : '') +
      ' style="overflow:visible"';

  return (
    `<svg ${svgAttrs}>` +
    `<defs><clipPath id="${uid}-card"><path d="${outline}"></path></clipPath></defs>` +
    `<path d="${outline}" fill="${card.baseColor}" stroke="${opts.forExport ? 'none' : 'rgba(42,33,29,0.12)'}" stroke-width="0.3"></path>` +
    `<g clip-path="url(#${uid}-card)">${edges}${elements}</g>` +
    (opts.overlay ?? '') +
    `</svg>`
  );
}

/** Documento SVG completo, pronto da salvare. */
export const renderCardSvgDocument = (design: Design, textPath: TextPathProvider, uid = 'card'): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n${renderCardSvg(design, { forExport: true, uid, textPath })}`;
