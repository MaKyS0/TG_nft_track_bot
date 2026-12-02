import { Trash2 } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Catalog, L10n } from '../../shared/catalog';
import { ApiError, api } from '../api';
import { config, onAuthError } from './state';

/** Shared pieces of the menu and delivery editors. */

export const newId = (prefix: string) => `${prefix}${Math.random().toString(36).slice(2, 8)}`;

export function TextIn({ label, value, onInput, placeholder, type = 'text' }: { label: string; value: string; onInput: (v: string) => void; placeholder?: string; type?: string }) {
  return (
    <label>
      <span class="ed-label">{label}</span>
      <input class="input" type={type} value={value} placeholder={placeholder} onInput={(e) => onInput((e.target as HTMLInputElement).value)} />
    </label>
  );
}

export function L10nIn({ label, value, onChange, long = false }: { label: string; value: L10n | undefined; onChange: (v: L10n) => void; long?: boolean }) {
  const v = value ?? { ru: '' };
  const field = (lang: 'ru' | 'kk') => {
    const text = lang === 'ru' ? v.ru : (v.kk ?? '');
    const set = (t: string) => onChange(lang === 'ru' ? { ...v, ru: t } : { ...v, kk: t });
    const title = lang === 'ru' ? label : `${label} на казахском`;
    return long ? (
      <label>
        <span class="ed-label">{title}</span>
        <textarea class="textarea" rows={2} value={text} placeholder={lang === 'kk' ? 'как на русском' : undefined} onInput={(e) => set((e.target as HTMLTextAreaElement).value)} />
      </label>
    ) : (
      <TextIn label={title} value={text} placeholder={lang === 'kk' ? 'как на русском' : undefined} onInput={set} />
    );
  };
  return (
    <div class="ed-row">
      {field('ru')}
      {field('kk')}
    </div>
  );
}

/** Whole numbers; empty is undefined. */
export function NumIn({ label, value, onChange, unit = '₸', placeholder }: { label: string; value: number | undefined; onChange: (v: number | undefined) => void; unit?: string; placeholder?: string }) {
  return (
    <label>
      <span class="ed-label">{label}</span>
      <span class="price-input" style="display:block">
        <input
          class="input"
          inputMode="numeric"
          value={value ?? ''}
          placeholder={placeholder}
          onInput={(e) => {
            const raw = (e.target as HTMLInputElement).value.replace(/\D/g, '');
            onChange(raw === '' ? undefined : Number(raw));
          }}
        />
        <span class="unit">{unit}</span>
      </span>
    </label>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label class="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      {label}
    </label>
  );
}

export function Remove({ onClick, label = 'Удалить' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" class="btn btn-danger btn-small" onClick={onClick}>
      <Trash2 size={16} /> {label}
    </button>
  );
}

export function move<T>(list: T[], i: number, dir: -1 | 1) {
  const j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
}

/**
 * A draft of part of the menu, saved as a whole menu. `pick` takes the part this page edits; saving
 * puts it over the latest menu, so the menu and delivery pages do not undo each other.
 */
export function useMenuDraft<P extends object>(pick: (c: Catalog) => P, check: (p: P) => string[], savedText: string) {
  const cfg = config.value;
  const [draft, setDraft] = useState<P | null>(null);
  const [saving, setSaving] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (cfg && !draft) setDraft(structuredClone(pick(cfg.catalog)));
  }, [cfg]);

  const dirty = Boolean(cfg && draft && JSON.stringify(draft) !== JSON.stringify(pick(cfg.catalog)));
  const up = (fn: (x: P) => void) => {
    setSaved(false);
    setDraft((prev) => {
      const next = structuredClone(prev as P);
      fn(next);
      return next;
    });
  };

  async function save() {
    if (!cfg || !draft) return;
    const local = check(draft);
    setProblems(local);
    if (local.length > 0) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setSaving(true);
    try {
      const latest = config.value?.catalog ?? cfg.catalog;
      const res = await api<{ catalog: Catalog }>('PUT', '/admin/catalog', { ...latest, ...draft });
      if (config.value) config.value = { ...config.value, catalog: res.catalog };
      setDraft(structuredClone(pick(res.catalog)));
      setSaved(true);
    } catch (e) {
      if (onAuthError(e)) return;
      const issues = e instanceof ApiError ? ((e.body.issues as { path: string; message: string }[] | undefined) ?? []) : [];
      setProblems(issues.length ? issues.map((i) => `${i.path}: ${i.message}`) : ['Не удалось сохранить. Проверьте интернет и попробуйте ещё раз.']);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  }

  const reset = () => {
    if (cfg) setDraft(structuredClone(pick(cfg.catalog)));
    setProblems([]);
  };

  const messages: ComponentChildren = (
    <>
      {problems.length > 0 && (
        <div class="notice error" role="alert" style="margin-top:14px">
          {problems.map((p) => (
            <div key={p}>{p}</div>
          ))}
        </div>
      )}
      {saved && !dirty && (
        <div class="notice ok" role="status" style="margin-top:14px">
          {savedText}
        </div>
      )}
    </>
  );

  const saveBar: ComponentChildren = dirty ? (
    <div class="save-bar">
      <div class="col">
        <span class="msg">Изменения не сохранены</span>
        <button type="button" class="btn btn-ghost btn-small" onClick={reset}>
          Отменить
        </button>
        <button type="button" class="btn btn-primary btn-small" disabled={saving} onClick={() => void save()}>
          {saving ? 'Сохраняем…' : 'Сохранить'}
        </button>
      </div>
    </div>
  ) : null;

  return { draft, up, dirty, messages, saveBar };
}
