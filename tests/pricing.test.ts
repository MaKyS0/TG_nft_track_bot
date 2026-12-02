import { describe, expect, it } from 'vitest';
import { type Catalog, catalogSchema, companySchema } from '../src/shared/catalog';
import { demoCatalog, demoCompany } from '../src/shared/demo';
import { QuoteError, quote, startingPrice } from '../src/shared/pricing';

const menu: Catalog = catalogSchema.parse({
  categories: [
    { id: 'pizza', name: { ru: 'Пицца', kk: 'Пицца' } },
    { id: 'drinks', name: { ru: 'Напитки' } },
  ],
  dishes: [
    {
      id: 'margarita',
      categoryId: 'pizza',
      name: { ru: 'Маргарита' },
      price: 2500,
      variants: [
        { id: 's30', name: { ru: '30 см' }, price: 2500 },
        { id: 's40', name: { ru: '40 см' }, price: 3400 },
      ],
      addons: [
        { id: 'cheese', name: { ru: 'Сыр' }, price: 400 },
        { id: 'bacon', name: { ru: 'Бекон' }, price: 500 },
      ],
    },
    { id: 'cola', categoryId: 'drinks', name: { ru: 'Кола 0,5' }, price: 500 },
    { id: 'gone', categoryId: 'drinks', name: { ru: 'Морс' }, price: 600, available: false },
    { id: 'hidden', categoryId: 'drinks', name: { ru: 'Сезонный чай' }, price: 700, hidden: true },
  ],
  zones: [
    { id: 'center', name: { ru: 'Центр' }, price: 700, minOrder: 3000, freeFrom: 8000 },
    { id: 'far', name: { ru: 'Окраины' }, price: 1200, minOrder: 5000, freeFrom: 0 },
    { id: 'off', name: { ru: 'Пригород' }, price: 2000, active: false },
  ],
  services: [
    { id: 'pack', name: { ru: 'Термосумка' }, price: 300 },
    { id: 'old', name: { ru: 'Старая услуга' }, price: 100, active: false },
  ],
  delivery: { enabled: true, pickup: true, pickupAddress: 'ул. Абая, 1' },
  payments: { cash: true, card: true, kaspi: false },
});

describe('menu schema', () => {
  it('accepts the demo menu and company', () => {
    expect(catalogSchema.safeParse(demoCatalog).error?.issues ?? []).toEqual([]);
    expect(companySchema.safeParse(demoCompany).success).toBe(true);
  });

  it('refuses a dish in a missing category, repeated ids, a lone variant and foreign photos', () => {
    const broken = structuredClone(menu) as unknown as { dishes: Record<string, unknown>[] };
    broken.dishes[0].categoryId = 'nope';
    broken.dishes[1].id = 'margarita';
    broken.dishes[0].variants = [{ id: 'one', name: { ru: 'Один' }, price: 1 }];
    broken.dishes[0].photo = 'https://evil.example/x.jpg';
    const r = catalogSchema.safeParse(broken);
    expect(r.success).toBe(false);
    const paths = r.error?.issues.map((i) => i.path.join('.')) ?? [];
    expect(paths).toEqual(expect.arrayContaining(['dishes.0.categoryId', 'dishes.1.id', 'dishes.0.variants', 'dishes.0.photo']));
  });

  it('accepts only our own photo addresses', () => {
    for (const photo of ['/api/img/12', '/demo/margarita.webp', null]) {
      expect(catalogSchema.safeParse({ ...menu, dishes: [{ ...menu.dishes[1], photo }] }).success, String(photo)).toBe(true);
    }
    for (const photo of ['javascript:alert(1)', '/api/img/12?x=<script>', 'data:image/png;base64,AAAA', '//evil.example/a.webp']) {
      expect(catalogSchema.safeParse({ ...menu, dishes: [{ ...menu.dishes[1], photo }] }).success, photo).toBe(false);
    }
  });

  it('needs a delivery zone when delivery is on, a way to get the food, a way to pay, and a Kaspi number for Kaspi', () => {
    expect(catalogSchema.safeParse({ ...menu, zones: [] }).success).toBe(false);
    expect(catalogSchema.safeParse({ ...menu, zones: [], delivery: { ...menu.delivery, enabled: false } }).success).toBe(true);
    expect(catalogSchema.safeParse({ ...menu, delivery: { ...menu.delivery, enabled: false, pickup: false } }).success).toBe(false);
    expect(catalogSchema.safeParse({ ...menu, payments: { cash: false, card: false, kaspi: false } }).success).toBe(false);
    expect(catalogSchema.safeParse({ ...menu, payments: { cash: false, card: false, kaspi: true } }).success).toBe(false);
    expect(catalogSchema.safeParse({ ...menu, payments: { cash: false, card: false, kaspi: true, kaspiPhone: '77011234567' } }).success).toBe(true);
  });
});

describe('quote', () => {
  const pizza = { dishId: 'margarita', variantId: 's40', addons: ['cheese', 'bacon'], qty: 2 };

  it('prices variants and add-ons per piece, times the quantity', () => {
    const q = quote(menu, { items: [pizza, { dishId: 'cola', qty: 3 }], fulfilment: 'pickup' });
    expect(q.lines[0]).toMatchObject({ unitPrice: 3400 + 400 + 500, qty: 2, total: 8600, variant: { id: 's40', price: 3400 } });
    expect(q.lines[0].addons.map((a) => a.amount)).toEqual([400, 500]);
    expect(q.lines[1]).toMatchObject({ unitPrice: 500, total: 1500, variant: null });
    expect(q.itemsTotal).toBe(10_100);
    expect(q.delivery).toBeNull();
    expect(q.total).toBe(10_100);
  });

  it('adds the zone price, and drops it from the free-delivery amount', () => {
    const small = quote(menu, { items: [{ dishId: 'cola', qty: 7 }], fulfilment: 'delivery', zoneId: 'center' });
    expect(small.delivery).toMatchObject({ zoneId: 'center', price: 700, free: false });
    expect(small.total).toBe(3500 + 700);
    const big = quote(menu, { items: [{ dishId: 'cola', qty: 16 }], fulfilment: 'delivery', zoneId: 'center' });
    expect(big.delivery).toMatchObject({ price: 0, free: true });
    expect(big.total).toBe(8000);
    const far = quote(menu, { items: [{ dishId: 'cola', qty: 20 }], fulfilment: 'delivery', zoneId: 'far' });
    expect(far.delivery).toMatchObject({ price: 1200, free: false });
  });

  it("flags an order below the zone's minimum (the server refuses it); pickup has no minimum", () => {
    const q = quote(menu, { items: [{ dishId: 'cola', qty: 2 }], fulfilment: 'delivery', zoneId: 'center' });
    expect(q).toMatchObject({ minOrder: 3000, belowMin: true });
    expect(quote(menu, { items: [{ dishId: 'cola', qty: 2 }], fulfilment: 'pickup' })).toMatchObject({ minOrder: 0, belowMin: false });
  });

  it('adds checkout services once each', () => {
    const q = quote(menu, { items: [{ dishId: 'cola', qty: 1 }], fulfilment: 'pickup', services: ['pack', 'pack'] });
    expect(q.services).toEqual([{ id: 'pack', name: { ru: 'Термосумка' }, amount: 300 }]);
    expect(q.total).toBe(800);
  });

  it('refuses what the kitchen cannot make or the customer cannot pick', () => {
    const fails = (input: Parameters<typeof quote>[1], code: string, index?: number) => {
      try {
        quote(menu, input);
      } catch (e) {
        expect(e).toBeInstanceOf(QuoteError);
        expect((e as QuoteError).code, code).toBe(code);
        expect((e as QuoteError).index, code).toBe(index);
        return;
      }
      throw new Error(`expected ${code}`);
    };
    const pickup = 'pickup' as const;
    fails({ items: [], fulfilment: pickup }, 'empty');
    fails({ items: Array.from({ length: 51 }, () => ({ dishId: 'cola', qty: 1 })), fulfilment: pickup }, 'too_many');
    fails({ items: [{ dishId: 'nope', qty: 1 }], fulfilment: pickup }, 'unknown_dish', 0);
    fails({ items: [{ dishId: 'cola', qty: 1 }, { dishId: 'gone', qty: 1 }], fulfilment: pickup }, 'unavailable', 1);
    fails({ items: [{ dishId: 'hidden', qty: 1 }], fulfilment: pickup }, 'unknown_dish', 0);
    fails({ items: [{ dishId: 'margarita', qty: 1 }], fulfilment: pickup }, 'variant_required', 0);
    fails({ items: [{ dishId: 'margarita', variantId: 's50', qty: 1 }], fulfilment: pickup }, 'unknown_variant', 0);
    fails({ items: [{ dishId: 'cola', variantId: 's30', qty: 1 }], fulfilment: pickup }, 'unknown_variant', 0);
    fails({ items: [{ ...pizza, addons: ['caviar'] }], fulfilment: pickup }, 'unknown_addon', 0);
    for (const qty of [0, -1, 1.5, 51, Number.NaN]) fails({ items: [{ dishId: 'cola', qty }], fulfilment: pickup }, 'bad_qty', 0);
    fails({ items: [{ dishId: 'cola', qty: 1 }], fulfilment: 'delivery' }, 'zone_required');
    fails({ items: [{ dishId: 'cola', qty: 1 }], fulfilment: 'delivery', zoneId: 'off' }, 'unknown_zone');
    fails({ items: [{ dishId: 'cola', qty: 1 }], fulfilment: pickup, services: ['old'] }, 'unknown_service');
    const noPickup = { ...menu, delivery: { ...menu.delivery, pickup: false } };
    expect(() => quote(noPickup, { items: [{ dishId: 'cola', qty: 1 }], fulfilment: pickup })).toThrow(/pickup_off/);
    const noDelivery = { ...menu, delivery: { ...menu.delivery, enabled: false } };
    expect(() => quote(noDelivery, { items: [{ dishId: 'cola', qty: 9 }], fulfilment: 'delivery', zoneId: 'center' })).toThrow(/delivery_off/);
  });

  it('shows the lowest price of a dish with variants ("from")', () => {
    expect(startingPrice(menu.dishes[0])).toEqual({ price: 2500, from: true });
    expect(startingPrice(menu.dishes[1])).toEqual({ price: 500, from: false });
  });

  it('prices a typical demo order', () => {
    const first = demoCatalog.dishes.find((d) => !d.variants.length && d.available && !d.hidden);
    const zone = demoCatalog.zones[0];
    expect(first && zone).toBeTruthy();
    const q = quote(demoCatalog, { items: [{ dishId: first!.id, qty: 2 }], fulfilment: 'delivery', zoneId: zone.id });
    expect(q.itemsTotal).toBe(first!.price * 2);
  });
});
