import type { Catalog, Dish, L10n } from './catalog';
import type { Fulfilment } from './constants';

export const QTY_MAX = 50;
export const ITEMS_MAX = 50;

export type QuoteErrorCode =
  | 'empty'
  | 'too_many'
  | 'unknown_dish'
  | 'unavailable'
  | 'variant_required'
  | 'unknown_variant'
  | 'unknown_addon'
  | 'bad_qty'
  | 'zone_required'
  | 'unknown_zone'
  | 'unknown_service'
  | 'delivery_off'
  | 'pickup_off';

export class QuoteError extends Error {
  constructor(
    public readonly code: QuoteErrorCode,
    public readonly index?: number,
  ) {
    super(index === undefined ? code : `${code} (item ${index})`);
    this.name = 'QuoteError';
  }
}

export interface ItemInput {
  dishId: string;
  variantId?: string | null;
  addons?: string[];
  qty: number;
}

export interface QuoteInput {
  items: ItemInput[];
  fulfilment: Fulfilment;
  zoneId?: string | null;
  services?: string[];
}

export interface Amount {
  id: string;
  name: L10n;
  amount: number;
}

export interface QuoteLine {
  dishId: string;
  categoryId: string;
  name: L10n;
  photo: string | null;
  weight: string;
  variant: { id: string; name: L10n; price: number } | null;
  addons: Amount[];
  /** One piece: the dish (or variant) price plus its add-ons. */
  unitPrice: number;
  qty: number;
  total: number;
}

export interface Quote {
  lines: QuoteLine[];
  itemsTotal: number;
  services: Amount[];
  servicesTotal: number;
  fulfilment: Fulfilment;
  delivery: { zoneId: string; name: L10n; price: number; freeFrom: number; free: boolean } | null;
  /** The food amount needed for this way of getting the order (0: no minimum). */
  minOrder: number;
  belowMin: boolean;
  total: number;
  currency: string;
}

/** Prices an order from the menu. Throws QuoteError for anything that cannot be ordered. */
export function quote(menu: Catalog, input: QuoteInput): Quote {
  if (input.items.length === 0) throw new QuoteError('empty');
  if (input.items.length > ITEMS_MAX) throw new QuoteError('too_many');
  if (input.fulfilment === 'delivery' && !menu.delivery.enabled) throw new QuoteError('delivery_off');
  if (input.fulfilment === 'pickup' && !menu.delivery.pickup) throw new QuoteError('pickup_off');

  const lines = input.items.map((item, index): QuoteLine => {
    const dish = menu.dishes.find((d) => d.id === item.dishId && !d.hidden);
    if (!dish) throw new QuoteError('unknown_dish', index);
    if (!dish.available) throw new QuoteError('unavailable', index);
    const { qty } = item;
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > QTY_MAX) throw new QuoteError('bad_qty', index);

    let variant: QuoteLine['variant'] = null;
    if (dish.variants.length > 0) {
      if (!item.variantId) throw new QuoteError('variant_required', index);
      const v = dish.variants.find((x) => x.id === item.variantId);
      if (!v) throw new QuoteError('unknown_variant', index);
      variant = { id: v.id, name: v.name, price: v.price };
    } else if (item.variantId) {
      throw new QuoteError('unknown_variant', index);
    }

    const addons = [...new Set(item.addons ?? [])].map((addonId): Amount => {
      const a = dish.addons.find((x) => x.id === addonId);
      if (!a) throw new QuoteError('unknown_addon', index);
      return { id: a.id, name: a.name, amount: a.price };
    });

    const unitPrice = (variant ? variant.price : dish.price) + addons.reduce((s, a) => s + a.amount, 0);
    return {
      dishId: dish.id,
      categoryId: dish.categoryId,
      name: dish.name,
      photo: dish.photo,
      weight: dish.weight,
      variant,
      addons,
      unitPrice,
      qty,
      total: unitPrice * qty,
    };
  });
  const itemsTotal = lines.reduce((s, l) => s + l.total, 0);

  const services = [...new Set(input.services ?? [])].map((serviceId): Amount => {
    const s = menu.services.find((x) => x.id === serviceId && x.active);
    if (!s) throw new QuoteError('unknown_service');
    return { id: s.id, name: s.name, amount: s.price };
  });
  const servicesTotal = services.reduce((s, x) => s + x.amount, 0);

  let delivery: Quote['delivery'] = null;
  let minOrder = 0;
  if (input.fulfilment === 'delivery') {
    if (!input.zoneId) throw new QuoteError('zone_required');
    const z = menu.zones.find((x) => x.id === input.zoneId && x.active);
    if (!z) throw new QuoteError('unknown_zone');
    const free = z.freeFrom > 0 && itemsTotal >= z.freeFrom;
    delivery = { zoneId: z.id, name: z.name, price: free ? 0 : z.price, freeFrom: z.freeFrom, free };
    minOrder = z.minOrder;
  }

  return {
    lines,
    itemsTotal,
    services,
    servicesTotal,
    fulfilment: input.fulfilment,
    delivery,
    minOrder,
    belowMin: itemsTotal < minOrder,
    total: itemsTotal + servicesTotal + (delivery?.price ?? 0),
    currency: menu.currency,
  };
}

/** The price on a dish card: the lowest variant price ("from") or the price. */
export function startingPrice(dish: Dish): { price: number; from: boolean } {
  if (dish.variants.length === 0) return { price: dish.price, from: false };
  return { price: Math.min(...dish.variants.map((v) => v.price)), from: true };
}
