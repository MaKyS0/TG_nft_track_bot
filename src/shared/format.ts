import type { L10n } from './catalog';

export type Lang = 'ru' | 'kk';
export const LANGS: Lang[] = ['ru', 'kk'];

/** U+00A0. Onest has no U+202F (the separator Intl uses for ru-RU), so grouping is done by hand. */
const NBSP = ' ';

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
}

/** 12400 → "12 400 ₸" */
export function formatMoney(amount: number, currency = '₸'): string {
  const sign = amount < 0 ? '−' : '';
  return `${sign}${group(String(Math.abs(Math.round(amount))))}${NBSP}${currency}`;
}

/** 3.83 → "3,83", 12.5 → "12,5", 6 → "6" */
export function formatDecimal(value: number): string {
  const fixed = (Math.round(value * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
  const [int, frac] = fixed.split('.');
  return frac ? `${group(int)},${frac}` : group(int);
}


/** "2,5" / "2.5" → 2.5; null for anything that is not a plain positive decimal. */
export function parseDecimal(input: string): number | null {
  const s = input.trim().replace(',', '.');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Any common spelling of a +7 number → "77011234567"; null otherwise. */
export function normalizePhone(input: string): string | null {
  let d = input.replace(/\D/g, '');
  if (d.length === 10) d = `7${d}`;
  else if (d.length === 11 && d.startsWith('8')) d = `7${d.slice(1)}`;
  return d.length === 11 && d.startsWith('7') ? d : null;
}

/** "77011234567" → "+7 701 123 45 67" */
export function formatPhone(digits: string): string {
  const m = /^7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(digits);
  return m ? `+7 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : digits;
}

export function pluralRu(n: number, [one, few, many]: [string, string, string]): string {
  const n100 = Math.abs(n) % 100;
  const n10 = n100 % 10;
  if (n100 >= 11 && n100 <= 14) return many;
  if (n10 === 1) return one;
  if (n10 >= 2 && n10 <= 4) return few;
  return many;
}


export function l10n(value: L10n | undefined, lang: Lang): string {
  if (!value) return '';
  return lang === 'kk' && value.kk?.trim() ? value.kk : value.ru;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The local calendar date as YYYY-MM-DD. */
export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
