import { computed, effect, signal } from '@preact/signals';
import type { Catalog, Company } from '../../shared/catalog';
import { type Quote, QuoteError, quote } from '../../shared/pricing';
import { api } from '../api';
import { load, save } from '../storage';
import { type CartItem, sanitizeCart } from './cart';

export interface CustomerDraft {
  name: string;
  phone: string;
  address: string;
  date: string;
  slot: string;
  comment: string;
}

export const catalog = signal<Catalog | null>(null);
export const company = signal<Company | null>(null);
export const loadFailed = signal(false);
export const notice = signal<string | null>(null);

export const items = signal<CartItem[]>(load('cart', []));
export const options = signal<string[]>(load('options', []));
export const cityId = signal<string | null>(load('city', null));
export const customer = signal<CustomerDraft>({ name: '', phone: '', address: '', date: '', slot: '', comment: '', ...load('customer', {}) });
/** Idempotency key of the order being sent, kept until it goes through (survives reloads). */
export const pendingKey = signal<string | null>(load('pendingKey', null));
export const photos = signal<string[]>([]);

export type Step = 'items' | 'checkout' | 'done';
export const step = signal<Step>('items');
export const lastOrder = signal<{ number: number; total: number } | null>(null);

export interface EditorState {
  categoryId: string;
  draft: CartItem;
  /** key of the line being edited; null for a new line */
  editing: string | null;
}
export const editor = signal<EditorState | null>(null);
export const privacyOpen = signal(false);

effect(() => save('cart', items.value));
effect(() => save('options', options.value));
effect(() => save('city', cityId.value));
effect(() => save('customer', customer.value));
effect(() => save('pendingKey', pendingKey.value));

export const priced = computed<{ quote: Quote | null; error: QuoteError | null }>(() => {
  const c = catalog.value;
  if (!c || items.value.length === 0) return { quote: null, error: null };
  try {
    return { quote: quote(c, { items: items.value, options: options.value, cityId: cityId.value }), error: null };
  } catch (e) {
    if (e instanceof QuoteError) return { quote: null, error: e };
    throw e;
  }
});

export const activeCities = computed(() => catalog.value?.cities.filter((c) => c.active) ?? []);

const CACHE = 'catalog-cache';

function applyCatalog(c: Catalog, co: Company, fromNetwork: boolean, messages: { changed: string; removed: string }) {
  catalog.value = c;
  company.value = co;
  const fit = sanitizeCart(c, items.value);
  if (fit.changed) {
    items.value = fit.items;
    if (fromNetwork) notice.value = fit.removed > 0 ? messages.removed : messages.changed;
  }
  options.value = options.value.filter((id) => c.options.some((o) => o.id === id && o.active));
  const cities = c.cities.filter((x) => x.active);
  if (cityId.value && !cities.some((x) => x.id === cityId.value)) cityId.value = null;
  if (!cityId.value && cities.length === 1) cityId.value = cities[0].id;
}

/** Shows the cached price list at once, then refreshes it from the server. */
export async function loadCatalog(messages: { changed: string; removed: string }) {
  const cached = load<{ catalog: Catalog; company: Company } | null>(CACHE, null);
  if (cached && !catalog.value) applyCatalog(cached.catalog, cached.company, false, messages);
  try {
    const fresh = await api<{ catalog: Catalog; company: Company }>('GET', '/catalog');
    save(CACHE, fresh);
    applyCatalog(fresh.catalog, fresh.company, true, messages);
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
