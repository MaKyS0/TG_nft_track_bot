import { describe, expect, it } from 'vitest';
import { demoCatalog } from '../src/shared/demo';
import { addLine, type CartLine, countOf, needsChoice, sanitizeCart, setQty } from '../src/web/client/cart';

const pizza = (key: string, addons: string[] = [], qty = 1): CartLine => ({ key, dishId: 'margarita', variantId: 's30', addons, qty });

describe('basket', () => {
  it('adds the same dish with the same size and add-ons to one line', () => {
    let lines = addLine([], pizza('a', ['cheese', 'mushrooms']));
    lines = addLine(lines, pizza('b', ['mushrooms', 'cheese'], 2));
    expect(lines).toEqual([pizza('a', ['cheese', 'mushrooms'], 3)]);
    lines = addLine(lines, pizza('c'));
    expect(lines).toHaveLength(2);
    expect(countOf(lines, 'margarita')).toBe(4);
  });

  it('changes the count, removes at zero and stops at 50', () => {
    const lines = [pizza('a', [], 2)];
    expect(setQty(lines, 'a', 0)).toEqual([]);
    expect(setQty(lines, 'a', 99)[0].qty).toBe(50);
  });

  it('opens the dish sheet only when there is something to choose', () => {
    expect(needsChoice(demoCatalog.dishes.find((d) => d.id === 'margarita')!)).toBe(true);
    expect(needsChoice(demoCatalog.dishes.find((d) => d.id === 'cola')!)).toBe(false);
  });

  it('drops dishes the menu no longer serves and add-ons it no longer has', () => {
    const lines: CartLine[] = [
      pizza('a', ['cheese', 'truffle']),
      { key: 'b', dishId: 'chicken-burger', variantId: null, addons: [], qty: 1 }, // out of stock in the demo
      { key: 'c', dishId: 'sushi', variantId: null, addons: [], qty: 1 },
      { key: 'd', dishId: 'margarita', variantId: 's50', addons: [], qty: 1 },
      { key: 'e', dishId: 'cola', variantId: null, addons: [], qty: 2 },
    ];
    const r = sanitizeCart(demoCatalog, lines);
    expect(r.changed).toBe(true);
    expect(r.lines).toEqual([pizza('a', ['cheese']), { key: 'e', dishId: 'cola', variantId: null, addons: [], qty: 2 }]);
    expect(sanitizeCart(demoCatalog, r.lines).changed).toBe(false);
  });
});
