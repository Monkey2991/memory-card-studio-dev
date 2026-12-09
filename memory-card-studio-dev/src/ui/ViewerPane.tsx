import { useEffect, useMemo, useRef, useState } from 'react';
import type { Evaluation, ViewScene } from '../app/pipeline.ts';
import { SUPPORT_KINDS, SUPPORT_LABELS } from '../app/appState.ts';
import type { ViewMode } from '../app/store.ts';
import type { SupportKind } from '../geometry/supports/common.ts';
import { Viewer, type ViewerScene } from '../render/viewer.ts';
import { VIEW_LABELS, type ViewName } from '../render/viewMath.ts';
import { store } from './runtime.ts';

const groupOf = (i: ViewScene['items'][number]): string => (i.group === 'card' ? i.role : 'supporto');

export function ViewerPane({ ev, busy, mode, useSupport }: { ev: Evaluation | null; busy: boolean; mode: ViewMode; useSupport: SupportKind }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const [supported, setSupported] = useState(true);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const lastKey = useRef('');

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let viewer: Viewer;
    try {
      viewer = new Viewer(canvas);
    } catch {
      setSupported(false);
      return;
    }
    if (!viewer.supported) {
      setSupported(false);
      return;
    }
    viewerRef.current = viewer;
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      canvas.dataset.theme = dark?.matches ? 'dark' : 'light';
      viewer.requestRender();
    };
    applyTheme();
    dark?.addEventListener('change', applyTheme);
    return () => {
      dark?.removeEventListener('change', applyTheme);
      viewer.dispose();
      viewerRef.current = null;
    };
  }, []);

  const scene: ViewScene | null = useMemo(() => {
    if (!ev) return null;
    if (mode === 'uso') return ev.uso[useSupport] ?? null;
    if (mode === 'piatto') return ev.piatto;
    return ev.card;
  }, [ev, mode, useSupport]);

  useEffect(() => {
    const v = viewerRef.current;
    if (!v) return;
    const vs: ViewerScene | null = scene ? { bounds: scene.bounds, bed: scene.bed, items: scene.items.map((i) => ({ id: i.id, color: i.color, group: groupOf(i), mesh: i.mesh })) } : null;
    const key = `${mode}:${useSupport}`;
    const refit = key !== lastKey.current || !lastKey.current;
    lastKey.current = key;
    v.setScene(vs, refit);
  }, [scene, mode, useSupport]);

  useEffect(() => {
    viewerRef.current?.setHiddenGroups(hidden);
  }, [hidden, scene]);

  const toggle = (g: string) => setHidden((h) => {
    const n = new Set(h);
    if (n.has(g)) n.delete(g);
    else n.add(g);
    return n;
  });
  const enabled = (ev?.enabledKinds ?? []).filter((k) => !!ev?.uso[k]);
  const hasUso = enabled.length > 0;
  const emptyMsg = mode === 'uso' && !ev?.uso[useSupport] ? 'Abilita un supporto per vederlo montato.' : mode === 'piatto' && ev && !ev.piatto ? 'Il piatto non è disponibile: card e supporti non entrano insieme in 256 × 256 mm.' : '';
  const roles = new Set(scene?.items.map(groupOf) ?? []);

  return (
    <div className="viewer" data-testid="viewer">
      <div className="viewer-bar" role="toolbar" aria-label="Anteprima 3D">
        <div className="seg" role="group" aria-label="Cosa mostrare">
          <button type="button" aria-pressed={mode === 'card'} className={mode === 'card' ? 'on' : ''} data-testid="mode-card" onClick={() => store.setUi({ viewMode: 'card' })}>Card</button>
          <button type="button" aria-pressed={mode === 'uso'} className={mode === 'uso' ? 'on' : ''} data-testid="mode-uso" disabled={!hasUso} title={hasUso ? 'Card montata nel supporto' : 'Abilita un supporto'} onClick={() => store.setUi({ viewMode: 'uso', useSupport: enabled.includes(useSupport) ? useSupport : enabled[0]! })}>In uso</button>
          <button type="button" aria-pressed={mode === 'piatto'} className={mode === 'piatto' ? 'on' : ''} data-testid="mode-piatto" onClick={() => store.setUi({ viewMode: 'piatto' })}>Piatto</button>
        </div>
        {mode === 'uso' && hasUso ? (
          <select aria-label="Supporto mostrato" data-testid="uso-support" value={useSupport} onChange={(e) => store.setUi({ useSupport: e.currentTarget.value as SupportKind })}>
            {SUPPORT_KINDS.filter((k) => enabled.includes(k)).map((k) => <option key={k} value={k}>{SUPPORT_LABELS[k]}</option>)}
          </select>
        ) : null}
        <div className="seg" role="group" aria-label="Vista">
          {(Object.keys(VIEW_LABELS) as ViewName[]).map((v) => (
            <button key={v} type="button" data-testid={`view-${v}`} onClick={() => viewerRef.current?.setView(v)}>{VIEW_LABELS[v]}</button>
          ))}
          <button type="button" data-testid="view-fit" title="Inquadra tutto (doppio clic sull'anteprima)" onClick={() => viewerRef.current?.fit()}>Inquadra</button>
        </div>
        <div className="seg" role="group" aria-label="Parti visibili">
          {[['base', 'Base'], ['rilievo', 'Rilievi'], ['intarsio', 'Incisioni e a filo'], ['supporto', 'Supporti']].filter(([g]) => roles.has(g!)).map(([g, label]) => (
            <button key={g} type="button" aria-pressed={!hidden.has(g!)} className={hidden.has(g!) ? '' : 'on'} data-testid={`show-${g}`} onClick={() => toggle(g!)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="canvas-wrap">
        {supported ? <canvas ref={canvasRef} data-testid="canvas" aria-label="Anteprima 3D del modello: trascina per ruotare, rotella per ingrandire, Maiusc o tasto destro per spostare" /> : (
          <p className="notice error" role="alert" data-testid="no-webgl">WebGL non è disponibile in questo browser: l'anteprima 3D non può essere mostrata. L'esportazione funziona comunque.</p>
        )}
        {busy ? <span className="busy" role="status">Aggiornamento…</span> : null}
        {emptyMsg ? <p className="overlay-msg" data-testid="overlay-msg">{emptyMsg}</p> : null}
      </div>
    </div>
  );
}
