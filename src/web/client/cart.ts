import type { Catalog, Dish } from '../../shared/catalog';

/** One basket line: a dish with its size and add-ons, and how many. */
export interface CartLine {
  key: string;
  dishId: string;
  variantId: string | null;
  addons: string[];
  qty: number;
}

/** Lines with the same dish, size and add-ons are the same thing: adding one more just bumps the count. */
export function sameChoice(a: Omit<CartLine, 'key' | 'qty'>, b: Omit<CartLine, 'key' | 'qty'>): boolean {
  return a.dishId === b.dishId && a.variantId === b.variantId && [...a.addons].sort().join() === [...b.addons].sort().join();
}

export function addLine(lines: CartLine[], line: CartLine): CartLine[] {
  const same = lines.find((l) => sameChoice(l, line));
  if (same) return lines.map((l) => (l === same ? { ...l, qty: Math.min(50, l.qty + line.qty) } : l));
  return [...lines, line];
}

export function setQty(lines: CartLine[], key: string, qty: number): CartLine[] {
  return qty <= 0 ? lines.filter((l) => l.key !== key) : lines.map((l) => (l.key === key ? { ...l, qty: Math.min(50, qty) } : l));
}

/** How many of a dish are in the basket, all sizes together. */
export function countOf(lines: CartLine[], dishId: string): number {
  return lines.filter((l) => l.dishId === dishId).reduce((n, l) => n + l.qty, 0);
}

/** Does this dish need the sheet (size or add-ons to choose), or can "+" add it straight away? */
export function needsChoice(d: Dish): boolean {
  return d.variants.length > 0 || d.addons.length > 0;
}

/** Drops lines the menu can no longer serve and add-ons it no longer has. */
export function sanitizeCart(menu: Catalog, lines: CartLine[]): { lines: CartLine[]; changed: boolean } {
  let changed = false;
  const out: CartLine[] = [];
  for (const l of lines) {
    const d = menu.dishes.find((x) => x.id === l.dishId && !x.hidden && x.available);
    const variantOk = d && (d.variants.length === 0 ? l.variantId === null : d.variants.some((v) => v.id === l.variantId));
    if (!d || !variantOk || !Number.isInteger(l.qty) || l.qty < 1) {
      changed = true;
      continue;
    }
    const addons = l.addons.filter((a) => d.addons.some((x) => x.id === a));
    if (addons.length !== l.addons.length) changed = true;
    out.push({ ...l, addons, qty: Math.min(50, l.qty) });
  }
  return { lines: out, changed };
}
