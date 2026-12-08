import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { type Doc, docFromTemplate } from '../app/appState.ts';
import { type LibraryEntry, deleteProject, listProjects, openProject } from '../app/persistence.ts';
import { CATEGORIES } from '../domain/categories.ts';
import { ICON_CATEGORIES, type CatalogIcon, catalogIconToElement, searchIcons } from '../domain/iconCatalog.ts';
import { TEMPLATES } from '../domain/templates.ts';
import type { IconElement } from '../domain/types.ts';
import { type SvgIcon, iconToSvg, importSvg, svgIconToElement } from '../import/svgImport.ts';
import { catalog } from './runtime.ts';
import type { KeyValueStore } from '../app/persistence.ts';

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
                <svg x={tx} y={ty} width={w} height={h} viewBox={`0 0 ${icon.vbW} ${icon.vbH}`} dangerouslySetInnerHTML={{ __html: `<path d="${icon.d}" fill="#2A211D" fill-rule="${icon.fillRule}"/>` }} />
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

// ---------------------------------------------------------------------------------------------
// Progetti

export interface ProjectsDialogProps {
  kv: KeyValueStore;
  persistent: boolean;
  currentId: string;
  onTemplate: (doc: Doc) => void;
  onOpen: (doc: Doc, id: string, warnings: string[]) => void;
  onImportFile: (file: File) => void;
  onClose: () => void;
  onError: (message: string) => void;
}

export function ProjectsDialog({ kv, persistent, onTemplate, onOpen, onImportFile, onClose, onError }: ProjectsDialogProps) {
  const [tab, setTab] = useState<'modelli' | 'miei'>('modelli');
  const [version, setVersion] = useState(0);
  const lib = useMemo(() => listProjects(kv), [kv, version]);
  const entries: Omit<LibraryEntry, 'file'>[] = lib.ok ? lib.entries : [];
  return (
    <Modal title="Progetti" onClose={onClose} testId="dialog-projects">
      <div className="modal-body">
        <div className="seg tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'modelli'} className={tab === 'modelli' ? 'on' : ''} onClick={() => setTab('modelli')}>Modelli</button>
          <button type="button" role="tab" aria-selected={tab === 'miei'} className={tab === 'miei' ? 'on' : ''} data-testid="tab-mine" onClick={() => setTab('miei')}>I miei progetti ({entries.length})</button>
        </div>
        {tab === 'modelli' ? (
          <div data-testid="templates">
            {CATEGORIES.map((cat) => {
              const list = TEMPLATES.filter((t) => t.category === cat.id);
              if (list.length === 0) return null;
              return (
                <section key={cat.id} className="tpl-group">
                  <h3 style={{ color: cat.accent }}>{cat.label}</h3>
                  <div className="tpl-grid">
                    {list.map((t) => (
                      <button key={t.id} type="button" className="tpl" data-testid={`tpl-${t.id}`} style={{ background: cat.bg }} onClick={() => {
                        const d = docFromTemplate(t.id);
                        if (d) onTemplate(d);
                      }}>
                        <strong>{t.name}</strong>
                        <small>{t.description}</small>
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <div data-testid="my-projects">
            {!persistent ? <p className="notice error" role="alert">Il salvataggio locale non è disponibile in questo browser: i progetti restano solo in questa scheda. Usa «Esporta .mcs.json» per conservarli.</p> : null}
            {!lib.ok ? <p className="notice error" role="alert">{lib.error}</p> : null}
            {lib.ok && entries.length === 0 ? <p className="empty">Nessun progetto salvato. Usa «Salva» per aggiungerne uno.</p> : null}
            <ul className="plist">
              {entries.map((e) => (
                <li key={e.id}>
                  <span><strong>{e.name}</strong><small>{new Date(e.updatedAt).toLocaleString('it-IT')}</small></span>
                  <button type="button" className="btn small" data-testid="project-open" onClick={() => {
                    const r = openProject(kv, e.id);
                    if (r.ok) onOpen(r.doc, e.id, r.warnings);
                    else onError(r.error);
                  }}>Apri</button>
                  <button type="button" className="btn small danger" onClick={() => {
                    if (!window.confirm(`Eliminare «${e.name}» dall'archivio locale?`)) return;
                    const r = deleteProject(kv, e.id);
                    if (!r.ok) onError(r.error);
                    setVersion((v) => v + 1);
                  }}>Elimina</button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="svg-import">
          <h3>Da file</h3>
          <input type="file" accept=".json,.mcs.json,application/json" data-testid="import-file" onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            if (f) onImportFile(f);
          }} />
        </div>
      </div>
    </Modal>
  );
}
