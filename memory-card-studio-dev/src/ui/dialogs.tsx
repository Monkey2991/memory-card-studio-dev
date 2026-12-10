import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ICON_CATEGORIES, type CatalogIcon, catalogIconToElement, searchIcons } from '../domain/iconCatalog.ts';
import type { IconElement } from '../domain/types.ts';
import { type SvgIcon, iconToSvg, importSvg, safePathData, svgIconToElement } from '../import/svgImport.ts';
import { catalog } from './runtime.ts';

export function Modal({ title, onClose, children, testId }: { title: string; onClose: () => void; children: ReactNode; testId: string }) {
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-label={title} data-testid={testId} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="btn small" aria-label="Chiudi" data-testid="modal-close" onClick={onClose}>✕</button>
        </header>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Icone e SVG

export function IconDialog({ card, onPick, onClose }: { card: { width: number; height: number }; onPick: (el: IconElement) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const [cat, setCat] = useState<string | null>(null);
  const [asDeco, setAsDeco] = useState(false);
  const [svgMsg, setSvgMsg] = useState<{ ok: boolean; text: string; warnings: string[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ name: string; icon: SvgIcon; warnings: string[]; regions: number; holes: number; shapes: number } | null>(null);
  const result = useMemo(() => searchIcons(catalog, { text, ...(cat ? { categories: [cat] } : {}), limit: 96 }), [text, cat]);
  const size = Math.round(Math.min(card.width, card.height) * 0.3);

  const place = (el: IconElement): IconElement => ({ ...el, layer: asDeco ? 'decorazioni' : 'icone' });
  const pick = (icon: CatalogIcon) => onPick(place(catalogIconToElement(icon, card.width / 2, card.height / 2, size, '#2A211D')));

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const r = importSvg(await file.text());
      if (!r.ok) {
        setSvgMsg({ ok: false, text: r.error.message, warnings: r.warnings.map((w) => w.message) });
        return;
      }
      setSvgMsg(null);
      setPending({ name: file.name.replace(/\.svg$/i, ''), icon: r.icon, warnings: r.warnings.map((w) => w.message), regions: r.stats.regions ?? 1, holes: r.stats.holes ?? 0, shapes: r.stats.shapes });
    } catch (e) {
      setSvgMsg({ ok: false, text: e instanceof Error ? e.message : 'File non leggibile.', warnings: [] });
    }
  };

  const confirmPending = () => {
    if (!pending) return;
    onPick(place(svgIconToElement(pending.icon, pending.name, card.width / 2, card.height / 2, size, '#2A211D')));
  };

  if (pending) {
    const { icon } = pending;
    const long = Math.max(icon.vbW, icon.vbH);
    const w = (size * icon.vbW) / long;
    const h = (size * icon.vbH) / long;
    const pad = 4;
    const view = `${-pad} ${-pad} ${card.width + 2 * pad} ${card.height + 2 * pad}`;
    const tx = (card.width - w) / 2;
    const ty = (card.height - h) / 2;
    return (
      <Modal title="Anteprima SVG" onClose={onClose} testId="dialog-svg-preview">
        <div className="modal-body">
          <div className="row" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
            <div>
              <p className="hint">Sagoma estratta ({icon.vbW.toFixed(1)} × {icon.vbH.toFixed(1)})</p>
              <div data-testid="svg-preview-shape" style={{ width: 160, background: '#fff', border: '1px solid #ddd' }} dangerouslySetInnerHTML={{ __html: iconToSvg(icon, '#2A211D') }} />
            </div>
            <div>
              <p className="hint">Risultato sulla scheda ({card.width} × {card.height} mm)</p>
              <svg data-testid="svg-preview-card" viewBox={view} width={160} style={{ background: '#fff', border: '1px solid #ddd' }}>
                <rect x={0} y={0} width={card.width} height={card.height} fill="#f4ece4" stroke="#b9a99a" strokeWidth={0.6} />
                <svg x={tx} y={ty} width={w} height={h} viewBox={`0 0 ${icon.vbW} ${icon.vbH}`} dangerouslySetInnerHTML={{ __html: `<path d="${safePathData(icon.d)}" fill="#2A211D" fill-rule="${icon.fillRule === 'evenodd' ? 'evenodd' : 'nonzero'}"/>` }} />
              </svg>
            </div>
          </div>
          <p data-testid="svg-preview-stats">Dimensione sulla scheda: {w.toFixed(1)} × {h.toFixed(1)} mm · {pending.regions} {pending.regions === 1 ? 'regione' : 'regioni'} · {pending.holes} {pending.holes === 1 ? 'foro' : 'fori'} · {pending.shapes} {pending.shapes === 1 ? 'forma' : 'forme'} unite</p>
          {pending.warnings.length ? <div className="notice" data-testid="svg-preview-warnings"><ul>{pending.warnings.map((m, i) => <li key={i}>{m}</li>)}</ul></div> : null}
          <div className="row">
            <button type="button" className="btn primary" data-testid="svg-confirm" onClick={confirmPending}>Conferma e inserisci</button>
            <button type="button" className="btn" data-testid="svg-cancel" onClick={() => { setPending(null); if (fileRef.current) fileRef.current.value = ''; }}>Annulla</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Icone e SVG" onClose={onClose} testId="dialog-icons">
      <div className="modal-body">
        <div className="row">
          <input type="text" aria-label="Cerca un'icona" data-testid="icon-search" placeholder="Cerca: orsetto, cuore, luna…" value={text} onChange={(e) => setText(e.currentTarget.value)} />
          <label className="inline"><input type="checkbox" checked={asDeco} onChange={(e) => setAsDeco(e.currentTarget.checked)} /> Come decorazione</label>
        </div>
        <div className="chips" role="group" aria-label="Categorie">
          <button type="button" className={cat === null ? 'chip on' : 'chip'} onClick={() => setCat(null)}>Tutte</button>
          {ICON_CATEGORIES.filter((c) => c.id !== 'personalizzate').map((c) => (
            <button key={c.id} type="button" className={cat === c.id ? 'chip on' : 'chip'} onClick={() => setCat(c.id)}>{c.label}</button>
          ))}
        </div>
        <p className="hint" data-testid="icon-count">{result.total} icone{result.total > result.hits.length ? ` (prime ${result.hits.length})` : ''}</p>
        <div className="icon-grid" data-testid="icon-grid">
          {result.hits.map((h) => (
            <button key={h.icon.key} type="button" className="icon-cell" title={h.icon.label} data-testid="icon-cell" onClick={() => pick(h.icon)}>
              <span dangerouslySetInnerHTML={{ __html: iconToSvg({ d: h.icon.d, vbW: h.icon.vbW, vbH: h.icon.vbH, fillRule: h.icon.fillRule }, '#3B2A24') }} />
              <small>{h.icon.label}</small>
            </button>
          ))}
        </div>
        <div className="svg-import">
          <h3>Importa un tuo SVG</h3>
          <p className="hint">Forme, tracciati, rettangoli, cerchi e trasformazioni sono convertiti in un unico profilo. Immagini, filtri e testi non sono supportati.</p>
          <input ref={fileRef} type="file" accept=".svg,image/svg+xml" data-testid="svg-file" onChange={(e) => void onFile(e.currentTarget.files?.[0])} />
          {svgMsg ? (
            <div className={`notice ${svgMsg.ok ? 'ok' : 'error'}`} role="alert" data-testid="svg-message">
              <p>{svgMsg.text}</p>
              {svgMsg.warnings.length ? <ul>{svgMsg.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul> : null}
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
