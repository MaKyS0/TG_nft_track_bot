import type { Fulfilment, Payment } from '../shared/constants';
import { lineSummary, whenLabel } from '../shared/describe';
import { formatMoney, formatPhone, l10n } from '../shared/format';
import type { Quote } from '../shared/pricing';
import type { Sql } from './db';
import { logError } from './log';
import { pushToAll } from './push';
import { getKv } from './repo';
import { escapeHtml, getTelegram, sendToChats } from './telegram';

interface OrderRow {
  id: number;
  number: number;
  customer_name: string;
  phone: string;
  fulfilment: Fulfilment;
  zone: string | null;
  address: string;
  when_at: string | null;
  payment: Payment;
  change_from: number | null;
  comment: string;
  quote: Quote;
  total: number;
}

const PAYMENT: Record<Payment, string> = { cash: 'Наличные', card: 'Картой', kaspi: 'Kaspi перевод' };

export function paymentLabel(o: Pick<OrderRow, 'payment' | 'change_from'>): string {
  return o.payment === 'cash' && o.change_from ? `${PAYMENT.cash}, сдача с ${formatMoney(o.change_from)}` : PAYMENT[o.payment];
}

/** "Доставка, Центр" or "Самовывоз" */
export function fulfilmentLabel(o: Pick<OrderRow, 'fulfilment' | 'zone'>): string {
  return o.fulfilment === 'delivery' ? `Доставка${o.zone ? `, ${o.zone}` : ''}` : 'Самовывоз';
}

export function orderMessage(o: OrderRow, now = new Date()): string {
  const e = escapeHtml;
  const q = o.quote;
  const lines = q.lines.map((l) => `${e(lineSummary(l, 'ru'))}: ${formatMoney(l.total)}`);
  const extras = [
    ...(q.delivery ? [`Доставка: ${q.delivery.free ? 'бесплатно' : formatMoney(q.delivery.price)}`] : []),
    ...q.services.map((x) => `${e(l10n(x.name, 'ru'))}: ${x.amount ? formatMoney(x.amount) : 'да'}`),
  ];
  return [
    `<b>Новый заказ №${o.number}</b>`,
    `<b>${formatMoney(o.total)}</b> · ${e(paymentLabel(o))}`,
    `${e(fulfilmentLabel(o))} · ${e(whenLabel(o.when_at, now, 'ru'))}`,
    '',
    `${e(o.customer_name)}, ${formatPhone(o.phone)}`,
    ...(o.fulfilment === 'delivery' ? [e(o.address)] : []),
    '',
    ...lines,
    ...(extras.length ? ['', ...extras] : []),
    ...(o.comment ? ['', `Комментарий: ${e(o.comment)}`] : []),
  ].join('\n');
}

/** Tells the owner about a new order: Telegram and Web Push, each independent of the other's failures. */
export async function notifyNewOrder(ctx: { sql: Sql; fetch: typeof fetch }, orderId: number): Promise<void> {
  const { sql } = ctx;
  const [order] = (await sql`
    select id, number, customer_name, phone, fulfilment, zone, address, when_at, payment, change_from, comment, quote, total
    from app.orders where id = ${orderId}`) as unknown as OrderRow[];
  if (!order) return;
  const site = await getKv<{ url: string }>(sql, 'site');
  const path = `/admin/#/order/${order.id}`;

  const telegram = (async () => {
    const state = await getTelegram(sql);
    if (!state || state.chats.length === 0) return;
    const button = site?.url ? { text: 'Открыть заказ', url: `${site.url}${path}` } : undefined;
    await sendToChats(ctx.fetch, state, orderMessage(order), button);
  })();

  const push = pushToAll(sql, ctx.fetch, {
    title: `Новый заказ №${order.number}`,
    body: [formatMoney(order.total), fulfilmentLabel(order), whenLabel(order.when_at, new Date(), 'ru')].join(', '),
    url: path,
    tag: `order-${order.number}`,
  });

  for (const r of await Promise.allSettled([telegram, push])) {
    if (r.status === 'rejected') logError('notification failed', r.reason);
  }
}
