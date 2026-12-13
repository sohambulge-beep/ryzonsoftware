import type { AppData, CartItem, CompSettings, Customer, Invoice } from '@/types';

/**
 * Complimentary (free) drinks.
 *
 * A free-drink bill is a normal bill whose items all cost 0, with the reason, the person who gave it and the
 * normal selling value written on it. Stock is cut like any other sale, so the numbers stay true.
 * It is NOT a sale, so it carries no GST and adds nothing to cash, card or tab totals.
 */

export const COMP_PAYMENT_METHOD = 'Complimentary';

export const COMP_REASONS = [
  'VIP / owner’s guest',
  'Staff drink',
  'Artist / promoter',
  'Complaint / remake',
] as const;

export const DEFAULT_COMP_SETTINGS: CompSettings = {
  staffAllowed: true,
  staffMaxPerBill: 500,
  staffDailyCap: 0, // 0 = no daily limit
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function getCompSettings(db: Pick<AppData, 'compSettings'>): CompSettings {
  const s = db.compSettings;
  return {
    staffAllowed: s?.staffAllowed ?? DEFAULT_COMP_SETTINGS.staffAllowed,
    staffMaxPerBill: Math.max(0, Number(s?.staffMaxPerBill ?? DEFAULT_COMP_SETTINGS.staffMaxPerBill) || 0),
    staffDailyCap: Math.max(0, Number(s?.staffDailyCap ?? DEFAULT_COMP_SETTINGS.staffDailyCap) || 0),
  };
}

/** What the items would have sold for (selling price x quantity). */
export const cartValue = (cart: CartItem[]): number => r2(cart.reduce((s, i) => s + (Number(i.total) || 0), 0));

/** What the items cost the bar. */
export const cartCost = (cart: CartItem[]): number => r2(cart.reduce((s, i) => s + (Number(i.costTotal) || 0), 0));

const sameDay = (iso: string, now: Date): boolean => {
  const d = new Date(iso);
  return (
    !Number.isNaN(d.getTime()) &&
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
};

/** Value of the free drinks that STAFF (not the owner) gave today. Used for the daily limit. */
export function staffCompValueToday(invoices: Invoice[], now: Date = new Date()): number {
  return r2(
    invoices.reduce(
      (s, inv) =>
        inv.complimentary && !inv.complimentary.byOwner && sameDay(inv.timestamp, now)
          ? s + (Number(inv.complimentary.value) || 0)
          : s,
      0,
    ),
  );
}

export type CompCheck = { ok: true } | { ok: false; error: string };

/** Can this bill be given free by this person? The owner has no limit; staff follow the owner's settings. */
export function checkComplimentary(a: {
  reason: string;
  value: number;
  isOwner: boolean;
  settings: CompSettings;
  staffGivenToday: number;
}): CompCheck {
  if (!(a.value > 0)) return { ok: false, error: 'Add items to the bill first.' };
  if (String(a.reason ?? '').trim().length < 3) {
    return { ok: false, error: 'Please choose a reason (or write one, at least 3 letters).' };
  }
  if (!a.isOwner) {
    if (!a.settings.staffAllowed) {
      return { ok: false, error: 'Free drinks need the owner. Ask the owner to give this bill.' };
    }
    if (a.settings.staffMaxPerBill > 0 && a.value > a.settings.staffMaxPerBill + 1e-9) {
      return {
        ok: false,
        error: `Staff can give free drinks up to ₹${a.settings.staffMaxPerBill} per bill. This bill is ₹${a.value.toFixed(2)}. Ask the owner.`,
      };
    }
    if (a.settings.staffDailyCap > 0 && a.staffGivenToday + a.value > a.settings.staffDailyCap + 1e-9) {
      return {
        ok: false,
        error: `Today's free-drink limit for staff (₹${a.settings.staffDailyCap}) is reached. Ask the owner.`,
      };
    }
  }
  return { ok: true };
}

/** Makes the bill: every line costs 0, stock numbers (litres, cost) stay as they were. */
export function buildComplimentaryInvoice(a: {
  id: string;
  invoiceNo: string;
  cart: CartItem[];
  customer?: Customer;
  reason: string;
  guest?: string;
  by: string;
  byOwner: boolean;
  now?: Date;
}): Invoice {
  const guest = (a.guest ?? '').trim().slice(0, 80);
  const items = a.cart.map(i => {
    const line: CartItem = { ...i, unitPrice: 0, total: 0 };
    // A free line is not a Happy Hour sale, so the offer details are removed from it.
    delete line.originalUnitPrice;
    delete line.happyHourName;
    return line;
  });
  return {
    id: a.id,
    invoiceNo: a.invoiceNo,
    customerId: a.customer ? a.customer.id : '',
    customerName: a.customer ? a.customer.name : guest || 'Walk-in Guest',
    items,
    subtotal: 0,
    tax: 0,
    total: 0,
    paidAmount: 0,
    balanceDue: 0,
    paymentMethod: COMP_PAYMENT_METHOD,
    status: 'Paid',
    timestamp: (a.now ?? new Date()).toISOString(),
    complimentary: {
      reason: a.reason.trim().slice(0, 120),
      ...(guest ? { guest } : {}),
      by: a.by || 'Unknown',
      byOwner: a.byOwner,
      value: cartValue(a.cart),
      cost: cartCost(a.cart),
    },
  };
}

export interface CompReport {
  count: number;
  value: number;
  cost: number;
  /** Money from normal sales in the same period. */
  sales: number;
  /** Free value as a percent of (sales + free value). */
  pct: number;
  byReason: { name: string; count: number; value: number; cost: number }[];
  byPerson: { name: string; count: number; value: number; cost: number }[];
  /** Newest first. */
  bills: Invoice[];
}

/** Free drinks from `fromMs` onwards. */
export function compReport(invoices: Invoice[], fromMs: number): CompReport {
  const reasons = new Map<string, { name: string; count: number; value: number; cost: number }>();
  const people = new Map<string, { name: string; count: number; value: number; cost: number }>();
  const bills: Invoice[] = [];
  let value = 0;
  let cost = 0;
  let sales = 0;
  for (const inv of invoices) {
    const t = Date.parse(inv.timestamp);
    if (Number.isNaN(t) || t < fromMs) continue;
    const c = inv.complimentary;
    if (!c) {
      sales += Number(inv.total) || 0;
      continue;
    }
    bills.push(inv);
    value += Number(c.value) || 0;
    cost += Number(c.cost) || 0;
    const add = (m: typeof reasons, key: string) => {
      const row = m.get(key) ?? { name: key, count: 0, value: 0, cost: 0 };
      row.count += 1;
      row.value = r2(row.value + (Number(c.value) || 0));
      row.cost = r2(row.cost + (Number(c.cost) || 0));
      m.set(key, row);
    };
    add(reasons, c.reason || 'No reason');
    add(people, c.by || 'Unknown');
  }
  value = r2(value);
  cost = r2(cost);
  sales = r2(sales);
  const total = sales + value;
  return {
    count: bills.length,
    value,
    cost,
    sales,
    pct: total > 0 ? Math.round((value / total) * 1000) / 10 : 0,
    byReason: Array.from(reasons.values()).sort((a, b) => b.value - a.value),
    byPerson: Array.from(people.values()).sort((a, b) => b.value - a.value),
    bills: bills.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)),
  };
}
