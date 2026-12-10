import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { type Doc, docFromTemplate } from '../app/appState.ts';
import { type KeyValueStore, type LibraryEntry, deleteProject, listProjects, openProject } from '../app/persistence.ts';
import { CATEGORIES } from '../domain/categories.ts';
import { TEMPLATES } from '../domain/templates.ts';
import type { Design } from '../domain/types.ts';
import type { TextPathProvider } from '../geometry/textToPath.ts';
import { renderCardSvg } from '../render/cardSvg.ts';

export type Screen = 'home' | 'models' | 'projects' | 'editor';
const noPath: TextPathProvider = () => null;

export function SiteHeader({ screen, onGo, onNew }: { screen: Screen; onGo: (s: Screen) => void; onNew: () => void }) {
  const item = (s: Screen, label: string) => (
    <button type="button" className={screen === s ? 'nav on' : 'nav'} aria-current={screen === s ? 'page' : undefined} data-testid={`nav-${s}`} onClick={() => onGo(s)}>{label}</button>
  );
  return (
    <header className="site-header">
      <button type="button" className="brand" data-testid="brand" onClick={() => onGo('home')}>
        <span className="logo" aria-hidden="true">▣</span> Memory Card Studio
      </button>
      <nav aria-label="Sezioni">
        {item('home', 'Home')}
        {item('models', 'Modelli')}
        {item('projects', 'Progetti')}
      </nav>
      <button type="button" className="btn primary" data-testid="nav-new" onClick={onNew}>+ Nuova scheda</button>
    </header>
  );
}

export function Thumb({ design, textPath }: { design: Design; textPath: TextPathProvider | null }) {
  const svg = useMemo(() => renderCardSvg(design, { forExport: false, uid: `th${Math.random().toString(36).slice(2, 7)}`, textPath: textPath ?? noPath, className: 'thumb-svg' }), [design, textPath]);
  return <div className="thumb" aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}

function TemplateCard({ id, textPath, onTemplate }: { id: string; textPath: TextPathProvider | null; onTemplate: (d: Doc) => void }) {
  const t = TEMPLATES.find((x) => x.id === id)!;
  const cat = CATEGORIES.find((c) => c.id === t.category);
  const design = useMemo(() => t.build(), [t]);
  return (
    <button type="button" className="tpl" data-testid={`tpl-${t.id}`} style={{ background: cat?.bg ?? '' }} onClick={() => {
      const d = docFromTemplate(t.id);
      if (d) onTemplate(d);
    }}>
      <Thumb design={design} textPath={textPath} />
      <strong>{t.name}</strong>
      <small>{t.description}</small>
    </button>
  );
}

const Section = ({ title, action, children, testId }: { title: string; action?: ReactNode; children: ReactNode; testId?: string }) => (
  <section className="home-section" data-testid={testId}>
    <div className="section-head"><h2>{title}</h2>{action}</div>
    {children}
  </section>
);

function ProjectRows({ kv, version, onOpen, onError, onDeleted, limit }: { kv: KeyValueStore; version: number; onOpen: (doc: Doc, id: string, w: string[]) => void; onError: (m: string) => void; onDeleted?: () => void; limit?: number }) {
  const lib = useMemo(() => listProjects(kv), [kv, version]);
  const entries: Omit<LibraryEntry, 'file'>[] = lib.ok ? (limit ? lib.entries.slice(0, limit) : lib.entries) : [];
  return (
    <div data-testid="my-projects">
      {!lib.ok ? <p className="notice error" role="alert">{lib.error}</p> : null}
      {lib.ok && entries.length === 0 ? <p className="empty" data-testid="no-projects">Nessun progetto salvato. Usa «Salva» nell'editor per aggiungerne uno.</p> : null}
      <ul className="plist">
        {entries.map((e) => (
          <li key={e.id}>
            <span><strong>{e.name}</strong><small>{new Date(e.updatedAt).toLocaleString('it-IT')}</small></span>
            <button type="button" className="btn small" data-testid="project-open" onClick={() => {
              const r = openProject(kv, e.id);
              if (r.ok) onOpen(r.doc, e.id, r.warnings);
              else onError(r.error);
            }}>Apri</button>
            {onDeleted ? (
              <button type="button" className="btn small danger" data-testid="project-delete" onClick={() => {
                if (!window.confirm(`Eliminare «${e.name}» dall'archivio locale?`)) return;
                const r = deleteProject(kv, e.id);
                if (!r.ok) onError(r.error);
                onDeleted();
              }}>Elimina</button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface ScreenProps {
  kv: KeyValueStore;
  persistent: boolean;
  textPath: TextPathProvider | null;
  onTemplate: (doc: Doc) => void;
  onOpen: (doc: Doc, id: string, warnings: string[]) => void;
  onError: (message: string) => void;
  onImportFile: (file: File) => void;
  onGo: (s: Screen) => void;
  onNew: () => void;
}

export function HomeScreen({ kv, textPath, onTemplate, onOpen, onError, onGo, onNew }: ScreenProps & { onCategory: (id: string | null) => void }) {
  return (
    <div className="screen home" data-testid="home">
      <section className="hero">
        <h1>Crea la tua memory card 3D</h1>
        <p>Scegli un modello, personalizza testi, icone e foto, controlla l'anteprima e stampa. Nascite, nozze, case nuove, ricordi di famiglia.</p>
        <button type="button" className="btn primary big" data-testid="home-new" onClick={onNew}>+ Nuova scheda</button>
      </section>
      <Section title="Categorie" testId="home-categories">
        <div className="cat-grid">
          {CATEGORIES.map((c) => (
            <button key={c.id} type="button" className="cat" data-testid={`cat-${c.id}`} style={{ background: c.bg, borderColor: c.accent }} onClick={() => { (document.body.dataset.cat = c.id); onGo('models'); }}>
              <strong style={{ color: c.accent }}>{c.label}</strong>
              <small>{c.description}</small>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Modelli consigliati" testId="home-recommended" action={<button type="button" className="link" data-testid="see-all-models" onClick={() => { delete document.body.dataset.cat; onGo('models'); }}>Vedi tutti</button>}>
        <div className="tpl-grid">
          {TEMPLATES.filter((t) => t.recommended).map((t) => <TemplateCard key={t.id} id={t.id} textPath={textPath} onTemplate={onTemplate} />)}
        </div>
      </Section>
      <Section title="Progetti recenti" testId="home-recent" action={<button type="button" className="link" onClick={() => onGo('projects')}>Tutti i progetti</button>}>
        <ProjectRows kv={kv} version={0} limit={4} onOpen={onOpen} onError={onError} />
      </Section>
    </div>
  );
}

export function ModelsScreen({ textPath, onTemplate }: Pick<ScreenProps, 'textPath' | 'onTemplate'>) {
  const [cat, setCat] = useState<string | null>(() => document.body.dataset.cat ?? null);
  const pick = (id: string | null) => {
    setCat(id);
    if (id) document.body.dataset.cat = id;
    else delete document.body.dataset.cat;
  };
  return (
    <div className="screen models" data-testid="models">
      <h1>Modelli</h1>
      <div className="chips" role="group" aria-label="Categorie">
        <button type="button" className={cat === null ? 'chip on' : 'chip'} data-testid="models-all" onClick={() => pick(null)}>Tutti</button>
        {CATEGORIES.map((c) => <button key={c.id} type="button" className={cat === c.id ? 'chip on' : 'chip'} data-testid={`models-${c.id}`} onClick={() => pick(c.id)}>{c.short}</button>)}
      </div>
      {CATEGORIES.filter((c) => !cat || c.id === cat).map((c) => {
        const list = TEMPLATES.filter((t) => t.category === c.id);
        if (list.length === 0) return null;
        return (
          <section key={c.id} className="tpl-group">
            <h2 style={{ color: c.accent }}>{c.label}</h2>
            <div className="tpl-grid">{list.map((t) => <TemplateCard key={t.id} id={t.id} textPath={textPath} onTemplate={onTemplate} />)}</div>
          </section>
        );
      })}
    </div>
  );
}

export function ProjectsScreen({ kv, persistent, onOpen, onError, onImportFile }: Pick<ScreenProps, 'kv' | 'persistent' | 'onOpen' | 'onError' | 'onImportFile'>) {
  const [version, setVersion] = useState(0);
  return (
    <div className="screen projects" data-testid="projects">
      <h1>I miei progetti</h1>
      {!persistent ? <p className="notice error" role="alert">Il salvataggio locale non è disponibile in questo browser: i progetti restano solo in questa scheda. Usa «Esporta .mcs.json» per conservarli.</p> : null}
      <ProjectRows kv={kv} version={version} onOpen={onOpen} onError={onError} onDeleted={() => setVersion((v) => v + 1)} />
      <div className="svg-import">
        <h3>Apri da file</h3>
        <input type="file" accept=".json,.mcs.json,application/json" data-testid="import-file" onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          if (f) onImportFile(f);
        }} />
      </div>
    </div>
  );
}
