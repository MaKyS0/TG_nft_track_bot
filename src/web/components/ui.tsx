import { Minus, Plus, X } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { formatDecimal, parseDecimal } from '../../shared/format';

export function Sheet({ title, onClose, children, footer, closeLabel }: { title: string; onClose: () => void; children: ComponentChildren; footer?: ComponentChildren; closeLabel: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, []);
  return (
    <>
      <div class="sheet-backdrop" onClick={onClose} />
      <div class="sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <div class="sheet-head">
          <h2>{title}</h2>
          <button type="button" class="icon-btn" onClick={onClose} aria-label={closeLabel}>
            <X size={20} />
          </button>
        </div>
        <div class="sheet-body">{children}</div>
        {footer && <div class="sheet-foot">{footer}</div>}
      </div>
    </>
  );
}

/** A number field with − / + buttons. Accepts a decimal comma; reports null while the text is not a number. */
export function Stepper({
  id,
  value,
  onChange,
  step,
  min,
  max,
  decimals = 2,
  label,
}: {
  id: string;
  value: number | null;
  onChange: (v: number | null) => void;
  step: number;
  min: number;
  max: number;
  decimals?: 0 | 2;
  label: string;
}) {
  const show = (v: number | null) => (v === null ? '' : decimals === 0 ? String(v) : formatDecimal(v));
  const [text, setText] = useState(show(value));
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(show(value));
  }, [value]);

  const bump = (dir: 1 | -1) => {
    const base = value ?? min;
    const next = Math.min(max, Math.max(min, Math.round((base + dir * step) * 100) / 100));
    onChange(next);
    setText(show(next));
  };

  return (
    <div class="stepper">
      <button type="button" onClick={() => bump(-1)} disabled={value !== null && value <= min} aria-label={`${label}: −${show(step)}`}>
        <Minus size={20} />
      </button>
      <input
        id={id}
        inputMode={decimals === 0 ? 'numeric' : 'decimal'}
        autoComplete="off"
        value={text}
        onFocus={() => {
          editing.current = true;
        }}
        onBlur={() => {
          editing.current = false;
          setText(show(value));
        }}
        onInput={(e) => {
          const raw = (e.target as HTMLInputElement).value;
          setText(raw);
          const n = parseDecimal(raw);
          onChange(n === null ? null : decimals === 0 ? Math.round(n) : Math.round(n * 100) / 100);
        }}
      />
      <button type="button" onClick={() => bump(1)} disabled={value !== null && value >= max} aria-label={`${label}: +${show(step)}`}>
        <Plus size={20} />
      </button>
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string; sub?: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div class="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} disabled={o.disabled} onClick={() => onChange(o.value)}>
          <span>{o.label}</span>
          {o.sub && <span class="sub num">{o.sub}</span>}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, error, hint, children, htmlFor }: { label: string; error?: string | null; hint?: string; children: ComponentChildren; htmlFor?: string }) {
  return (
    <div class={`field${error ? ' invalid' : ''}`}>
      <label class="label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? <div class="field-error">{error}</div> : hint ? <div class="field-hint">{hint}</div> : null}
    </div>
  );
}
