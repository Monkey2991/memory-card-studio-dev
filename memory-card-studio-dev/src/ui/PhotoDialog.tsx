import { useEffect, useMemo, useRef, useState } from 'react';
import type { IconElement } from '../domain/types.ts';
import { DEFAULT_TRACE, MANY_CONTOURS, traceRgba, traceToElement } from '../trace/traceImage.ts';
import { traceSize } from '../trace/vectorize.ts';
import { Modal } from './dialogs.tsx';

interface Pixels {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  name: string;
}

/** Legge un'immagine (PNG, JPEG, WebP, GIF…) e la riduce a un massimo di 600 px sul lato maggiore. */
async function readPixels(file: File): Promise<Pixels> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const size = traceSize(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Il browser non permette di leggere le immagini.');
    ctx.drawImage(img, 0, 0, size.width, size.height);
    return { rgba: ctx.getImageData(0, 0, size.width, size.height).data, ...size, name: file.name.replace(/\.[^.]+$/, '') };
  } catch (e) {
    throw new Error(e instanceof Error && e.message.startsWith('Il browser') ? e.message : 'Non riesco a leggere questo file: scegli un\'immagine PNG, JPEG, WebP o GIF.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function PhotoDialog({ card, target, onAdd, onClose }: {
  card: { width: number; height: number };
  /** Se presente, il disegno prende posizione e dimensione del segnaposto indicato. */
  target?: { x: number; y: number; size: number } | undefined;
  onAdd: (el: IconElement) => void;
  onClose: () => void;
}) {
  const [pix, setPix] = useState<Pixels | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [threshold, setThreshold] = useState(DEFAULT_TRACE.threshold);
  const [detail, setDetail] = useState(DEFAULT_TRACE.detail);
  const [invert, setInvert] = useState(DEFAULT_TRACE.invert);
  const [params, setParams] = useState(DEFAULT_TRACE);
  const fileRef = useRef<HTMLInputElement>(null);

  // La vettorizzazione parte poco dopo l'ultimo movimento dei cursori.
  useEffect(() => {
    const t = setTimeout(() => setParams({ threshold, detail, invert }), 150);
    return () => clearTimeout(t);
  }, [threshold, detail, invert]);

  const outcome = useMemo(() => (pix ? traceRgba(pix.rgba, pix.width, pix.height, params) : null), [pix, params]);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setErr(null);
    try {
      setPix(await readPixels(file));
    } catch (e) {
      setPix(null);
      setErr(e instanceof Error ? e.message : 'File non leggibile.');
    }
  };

  const size = target?.size ?? Math.round(Math.min(card.width, card.height) * 0.6);
  return (
    <Modal title="Foto o logo" onClose={onClose} testId="dialog-photo">
      <div className="modal-body">
        <p className="hint">
          La foto diventa una sagoma in rilievo: i punti più scuri della soglia sono pieni, gli altri vuoti. Funziona bene con loghi, disegni e foto
          molto contrastate; una foto sfumata diventa una macchia. Il file resta sul tuo computer.
        </p>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" aria-label="Scegli un'immagine" data-testid="photo-file" onChange={(e) => void onFile(e.currentTarget.files?.[0])} />
        {err ? <div className="notice error" role="alert" data-testid="photo-error">{err}</div> : null}
        {pix ? (
          <>
            <div className="field">
              <span className="lbl">Soglia: {threshold}</span>
              <input type="range" min={10} max={245} value={threshold} data-testid="photo-threshold" onChange={(e) => setThreshold(Number(e.currentTarget.value))} />
            </div>
            <div className="field">
              <span className="lbl">Dettaglio: {Math.round(detail * 100)}%</span>
              <input type="range" min={0} max={1} step={0.05} value={detail} data-testid="photo-detail" onChange={(e) => setDetail(Number(e.currentTarget.value))} />
            </div>
            <label className="inline"><input type="checkbox" checked={invert} data-testid="photo-invert" onChange={(e) => setInvert(e.currentTarget.checked)} /> Inverti (chiaro = pieno)</label>
            {outcome && !outcome.ok ? <div className="notice warn" role="alert" data-testid="photo-trace-error">{outcome.error}</div> : null}
            {outcome && outcome.ok ? (
              <>
                <div className="photo-preview" data-testid="photo-preview">
                  <svg viewBox={`0 0 ${outcome.result.width} ${outcome.result.height}`} role="img" aria-label="Anteprima della sagoma">
                    <path d={outcome.result.d} fillRule="evenodd" fill="currentColor" />
                  </svg>
                </div>
                <p className="hint" data-testid="photo-count">{outcome.result.contours} contorni</p>
                {outcome.many ? (
                  <div className="notice warn" role="alert" data-testid="photo-many">
                    Il disegno ha molti contorni (più di {MANY_CONTOURS}): rallenta il calcolo e le parti più piccole di 0,4 mm non si stampano.
                    Abbassa il dettaglio o sposta la soglia.
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        ) : null}
        <div className="row">
          <button type="button" className="btn primary" data-testid="photo-add" disabled={!outcome || !outcome.ok} onClick={() => {
            if (!pix || !outcome || !outcome.ok) return;
            onAdd(traceToElement(outcome.result, pix.name, target?.x ?? card.width / 2, target?.y ?? card.height / 2, size, '#2A211D'));
          }}>
            {target ? 'Usa al posto del segnaposto' : 'Aggiungi alla card'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
