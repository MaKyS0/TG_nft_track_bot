import { z } from 'zod';
import { FULFILMENTS, PAYMENTS } from './constants';
import { normalizePhone } from './format';

/** Kazakhstan has been on UTC+5 since March 2024. */
export const KZ_OFFSET_MS = 5 * 3600_000;

export { FULFILMENTS, type Fulfilment, ORDER_STATUSES, type OrderStatus, PAYMENTS, type Payment } from './constants';

const ref = z.string().min(1).max(40);

const phone = z.string().max(40).transform((s, ctx) => {
  const digits = normalizePhone(s);
  if (!digits) {
    ctx.addIssue({ code: 'custom', message: 'phone' });
    return z.NEVER;
  }
  return digits;
});

/** What the customer app sends. Prices are not part of it: the server prices the order itself. */
export const orderInputSchema = z
  .object({
    clientKey: z.uuid(),
    lang: z.enum(['ru', 'kk']).default('ru'),
    items: z
      .array(
        z.object({
          dishId: ref,
          variantId: ref.nullish(),
          addons: z.array(ref).max(20).default([]),
          qty: z.number(),
        }),
      )
      .min(1)
      .max(50),
    fulfilment: z.enum(FULFILMENTS),
    zoneId: ref.nullish(),
    services: z.array(ref).max(20).default([]),
    /** As soon as possible, or a time from the offered ones ("2026-12-02T19:30", Kazakhstan time). */
    when: z.union([z.literal('asap'), z.object({ at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/) })]),
    payment: z.enum(PAYMENTS),
    /** Cash: the note the customer will pay with, so the courier brings change. */
    changeFrom: z.number().int().min(0).max(1_000_000).nullish(),
    customer: z.object({
      name: z.string().trim().min(1).max(80),
      phone,
      /** Street, house, flat, entrance, floor; required for delivery. */
      address: z.string().trim().max(300).default(''),
      comment: z.string().trim().max(1000).default(''),
    }),
    consent: z.literal(true),
    /** Honeypot: hidden from people, bots fill it in. */
    website: z.string().max(0).default(''),
  })
  .superRefine((o, ctx) => {
    if (o.fulfilment === 'delivery' && o.customer.address.length < 3) {
      ctx.addIssue({ code: 'custom', path: ['customer', 'address'], message: 'address' });
    }
  });

export type OrderInput = z.input<typeof orderInputSchema>;
export type ParsedOrder = z.output<typeof orderInputSchema>;

/** Today's date in Kazakhstan as YYYY-MM-DD, shifted by `days`. */
export function kzToday(now: Date, days = 0): string {
  return new Date(now.getTime() + KZ_OFFSET_MS + days * 86400_000).toISOString().slice(0, 10);
}

export function issuesToFields(issues: { path: PropertyKey[] }[]): string[] {
  return [...new Set(issues.map((i) => i.path.map(String).join('.')))];
}
