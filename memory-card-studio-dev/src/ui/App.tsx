import { useCallback, useEffect, useRef, useState } from 'react';
import { type Doc, newDoc, addElement, removeElement } from '../app/appState.ts';
import { type Evaluation, evaluate } from '../app/pipeline.ts';
import { clearDraft, docFromFileText, docToFileText, loadDraft, saveDraft, saveProject } from '../app/persistence.ts';
import { safeFileName } from '../export/filename.ts';
import { newProjectId } from '../domain/defaults.ts';
import { INVALID_FILE_MESSAGE } from '../export/projectFile.ts';
import { ChecksPanel, CardPanel, ElementList, ElementPanel, ExportPanel, type ExportNotice, SupportsPanel } from './panels.tsx';
import { IconDialog, ProjectsDialog } from './dialogs.tsx';
import { PhotoDialog } from './PhotoDialog.tsx';
import { ViewerPane } from './ViewerPane.tsx';
import { browserKv, downloadText, loadFonts, store, useStore, type FontsState } from './runtime.ts';

type Tab = 'card' | 'elemento' | 'supporti' | 'verifiche' | 'esporta';
const TABS: { id: Tab; label: string }[] = [
  { id: 'card', label: 'Card' },
  { id: 'elemento', label: 'Elemento' },
  { id: 'supporti', label: 'Supporti' },
  { id: 'verifiche', label: 'Verifiche' },
  { id: 'esporta', label: 'Esporta' },
];

interface Message {
  id: number;
  kind: 'ok' | 'error' | 'info';
  text: string;
}

const hhmm = (d: Date): string => d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
const kvEnv = browserKv();

export function App() {
  const snap = useStore();
  const { doc, ui } = snap;
  const [fonts, setFonts] = useState<FontsState | null>(null);
  const [ev, setEv] = useState<Evaluation | null>(null);
  const [busy, setBusy] = useState(true);
  const [tab, setTab] = useState<Tab>('card');
  const [dialog, setDialog] = useState<'icons' | 'projects' | 'photo' | null>(null);
  const [photoTarget, setPhotoTarget] = useState<string | null>(null);
  const [notice, setNotice] = useState<ExportNotice | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [projectId, setProjectId] = useState(() => newProjectId());
  const [saveState, setSaveState] = useState<{ ok: boolean; text: string } | null>(null);
  const [draft, setDraft] = useState<{ doc: Doc; savedAt: string; projectId: string | null } | null>(null);
  const msgId = useRef(0);

  const say = useCallback((kind: Message['kind'], text: string) => {
    setMessages((m) => [...m.slice(-3), { id: ++msgId.current, kind, text }]);
  }, []);

  // Font e bozza ----------------------------------------------------------------------------
  useEffect(() => {
    let alive = true;
    void loadFonts('./').then((f) => {
      if (!alive) return;
      setFonts(f);
      if (f.failed.length > 0) say('error', `Font non caricati: ${f.failed.map((x) => x.id).join(', ')}. I testi che li usano non possono essere costruiti.`);
    });
    const d = loadDraft(kvEnv.kv);
    if (d && d.ok) setDraft({ doc: d.doc, savedAt: d.savedAt, projectId: d.projectId });
    else if (d && !d.ok) say('error', d.error);
    if (!kvEnv.persistent) say('info', 'Il salvataggio locale non è disponibile in questo browser: esporta il progetto in .mcs.json per non perdere le modifiche.');
    return () => {
      alive = false;
    };
  }, [say]);

  // Valutazione del modello (stessa per anteprima, verifiche ed esportazione) ----------------
  useEffect(() => {
    if (!fonts) return;
    setBusy(true);
    const t = setTimeout(() => {
      try {
        setEv(evaluate(doc, fonts.textPath));
      } catch (e) {
        setEv(null);
        say('error', `Errore imprevisto nel calcolo del modello: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setBusy(false);
      }
    }, 120);
    return () => clearTimeout(t);
  }, [doc, fonts, say]);

  // Bozza automatica ------------------------------------------------------------------------
  useEffect(() => {
    if (!snap.dirty) return;
    const t = setTimeout(() => {
      const r = saveDraft(kvEnv.kv, store.snapshot.doc, projectId);
      setSaveState(r.ok ? { ok: true, text: `Bozza salvata alle ${hhmm(new Date())}` } : { ok: false, text: r.error });
    }, 1200);
    return () => clearTimeout(t);
  }, [doc, snap.dirty, projectId]);

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (store.dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, []);

  useEffect(() => {
    if (ui.selectedId) setTab('elemento');
  }, [ui.selectedId]);

  // Tastiera --------------------------------------------------------------------------------
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if (mod && e.key.toLowerCase() === 'y' && !typing) {
        e.preventDefault();
        store.redo();
      }
    };
    window.addEventListener('keydown', h as unknown as EventListener);
    return () => window.removeEventListener('keydown', h as unknown as EventListener);
  }, []);

  // Progetti --------------------------------------------------------------------------------
  const confirmDiscard = (): boolean => !store.dirty || window.confirm('Ci sono modifiche non salvate. Continuare e perderle?');

  const replaceDoc = (next: Doc, id: string, markSaved: boolean, warnings: string[] = []) => {
    store.load(next, markSaved);
    store.setUi({ viewMode: 'card' });
    setProjectId(id);
    setDraft(null);
    setNotice(null);
    setTab('card');
    setDialog(null);
    if (markSaved) clearDraft(kvEnv.kv);
    for (const w of warnings) say('info', w);
  };

  const onNew = () => {
    if (confirmDiscard()) replaceDoc(newDoc(), newProjectId(), true);
  };

  const onSave = () => {
    const r = saveProject(kvEnv.kv, projectId, store.snapshot.doc);
    if (r.ok) {
      store.markSaved();
      clearDraft(kvEnv.kv);
      setSaveState({ ok: true, text: `Salvato alle ${hhmm(new Date())}` });
      say('ok', `«${store.snapshot.doc.name}» salvato nell'archivio locale.`);
    } else {
      setSaveState({ ok: false, text: r.error });
      say('error', r.error);
    }
  };

  const onExportFile = () => {
    const d = store.snapshot.doc;
    downloadText(`${safeFileName(d.name) || 'card'}.mcs.json`, docToFileText(d));
    say('ok', 'Progetto esportato in un file .mcs.json.');
  };

  const onImportFile = async (file: File) => {
    if (!confirmDiscard()) return;
    try {
      const { doc: imported, warnings } = docFromFileText(await file.text());
      replaceDoc(imported, newProjectId(), false, warnings);
      say('ok', `«${imported.name}» importato.`);
    } catch (e) {
      say('error', e instanceof Error && e.message ? e.message : INVALID_FILE_MESSAGE);
    }
  };

  return (
    <div className="app" data-testid="app">
      <header className="topbar">
        <h1>Memory Card Studio</h1>
        <nav className="actions" aria-label="Progetto">
          <button type="button" className="btn" data-testid="btn-new" onClick={onNew}>Nuovo</button>
          <button type="button" className="btn" data-testid="btn-projects" onClick={() => setDialog('projects')}>Progetti…</button>
          <button type="button" className="btn primary" data-testid="btn-save" onClick={onSave}>Salva</button>
          <button type="button" className="btn" data-testid="btn-export-file" onClick={onExportFile}>Esporta .mcs.json</button>
          <span className="sep" />
          <button type="button" className="btn" data-testid="btn-undo" disabled={!snap.canUndo} onClick={() => store.undo()} title="Annulla (Ctrl+Z)">Annulla</button>
          <button type="button" className="btn" data-testid="btn-redo" disabled={!snap.canRedo} onClick={() => store.redo()} title="Ripeti (Ctrl+Maiusc+Z)">Ripeti</button>
        </nav>
        <span className={`save-state ${snap.dirty ? 'dirty' : ''} ${saveState && !saveState.ok ? 'bad' : ''}`} data-testid="save-state" role="status">
          {saveState && !saveState.ok ? saveState.text : snap.dirty ? `● Modifiche non salvate${saveState ? ` · ${saveState.text}` : ''}` : saveState ? saveState.text : 'Nessuna modifica'}
        </span>
      </header>

      {draft ? (
        <div className="banner info" data-testid="draft-banner" role="alert">
          <span>È stata trovata una bozza non salvata{draft.savedAt ? ` del ${new Date(draft.savedAt).toLocaleString('it-IT')}` : ''} («{draft.doc.name}»).</span>
          <button type="button" className="btn small" data-testid="draft-restore" onClick={() => {
            const d = draft;
            replaceDoc(d.doc, d.projectId ?? newProjectId(), false);
            say('ok', 'Bozza ripristinata.');
          }}>Ripristina</button>
          <button type="button" className="btn small" data-testid="draft-discard" onClick={() => {
            clearDraft(kvEnv.kv);
            setDraft(null);
          }}>Scarta</button>
        </div>
      ) : null}
      {messages.length > 0 ? (
        <div className="messages" aria-live="polite">
          {messages.map((m) => (
            <div key={m.id} className={`banner ${m.kind}`} data-testid={`msg-${m.kind}`}>
              <span>{m.text}</span>
              <button type="button" className="btn small" aria-label="Chiudi messaggio" onClick={() => setMessages((x) => x.filter((y) => y.id !== m.id))}>✕</button>
            </div>
          ))}
        </div>
      ) : null}

      <main className="workspace">
        <aside className="left" aria-label="Elementi">
          <h2>Elementi</h2>
          <ElementList doc={doc} selectedId={ui.selectedId} onAddIcon={() => setDialog('icons')} onAddPhoto={() => { setPhotoTarget(null); setDialog('photo'); }} />
        </aside>
        <section className="center" aria-label="Anteprima">
          <ViewerPane ev={ev} busy={busy} mode={ui.viewMode} useSupport={ui.useSupport} />
          <div className={`statusbar ${ev ? (ev.canExport ? 'ok' : 'bad') : ''}`} data-testid="statusbar" role="status">
            {ev ? ev.summary : 'Calcolo del modello…'}
          </div>
        </section>
        <aside className="right" aria-label="Proprietà">
          <div className="seg tabs" role="tablist">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} data-testid={`tab-${t.id}`} onClick={() => setTab(t.id)}>{t.label}</button>
            ))}
          </div>
          {tab === 'card' ? <CardPanel doc={doc} /> : null}
          {tab === 'elemento' ? <ElementPanel doc={doc} selectedId={ui.selectedId} onReplaceImage={(id) => { setPhotoTarget(id); setDialog('photo'); }} /> : null}
          {tab === 'supporti' ? <SupportsPanel doc={doc} ev={ev} viewSupport={ui.useSupport} /> : null}
          {tab === 'verifiche' ? <ChecksPanel ev={ev} busy={busy} /> : null}
          {tab === 'esporta' ? <ExportPanel doc={doc} ev={ev} notice={notice} onNotice={setNotice} /> : null}
        </aside>
      </main>

      {dialog === 'icons' ? (
        <IconDialog card={doc.design.card} onClose={() => setDialog(null)} onPick={(el) => {
          store.update((d) => addElement(d, el));
          store.setUi({ selectedId: el.id });
          setDialog(null);
        }} />
      ) : null}
      {dialog === 'photo' ? (() => {
        const old = photoTarget ? doc.design.elements.find((e) => e.id === photoTarget) : undefined;
        return (
          <PhotoDialog card={doc.design.card} target={old ? { x: old.x, y: old.y, size: Math.max(old.width, old.height) } : undefined} onClose={() => setDialog(null)} onAdd={(el) => {
            store.update((d) => {
              let next = addElement(d, { ...el, ...(old ? { rotation: old.rotation, name: el.name } : {}) });
              if (old) next = removeElement(next, old.id);
              return next;
            });
            store.setUi({ selectedId: el.id });
            setDialog(null);
            setPhotoTarget(null);
          }} />
        );
      })() : null}
      {dialog === 'projects' ? (
        <ProjectsDialog kv={kvEnv.kv} persistent={kvEnv.persistent} currentId={projectId} onClose={() => setDialog(null)} onError={(m) => say('error', m)}
          onTemplate={(d) => { if (confirmDiscard()) replaceDoc(d, newProjectId(), true); }}
          onOpen={(d, id, w) => { if (confirmDiscard()) replaceDoc(d, id, true, w); }}
          onImportFile={(f) => void onImportFile(f)} />
      ) : null}
    </div>
  );
}
