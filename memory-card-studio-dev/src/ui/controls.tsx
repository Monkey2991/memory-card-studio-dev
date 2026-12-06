import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

const fmt = (v: number): string => (Number.isFinite(v) ? String(Number(v.toFixed(3))) : '');
const clamp = (v: number, min?: number, max?: number): number => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));

export interface NumberFieldProps {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  testId?: string;
}

/**
 * Campo numerico: si può scrivere liberamente (anche un campo vuoto o "1.") e solo i numeri validi vengono
 * applicati, limitati a [min, max]. All'uscita il testo torna al valore effettivo dello stato.
 */
export function NumberField({ label, value, onChange, min, max, step = 1, unit, disabled, testId }: NumberFieldProps) {
  const id = useId();
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
  }, [value]);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <span className="inp">
        <input
          id={id}
          data-testid={testId}
          type="number"
          value={text}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onFocus={() => {
            focused.current = true;
          }}
          onChange={(e) => {
            setText(e.currentTarget.value);
            const n = parseFloat(e.currentTarget.value);
            if (Number.isFinite(n)) onChange(clamp(n, min, max));
          }}
          onBlur={() => {
            focused.current = false;
            setText(fmt(value));
          }}
        />
        {unit ? <span className="unit">{unit}</span> : null}
      </span>
    </div>
  );
}

export function TextField({ label, value, onChange, maxLength, testId }: { label: string; value: string; onChange: (v: string) => void; maxLength?: number; testId?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} data-testid={testId} type="text" value={value} maxLength={maxLength} onChange={(e) => onChange(e.currentTarget.value)} />
    </div>
  );
}

export function AreaField({ label, value, onChange, rows = 3, testId }: { label: string; value: string; onChange: (v: string) => void; rows?: number; testId?: string }) {
  const id = useId();
  return (
    <div className="field wide">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} data-testid={testId} rows={rows} value={value} maxLength={400} onChange={(e) => onChange(e.currentTarget.value)} />
    </div>
  );
}

export function SelectField({ label, value, options, onChange, testId, disabled }: { label: string; value: string; options: readonly { value: string; label: string }[]; onChange: (v: string) => void; testId?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} data-testid={testId} value={value} disabled={disabled} onChange={(e) => onChange(e.currentTarget.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ColorField({ label, value, onChange, testId }: { label: string; value: string; onChange: (v: string) => void; testId?: string }) {
  const id = useId();
  const safe = /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#888888';
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <span className="inp">
        <input id={id} data-testid={testId} type="color" value={safe} onChange={(e) => onChange(e.currentTarget.value.toUpperCase())} />
        <code className="hex">{safe.toUpperCase()}</code>
      </span>
    </div>
  );
}

export function Toggle({ label, checked, onChange, testId, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="field check">
      <input id={id} data-testid={testId} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

export function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <section className="group">
      <h3>{title}</h3>
      {hint ? <p className="hint">{hint}</p> : null}
      <div className="fields">{children}</div>
    </section>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange, testId }: { label: string; value: T; options: readonly { value: T; label: string; title?: string }[]; onChange: (v: T) => void; testId?: string }) {
  return (
    <div className="field wide" role="group" aria-label={label}>
      <span className="lbl">{label}</span>
      <div className="seg" data-testid={testId}>
        {options.map((o) => (
          <button key={o.value} type="button" title={o.title} aria-pressed={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
