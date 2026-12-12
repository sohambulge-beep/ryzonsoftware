import type { CartItem, Recipe, Tap } from '@/types';
import type { LinePrice } from '@/lib/happyHour';

/**
 * Cocktail recipes with ingredient-wise stock cut.
 *
 * How it works (simple):
 *  - A recipe is a list of ingredients. Each ingredient is an item from Stock (db.taps) and a quantity in ml.
 *  - On the bill a cocktail is a normal line, but its id starts with "rcp:" so it never matches a real keg.
 *    The line remembers "how many litres of each ingredient ONE drink uses" (recipeIngredients).
 *  - When the bill is saved, every ingredient is cut from stock. Cancel bill / sales return puts it back.
 *
 * Nothing here touches beer lines: a bill without cocktails behaves exactly as before.
 */

export const RECIPE_PREFIX = 'rcp:';

export const isRecipeLineId = (id: string | undefined | null): boolean =>
  typeof id === 'string' && id.startsWith(RECIPE_PREFIX);

export const recipeLineId = (recipeId: string): string => `${RECIPE_PREFIX}${recipeId}`;

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

/** Anything that can carry cocktail usage: a cart line or a bill line. */
export interface UsageLine {
  qty: number;
  recipeId?: string;
  recipeIngredients?: { tapId: string; liters: number }[];
}

type SoldLine = UsageLine & { beerName?: string };

/** Litres of each ingredient used by the given lines (ingredient id -> litres). */
export function recipeUsage(lines: UsageLine[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const line of lines) {
    if (!line || !line.recipeId || !Array.isArray(line.recipeIngredients)) continue;
    const qty = Number(line.qty) || 0;
    if (qty <= 0) continue;
    for (const ing of line.recipeIngredients) {
      const l = (Number(ing.liters) || 0) * qty;
      if (l > 0) out[ing.tapId] = r3((out[ing.tapId] || 0) + l);
    }
  }
  return out;
}

/**
 * Cuts (or puts back) the ingredients of the given lines. Returns the SAME array when nothing changes,
 * so beer-only bills do no extra work.
 */
export function applyRecipeStock(taps: Tap[], lines: UsageLine[], direction: 'cut' | 'restore'): Tap[] {
  const usage = recipeUsage(lines);
  const ids = Object.keys(usage);
  if (ids.length === 0) return taps;
  return taps.map(t => {
    const l = usage[t.id];
    if (!l) return t;
    return direction === 'cut'
      ? { ...t, currentLiters: Math.max(0, r3(t.currentLiters - l)) }
      : { ...t, currentLiters: r3(t.currentLiters + l) };
  });
}

/** What ONE drink uses, written the way a bill line stores it. */
export function ingredientsPerDrink(recipe: Recipe): { tapId: string; liters: number }[] {
  return recipe.ingredients
    .filter(i => i.tapId && i.ml > 0)
    .map(i => ({ tapId: i.tapId, liters: r3(i.ml / 1000) }));
}

/** Cost of ONE drink from the current cost per litre of every ingredient. */
export function recipeCost(recipe: Recipe, taps: Tap[]): number {
  return r2(
    recipe.ingredients.reduce((sum, i) => {
      const tap = taps.find(t => t.id === i.tapId);
      return sum + (tap ? (i.ml / 1000) * tap.costPerLiter : 0);
    }, 0),
  );
}

/** How many drinks can still be made from the stock in hand (the weakest ingredient decides). */
export function maxServings(recipe: Recipe, taps: Tap[]): number {
  let best = Infinity;
  for (const i of recipe.ingredients) {
    if (!(i.ml > 0)) continue;
    const tap = taps.find(t => t.id === i.tapId);
    if (!tap) return 0;
    best = Math.min(best, Math.floor((tap.currentLiters * 1000 + 1e-6) / i.ml));
  }
  return best === Infinity ? 0 : Math.max(0, best);
}

/** Margin in percent of the selling price (0 when the price is 0). */
export function marginPct(price: number, cost: number): number {
  return price > 0 ? Math.round(((price - cost) / price) * 1000) / 10 : 0;
}

/** A recipe is only sellable when it has a price and at least one real ingredient. */
export function recipeIsValid(recipe: Recipe): boolean {
  return (
    recipe.name.trim().length > 0 &&
    recipe.price > 0 &&
    recipe.ingredients.length > 0 &&
    recipe.ingredients.every(i => i.tapId && i.ml > 0)
  );
}

/**
 * Builds the bill line for `qty` drinks of a recipe.
 * `price` is optional: when a Happy Hour offer is live the caller passes the offer price here.
 */
export function buildRecipeLine(recipe: Recipe, taps: Tap[], qty: number, price?: LinePrice): CartItem {
  const perDrinkCost = recipeCost(recipe, taps);
  const unitPrice = price ? price.unitPrice : recipe.price;
  const line: CartItem = {
    beerId: recipeLineId(recipe.id),
    beerName: recipe.name,
    qty,
    unitPrice,
    // No keg is linked to this line, so the old "litres per pint" logic leaves it alone.
    litersTotal: 0,
    costTotal: r2(perDrinkCost * qty),
    total: r2(unitPrice * qty),
    recipeId: recipe.id,
    recipeIngredients: ingredientsPerDrink(recipe),
  };
  if (price && price.originalUnitPrice !== undefined) {
    line.originalUnitPrice = price.originalUnitPrice;
    line.happyHourName = price.happyHourName;
  }
  return line;
}

/**
 * Checks the WHOLE ticket against stock: beer litres and cocktail ingredients together, so two cocktails
 * that share vodka cannot both be added when the vodka is only enough for one.
 * Returns a short message about the first ingredient that is short, or null when everything is fine.
 */
export function ticketShortage(lines: CartItem[], taps: Tap[]): string | null {
  const need: Record<string, number> = {};
  for (const l of lines) {
    if (!isRecipeLineId(l.beerId) && l.litersTotal > 0) need[l.beerId] = (need[l.beerId] || 0) + l.litersTotal;
  }
  const rec = recipeUsage(lines);
  for (const [id, l] of Object.entries(rec)) need[id] = (need[id] || 0) + l;
  for (const id of Object.keys(rec)) {
    const tap = taps.find(t => t.id === id);
    if (!tap) return 'One ingredient of this cocktail was removed from Stock. Please edit the recipe.';
    if (need[id] > tap.currentLiters + 1e-6) {
      return `Not enough ${tap.name} in stock for this cocktail. Left: ${(tap.currentLiters * 1000).toFixed(0)} ml, needed: ${(need[id] * 1000).toFixed(0)} ml.`;
    }
  }
  return null;
}

/** Cocktails sold and ingredients used between two dates (for the usage report). */
export function usageReport(
  invoices: { timestamp: string; items: SoldLine[] }[],
  fromMs: number,
): { sold: Record<string, { name: string; qty: number }>; used: Record<string, number> } {
  const sold: Record<string, { name: string; qty: number }> = {};
  const lines: UsageLine[] = [];
  for (const inv of invoices) {
    const t = Date.parse(inv.timestamp);
    if (Number.isNaN(t) || t < fromMs) continue;
    for (const it of inv.items) {
      if (!it || !it.recipeId) continue;
      lines.push(it);
      const cur = sold[it.recipeId] || { name: String(it.beerName ?? ''), qty: 0 };
      cur.qty += Number(it.qty) || 0;
      sold[it.recipeId] = cur;
    }
  }
  return { sold, used: recipeUsage(lines) };
}
