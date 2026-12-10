import { useEffect, useMemo, useRef, useState } from 'react';
import { type Doc, updateElement } from '../app/appState.ts';
import { elementMatrix, elementSize } from '../geometry/model.ts';
import { toSvgMatrix } from '../geometry/matrix.ts';
import type { TextPathProvider } from '../geometry/textToPath.ts';
import { renderCardSvg } from '../render/cardSvg.ts';
import { store } from './runtime.ts';

const noPath: TextPathProvider = () => null;
const PAD = 28;

/**
 * Anteprima 2D della card, al centro dell'editor come nell'app originale: si seleziona un elemento con un clic,
 * lo si sposta trascinandolo, si ingrandisce con lo zoom. Mostra le misure reali della card.
 */
export function Canvas2D({ doc, textPath, selectedId, onPlaceholder }: { doc: Doc; textPath: TextPathProvider | null; selectedId: string | null; onPlaceholder: (id: string) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 600, h: 500 });
  const [zoom, setZoom] = useState(1);
  const drag = useRef<{ id: string; x0: number; y0: number; px: number; py: number; moved: boolean } | null>(null);
  const { card } = doc.design;
  const tp = textPath ?? noPath;

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ppm = Math.max(0.5, Math.min((box.w - 2 * PAD) / card.width, (box.h - 2 * PAD) / card.height)) * zoom;
  const sel = doc.design.elements.find((e) => e.id === selectedId && e.visible);
  const html = useMemo(() => {
    let overlay = '';
    if (sel) {
      const { w, h } = elementSize(sel, tp);
      overlay = `<g transform="${toSvgMatrix(elementMatrix(sel))}" pointer-events="none"><rect x="${-w / 2 - 0.8}" y="${-h / 2 - 0.8}" width="${w + 1.6}" height="${h + 1.6}" fill="none" stroke="#C78F56" stroke-width="0.5" stroke-dasharray="2 1.2" data-testid="selection-box"></rect></g>`;
    }
    return renderCardSvg(doc.design, { forExport: false, uid: 'ed', textPath: tp, className: 'card-svg', testId: 'card-2d', overlay });
  }, [doc.design, tp, sel]);

  // Un clic sulla scheda seleziona l'elemento sotto il puntatore; per testi e icone conta il loro ingombro, non solo i tratti
  // disegnati (il vuoto tra le lettere o dentro un'icona deve restare selezionabile).
  const hold = useRef<HTMLDivElement>(null);
  const idAt = (t: EventTarget | null, cx: number, cy: number): string | null => {
    const direct = t instanceof Element ? t.closest('[data-el-id]')?.getAttribute('data-el-id') ?? null : null;
    if (direct) return direct;
    const r = hold.current?.getBoundingClientRect();
    if (!r) return null;
    const mx = (cx - r.left) / ppm;
    const my = (cy - r.top) / ppm;
    const els = store.snapshot.doc.design.elements;
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i]!;
      if (!el.visible) continue;
      const { w, h } = elementSize(el, tp);
      const a = (-el.rotation * Math.PI) / 180;
      const dx = mx - el.x;
      const dy = my - el.y;
      const lx = dx * Math.cos(a) - dy * Math.sin(a);
      const ly = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(lx) <= w / 2 + 1 && Math.abs(ly) <= h / 2 + 1) return el.id;
    }
    return null;
  };

  return (
    <div className="canvas2d" data-testid="canvas2d">
      <div className="stage" ref={stage} onPointerDown={(e) => {
        const id = idAt(e.target, e.clientX, e.clientY);
        if (!id) {
          store.setUi({ selectedId: null });
          return;
        }
        const el = store.snapshot.doc.design.elements.find((x) => x.id === id);
        if (!el) return;
        store.setUi({ selectedId: id });
        drag.current = { id, x0: el.x, y0: el.y, px: e.clientX, py: e.clientY, moved: false };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }} onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = (e.clientX - d.px) / ppm;
        const dy = (e.clientY - d.py) / ppm;
        if (!d.moved && Math.hypot(e.clientX - d.px, e.clientY - d.py) < 4) return;
        d.moved = true;
        store.update((x) => updateElement(x, d.id, { x: Math.round((d.x0 + dx) * 10) / 10, y: Math.round((d.y0 + dy) * 10) / 10 }), `${d.id}:drag`);
      }} onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (d && !d.moved) {
          const el = store.snapshot.doc.design.elements.find((x) => x.id === d.id);
          if (el && el.type === 'image' && !el.src) onPlaceholder(d.id);
        }
      }}>
        <div className="card-holder" ref={hold} style={{ width: card.width * ppm, height: card.height * ppm }} dangerouslySetInnerHTML={{ __html: html }} />
      </div>
      <span className="size-badge" data-testid="size-badge">{card.width} × {card.height} mm</span>
      <div className="zoom" role="group" aria-label="Zoom">
        <button type="button" className="btn small" aria-label="Riduci" data-testid="zoom-out" onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.2) * 10) / 10))}>−</button>
        <span data-testid="zoom-level">{Math.round(zoom * 100)}%</span>
        <button type="button" className="btn small" aria-label="Ingrandisci" data-testid="zoom-in" onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.2) * 10) / 10))}>+</button>
        <button type="button" className="btn small" data-testid="zoom-fit" onClick={() => setZoom(1)}>Adatta</button>
      </div>
    </div>
  );
}
