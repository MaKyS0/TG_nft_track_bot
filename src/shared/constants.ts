/** Plain constants shared by the browser apps and the server (no zod here, it would land in the bundles). */

/** new → cooking → delivering (or ready for pickup) → done; cancelled at any point. */
export const ORDER_STATUSES = ['new', 'cooking', 'delivering', 'ready', 'done', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const FULFILMENTS = ['delivery', 'pickup'] as const;
export type Fulfilment = (typeof FULFILMENTS)[number];

export const PAYMENTS = ['cash', 'card', 'kaspi'] as const;
export type Payment = (typeof PAYMENTS)[number];

/** Small marks on a dish card. */
export const BADGES = ['hit', 'new', 'spicy', 'vegan'] as const;
export type Badge = (typeof BADGES)[number];
