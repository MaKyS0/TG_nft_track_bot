import { signal } from '@preact/signals';
import type { Lang } from '../shared/format';
import { kk } from './i18n/kk';
import { ru } from './i18n/ru';
import { load, save } from './storage';
import { createTranslator } from './translate';

function initialLang(): Lang {
  const stored = load<string | null>('lang', null);
  if (stored === 'kk' || stored === 'ru') return stored;
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('kk') ? 'kk' : 'ru';
}

export const lang = signal<Lang>(initialLang());

export const t = createTranslator({ ru, kk }, () => lang.value);

export function setLang(next: Lang) {
  lang.value = next;
  save('lang', next);
  document.documentElement.lang = next;
}
