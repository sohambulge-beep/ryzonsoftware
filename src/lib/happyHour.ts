import type { HappyHourRule } from '@/types';
import { isRecipeLineId } from '@/lib/cocktails';
import { isMenuLineId, menuIdOf } from '@/lib/menuItems';
import { isLiquorLineId } from '@/lib/exciseLink';

/**
 * Happy Hour / time-based pricing.
 *
 * A rule says: on these days, between these times, give this discount on these items.
 * The billing screen asks this file "what is the rate for this item RIGHT NOW?".
 * When no rule is live, every function here returns the normal price, so billing works exactly as before.
 */

export const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** The price part of a bill line: what is charged, plus (only during happy hour) what it normally costs. */
export interface LinePrice {
  unitPrice: number;
  originalUnitPrice?: number;
  happyHourName?: string;
}

/** "18:30" -> 1110 minutes after midnight. Returns null for anything that is not a valid time. */
export function toMinutes(hm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hm ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** "18:30" -> "6:30 PM" (for showing on screen). */
export function fmt12(hm: string): string {
  const t = toMinutes(hm);
  if (t === null) return hm;
  const h = Math.floor(t / 60);
  const m = t % 60;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/**
 * Is this rule running at `now` (the device clock)?
 * A rule that ends after midnight (e.g. 22:00 to 02:00) belongs to the day it STARTED on.
 */
export function isRuleLive(rule: HappyHourRule, now: Date = new Date()): boolean {
  if (!rule.active) return false;
  const start = toMinutes(rule.start);
  const end = toMinutes(rule.end);
  if (start === null || end === null || start === end) return false;
  const day = now.getDay();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const days = rule.days ?? [];
  if (start < end) {
    return days.includes(day) && minutes >= start && minutes < end;
  }
  // overnight window
  const yesterday = (day + 6) % 7;
  return (days.includes(day) && minutes >= start) || (days.includes(yesterday) && minutes < end);
}

export function liveRules(rules: HappyHourRule[] | undefined, now: Date = new Date()): HappyHourRule[] {
  return (rules ?? []).filter(r => isRuleLive(r, now));
}

const stripRecipePrefix = (id: string) => (isRecipeLineId(id) ? id.slice(4) : isMenuLineId(id) ? menuIdOf(id) : id);

/** Does this rule cover this item? (`itemId` is a keg id, or a bill-line id of a cocktail.) */
export function ruleAppliesTo(rule: HappyHourRule, itemId: string): boolean {
  const cocktail = isRecipeLineId(itemId);
  const menu = isMenuLineId(itemId);
  const liquor = isLiquorLineId(itemId);
  switch (rule.appliesTo) {
    case 'all':
      // Liquor (pegs and bottles) is sold at the fixed price. Only a rule that names liquor can change it,
      // because selling liquor below its price may not be allowed in your state.
      return !liquor;
    case 'beers':
      return !cocktail && !menu && !liquor;
    case 'liquor':
      return liquor;
    case 'cocktails':
      return cocktail;
    case 'menu':
      return menu;
    case 'items':
      return (rule.itemIds ?? []).includes(stripRecipePrefix(itemId));
    default:
      return false;
  }
}

/** Price after the rule. Never below 0 and never above the normal price. */
export function offerPrice(rule: HappyHourRule, base: number): number {
  let p = base;
  if (rule.discountType === 'percent') p = base * (1 - rule.value / 100);
  else if (rule.discountType === 'flat') p = base - rule.value;
  else if (rule.discountType === 'fixed') p = rule.value;
  return Math.min(base, Math.max(0, r2(p)));
}

/** The cheapest live offer for an item, or null when there is none (or it would not make it cheaper). */
export function bestOffer(
  rules: HappyHourRule[] | undefined,
  itemId: string,
  base: number,
  now: Date = new Date(),
): { price: number; rule: HappyHourRule } | null {
  let best: { price: number; rule: HappyHourRule } | null = null;
  for (const rule of liveRules(rules, now)) {
    if (!ruleAppliesTo(rule, itemId)) continue;
    const price = offerPrice(rule, base);
    if (price < base && (!best || price < best.price)) best = { price, rule };
  }
  return best;
}

/**
 * The rate a bill line should have right now.
 *  - A happy hour offer is live  -> the offer price (remembering the normal price and the offer name).
 *  - It was a happy hour price earlier but the offer is over -> back to the normal price.
 *  - Otherwise -> the line keeps whatever price it had (exactly the old behaviour).
 */
export function resolveLinePrice(
  rules: HappyHourRule[] | undefined,
  line: { beerId: string; unitPrice: number; originalUnitPrice?: number },
  base: number,
  now: Date = new Date(),
): LinePrice {
  const offer = bestOffer(rules, line.beerId, base, now);
  if (offer) return { unitPrice: offer.price, originalUnitPrice: base, happyHourName: offer.rule.name };
  if (line.originalUnitPrice !== undefined) return { unitPrice: base };
  return { unitPrice: line.unitPrice };
}

/** Puts a LinePrice on a line and removes the happy hour fields when they do not apply. */
export function withLinePrice<T extends { unitPrice: number; originalUnitPrice?: number; happyHourName?: string }>(
  line: T,
  p: LinePrice,
): T {
  const next: T = { ...line, unitPrice: p.unitPrice };
  if (p.originalUnitPrice !== undefined) {
    next.originalUnitPrice = p.originalUnitPrice;
    next.happyHourName = p.happyHourName;
  } else {
    delete next.originalUnitPrice;
    delete next.happyHourName;
  }
  return next;
}

/** One line of text describing a rule, e.g. "Mon, Tue • 5:00 PM - 8:00 PM • 20% off all beers". */
export function ruleSummary(rule: HappyHourRule): string {
  const days =
    (rule.days ?? []).length === 7 ? 'Every day' : (rule.days ?? []).slice().sort().map(d => DAY_LABELS[d]).join(', ');
  const what =
    rule.discountType === 'percent'
      ? `${rule.value}% off`
      : rule.discountType === 'flat'
        ? `₹${rule.value} off`
        : `fixed price ₹${rule.value}`;
  const scope =
    rule.appliesTo === 'all'
      ? 'everything except liquor'
      : rule.appliesTo === 'beers'
        ? 'all beers'
        : rule.appliesTo === 'cocktails'
          ? 'all cocktails'
          : rule.appliesTo === 'menu'
            ? 'all food and menu items'
            : rule.appliesTo === 'liquor'
              ? 'all liquor (pegs and bottles)'
              : `${(rule.itemIds ?? []).length} selected item(s)`;
  return `${days} • ${fmt12(rule.start)} - ${fmt12(rule.end)} • ${what} on ${scope}`;
}

/** Returns a message when the rule cannot be saved, or null when it is fine. */
export function validateRule(rule: Omit<HappyHourRule, 'id' | 'createdAt'>): string | null {
  if (!rule.name.trim()) return 'Give this Happy Hour a name.';
  if (!(rule.days ?? []).length) return 'Choose at least one day.';
  const start = toMinutes(rule.start);
  const end = toMinutes(rule.end);
  if (start === null || end === null) return 'Please set a valid start time and end time.';
  if (start === end) return 'Start time and end time cannot be the same.';
  if (!(rule.value > 0)) return 'Enter the discount value (it must be more than 0).';
  if (rule.discountType === 'percent' && rule.value >= 100) return 'Percent discount must be less than 100.';
  if (rule.appliesTo === 'items' && !(rule.itemIds ?? []).length) return 'Choose at least one item for this offer.';
  return null;
}

/** Happy hour sales and discount given, grouped by rule name, from `fromMs` onwards. */
export function happyHourReport(
  invoices: { timestamp: string; items: { qty: number; unitPrice: number; total: number; originalUnitPrice?: number; happyHourName?: string }[] }[],
  fromMs: number,
): { rows: { name: string; qty: number; sales: number; discount: number }[]; totalDiscount: number; totalSales: number } {
  const map = new Map<string, { name: string; qty: number; sales: number; discount: number }>();
  for (const inv of invoices) {
    const t = Date.parse(inv.timestamp);
    if (Number.isNaN(t) || t < fromMs) continue;
    for (const it of inv.items) {
      if (it.originalUnitPrice === undefined || !it.happyHourName) continue;
      const row = map.get(it.happyHourName) ?? { name: it.happyHourName, qty: 0, sales: 0, discount: 0 };
      row.qty += Number(it.qty) || 0;
      row.sales = r2(row.sales + (Number(it.total) || 0));
      row.discount = r2(row.discount + (it.originalUnitPrice - it.unitPrice) * (Number(it.qty) || 0));
      map.set(it.happyHourName, row);
    }
  }
  const rows = Array.from(map.values()).sort((a, b) => b.sales - a.sales);
  return {
    rows,
    totalDiscount: r2(rows.reduce((s, r) => s + r.discount, 0)),
    totalSales: r2(rows.reduce((s, r) => s + r.sales, 0)),
  };
}
