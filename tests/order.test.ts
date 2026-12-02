import { describe, expect, it } from 'vitest';
import { lineAddons, lineSummary, lineTitle, whenLabel } from '../src/shared/describe';
import { orderInputSchema } from '../src/shared/order';

const base = {
  clientKey: '7c9e6679-7425-40de-944b-e07fc1f90ae7', // gitleaks:allow (a test UUID, not a secret)
  items: [{ dishId: 'margarita', variantId: 's40', addons: ['cheese'], qty: 1 }],
  fulfilment: 'delivery',
  zoneId: 'center',
  when: 'asap',
  payment: 'cash',
  customer: { name: 'Айгуль', phone: '8 701 123 45 67', address: 'ул. Абая 10, кв. 5' },
  consent: true,
};

describe('order input', () => {
  it('accepts a delivery order and normalises the phone', () => {
    const r = orderInputSchema.safeParse(base);
    expect(r.error?.issues ?? []).toEqual([]);
    expect(r.data?.customer.phone).toBe('77011234567');
  });

  it('needs an address for delivery, not for pickup', () => {
    const noAddress = { ...base, customer: { ...base.customer, address: '' } };
    expect(orderInputSchema.safeParse(noAddress).error?.issues.map((i) => i.path.join('.'))).toEqual(['customer.address']);
    expect(orderInputSchema.safeParse({ ...noAddress, fulfilment: 'pickup', zoneId: null }).success).toBe(true);
  });

  it('takes "as soon as possible" or a time, nothing else', () => {
    expect(orderInputSchema.safeParse({ ...base, when: { at: '2026-12-02T19:30' } }).success).toBe(true);
    for (const when of ['later', { at: '19:30' }, { at: '2026-12-02 19:30' }]) expect(orderInputSchema.safeParse({ ...base, when }).success).toBe(false);
  });

  it('refuses unknown payment methods, missing consent and a filled honeypot', () => {
    expect(orderInputSchema.safeParse({ ...base, payment: 'bitcoin' }).success).toBe(false);
    expect(orderInputSchema.safeParse({ ...base, consent: false }).success).toBe(false);
    expect(orderInputSchema.safeParse({ ...base, website: 'http://spam' }).success).toBe(false);
  });
});

describe('order wording', () => {
  const line = { name: { ru: 'Маргарита', kk: 'Маргарита' }, variant: { id: 's40', name: { ru: '40 см' }, price: 3900 }, addons: [{ id: 'c', name: { ru: 'Двойной сыр' }, amount: 500 }, { id: 'b', name: { ru: 'Бекон' }, amount: 500 }], qty: 2 };

  it('names a line with its size and add-ons', () => {
    expect(lineTitle(line, 'ru')).toBe('Маргарита, 40 см');
    expect(lineAddons(line, 'ru')).toBe('+ двойной сыр, бекон');
    expect(lineSummary(line, 'ru')).toBe('2 × Маргарита, 40 см (+ двойной сыр, бекон)');
    expect(lineAddons({ addons: [] }, 'ru')).toBe('');
  });

  it('says when, relative to today in Kazakhstan', () => {
    const now = new Date('2026-12-02T10:00:00+05:00');
    expect(whenLabel(null, now, 'ru')).toBe('как можно скорее');
    expect(whenLabel('2026-12-02T19:30', now, 'ru')).toBe('к 19:30 сегодня');
    expect(whenLabel('2026-12-03T12:00', now, 'ru')).toBe('к 12:00 завтра');
    expect(whenLabel('2026-12-02T19:30', now, 'kk')).toBe('бүгін 19:30-ге');
  });
});
