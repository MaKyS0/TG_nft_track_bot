import type { Catalog, Extra, Service } from '../../shared/catalog';

export interface CartItem {
  key: string;
  serviceId: string;
  tariffId: string;
  length?: number;
  width?: number;
  qty?: number;
  extras: string[];
}

const DEFAULT_SIZE = { length: 3, width: 2 };
const DEFAULT_QTY = { seat: 3, piece: 1 } as const;

const firstTariff = (catalog: Catalog, service: Service) => catalog.tariffs.find((t) => service.prices[t.id] !== undefined)?.id ?? '';

export function extrasFor(catalog: Catalog, service: Service): Extra[] {
  return catalog.extras.filter((e) => e.active && (e.categoryIds.length === 0 || e.categoryIds.includes(service.categoryId)));
}

function amountFor(service: Service, from?: CartItem): Pick<CartItem, 'length' | 'width' | 'qty'> {
  if (service.unit === 'm2') {
    return from?.length !== undefined && from.width !== undefined ? { length: from.length, width: from.width } : { ...DEFAULT_SIZE };
  }
  return { qty: from?.qty ?? DEFAULT_QTY[service.unit] };
}

/** A fresh line for a category: its first active service with sensible starting amounts. */
export function newItem(catalog: Catalog, categoryId: string, key: string): CartItem | null {
  const service = catalog.services.find((s) => s.active && s.categoryId === categoryId);
  if (!service) return null;
  return { key, serviceId: service.id, tariffId: firstTariff(catalog, service), ...amountFor(service), extras: [] };
}

/** Moves a line to another service, keeping what still applies (size, tariff, extras). */
export function switchService(catalog: Catalog, item: CartItem, serviceId: string): CartItem {
  const service = catalog.services.find((s) => s.id === serviceId);
  const current = catalog.services.find((s) => s.id === item.serviceId);
  if (!service) return item;
  const sameUnit = current?.unit === service.unit;
  const allowed = new Set(extrasFor(catalog, service).map((e) => e.id));
  return {
    key: item.key,
    serviceId,
    tariffId: service.prices[item.tariffId] !== undefined ? item.tariffId : firstTariff(catalog, service),
    ...amountFor(service, sameUnit ? item : undefined),
    extras: item.extras.filter((id) => allowed.has(id)),
  };
}

/** Fits a saved cart to the current price list. */
export function sanitizeCart(catalog: Catalog, items: CartItem[]): { items: CartItem[]; removed: number; changed: boolean } {
  let removed = 0;
  let changed = false;
  const out: CartItem[] = [];
  for (const item of items) {
    const service = catalog.services.find((s) => s.id === item.serviceId && s.active);
    if (!service) {
      removed++;
      changed = true;
      continue;
    }
    const fixed = switchService(catalog, item, service.id);
    if (JSON.stringify(fixed) !== JSON.stringify(item)) changed = true;
    out.push(fixed);
  }
  return { items: out, removed, changed };
}
