import type { Lang } from '../shared/format';

type Params = Record<string, string | number>;
// biome-ignore lint: entries are strings or functions of their own params
type Entry = string | ((p: any) => string);

/**
 * t(key, params) over a Russian dictionary (complete) and a Kazakh one (may lack keys:
 * those fall back to Russian). "{name}" placeholders are filled from params.
 */
export function createTranslator<D extends Record<string, Entry>>(dicts: { ru: D; kk: Partial<D> }, getLang: () => Lang) {
  return function t(key: keyof D, params: Params = {}): string {
    const entry = (getLang() === 'kk' ? dicts.kk[key] : undefined) ?? dicts.ru[key];
    if (typeof entry === 'function') return entry(params);
    return String(entry).replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
  };
}
