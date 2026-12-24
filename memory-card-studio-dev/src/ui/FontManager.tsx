import { useRef, useState } from 'react';
import { store } from './runtime.ts';
import { fontUi, useFontUi } from './fontUi.ts';
import type { Doc } from '../app/appState.ts';
import { updateElement } from '../app/appState.ts';

/** Gestione dei font personalizzati: aggiunta, elenco con anteprima, applicazione al testo selezionato, rimozione. */
export function FontManager({ doc, selectedId }: { doc: Doc; selectedId: string | null }) {
  const ui = useFontUi();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const sel = doc.design.elements.find((e) => e.id === selectedId);
  const selText = sel && sel.type === 'text' ? sel : null;
  const usage = (id: string) => doc.design.elements.filter((e) => e.type === 'text' && e.font === id).length;
  return (
    <section className="font-manager" data-testid="font-manager" aria-label="Font personalizzati">
      <button type="button" className="btn wide" data-testid="font-add" onClick={() => fileRef.current?.click()}>AGGIUNGI FONT PERSONALIZZATO</button>
      <input
        ref={fileRef}
        type="file"
        hidden
        accept=".ttf,.otf,.woff,font/ttf,font/otf,font/woff"
        aria-label="Scegli un file di font (TTF, WOFF o OTF TrueType)"
        data-testid="font-file"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) void fontUi.actions.add(f);
        }}
      />
      <small className="hint">Formati: TTF, WOFF e OTF con contorni TrueType. I font OTF/CFF e WOFF2 non sono ancora supportati. Il file resta nel tuo browser e non è incluso nei progetti esportati.</small>
      {ui.status ? (
        <div className={`notice ${ui.status.kind === 'error' ? 'warn' : ''}`} role={ui.status.kind === 'error' ? 'alert' : 'status'} data-testid="font-status">
          {ui.status.lines.map((l, i) => <p key={i}>{l}</p>)}
        </div>
      ) : null}
      {ui.userFonts.length === 0 ? null : (
        <ul className="font-list" data-testid="font-list">
          {ui.userFonts.map((f, i) => (
            <li key={f.id} data-testid={`font-item-${i}`}>
              <span className="font-name" style={ui.previews[f.id] ? { fontFamily: `'${ui.previews[f.id]}', sans-serif` } : {}} data-testid={`font-name-${i}`}>{f.name}</span>
              <small> · {f.format.toUpperCase()} · usato in {usage(f.id)} testi</small>
              <div className="row">
                <button type="button" className="btn small" data-testid={`font-use-${i}`} disabled={!selText} title={selText ? 'Applica al testo selezionato' : 'Seleziona prima un testo'} onClick={() => selText && store.update((d) => updateElement(d, selText.id, { font: f.id } as never))}>Usa per il testo selezionato</button>
                {confirming === f.id ? (
                  <button type="button" className="btn small danger" data-testid={`font-remove-confirm-${i}`} onClick={() => { setConfirming(null); fontUi.actions.remove(f.id); }}>
                    {usage(f.id) > 0 ? `Conferma: ${usage(f.id)} testi resteranno senza font` : 'Conferma rimozione'}
                  </button>
                ) : (
                  <button type="button" className="btn small" data-testid={`font-remove-${i}`} onClick={() => setConfirming(f.id)}>Rimuovi</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {!ui.persistent ? <small className="hint" role="status">Archivio permanente non disponibile in questo browser: i font si perdono alla chiusura.</small> : null}
    </section>
  );
}
