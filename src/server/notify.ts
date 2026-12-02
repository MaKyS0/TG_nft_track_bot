import { formatVisitDate, fullAddress, lineSize, lineTitle } from '../shared/describe';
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
  city: string | null;
  address: string;
  date: string;
  time_slot: string;
  comment: string;
  quote: Quote;
  total: number;
}

export function orderMessage(o: OrderRow): string {
  const e = escapeHtml;
  const lines = o.quote.lines.map((l) => {
    const details = [lineSize(l, 'ru'), l10n(l.tariffName, 'ru'), ...l.extras.map((x) => l10n(x.name, 'ru').toLocaleLowerCase('ru'))];
    return `${e(lineTitle(l, 'ru'))}: ${e(details.join(', '))}. ${formatMoney(l.total)}`;
  });
  const extras = [
    ...o.quote.options.map((x) => `${e(l10n(x.name, 'ru'))}: ${formatMoney(x.amount)}`),
    ...(o.quote.city && o.quote.city.amount !== 0 ? [`${e(l10n(o.quote.city.name, 'ru'))}, ${o.quote.city.percent > 0 ? '+' : ''}${o.quote.city.percent}%: ${formatMoney(o.quote.city.amount)}`] : []),
    ...(o.quote.minOrderApplied ? [`Минимальный заказ: ${formatMoney(o.quote.minOrder)}`] : []),
  ];
  return [
    `<b>Новый заказ №${o.number}</b>`,
    `<b>${formatMoney(o.total)}</b>`,
    '',
    `${e(o.customer_name)}, ${formatPhone(o.phone)}`,
    e(fullAddress(o.city, o.address)),
    `${formatVisitDate(o.date, 'ru')}, ${e(o.time_slot)}`,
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
    select id, number, customer_name, phone, city, address, visit_date::text as date, time_slot, comment, quote, total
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
    body: [formatMoney(order.total), order.city, order.quote.lines.map((l) => lineTitle(l, 'ru')).join('; ')].filter(Boolean).join(', '),
    url: path,
    tag: `order-${order.number}`,
  });

  for (const r of await Promise.allSettled([telegram, push])) {
    if (r.status === 'rejected') logError('notification failed', r.reason);
  }
}
