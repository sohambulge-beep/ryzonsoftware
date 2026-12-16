import type { CartItem, MenuItem } from '@/types';
import type { LinePrice } from '@/lib/happyHour';

/**
 * Menu items: food, snacks, soft drinks, cigarettes, a jug or a bucket, anything sold per piece.
 *
 * Keg items are sold in half-litre pints. A menu item is sold by the piece, has its own price and cost,
 * can optionally count its stock in pieces, and can carry its own GST rate.
 *
 * On a bill a menu item is a normal line whose id starts with "itm:", so it never matches a keg.
 */

export const MENU_PREFIX = 'itm:';

export const isMenuLineId = (id: string | undefined | null): boolean =>
  typeof id === 'string' && id.startsWith(MENU_PREFIX);

export const menuLineId = (itemId: string): string => `${MENU_PREFIX}${itemId}`;

export const menuIdOf = (lineId: string): string => (isMenuLineId(lineId) ? lineId.slice(MENU_PREFIX.length) : lineId);

export const MENU_CATEGORIES = ['Food', 'Snacks', 'Starters', 'Main course', 'Soft drink / mixer', 'Cigarette', 'Jug / bucket', 'Other'] as const;

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** The menu item behind a bill line, if the line is a menu line. */
export function menuItemFor(lineId: string, items: MenuItem[] | undefined): MenuItem | undefined {
  if (!isMenuLineId(lineId)) return undefined;
  const id = menuIdOf(lineId);
  return (items ?? []).find(i => i.id === id);
}

/** Bill line for `qty` pieces. `price` is optional: a live Happy Hour passes the offer price here. */
export function buildMenuLine(item: MenuItem, qty: number, price?: LinePrice): CartItem {
  const unitPrice = price ? price.unitPrice : item.price;
  const line: CartItem = {
    beerId: menuLineId(item.id),
    beerName: item.name,
    qty,
    unitPrice,
    // Not a keg item: no litres are used.
    litersTotal: 0,
    costTotal: r2((Number(item.cost) || 0) * qty),
    total: r2(unitPrice * qty),
  };
  if (price && price.originalUnitPrice !== undefined) {
    line.originalUnitPrice = price.originalUnitPrice;
    line.happyHourName = price.happyHourName;
  }
  return line;
}

/** Pieces used per menu item by the given lines (item id -> pieces). */
export function menuUsage(lines: { beerId: string; qty: number }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of lines) {
    if (!l || !isMenuLineId(l.beerId)) continue;
    const q = Number(l.qty) || 0;
    if (q <= 0) continue;
    const id = menuIdOf(l.beerId);
    out[id] = (out[id] || 0) + q;
  }
  return out;
}

/**
 * Cuts (or puts back) stock of the menu items in the given lines. Only items that count stock change.
 * Returns the SAME array when nothing changes, so bills without menu items do no extra work.
 */
export function applyMenuStock(
  items: MenuItem[] | undefined,
  lines: { beerId: string; qty: number }[],
  direction: 'cut' | 'restore',
): MenuItem[] | undefined {
  if (!items) return items;
  const usage = menuUsage(lines);
  const ids = Object.keys(usage);
  if (ids.length === 0) return items;
  let changed = false;
  const next = items.map(it => {
    const q = usage[it.id];
    if (!q || !it.trackStock) return it;
    changed = true;
    const stock = direction === 'cut' ? Math.max(0, (Number(it.stock) || 0) - q) : (Number(it.stock) || 0) + q;
    return { ...it, stock };
  });
  return changed ? next : items;
}

/** A message when the ticket asks for more pieces than are in stock, or null when it is fine. */
export function menuShortage(lines: { beerId: string; qty: number }[], items: MenuItem[] | undefined): string | null {
  const usage = menuUsage(lines);
  for (const [id, q] of Object.entries(usage)) {
    const it = (items ?? []).find(i => i.id === id);
    if (!it) return 'This item was removed from the menu. Please remove it from the ticket.';
    if (it.trackStock && q > (Number(it.stock) || 0) + 1e-9) {
      return `Only ${it.stock} ${it.unit || 'piece(s)'} of ${it.name} left.`;
    }
  }
  return null;
}

export const isLowStock = (it: MenuItem): boolean => it.trackStock && it.stock <= (Number(it.lowStockAt) || 0);

/** Message when the item cannot be saved, or null when it is fine. */
export function validateMenuItem(i: {
  name: string;
  price: number;
  cost: number;
  trackStock: boolean;
  stock: number;
  gstRate?: number;
}): string | null {
  if (!i.name.trim()) return 'Give the item a name.';
  if (!(i.price > 0)) return 'Enter the selling price (more than 0).';
  if (!(i.cost >= 0)) return 'Cost cannot be negative.';
  if (i.trackStock && !(i.stock >= 0)) return 'Stock cannot be negative.';
  if (i.gstRate !== undefined && !(i.gstRate >= 0 && i.gstRate <= 28)) return 'GST rate must be between 0 and 28.';
  return null;
}

export const marginOf = (it: Pick<MenuItem, 'price' | 'cost'>): number =>
  it.price > 0 ? Math.round(((it.price - (Number(it.cost) || 0)) / it.price) * 1000) / 10 : 0;
