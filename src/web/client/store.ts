import { computed, effect, signal } from '@preact/signals';
import type { Catalog, Company, Dish } from '../../shared/catalog';
import type { Fulfilment, Payment } from '../../shared/constants';
import { isOpen, nextOpening, slotsFor } from '../../shared/hours';
import { type Quote, QuoteError, quote } from '../../shared/pricing';
import { api } from '../api';
import { load, save } from '../storage';
import { type CartLine, sanitizeCart } from './cart';

export interface CustomerDraft {
  name: string;
  phone: string;
  address: string;
  comment: string;
}

export interface CheckoutDraft {
  fulfilment: Fulfilment;
  zoneId: string | null;
  /** 'asap' or a time "2026-12-02T19:30" (Kazakhstan) */
  when: string;
  payment: Payment | null;
  changeFrom: string;
  services: string[];
}

export const catalog = signal<Catalog | null>(null);
export const company = signal<Company | null>(null);
export const loadFailed = signal(false);
export const notice = signal<string | null>(null);
/** Server clock minus phone clock: "open now" and offered times follow the server, not the phone. */
const clockSkew = signal(0);
/** Ticks every minute so "open now" and the offered times stay current. */
const minute = signal(Date.now());
if (typeof window !== 'undefined') setInterval(() => (minute.value = Date.now()), 30_000);
export const serverNow = () => new Date(minute.value + clockSkew.value);

export const cart = signal<CartLine[]>(load('cart', []));
export const draft = signal<CheckoutDraft>({ fulfilment: 'delivery', zoneId: null, when: 'asap', payment: null, changeFrom: '', services: [], ...load('draft', {}) });
export const customer = signal<CustomerDraft>({ name: '', phone: '', address: '', comment: '', ...load('customer', {}) });
/** Idempotency key of the order being sent, kept until it goes through (survives reloads). */
export const pendingKey = signal<string | null>(load('pendingKey', null));
/** The customer's last order: its number and private status link token. */
export const lastOrder = signal<{ number: number; track: string } | null>(load('lastOrder', null));

export type Step = 'menu' | 'checkout';
export const step = signal<Step>('menu');
/** The dish sheet: a dish to add, or a basket line being changed. */
export const sheet = signal<{ dish: Dish; line: CartLine | null } | null>(null);
export const privacyOpen = signal(false);

effect(() => save('cart', cart.value));
effect(() => save('draft', draft.value));
effect(() => save('customer', customer.value));
effect(() => save('pendingKey', pendingKey.value));
effect(() => save('lastOrder', lastOrder.value));

export const openNow = computed(() => (catalog.value ? isOpen(catalog.value.hours, serverNow()) : true));
export const opensAt = computed(() => (catalog.value ? nextOpening(catalog.value.hours, serverNow()) : null));
export const activeZones = computed(() => catalog.value?.zones.filter((z) => z.active) ?? []);

export const slots = computed(() => {
  const c = catalog.value;
  if (!c) return [];
  const lead = draft.value.fulfilment === 'delivery' ? c.delivery.deliveryMinutes : c.delivery.pickupMinutes;
  return slotsFor(c.hours, serverNow(), lead);
});

export const priced = computed<{ quote: Quote | null; error: QuoteError | null }>(() => {
  const c = catalog.value;
  if (!c || cart.value.length === 0) return { quote: null, error: null };
  const d = draft.value;
  try {
    // Before a zone is chosen, show the food total as pickup would (no delivery price yet).
    const fulfilment = d.fulfilment === 'delivery' && !d.zoneId ? 'pickup' : d.fulfilment;
    const menu = fulfilment === 'pickup' && !c.delivery.pickup ? { ...c, delivery: { ...c.delivery, pickup: true } } : c;
    return { quote: quote(menu, { items: cart.value, fulfilment, zoneId: d.zoneId, services: d.services }), error: null };
  } catch (e) {
    if (e instanceof QuoteError) return { quote: null, error: e };
    throw e;
  }
});

/** Pieces in the basket, all lines together. */
export const cartCount = computed(() => cart.value.reduce((n, l) => n + l.qty, 0));

const CACHE = 'catalog-cache';

function applyCatalog(c: Catalog, co: Company, fromNetwork: boolean, menuChanged: string) {
  catalog.value = c;
  company.value = co;
  const fit = sanitizeCart(c, cart.value);
  if (fit.changed) {
    cart.value = fit.lines;
    if (fromNetwork) notice.value = menuChanged;
  }
  const d = draft.value;
  const zones = c.zones.filter((z) => z.active);
  let next = { ...d, services: d.services.filter((id) => c.services.some((s) => s.id === id && s.active)) };
  if (next.zoneId && !zones.some((z) => z.id === next.zoneId)) next.zoneId = null;
  if (!next.zoneId && zones.length === 1) next.zoneId = zones[0].id;
  if (next.fulfilment === 'delivery' && !c.delivery.enabled) next = { ...next, fulfilment: 'pickup' };
  if (next.fulfilment === 'pickup' && !c.delivery.pickup) next = { ...next, fulfilment: 'delivery' };
  if (next.payment && !c.payments[next.payment]) next.payment = null;
  draft.value = next;
}

/** Shows the cached menu at once, then refreshes it from the server. */
export async function loadCatalog(menuChanged: string) {
  const cached = load<{ catalog: Catalog; company: Company } | null>(CACHE, null);
  if (cached && !catalog.value) applyCatalog(cached.catalog, cached.company, false, menuChanged);
  try {
    const sent = Date.now();
    const fresh = await api<{ catalog: Catalog; company: Company; now: string }>('GET', '/catalog');
    clockSkew.value = Date.parse(fresh.now) - Math.round((sent + Date.now()) / 2);
    save(CACHE, { catalog: fresh.catalog, company: fresh.company });
    applyCatalog(fresh.catalog, fresh.company, true, menuChanged);
    loadFailed.value = false;
  } catch {
    if (!catalog.value) loadFailed.value = true;
  }
}

export function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}
