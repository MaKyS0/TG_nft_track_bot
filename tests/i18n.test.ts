import { describe, expect, it } from 'vitest';
import { createTranslator } from '../src/web/translate';

const ru = {
  hello: 'Здравствуйте, {name}!',
  items: (p: { n: number }) => `${p.n} шт.`,
  onlyRu: 'Только по-русски',
};
const kk = {
  hello: 'Сәлеметсіз бе, {name}!',
  items: (p: { n: number }) => `${p.n} дана`,
};

describe('createTranslator', () => {
  it('interpolates parameters in the chosen language', () => {
    expect(createTranslator({ ru, kk }, () => 'kk')('hello', { name: 'Айгүл' })).toBe('Сәлеметсіз бе, Айгүл!');
    expect(createTranslator({ ru, kk }, () => 'ru')('hello', { name: 'Айгуль' })).toBe('Здравствуйте, Айгуль!');
  });

  it('calls function entries with the parameters', () => {
    expect(createTranslator({ ru, kk }, () => 'kk')('items', { n: 3 })).toBe('3 дана');
  });

  it('falls back to Russian for a key the Kazakh dictionary lacks', () => {
    expect(createTranslator({ ru, kk }, () => 'kk')('onlyRu')).toBe('Только по-русски');
  });

  it('leaves unknown placeholders visible instead of printing undefined', () => {
    expect(createTranslator({ ru, kk }, () => 'ru')('hello')).toBe('Здравствуйте, {name}!');
  });
});
