import { useCallback, useEffect, useRef, useState } from 'react';
import { type Doc, newDoc, addElement, removeElement } from '../app/appState.ts';
import { type Evaluation, evaluate } from '../app/pipeline.ts';
import { clearDraft, docFromFileText, docToFileText, loadDraft, saveDraft, saveProject } from '../app/persistence.ts';
import { safeFileName } from '../export/filename.ts';
import { newProjectId } from '../domain/defaults.ts';
import { INVALID_FILE_MESSAGE } from '../export/projectFile.ts';
import { ChecksPanel, ElementList, ElementPanel, ExportPanel, FormatPanel, FramePanel, type ExportNotice, SupportsPanel } from './panels.tsx';
import { IconDialog } from './dialogs.tsx';
import { Canvas2D } from './Canvas2D.tsx';
import { HomeScreen, ModelsScreen, ProjectsScreen, SiteHeader, type Screen } from './screens.tsx';
import { textElement, DEFAULT_INK } from '../domain/defaults.ts';
import { PhotoDialog } from './PhotoDialog.tsx';
import { ViewerPane } from './ViewerPane.tsx';
import { browserKv, downloadText, loadFonts, store, useStore, withCustomFonts, type FontsState } from './runtime.ts';
import { FontManager } from './FontManager.tsx';
import { fontUi, useFontUi } from './fontUi.ts';
import { openFontStore, type FontStore, type UserFontRecord } from './fontStore.ts';
import { addFontFromBytes } from '../app/fontImport.ts';
import { knownFontName, missingFonts, missingFontMessage, rememberFontName } from '../domain/fontRegistry.ts';
import { parseTtf, type TtfFont } from '../geometry/ttf.ts';

type Tool = 'testo' | 'icone' | 'foto' | 'cornice' | 'formato' | 'livelli' | 'supporti' | 'verifiche' | 'esporta';
const TOOLS: { id: Tool; label: string; icon: string }[] = [
  { id: 'testo', label: 'Testo', icon: 'T' },
  { id: 'icone', label: 'Icone', icon: '★' },
  { id: 'foto', label: 'Foto', icon: '▣' },
  { id: 'cornice', label: 'Cornice', icon: '▢' },
  { id: 'formato', label: 'Formato', icon: '⤢' },
  { id: 'livelli', label: 'Livelli', icon: '☰' },
  { id: 'supporti', label: 'Supporti', icon: '⌂' },
  { id: 'verifiche', label: 'Verifiche', icon: '✓' },
  { id: 'esporta', label: 'Esporta', icon: '⇩' },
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
  const [tool, setTool] = useState<Tool>('formato');
  const [screen, setScreen] = useState<Screen>('home');
  const [preview, setPreview] = useState(false);
  const [dialog, setDialog] = useState<'icons' | 'photo' | null>(null);
  const [photoTarget, setPhotoTarget] = useState<string | null>(null);
  const [notice, setNotice] = useState<ExportNotice | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [projectId, setProjectId] = useState(() => newProjectId());
  const [saveState, setSaveState] = useState<{ ok: boolean; text: string } | null>(null);
  const [draft, setDraft] = useState<{ doc: Doc; savedAt: string; projectId: string | null } | null>(null);
  const msgId = useRef(0);
  const fontStoreRef = useRef<FontStore | null>(null);
  const baseFontsRef = useRef<FontsState | null>(null);
  const recordsRef = useRef<UserFontRecord[]>([]);
  const fui = useFontUi();

  const say = useCallback((kind: Message['kind'], text: string) => {
    setMessages((m) => [...m.slice(-3), { id: ++msgId.current, kind, text }]);
  }, []);

  // Font e bozza ----------------------------------------------------------------------------
  useEffect(() => {
    let alive = true;
    // Font incorporati + personalizzati dall'archivio del browser: il modello si calcola solo a font pronti.
    void (async () => {
      const [f, fs] = await Promise.all([loadFonts('./'), openFontStore()]);
      if (!alive) return;
      fontStoreRef.current = fs;
      baseFontsRef.current = f;
      if (f.failed.length > 0) say('error', `Font non caricati: ${f.failed.map((x) => x.id).join(', ')}. I testi che li usano non possono essere costruiti.`);
      let records: UserFontRecord[] = [];
      try {
        records = await fs.list();
      } catch (e) {
        say('error', `Font personalizzati non leggibili dall'archivio del browser: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!alive) return;
      recordsRef.current = records;
      fontUi.set({ persistent: fs.persistent });
      applyCustom(records);
    })();
    const d = loadDraft(kvEnv.kv);
    if (d && d.ok) setDraft({ doc: d.doc, savedAt: d.savedAt, projectId: d.projectId });
    else if (d && !d.ok) say('error', d.error);
    if (!kvEnv.persistent) say('info', 'Il salvataggio locale non è disponibile in questo browser: esporta il progetto in .mcs.json per non perdere le modifiche.');
    return () => {
      alive = false;
    };
  }, [say]);

  /** Ricostruisce font e anteprime a partire dai record salvati. */
  const applyCustom = useCallback((records: UserFontRecord[]) => {
    const base = baseFontsRef.current;
    if (!base) return;
    const map = new Map<string, TtfFont>();
    const failed: string[] = [];
    for (const r of records) {
      try {
        map.set(r.id, parseTtf(r.sfnt));
        rememberFontName(r.id, r.name);
      } catch {
        failed.push(r.name);
      }
    }
    if (failed.length > 0) say('error', `Font personalizzati non leggibili (archivio danneggiato?): ${failed.join(', ')}. Rimuovili e aggiungili di nuovo.`);
    fontUi.set({ userFonts: records.map(({ sfnt: _s, ...meta }) => meta) });
    setFonts(withCustomFonts(base, map));
    // Anteprime nell'elenco: FontFace solo per l'interfaccia (i testi della card usano i contorni dei glifi).
    for (const r of records) {
      if (fontUi.get().previews[r.id] || typeof FontFace === 'undefined') continue;
      const family = `mcs-${r.id.replace(/\W/g, '')}`;
      try {
        const face = new FontFace(family, r.sfnt.slice(0));
        void face.load().then(() => {
          document.fonts.add(face);
          fontUi.set({ previews: { ...fontUi.get().previews, [r.id]: family } });
        }).catch(() => undefined);
      } catch {
        // anteprima non disponibile: il font funziona comunque
      }
    }
  }, [say]);

  fontUi.actions.add = async (file: File) => {
    const fs = fontStoreRef.current;
    if (!fs) {
      fontUi.set({ status: { kind: 'error', lines: ['L\'archivio dei font non è ancora pronto: riprova tra un istante.'] } });
      return;
    }
    const r = await addFontFromBytes(await file.arrayBuffer(), file.name, fs);
    if (!r.ok) {
      fontUi.set({ status: { kind: 'error', lines: [r.error] } });
      return;
    }
    if (!r.already) recordsRef.current = [...recordsRef.current, r.record];
    applyCustom(recordsRef.current);
    fontUi.set({ status: { kind: 'ok', lines: [`Font «${r.record.name}» ${r.already ? 'già presente' : 'aggiunto'} (${r.record.format.toUpperCase()}). Scegli il testo e selezionalo dal menu «Carattere» o con «Usa per il testo selezionato».`, ...r.notes] } });
    // Se il testo selezionato usava questo font ora mancante, non serve altro: il modello si ricalcola da solo.
  };
  fontUi.actions.remove = (id: string) => {
    const fs = fontStoreRef.current;
    if (!fs) return;
    void fs.remove(id).then(() => {
      recordsRef.current = recordsRef.current.filter((r) => r.id !== id);
      applyCustom(recordsRef.current);
      fontUi.set({ status: { kind: 'info', lines: ['Font rimosso dal browser. I testi che lo usavano restano nel progetto ma non si possono esportare finché non lo riaggiungi.'] } });
    }).catch((e: unknown) => fontUi.set({ status: { kind: 'error', lines: [`Rimozione non riuscita: ${e instanceof Error ? e.message : String(e)}`] } }));
  };

  // Font usati dal progetto ma non disponibili ------------------------------------------------
  useEffect(() => {
    if (!fonts) return;
    const ids = missingFonts(doc.design, fonts.available);
    const next = ids.map((id) => ({ id, name: knownFontName(id) ?? id }));
    const cur = fontUi.get().missing;
    if (next.length !== cur.length || next.some((m, i) => m.id !== cur[i]!.id)) fontUi.set({ missing: next });
  }, [doc.design, fonts]);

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
    const el = ui.selectedId ? store.snapshot.doc.design.elements.find((e) => e.id === ui.selectedId) : null;
    if (el) setTool(el.type === 'text' ? 'testo' : el.type === 'icon' ? 'icone' : 'foto');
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
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && !mod) {
        const id = store.snapshot.ui.selectedId;
        if (id) {
          e.preventDefault();
          store.update((d) => removeElement(d, id));
        }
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
    setTool('formato');
    setDialog(null);
    setPreview(false);
    setScreen('editor');
    if (markSaved) clearDraft(kvEnv.kv);
    for (const w of warnings) say('info', w);
  };

  const onNew = () => {
    if (confirmDiscard()) replaceDoc(newDoc(), newProjectId(), true);
  };
  const onTemplate = (d: Doc) => {
    if (confirmDiscard()) replaceDoc(d, newProjectId(), true);
  };
  const onOpenProject = (d: Doc, id: string, w: string[]) => {
    if (confirmDiscard()) replaceDoc(d, id, true, w);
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
      const { doc: imported, warnings, fonts: projectFonts } = docFromFileText(await file.text());
      for (const pf of projectFonts) rememberFontName(pf.id, pf.name);
      if (fonts) {
        for (const id of missingFonts(imported.design, fonts.available)) warnings.push(missingFontMessage(id, projectFonts.find((x) => x.id === id)?.name));
      }
      fontUi.set({ missing: [] });
      replaceDoc(imported, newProjectId(), false, warnings);
      say('ok', `«${imported.name}» importato.`);
    } catch (e) {
      say('error', e instanceof Error && e.message ? e.message : INVALID_FILE_MESSAGE);
    }
  };

  const sel = doc.design.elements.find((e) => e.id === ui.selectedId) ?? null;
  const replaceImage = (id: string) => { setPhotoTarget(id); setDialog('photo'); };
  const selectedPanel = (type: 'text' | 'icon' | 'image') => (sel && sel.type === type
    ? <ElementPanel doc={doc} selectedId={ui.selectedId} lockAspect={ui.lockAspect} textPath={fonts?.textPath ?? null} onReplaceImage={replaceImage} />
    : null);
  const inEditor = screen === 'editor';

  const banners = (
    <>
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
      {fui.missing.length > 0 ? (
        <div className="banner error" data-testid="font-missing" role="alert">
          <span>{fui.missing.map((m) => missingFontMessage(m.id, m.name)).join(' ')}</span>
          <button type="button" className="btn small" data-testid="font-missing-add" onClick={() => { setScreen('editor'); setTool('testo'); }}>Aggiungi font</button>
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
    </>
  );

  const screenProps = {
    kv: kvEnv.kv,
    persistent: kvEnv.persistent,
    textPath: fonts?.textPath ?? null,
    onTemplate,
    onOpen: onOpenProject,
    onError: (m: string) => say('error', m),
    onImportFile: (f: File) => void onImportFile(f),
    onGo: (s: Screen) => setScreen(s),
    onNew,
  };

  if (!inEditor) {
    return (
      <div className="app site" data-testid="app">
        <SiteHeader screen={screen} onGo={setScreen} onNew={onNew} />
        {banners}
        {screen === 'home' ? <HomeScreen {...screenProps} onCategory={() => setScreen('models')} /> : null}
        {screen === 'models' ? <ModelsScreen textPath={screenProps.textPath} onTemplate={onTemplate} /> : null}
        {screen === 'projects' ? <ProjectsScreen {...screenProps} /> : null}
      </div>
    );
  }

  return (
    <div className="app editor" data-testid="app">
      <header className="topbar">
        <button type="button" className="btn" data-testid="btn-back" aria-label="Torna alla home" onClick={() => setScreen('home')}>←</button>
        <input type="text" className="name-input" aria-label="Nome del progetto" data-testid="project-name" maxLength={60} value={doc.name} onChange={(e) => store.update((d) => ({ ...d, name: e.currentTarget.value }), 'nome')} />
        <span className={`save-state ${snap.dirty ? 'dirty' : ''} ${saveState && !saveState.ok ? 'bad' : ''}`} data-testid="save-state" role="status">
          {saveState && !saveState.ok ? saveState.text : snap.dirty ? `● Modifiche non salvate${saveState ? ` · ${saveState.text}` : ''}` : saveState ? saveState.text : 'Salvato'}
        </span>
        <nav className="actions" aria-label="Progetto">
          <button type="button" className="btn" data-testid="btn-undo" disabled={!snap.canUndo} onClick={() => store.undo()} title="Annulla (Ctrl+Z)" aria-label="Annulla">↶</button>
          <button type="button" className="btn" data-testid="btn-redo" disabled={!snap.canRedo} onClick={() => store.redo()} title="Ripeti (Ctrl+Maiusc+Z)" aria-label="Ripeti">↷</button>
          <button type="button" className="btn" data-testid="btn-save" onClick={onSave}>Salva</button>
          <button type="button" className="btn" data-testid="btn-preview3d" aria-pressed={preview} onClick={() => setPreview((v) => !v)}>Anteprima 3D</button>
          <button type="button" className="btn primary" data-testid="btn-export" onClick={() => setTool('esporta')}>Esporta</button>
        </nav>
      </header>
      {banners}

      <main className="workspace">
        <nav className="rail" aria-label="Strumenti" role="tablist">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tool === t.id} className={tool === t.id ? 'tool on' : 'tool'} data-testid={`tab-${t.id}`} onClick={() => setTool(t.id)}>
              <span className="ico" aria-hidden="true">{t.icon}</span><span>{t.label}</span>
            </button>
          ))}
        </nav>
        <section className="center" aria-label="Card">
          <Canvas2D doc={doc} textPath={fonts?.textPath ?? null} selectedId={ui.selectedId} lockAspect={ui.lockAspect} onPlaceholder={replaceImage} />
          <div className={`statusbar ${ev ? (ev.canExport ? 'ok' : 'bad') : ''}`} data-testid="statusbar" role="status">
            {ev ? ev.summary : 'Calcolo del modello…'}
          </div>
        </section>
        <aside className="panel" aria-label="Strumento" data-tool={tool}>
          {tool === 'testo' ? (
            <div className="panel-body" data-testid="panel-testo">
              <button type="button" className="btn primary wide" data-testid="add-text" onClick={() => {
                const c = doc.design.card;
                const el = textElement('Nuovo testo', c.width / 2, c.height / 2, 8, 'Nunito', DEFAULT_INK);
                store.update((d) => addElement(d, el));
                store.setUi({ selectedId: el.id });
              }}>+ Aggiungi testo</button>
              <FontManager doc={doc} selectedId={ui.selectedId} />
              {selectedPanel('text') ?? <p className="empty">Tocca un testo sulla card per modificarlo, oppure aggiungine uno.</p>}
            </div>
          ) : null}
          {tool === 'icone' ? (
            <div className="panel-body" data-testid="panel-icone">
              <button type="button" className="btn primary wide" data-testid="add-icon" onClick={() => setDialog('icons')}>+ Icona o SVG</button>
              {selectedPanel('icon') ?? <p className="empty">Scegli un'icona dalla libreria o importa un tuo SVG: vedrai un'anteprima prima di inserirlo.</p>}
            </div>
          ) : null}
          {tool === 'foto' ? (
            <div className="panel-body" data-testid="panel-foto">
              <button type="button" className="btn primary wide" data-testid="add-photo" onClick={() => { setPhotoTarget(null); setDialog('photo'); }}>+ Foto o logo</button>
              {selectedPanel('image') ?? <p className="empty">La foto diventa una sagoma in rilievo: scegli soglia, dettaglio e inversione nell'anteprima.</p>}
            </div>
          ) : null}
          {tool === 'cornice' ? <FramePanel doc={doc} /> : null}
          {tool === 'formato' ? <FormatPanel doc={doc} /> : null}
          {tool === 'livelli' ? <ElementList doc={doc} selectedId={ui.selectedId} onAddIcon={() => setDialog('icons')} onAddPhoto={() => { setPhotoTarget(null); setDialog('photo'); }} /> : null}
          {tool === 'supporti' ? <SupportsPanel doc={doc} ev={ev} viewSupport={ui.useSupport} /> : null}
          {tool === 'verifiche' ? <ChecksPanel ev={ev} busy={busy} /> : null}
          {tool === 'esporta' ? (
            <div>
              <ExportPanel doc={doc} ev={ev} notice={notice} onNotice={setNotice} />
              <div className="panel-body">
                <button type="button" className="btn wide" data-testid="btn-export-file" onClick={onExportFile}>Esporta il progetto (.mcs.json)</button>
              </div>
            </div>
          ) : null}
        </aside>
      </main>

      {preview ? (
        <div className="preview-sheet" data-testid="preview3d" role="dialog" aria-label="Anteprima 3D">
          <header>
            <h2>Anteprima 3D</h2>
            <button type="button" className="btn small" data-testid="preview-close" onClick={() => setPreview(false)}>Chiudi</button>
          </header>
          <ViewerPane ev={ev} busy={busy} mode={ui.viewMode} useSupport={ui.useSupport} />
        </div>
      ) : null}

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
    </div>
  );
}
