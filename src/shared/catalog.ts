import { z } from 'zod';
import { BADGES } from './constants';

export { BADGES, type Badge } from './constants';

/**
 * The menu (kept under the name "catalog" in storage and the API) and the company profile.
 * Every price is whole tenge; the server prices every order from this, never from the browser.
 */

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, 'id: латиница, цифры, - и _');
const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max);
const money = z.number().int().min(0).max(10_000_000);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'время: ЧЧ:ММ');

/** A text in Russian with an optional Kazakh version (falls back to Russian). */
export const l10nSchema = z.object({ ru: text(120), kk: optText(120).optional() });
const l10nLong = z.object({ ru: optText(600), kk: optText(600).optional() });

/** Only our own pictures: an uploaded photo (/api/img/<id>) or a demo photo shipped with the app. */
export const PHOTO_RE = /^(\/api\/img\/\d{1,9}|\/demo\/[a-z0-9-]{1,40}\.(webp|jpg))$/;
const photo = z.string().regex(PHOTO_RE, 'фото: только загруженное в кабинете').nullable().default(null);

const category = z.object({ id, name: l10nSchema });
const choice = z.object({ id, name: l10nSchema, price: money });

const dish = z.object({
  id,
  categoryId: id,
  name: l10nSchema,
  description: l10nLong.optional(),
  photo,
  /** The price; with variants each variant has its own full price and this one is the "from" price. */
  price: money,
  /** "450 г", "30 см", "0,5 л" */
  weight: optText(40).default(''),
  /** Sizes or kinds, one of which must be picked (none, or 2 and more). */
  variants: z.array(choice).max(10).default([]),
  /** Add-ons, any number of them, each once per piece. */
  addons: z.array(choice).max(20).default([]),
  badges: z.array(z.enum(BADGES)).max(4).default([]),
  /** Out of stock today: shown greyed out, cannot be ordered. */
  available: z.boolean().default(true),
  /** Not on the menu at all (seasonal, discontinued). */
  hidden: z.boolean().default(false),
});

const zone = z.object({
  id,
  name: l10nSchema,
  price: money,
  /** The order (food only) has to reach this amount for delivery to this zone. */
  minOrder: money.default(0),
  /** Free delivery from this food amount; 0 means never free. */
  freeFrom: money.default(0),
  active: z.boolean().default(true),
});

/** Paid extras offered at checkout: packaging, cutlery, a thermal bag. */
const service = z.object({ id, name: l10nSchema, description: l10nLong.optional(), price: money, active: z.boolean().default(true) });

const phoneDigits = z.string().regex(/^7\d{10}$/, 'телефон: 11 цифр, начиная с 7');
const optionalPhone = z.union([phoneDigits, z.literal('')]);

export const catalogSchema = z
  .object({
    currency: z.string().trim().min(1).max(4).default('₸'),
    categories: z.array(category).min(1).max(30),
    dishes: z.array(dish).min(1).max(300),
    zones: z.array(zone).max(30).default([]),
    services: z.array(service).max(20).default([]),
    delivery: z
      .object({
        enabled: z.boolean().default(true),
        pickup: z.boolean().default(true),
        pickupAddress: optText(200).default(''),
        /** Minutes from order to the door / to ready for pickup: the earliest time offered. */
        deliveryMinutes: z.number().int().min(10).max(300).default(60),
        pickupMinutes: z.number().int().min(5).max(300).default(30),
      })
      .default({ enabled: true, pickup: true, pickupAddress: '', deliveryMinutes: 60, pickupMinutes: 30 }),
    hours: z
      .object({
        open: time.default('10:00'),
        /** Earlier than open means past midnight (18:00–03:00); the same as open means around the clock. */
        close: time.default('22:00'),
        /** Monday first. */
        days: z.array(z.boolean()).length(7).default([true, true, true, true, true, true, true]),
      })
      .default({ open: '10:00', close: '22:00', days: [true, true, true, true, true, true, true] }),
    payments: z
      .object({
        cash: z.boolean().default(true),
        card: z.boolean().default(true),
        kaspi: z.boolean().default(false),
        /** Shown to the customer for a Kaspi transfer. */
        kaspiPhone: optionalPhone.default(''),
        kaspiName: optText(60).default(''),
      })
      .default({ cash: true, card: true, kaspi: false, kaspiPhone: '', kaspiName: '' }),
  })
  .superRefine((c, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
    const unique = (list: { id: string }[], key: string) => {
      const seen = new Set<string>();
      list.forEach((x, i) => {
        if (seen.has(x.id)) issue([key, i, 'id'], 'повторяется id');
        seen.add(x.id);
      });
    };
    unique(c.categories, 'categories');
    unique(c.dishes, 'dishes');
    unique(c.zones, 'zones');
    unique(c.services, 'services');

    const categories = new Set(c.categories.map((x) => x.id));
    c.dishes.forEach((d, i) => {
      if (!categories.has(d.categoryId)) issue(['dishes', i, 'categoryId'], 'нет такого раздела');
      if (d.variants.length === 1) issue(['dishes', i, 'variants'], 'вариантов нужно хотя бы два, или ни одного');
      unique(d.variants, `dishes.${i}.variants`);
      unique(d.addons, `dishes.${i}.addons`);
    });
    if (c.delivery.enabled && !c.zones.some((z) => z.active)) issue(['zones'], 'для доставки нужна хотя бы одна зона');
    if (!c.delivery.enabled && !c.delivery.pickup) issue(['delivery'], 'включите доставку или самовывоз');
    if (!c.payments.cash && !c.payments.card && !c.payments.kaspi) issue(['payments'], 'нужен хотя бы один способ оплаты');
    if (c.payments.kaspi && !c.payments.kaspiPhone) issue(['payments', 'kaspiPhone'], 'нужен номер для перевода на Kaspi');
  });

export type Catalog = z.output<typeof catalogSchema>;
export type L10n = z.output<typeof l10nSchema>;
export type Category = Catalog['categories'][number];
export type Dish = Catalog['dishes'][number];
export type Choice = Dish['variants'][number];
export type Zone = Catalog['zones'][number];
export type Service = Catalog['services'][number];
export type Hours = Catalog['hours'];

/** The company profile shown to customers. The logo itself lives in app.assets. */
export const companySchema = z.object({
  name: text(60),
  tagline: l10nLong.default({ ru: '' }),
  phone: optionalPhone.default(''),
  whatsapp: optionalPhone.default(''),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#C2183F'),
  /** Bumped on every logo upload; null when there is no logo. */
  logoVersion: z.number().int().min(1).nullable().default(null),
  instagram: z.string().trim().max(60).default(''),
});
export type Company = z.output<typeof companySchema>;
