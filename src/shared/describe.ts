import { type Lang, l10n } from './format';
import type { QuoteLine } from './pricing';

/** "Маргарита, 40 см" */
export function lineTitle(line: Pick<QuoteLine, 'name' | 'variant'>, lang: Lang): string {
  const name = l10n(line.name, lang);
  return line.variant ? `${name}, ${l10n(line.variant.name, lang)}` : name;
}

/** "+ двойной сыр, бекон" or "" */
export function lineAddons(line: Pick<QuoteLine, 'addons'>, lang: Lang): string {
  if (line.addons.length === 0) return '';
  const names = line.addons.map((a) => l10n(a.name, lang));
  return `+ ${names.map((n, i) => (i === 0 ? n.charAt(0).toLocaleLowerCase('ru') + n.slice(1) : n.toLocaleLowerCase('ru'))).join(', ')}`;
}

/** "2 × Маргарита, 40 см (+ сыр)" for messages. */
export function lineSummary(line: Pick<QuoteLine, 'name' | 'variant' | 'addons' | 'qty'>, lang: Lang): string {
  const addons = lineAddons(line, lang);
  return `${line.qty} × ${lineTitle(line, lang)}${addons ? ` (${addons})` : ''}`;
}

const KZ_OFFSET_MS = 5 * 3600_000;

/**
 * "к 19:30 сегодня", "к 12:00 завтра", "к 12:00, пт 5 декабря" for a Kazakhstan wall-clock time;
 * "как можно скорее" for null.
 */
export function whenLabel(at: string | null, now: Date, lang: Lang): string {
  if (!at) return lang === 'kk' ? 'мүмкіндігінше тез' : 'как можно скорее';
  const time = at.slice(11, 16);
  const date = at.slice(0, 10);
  const today = new Date(now.getTime() + KZ_OFFSET_MS).toISOString().slice(0, 10);
  const tomorrow = new Date(now.getTime() + KZ_OFFSET_MS + 86_400_000).toISOString().slice(0, 10);
  if (lang === 'kk') {
    if (date === today) return `бүгін ${time}-ге`;
    if (date === tomorrow) return `ертең ${time}-ге`;
  } else {
    if (date === today) return `к ${time} сегодня`;
    if (date === tomorrow) return `к ${time} завтра`;
  }
  const d = new Intl.DateTimeFormat(lang === 'kk' ? 'kk-KZ' : 'ru-RU', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
  return lang === 'kk' ? `${d}, ${time}-ге` : `к ${time}, ${d}`;
}
