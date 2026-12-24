import { useState } from 'react';
import { type Doc, SUPPORT_KINDS, SUPPORT_LABELS, addElement, duplicateElement, moveElement, removeElement, setBorder, setCard, setFrame, setSupport, setSupportParam, updateElement } from '../app/appState.ts';
import { type DownloadFile, type ExportKind, exportFile } from '../app/exporting.ts';
import type { Evaluation } from '../app/pipeline.ts';
import { SUPPORT_PARAMS, type ParamSpec } from '../app/supportWorkflow.ts';
import { PEG_DEFAULTS, minBaseFor, type PegParams } from '../geometry/supports/easelPegs.ts';
import { minBaseThickness, WALL_SLOT_DEFAULTS, type WallSlotParams } from '../geometry/supports/wallSlot.ts';
import { CARD_PRESETS, DEFAULT_INK, textElement } from '../domain/defaults.ts';
import { fontOptions } from '../domain/fontRegistry.ts';
import { useFontUi } from './fontUi.ts';
import type { CardShape, DesignElement, EdgeMode, FrameStyle, IconElement, Mode, TextAlign, TextElement } from '../domain/types.ts';
import type { SupportKind } from '../geometry/supports/common.ts';
import { AreaField, ColorField, NumberField, Section, SelectField, Segmented, TextField, Toggle } from './controls.tsx';
import { downloadFile, store } from './runtime.ts';
import { elementSize } from '../geometry/model.ts';
import type { TextPathProvider } from '../geometry/textToPath.ts';
import { round1 } from './transform.ts';

const SHAPES: { value: CardShape; label: string }[] = [
  { value: 'rettangolo', label: 'Rettangolo' },
  { value: 'cerchio', label: 'Cerchio' },
  { value: 'ovale', label: 'Ovale' },
  { value: 'arco', label: 'Arco' },
  { value: 'cuore', label: 'Cuore' },
  { value: 'stella', label: 'Stella' },
  { value: 'esagono', label: 'Esagono' },
  { value: 'ottagono', label: 'Ottagono' },
];

const MODES: { value: Mode; label: string; title: string }[] = [
  { value: 'rilievo', label: 'Rilievo', title: 'In rilievo sopra la base' },
  { value: 'inciso', label: 'Inciso', title: 'Incavo nella base, riempito dal colore' },
  { value: 'filo', label: 'A filo', title: 'A filo con la superficie, in un altro colore' },
];

const FRAME_STYLES: { value: FrameStyle; label: string }[] = [
  { value: 'nessuna', label: 'Nessuna' },
  { value: 'semplice', label: 'Semplice' },
  { value: 'doppia', label: 'Doppia' },
  { value: 'punti', label: 'Punti' },
  { value: 'angoli', label: 'Angoli' },
];

const act = (fn: (d: Doc) => Doc, key?: string): void => store.update(fn, key);

// ---------------------------------------------------------------------------------------------
// Card

export function FormatPanel({ doc }: { doc: Doc }) {
  const c = doc.design.card;
  const preset = CARD_PRESETS.find((p) => p.id === c.preset) ? c.preset : 'custom';
  return (
    <div className="panel-body" data-testid="panel-format">
      <Section title="Forma e dimensioni">
        <SelectField label="Formato" value={preset} testId="card-preset" options={[...CARD_PRESETS.map((p) => ({ value: p.id, label: p.label })), { value: 'custom', label: 'Personalizzato' }]} onChange={(v) => {
          const p = CARD_PRESETS.find((x) => x.id === v);
          if (p) act((d) => setCard(d, { width: p.w, height: p.h }));
        }} />
        <NumberField label="Larghezza" unit="mm" value={c.width} min={20} max={180} testId="card-width" onChange={(v) => act((d) => setCard(d, { width: v }), 'card-w')} />
        <NumberField label="Altezza" unit="mm" value={c.height} min={20} max={180} testId="card-height" onChange={(v) => act((d) => setCard(d, { height: v }), 'card-h')} />
        <div className="field wide">
          <button type="button" className="btn small" data-testid="card-rotate" onClick={() => act((d) => setCard(d, { width: c.height, height: c.width }))}>
            Ruota il formato (scambia larghezza e altezza)
          </button>
        </div>
        <SelectField label="Forma" value={c.shape ?? 'rettangolo'} testId="card-shape" options={SHAPES} onChange={(v) => act((d) => setCard(d, { shape: v as CardShape }))} />
        {c.shape === 'cuore' || c.shape === 'stella' ? <p className="hint">Cuore e stella mantengono le proporzioni naturali: cambiando una misura l'altra si adatta.</p> : null}
        <NumberField label="Raggio degli angoli" unit="mm" value={c.cornerRadius} min={0} max={60} step={0.5} testId="card-radius" onChange={(v) => act((d) => setCard(d, { cornerRadius: v }), 'card-r')} />
      </Section>
      <Section title="Spessori" hint="La profondità dell'incisione resta sempre almeno 0,4 mm sotto lo spessore della base.">
        <NumberField label="Spessore della base" unit="mm" value={c.baseThickness} min={0.8} max={8} step={0.1} testId="card-base" onChange={(v) => act((d) => setCard(d, { baseThickness: v }), 'card-t')} />
        <NumberField label="Altezza dei rilievi" unit="mm" value={c.reliefHeight} min={0.2} max={4} step={0.1} testId="card-relief" onChange={(v) => act((d) => setCard(d, { reliefHeight: v }), 'card-rh')} />
        <NumberField label="Profondità delle incisioni" unit="mm" value={c.engraveDepth} min={0.1} max={7.6} step={0.1} testId="card-engrave" onChange={(v) => act((d) => setCard(d, { engraveDepth: v }), 'card-ed')} />
        <ColorField label="Colore della base" value={c.baseColor} testId="card-color" onChange={(v) => act((d) => setCard(d, { baseColor: v }), 'card-c')} />
      </Section>
    </div>
  );
}

export function FramePanel({ doc }: { doc: Doc }) {
  const c = doc.design.card;
  return (
    <div className="panel-body" data-testid="panel-frame">
      <Section title="Contorno">
        <Toggle label="Contorno attivo" checked={c.border.enabled} testId="border-enabled" onChange={(v) => act((d) => setBorder(d, { enabled: v }))} />
        <Segmented<EdgeMode> label="Modalità" value={c.border.mode} options={MODES} onChange={(v) => act((d) => setBorder(d, { mode: v }))} />
        <NumberField label="Larghezza" unit="mm" value={c.border.width} min={0.4} max={6} step={0.1} onChange={(v) => act((d) => setBorder(d, { width: v }), 'bd-w')} />
        <ColorField label="Colore" value={c.border.color} onChange={(v) => act((d) => setBorder(d, { color: v }), 'bd-c')} />
      </Section>
      <Section title="Cornice decorativa">
        <SelectField label="Stile" value={c.frame.style} testId="frame-style" options={FRAME_STYLES} onChange={(v) => act((d) => setFrame(d, { style: v as FrameStyle }))} />
        <Segmented<EdgeMode> label="Modalità" value={c.frame.mode} options={MODES} onChange={(v) => act((d) => setFrame(d, { mode: v }))} />
        <NumberField label="Distanza dal bordo" unit="mm" value={c.frame.inset} min={1} max={20} step={0.5} onChange={(v) => act((d) => setFrame(d, { inset: v }), 'fr-i')} />
        <NumberField label="Larghezza" unit="mm" value={c.frame.width} min={0.4} max={4} step={0.1} onChange={(v) => act((d) => setFrame(d, { width: v }), 'fr-w')} />
        <ColorField label="Colore" value={c.frame.color} onChange={(v) => act((d) => setFrame(d, { color: v }), 'fr-c')} />
      </Section>
    </div>
  );
}

export function CardPanel({ doc }: { doc: Doc }) {
  return (
    <div data-testid="panel-card">
      <FormatPanel doc={doc} />
      <FramePanel doc={doc} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Elenco degli elementi

const typeLabel = (e: DesignElement): string => (e.type === 'text' ? 'Testo' : e.type === 'icon' ? (e.layer === 'decorazioni' ? 'Decorazione' : 'Icona') : 'Foto');

export function ElementList({ doc, selectedId, onAddIcon, onAddPhoto }: { doc: Doc; selectedId: string | null; onAddIcon: () => void; onAddPhoto: () => void }) {
  const els = doc.design.elements;
  const sel = els.find((e) => e.id === selectedId) ?? null;
  const card = doc.design.card;
  const select = (id: string | null) => store.setUi({ selectedId: id });
  return (
    <div className="panel-body" data-testid="panel-elements">
      <div className="tools" role="toolbar" aria-label="Aggiungi elementi">
        <button type="button" className="btn" data-testid="add-text" onClick={() => {
          const el = textElement('Nuovo testo', card.width / 2, card.height / 2, 8, 'Nunito', DEFAULT_INK);
          act((d) => addElement(d, el));
          select(el.id);
        }}>
          + Testo
        </button>
        <button type="button" className="btn" data-testid="add-icon" onClick={onAddIcon}>
          + Icona / SVG
        </button>
        <button type="button" className="btn" data-testid="add-photo" onClick={onAddPhoto}>
          + Foto / logo
        </button>
      </div>
      {els.length === 0 ? <p className="empty">La card è vuota. Aggiungi un testo o un'icona.</p> : null}
      <ul className="elist" data-testid="element-list">
        {[...els].reverse().map((e) => (
          <li key={e.id} className={e.id === selectedId ? 'sel' : ''}>
            <button type="button" className="eye" aria-label={e.visible ? 'Nascondi' : 'Mostra'} aria-pressed={e.visible} title={e.visible ? 'Visibile: clic per nascondere' : 'Nascosto: clic per mostrare'} onClick={() => act((d) => updateElement(d, e.id, { visible: !e.visible }))}>
              {e.visible ? '●' : '○'}
            </button>
            <button type="button" className="name" data-testid="element-item" onClick={() => select(e.id)}>
              <span>{e.name || typeLabel(e)}</span>
              <small>{typeLabel(e)} · {e.mode}</small>
            </button>
          </li>
        ))}
      </ul>
      <div className="tools" role="toolbar" aria-label="Azioni sull'elemento selezionato">
        <button type="button" className="btn small" disabled={!sel} data-testid="el-up" title="Porta avanti" onClick={() => sel && act((d) => moveElement(d, sel.id, 1))}>↑</button>
        <button type="button" className="btn small" disabled={!sel} data-testid="el-down" title="Porta indietro" onClick={() => sel && act((d) => moveElement(d, sel.id, -1))}>↓</button>
        <button type="button" className="btn small" disabled={!sel} data-testid="el-dup" onClick={() => {
          if (!sel) return;
          const r = duplicateElement(store.snapshot.doc, sel.id);
          if (r.newId) {
            store.commit(r.doc);
            select(r.newId);
          }
        }}>
          Duplica
        </button>
        <button type="button" className="btn small danger" disabled={!sel} data-testid="el-del" onClick={() => sel && act((d) => removeElement(d, sel.id))}>
          Elimina
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Proprietà dell'elemento

export function ElementPanel({ doc, selectedId, lockAspect, textPath, onReplaceImage }: { doc: Doc; selectedId: string | null; lockAspect: boolean; textPath: TextPathProvider | null; onReplaceImage: (id: string) => void }) {
  const el = doc.design.elements.find((e) => e.id === selectedId);
  if (!el) return <div className="panel-body" data-testid="panel-element"><p className="empty">Seleziona un elemento dall'elenco per modificarne le proprietà.</p></div>;
  const set = (patch: Partial<DesignElement> & Record<string, unknown>, key?: string) => act((d) => updateElement(d, el.id, patch), key ? `${el.id}:${key}` : undefined);
  const aspect = el.height > 0 ? el.width / el.height : 1;
  return (
    <div className="panel-body" data-testid="panel-element">
      <Section title={typeLabel(el)}>
        <TextField label="Nome" value={el.name} maxLength={40} onChange={(v) => set({ name: v }, 'name')} />
        <Toggle label="Visibile" checked={el.visible} onChange={(v) => set({ visible: v })} />
        <Segmented<Mode> label="Modalità" value={el.mode} testId="el-mode" options={MODES} onChange={(v) => set({ mode: v })} />
        <NumberField label="Altezza del rilievo (0 = come la card)" unit="mm" value={el.relief ?? 0} min={0} max={4} step={0.1} onChange={(v) => set({ relief: v === 0 ? null : v }, 'relief')} />
        <ColorField label="Colore" value={el.color} testId="el-color" onChange={(v) => set({ color: v }, 'color')} />
      </Section>
      {el.type === 'image' ? (
        <div className="notice warn" role="alert" data-testid="image-placeholder">
          <p>Questa immagine è un segnaposto: così com'è <strong>non viene stampata</strong>. Carica la tua foto o il tuo logo per trasformarla in una sagoma in rilievo.</p>
          <button type="button" className="btn primary" data-testid="replace-image" onClick={() => onReplaceImage(el.id)}>Carica foto o logo</button>
        </div>
      ) : null}
      {el.type === 'text' ? <TextProps el={el} set={set} /> : null}
      {el.type === 'text' ? <TextSize el={el} textPath={textPath} set={set} /> : (
        <Section title="Dimensione">
          <Toggle label="Mantieni le proporzioni" checked={lockAspect} onChange={(v) => store.setUi({ lockAspect: v })} />
          <NumberField label="Larghezza" unit="mm" value={el.width} min={2} max={250} step={0.5} testId="el-width" onChange={(v) => set(lockAspect ? { width: v, height: round1(v / aspect) } : { width: v }, 'size')} />
          <NumberField label="Altezza" unit="mm" value={el.height} min={2} max={250} step={0.5} testId="el-height" onChange={(v) => set(lockAspect ? { height: v, width: round1(v * aspect) } : { height: v }, 'size')} />
          {el.type === 'icon' ? <SelectField label="Riempimento" value={el.fillRule} options={[{ value: 'nonzero', label: 'Normale' }, { value: 'evenodd', label: 'Pari-dispari (forma con fori)' }]} onChange={(v) => set({ fillRule: v })} /> : null}
        </Section>
      )}
      <Section title="Posizione" hint="Coordinate del centro dall'angolo in alto a sinistra della card.">
        <NumberField label="X" unit="mm" value={el.x} min={-50} max={250} step={0.5} testId="el-x" onChange={(v) => set({ x: v }, 'x')} />
        <NumberField label="Y" unit="mm" value={el.y} min={-50} max={250} step={0.5} testId="el-y" onChange={(v) => set({ y: v }, 'y')} />
        <NumberField label="Rotazione" unit="°" value={el.rotation} min={-360} max={360} step={1} testId="el-rotation" onChange={(v) => set({ rotation: v }, 'rot')} />
      </Section>
    </div>
  );
}

/** Il testo ha larghezza e altezza determinate dal carattere: modificarle ne scala la dimensione in modo proporzionale. */
function TextSize({ el, textPath, set }: { el: TextElement; textPath: TextPathProvider | null; set: (p: Partial<DesignElement> & Record<string, unknown>, key?: string) => void }) {
  const size = elementSize(el, textPath ?? (() => null));
  const scale = (k: number) => set({ fontSize: Math.max(2, Math.min(60, round1(el.fontSize * k))) }, 'fs');
  return (
    <Section title="Ingombro" hint="Il testo si ridimensiona in proporzione: larghezza e altezza seguono la dimensione del carattere.">
      <NumberField label="Larghezza" unit="mm" value={round1(size.w)} min={1} max={400} step={0.5} testId="el-width" onChange={(v) => size.w > 0 && scale(v / size.w)} />
      <NumberField label="Altezza" unit="mm" value={round1(size.h)} min={1} max={400} step={0.5} testId="el-height" onChange={(v) => size.h > 0 && scale(v / size.h)} />
    </Section>
  );
}

function TextProps({ el, set }: { el: TextElement; set: (p: Partial<DesignElement> & Record<string, unknown>, key?: string) => void }) {
  const fu = useFontUi();
  const options = fontOptions(fu.userFonts).map((f) => ({ value: f.id, label: f.label }));
  if (!options.some((o) => o.value === el.font)) options.push({ value: el.font, label: `⚠ Font mancante (${fu.missing.find((m) => m.id === el.font)?.name ?? el.font})` });
  return (
    <Section title="Testo">
      <AreaField label="Contenuto" value={el.text} testId="el-text" onChange={(v) => set({ text: v, ...(el.name === el.text.split('\n')[0]!.slice(0, 24) ? { name: v.split('\n')[0]!.slice(0, 24) || 'Testo' } : {}) }, 'text')} />
      <SelectField label="Carattere" value={el.font} testId="el-font" options={options} onChange={(v) => set({ font: v })} />
      <NumberField label="Dimensione" unit="mm" value={el.fontSize} min={2} max={60} step={0.5} testId="el-fontsize" onChange={(v) => set({ fontSize: v }, 'fs')} />
      <Segmented<TextAlign> label="Allineamento" value={el.align} options={[{ value: 'left', label: 'Sinistra' }, { value: 'center', label: 'Centro' }, { value: 'right', label: 'Destra' }]} onChange={(v) => set({ align: v })} />
      <NumberField label="Interlinea" value={el.lineHeight} min={0.8} max={3} step={0.05} onChange={(v) => set({ lineHeight: v }, 'lh')} />
      <NumberField label="Spaziatura lettere" value={el.letterSpacing} min={-0.2} max={1} step={0.01} onChange={(v) => set({ letterSpacing: v }, 'ls')} />
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------
// Supporti

const OPTION_LABELS: Readonly<Record<string, string>> = {
  attrito: 'Attrito: spine con nervature (base ≥ 3,2 mm)',
  gravita: 'Gravità: fungo e serratura (base ≥ 4,5 mm)',
};

function ParamField({ kind, spec, doc }: { kind: SupportKind; spec: ParamSpec; doc: Doc }) {
  const cur = doc.supports[kind].params[spec.key];
  const value = cur ?? spec.default;
  const setP = (v: number | string) => act((d) => setSupportParam(d, kind, spec.key, v), `${kind}:${spec.key}`);
  if (spec.options) {
    return <SelectField label={spec.label} value={String(value)} options={spec.options.map((o) => ({ value: o, label: OPTION_LABELS[o] ?? o }))} testId={`sp-${kind}-${spec.key}`} onChange={setP} />;
  }
  const isAuto = value === 'auto';
  const step = spec.unit === '°' ? 1 : 0.5;
  return (
    <div className="param">
      <NumberField label={spec.label} unit={spec.unit} value={typeof value === 'number' ? value : 0} min={0} step={step} disabled={isAuto} testId={`sp-${kind}-${spec.key}`} onChange={setP} />
      {spec.allowAuto ? <Toggle label="Automatico" checked={isAuto} testId={`sp-${kind}-${spec.key}-auto`} onChange={(v) => setP(v ? 'auto' : typeof spec.default === 'number' ? spec.default : 10)} /> : null}
    </div>
  );
}

export function SupportsPanel({ doc, ev, viewSupport }: { doc: Doc; ev: Evaluation | null; viewSupport: SupportKind }) {
  const [open, setOpen] = useState<SupportKind | null>('tavolo');
  return (
    <div className="panel-body" data-testid="panel-supports">
      <p className="hint">Abilita i supporti. Il fissaggio a parete è un'asola scavata nel retro della card (nessun supporto posteriore); il cavalletto regge la card appoggiata, senza clip; il supporto da tavolo ha anche uno schienale; i cavalletti a incastro sono due gambe con spine che entrano in incavi nel retro; la base con fessura è un blocco compatto con una fessura inclinata in cui si inserisce la card. Puoi vedere i pezzi montati nell'anteprima 3D «In uso».</p>
      {SUPPORT_KINDS.map((kind) => {
        const s = doc.supports[kind];
        const fitChecks = ev?.checks.filter((c) => c.id.startsWith(`${kind}-`)) ?? [];
        return (
          <section key={kind} className={`support ${s.enabled ? 'on' : ''}`} data-testid={`support-${kind}`}>
            <div className="support-head">
              <Toggle label={SUPPORT_LABELS[kind]} checked={s.enabled} testId={`support-${kind}-enabled`} onChange={(v) => {
                act((d) => setSupport(d, kind, { enabled: v }));
                if (v) store.setUi({ useSupport: kind });
              }} />
              <button type="button" className="btn small" aria-expanded={open === kind} onClick={() => setOpen(open === kind ? null : kind)}>
                {open === kind ? 'Chiudi' : 'Parametri'}
              </button>
            </div>
            {kind === 'parete' && s.enabled ? (() => {
              const need = minBaseThickness({ ...WALL_SLOT_DEFAULTS, ...(s.params as Partial<WallSlotParams>) });
              return doc.design.card.baseThickness < need - 1e-9 ? (
                <div className="notice warn" role="alert" data-testid="wall-thin">
                  <p>L'asola è scavata nel retro della card: serve una base di almeno {need.toFixed(1)} mm (ora {doc.design.card.baseThickness} mm).</p>
                  <button type="button" className="btn small" data-testid="wall-fix-base" onClick={() => act((d) => setCard(d, { baseThickness: Math.min(8, Math.ceil(need * 10) / 10) }))}>Imposta la base a {(Math.ceil(need * 10) / 10).toFixed(1)} mm</button>
                </div>
              ) : null;
            })() : null}
            {kind === 'incastro' && s.enabled ? (() => {
              const cfg = { ...PEG_DEFAULTS, ...(s.params as Partial<PegParams>) };
              const need = minBaseFor(cfg.variant, cfg);
              return (
                <>
                  <small data-testid="peg-hint">Due gambe separate dalla card: le spine entrano in due incavi ciechi scavati nel retro (nessun foro sul fronte). Stampa le gambe e inseriscile nella card; «gravità» si blocca facendo scendere la card di {cfg.travel} mm.</small>
                  {doc.design.card.baseThickness < need - 1e-9 ? (
                    <div className="notice warn" role="alert" data-testid="peg-thin">
                      <p>Gli incavi nel retro richiedono una base di almeno {need.toFixed(1)} mm (ora {doc.design.card.baseThickness} mm).</p>
                      <button type="button" className="btn small" data-testid="peg-fix-base" onClick={() => act((d) => setCard(d, { baseThickness: Math.ceil(need * 10) / 10 }))}>Imposta la base a {(Math.ceil(need * 10) / 10).toFixed(1)} mm</button>
                    </div>
                  ) : null}
                </>
              );
            })() : null}
            {kind === 'parete' && s.enabled ? (
              <div className="tools" data-testid="wall-slot-tools">
                <small>Trascina le asole (cerchi azzurri numerati) sulla card, oppure imposta X e Y nei parametri. Le asole sono sul retro: X è misurata come si vede dal fronte.</small>
                <button type="button" className="btn small" data-testid="wall-reset-slots" disabled={!['slot1X', 'slot1Y', 'slot2X', 'slot2Y'].some((k) => k in s.params)} onClick={() => act((d) => ['slot1X', 'slot1Y', 'slot2X', 'slot2Y'].reduce((acc, k) => setSupportParam(acc, 'parete', k, null), d))}>Riposiziona automaticamente</button>
              </div>
            ) : null}
            {s.enabled && fitChecks.length > 0 ? (
              <ul className="mini-checks">
                {fitChecks.map((c) => (
                  <li key={c.id} className={c.status}>{c.status === 'ok' ? '✓' : c.status === 'avviso' ? '!' : '✕'} {c.label.replace(`${kind}: `, '')}</li>
                ))}
              </ul>
            ) : null}
            {open === kind ? (
              <div className="fields">
                <ColorField label="Colore" value={s.color} testId={`support-${kind}-color`} onChange={(v) => act((d) => setSupport(d, kind, { color: v }), `${kind}:color`)} />
                <SelectField label="Orientamento di stampa" value={s.orientation ?? 'default'} options={[{ value: 'default', label: 'Predefinito del supporto' }, { value: 'in-uso', label: 'Come si usa' }, { value: 'di-fianco', label: 'Di fianco' }]} onChange={(v) => act((d) => {
                  const next = setSupport(d, kind, {});
                  const cur = { ...next.supports[kind] };
                  if (v === 'default') delete cur.orientation;
                  else cur.orientation = v as 'in-uso' | 'di-fianco';
                  return { ...next, supports: { ...next.supports, [kind]: cur } };
                })} />
                {SUPPORT_PARAMS[kind].map((spec) => (
                  <ParamField key={spec.key} kind={kind} spec={spec} doc={doc} />
                ))}
                <div className="field wide">
                  <button type="button" className="btn small" onClick={() => act((d) => setSupport(d, kind, { params: {} }))}>Ripristina i valori iniziali</button>
                </div>
              </div>
            ) : null}
          </section>
        );
      })}
      <p className="hint">Anteprima in uso: <strong>{SUPPORT_LABELS[viewSupport]}</strong></p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Verifiche ed esportazione

export function ChecksPanel({ ev, busy }: { ev: Evaluation | null; busy: boolean }) {
  if (!ev) return <div className="panel-body" data-testid="panel-checks"><p className="empty">Calcolo del modello…</p></div>;
  return (
    <div className="panel-body" data-testid="panel-checks" aria-busy={busy}>
      <p className={`verdict ${ev.canExport ? 'ok' : 'bad'}`} data-testid="verdict" role="status">{ev.summary}</p>
      {ev.errors.length > 0 ? (
        <ul className="msgs err" data-testid="errors">
          {ev.errors.map((m, i) => <li key={i}>{m}</li>)}
        </ul>
      ) : null}
      {ev.checks.length > 0 ? (
        <ul className="checks" data-testid="checks">
          {ev.checks.map((c) => (
            <li key={c.id} className={c.status}>
              <span className="badge">{c.status === 'ok' ? 'OK' : c.status === 'avviso' ? 'Avviso' : 'Errore'}</span>
              <span><strong>{c.label}</strong><small>{c.detail}</small></span>
            </li>
          ))}
        </ul>
      ) : null}
      {ev.warnings.length > 0 ? (
        <details open>
          <summary>{ev.warnings.length} avvisi sulla geometria</summary>
          <ul className="msgs warn" data-testid="warnings">
            {ev.warnings.map((m, i) => <li key={i}>{m}</li>)}
          </ul>
        </details>
      ) : null}
      <p className="hint">Queste sono verifiche geometriche delle mesh (coordinate, triangoli, chiusura, dimensioni, interferenze). Non sostituiscono l'anteprima dello slicer: controlla sempre il modello prima di stampare.</p>
    </div>
  );
}

export interface ExportNotice {
  kind: 'ok' | 'error';
  text: string;
  warnings: string[];
}

export function ExportPanel({ doc, ev, onNotice, notice }: { doc: Doc; ev: Evaluation | null; onNotice: (n: ExportNotice | null) => void; notice: ExportNotice | null }) {
  const [busy, setBusy] = useState<ExportKind | null>(null);
  const can = !!ev && ev.canExport;
  const hasSupports = !!ev && ev.enabledKinds.length > 0;
  const run = async (kind: ExportKind) => {
    if (!ev) return;
    setBusy(kind);
    onNotice(null);
    try {
      const file: DownloadFile = await exportFile(kind, ev, doc);
      downloadFile(file);
      onNotice({ kind: 'ok', text: `${file.name} creato (${(file.data.length / 1024).toFixed(0)} KB).`, warnings: file.warnings });
    } catch (e) {
      onNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e), warnings: [] });
    } finally {
      setBusy(null);
    }
  };
  const btn = (kind: ExportKind, label: string, sub: string, disabled: boolean) => (
    <button type="button" className="exp" data-testid={`export-${kind}`} disabled={!can || disabled || busy !== null} onClick={() => void run(kind)}>
      <strong>{busy === kind ? 'Creazione…' : label}</strong>
      <small>{sub}</small>
    </button>
  );
  return (
    <div className="panel-body" data-testid="panel-export">
      {!can ? <p className="verdict bad" role="status">{ev ? 'Esportazione non disponibile: correggi gli errori nella scheda «Verifiche».' : 'Calcolo del modello…'}</p> : <p className="verdict ok" role="status">Verifiche geometriche superate. Controlla comunque il modello nello slicer.</p>}
      <div className="exports">
        {btn('zip', 'ZIP completo', 'Card, supporti, STL per parte, 3MF, piatto, progetto .mcs.json e LEGGIMI', false)}
        {btn('3mf', '3MF della card', 'Una parte per elemento, con i colori', false)}
        {btn('3mf-piatto', '3MF del piatto', hasSupports ? 'Card e supporti disposti sul piatto 256 × 256 mm' : 'Abilita almeno un supporto', !hasSupports)}
        {btn('stl', 'STL della card', 'Tutte le parti come shell separate, senza unione booleana', false)}
      </div>
      {notice ? (
        <div className={`notice ${notice.kind}`} role="status" data-testid="export-notice">
          <p>{notice.text}</p>
          {notice.warnings.length > 0 ? <ul>{notice.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul> : null}
        </div>
      ) : null}
    </div>
  );
}
