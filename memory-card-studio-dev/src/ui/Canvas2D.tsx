import { useEffect, useMemo, useRef, useState } from 'react';
import { type Doc, setSupportParam, updateElement } from '../app/appState.ts';
import { slotLayout } from '../geometry/supports/wallSlot.ts';
import { type Box, HANDLES, resizeBox, rotationFromPointer, round1 } from './transform.ts';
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
export function Canvas2D({ doc, textPath, selectedId, lockAspect, onPlaceholder }: { doc: Doc; textPath: TextPathProvider | null; selectedId: string | null; lockAspect: boolean; onPlaceholder: (id: string) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 600, h: 500 });
  const [zoom, setZoom] = useState(1);
  const drag = useRef<{ id: string; x0: number; y0: number; px: number; py: number; moved: boolean } | null>(null);
  // Operazione in corso con una maniglia: ridimensiona, ruota o sposta un'asola.
  type Op =
    | { kind: 'resize'; id: string; handle: string; start: Box; fontSize: number; type: 'text' | 'icon' | 'image' }
    | { kind: 'rotate'; id: string }
    | { kind: 'slot'; k: 1 | 2 };
  const op = useRef<Op | null>(null);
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

  const toMm = (cx: number, cy: number): [number, number] => {
    const r = hold.current?.getBoundingClientRect();
    return r ? [(cx - r.left) / ppm, (cy - r.top) / ppm] : [0, 0];
  };
  const begin = (e: React.PointerEvent<SVGElement>, next: Op) => {
    e.stopPropagation();
    op.current = next;
    stage.current?.setPointerCapture(e.pointerId);
  };
  const startResize = (e: React.PointerEvent<SVGElement>, handle: string) => {
    if (!sel) return;
    const { w, h } = elementSize(sel, tp);
    begin(e, { kind: 'resize', id: sel.id, handle, start: { x: sel.x, y: sel.y, w, h, rot: sel.rotation }, fontSize: sel.type === 'text' ? sel.fontSize : 0, type: sel.type });
  };
  const onOp = (o: Op, cx: number, cy: number) => {
    const [mx, my] = toMm(cx, cy);
    if (o.kind === 'resize') {
      const dir = HANDLES[o.handle]!;
      // Il testo si scala solo in modo proporzionale (cambia la dimensione del carattere).
      const lock = o.type === 'text' ? true : store.snapshot.ui.lockAspect;
      const box = resizeBox(o.start, dir, mx, my, lock, 2);
      store.update((d) => {
        if (o.type === 'text') {
          const k = box.w / o.start.w;
          return updateElement(d, o.id, { fontSize: Math.max(2, Math.min(60, round1(o.fontSize * k))), x: round1(box.x), y: round1(box.y) });
        }
        return updateElement(d, o.id, { x: round1(box.x), y: round1(box.y), width: round1(box.w), height: round1(box.h) });
      }, `${o.id}:resize`);
    } else if (o.kind === 'rotate') {
      const el = store.snapshot.doc.design.elements.find((x) => x.id === o.id);
      if (!el) return;
      const deg = rotationFromPointer({ x: el.x, y: el.y }, mx, my, 0);
      store.update((d) => updateElement(d, o.id, { rotation: Math.round(deg) }), `${o.id}:rotate`);
    } else {
      const x = Math.max(0, Math.min(card.width, Math.round(mx * 2) / 2));
      const y = Math.max(0, Math.min(card.height, Math.round((card.height - my) * 2) / 2));
      store.update((d) => setSupportParam(setSupportParam(d, 'parete', `slot${o.k}X`, x), 'parete', `slot${o.k}Y`, y), `slot${o.k}:drag`);
    }
  };

  // Maniglie dell'elemento selezionato e asole del fissaggio a parete.
  const hs = 9 / ppm;
  const selSize = sel ? elementSize(sel, tp) : null;
  const wall = doc.supports.parete;
  const slots = wall.enabled ? slotLayout({ width: card.width, height: card.height, baseThickness: card.baseThickness }, wall.params as never) : null;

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
        if (op.current) {
          onOp(op.current, e.clientX, e.clientY);
          return;
        }
        const d = drag.current;
        if (!d) return;
        const dx = (e.clientX - d.px) / ppm;
        const dy = (e.clientY - d.py) / ppm;
        if (!d.moved && Math.hypot(e.clientX - d.px, e.clientY - d.py) < 4) return;
        d.moved = true;
        store.update((x) => updateElement(x, d.id, { x: Math.round((d.x0 + dx) * 10) / 10, y: Math.round((d.y0 + dy) * 10) / 10 }), `${d.id}:drag`);
      }} onPointerUp={() => {
        if (op.current) {
          op.current = null;
          return;
        }
        const d = drag.current;
        drag.current = null;
        if (d && !d.moved) {
          const el = store.snapshot.doc.design.elements.find((x) => x.id === d.id);
          if (el && el.type === 'image' && !el.src) onPlaceholder(d.id);
        }
      }}>
        <div className="card-wrap" style={{ width: card.width * ppm, height: card.height * ppm }}>
          <div className="card-holder" ref={hold} style={{ width: '100%', height: '100%' }} dangerouslySetInnerHTML={{ __html: html }} />
          <svg className="card-overlay" viewBox={`0 0 ${card.width} ${card.height}`} width="100%" height="100%" style={{ pointerEvents: 'none' }} data-testid="card-overlay">
            {slots ? slots.centres.map((c, i) => {
              const cy = card.height - c.y;
              const bad = slots.issues.length > 0;
              const col = bad ? '#c0392b' : '#3b6fb6';
              return (
                <g key={i} data-testid={`slot-ghost-${i + 1}`}>
                  <rect x={c.x - slots.shankHalf} y={cy - slots.slotLength} width={2 * slots.shankHalf} height={slots.slotLength} fill="none" stroke={col} strokeWidth={0.4} strokeDasharray="1.5 1" />
                  <circle cx={c.x} cy={cy} r={slots.headR} fill={bad ? 'rgba(192,57,43,.12)' : 'rgba(59,111,182,.12)'} stroke={col} strokeWidth={0.5} strokeDasharray="1.5 1" style={{ pointerEvents: 'all', cursor: 'move' }} data-testid={`slot-handle-${i + 1}`} onPointerDown={(e) => begin(e, { kind: 'slot', k: (i + 1) as 1 | 2 })}>
                    <title>{`Asola ${i + 1} (sul retro): trascina per spostarla`}</title>
                  </circle>
                  <text x={c.x} y={cy + 1} fill={col} style={{ pointerEvents: 'none' }}>{i + 1}</text>
                </g>
              );
            }) : null}
            {sel && selSize ? (
              <g transform={`translate(${sel.x} ${sel.y}) rotate(${sel.rotation})`} data-testid="handles">
                {Object.entries(HANDLES).map(([name, d]) => (
                  <rect key={name} x={d.sx * (selSize.w / 2 + 0.8) - hs / 2} y={d.sy * (selSize.h / 2 + 0.8) - hs / 2} width={hs} height={hs} fill="#fff" stroke="#C78F56" strokeWidth={0.5} style={{ pointerEvents: 'all', cursor: `${name}-resize` }} data-testid={`handle-${name}`} onPointerDown={(e) => startResize(e, name)} />
                ))}
                <line x1={0} y1={-selSize.h / 2 - 0.8} x2={0} y2={-selSize.h / 2 - 0.8 - 14 / ppm} stroke="#C78F56" strokeWidth={0.4} style={{ pointerEvents: 'none' }} />
                <circle cx={0} cy={-selSize.h / 2 - 0.8 - 14 / ppm} r={hs / 1.6} fill="#C78F56" stroke="#fff" strokeWidth={0.4} style={{ pointerEvents: 'all', cursor: 'grab' }} data-testid="handle-rotate" onPointerDown={(e) => begin(e, { kind: 'rotate', id: sel.id })}>
                  <title>Ruota</title>
                </circle>
              </g>
            ) : null}
          </svg>
        </div>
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
