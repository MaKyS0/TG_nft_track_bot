import { signal } from '@preact/signals';
import type { Catalog, Company, L10n } from '../../shared/catalog';
import type { Fulfilment, OrderStatus, Payment } from '../../shared/order';
import type { Quote } from '../../shared/pricing';
import { ApiError, api } from '../api';

export interface OrderRow {
  id: number;
  number: number;
  status: OrderStatus;
  customerName: string;
  phone: string;
  fulfilment: Fulfilment;
  zone: string | null;
  address: string;
  /** null: as soon as possible */
  when: string | null;
  payment: Payment;
  changeFrom: number | null;
  paid: boolean;
  total: number;
  createdAt: string;
  lines: { name: L10n; variant: { id: string; name: L10n; price: number } | null; addons: { id: string; name: L10n; amount: number }[]; qty: number }[];
}

export interface OrderDetail extends Omit<OrderRow, 'lines'> {
  comment: string;
  adminNote: string;
  lang: string;
  quote: Quote;
}

export interface TelegramInfo {
  connected: boolean;
  botUsername: string | null;
  chats: { id: number; title: string }[];
  linkUrl: string | null;
}

export interface Config {
  catalog: Catalog;
  company: Company;
  telegram: TelegramInfo;
}

export type Counts = Record<OrderStatus, number>;
export interface Stats {
  today: { count: number; sum: number };
  week: { count: number; sum: number };
  month: { count: number; sum: number };
}

export interface Me {
  email: string;
  /** Two-step sign-in is on. */
  totp: boolean;
  /** The showroom's demo cabinet: orders, menu and the logo only. */
  demo: boolean;
  /** This copy is a showroom for prospective buyers: its data goes back to the sample every night. */
  showroom: boolean;
}

export const me = signal<Me | null | undefined>(undefined);
export const config = signal<Config | null>(null);
export const orders = signal<OrderRow[]>([]);
export const counts = signal<Counts>({ new: 0, cooking: 0, delivering: 0, ready: 0, done: 0, cancelled: 0 });
export const stats = signal<Stats | null>(null);
export const filter = signal<OrderStatus | 'all'>('new');
export const fresh = signal<Set<number>>(new Set());

/** Session expired somewhere: back to the login screen. */
export function onAuthError(e: unknown): boolean {
  if (e instanceof ApiError && e.status === 401) {
    me.value = null;
    return true;
  }
  return false;
}

export async function loadMe() {
  try {
    me.value = await api<Me>('GET', '/admin/me');
  } catch (e) {
    if (!onAuthError(e)) me.value = null;
  }
}

export async function loadConfig() {
  try {
    config.value = await api<Config>('GET', '/admin/config');
  } catch (e) {
    onAuthError(e);
  }
}

let knownMax = 0;

/** A short two-tone chime for a new order (only after the owner has interacted with the page). */
function chime() {
  try {
    const ctx = new AudioContext();
    const tone = (freq: number, at: number) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + 0.4);
    };
    tone(880, 0);
    tone(1320, 0.18);
    setTimeout(() => void ctx.close(), 1000);
  } catch {
    /* no audio: the list still highlights the order */
  }
}

export async function loadOrders() {
  try {
    const status = filter.value === 'all' ? '' : `?status=${filter.value}`;
    const [list, s] = await Promise.all([
      api<{ orders: OrderRow[]; counts: Counts }>('GET', `/admin/orders${status}`),
      api<Stats>('GET', '/admin/stats'),
    ]);
    const maxId = Math.max(0, ...list.orders.map((o) => o.id));
    if (knownMax > 0 && maxId > knownMax) {
      fresh.value = new Set(list.orders.filter((o) => o.id > knownMax).map((o) => o.id));
      chime();
    }
    knownMax = Math.max(knownMax, maxId);
    orders.value = list.orders;
    counts.value = list.counts;
    stats.value = s;
    document.title = list.counts.new > 0 ? `(${list.counts.new}) Заказы` : 'Заказы';
  } catch (e) {
    onAuthError(e);
  }
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  new: 'Новый',
  cooking: 'Готовится',
  delivering: 'В пути',
  ready: 'Готов к выдаче',
  done: 'Выполнен',
  cancelled: 'Отменён',
};

export const STATUS_TABS: { value: OrderStatus | 'all'; label: string }[] = [
  { value: 'new', label: 'Новые' },
  { value: 'cooking', label: 'Готовятся' },
  { value: 'delivering', label: 'В пути' },
  { value: 'ready', label: 'К выдаче' },
  { value: 'done', label: 'Выполненные' },
  { value: 'cancelled', label: 'Отменённые' },
  { value: 'all', label: 'Все' },
];

export const PAYMENT_LABEL: Record<Payment, string> = { cash: 'Наличные', card: 'Картой', kaspi: 'Kaspi перевод' };
