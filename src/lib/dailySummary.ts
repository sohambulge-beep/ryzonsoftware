import type { AppData } from '@/types';
import type { VoidEntry } from '@/lib/voidLog';

/**
 * Daily summary for the owner, written as a short WhatsApp message.
 * Everything is worked out from the data already in the app, nothing new is stored.
 */

export type SummaryRange = 'today' | 'yesterday' | 'last24';

export const SUMMARY_RANGES: { id: SummaryRange; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last24', label: 'Last 24 hours' },
];

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Start and end (in ms) of the chosen range. "Today" and "Yesterday" follow the phone's calendar day. */
export function rangeBounds(range: SummaryRange, now: Date = new Date()): { from: number; to: number; label: string } {
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (range === 'yesterday') {
    const from = startToday - 86400000;
    return { from, to: startToday, label: new Date(from).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) };
  }
  if (range === 'last24') {
    return { from: now.getTime() - 86400000, to: now.getTime() + 1, label: 'Last 24 hours' };
  }
  return { from: startToday, to: startToday + 86400000, label: now.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) };
}

export interface DailySummary {
  label: string;
  bills: number;
  sales: number;
  cash: number;
  card: number;
  tab: number;
  other: number;
  discount: number;
  discountBills: number;
  freeBills: number;
  freeValue: number;
  freeCost: number;
  voidCount: number;
  voidValue: number;
  cancelItems: number;
  cancelValue: number;
  expenses: number;
  cogs: number;
  profit: number;
  top: { name: string; qty: number }[];
  lowStock: string[];
  udhaar: number;
  udhaarCustomers: number;
}

const inRange = (iso: string, from: number, to: number) => {
  const t = Date.parse(iso);
  return !Number.isNaN(t) && t >= from && t < to;
};

/** The numbers for the chosen range. */
export function computeSummary(db: AppData, voids: VoidEntry[], range: SummaryRange, now: Date = new Date()): DailySummary {
  const { from, to, label } = rangeBounds(range, now);
  const invs = db.invoices.filter(i => inRange(i.timestamp, from, to));
  const sold = invs.filter(i => !i.complimentary);
  const free = invs.filter(i => i.complimentary);

  let cash = 0;
  let card = 0;
  let tab = 0;
  let other = 0;
  for (const i of sold) {
    const t = Number(i.total) || 0;
    if (i.paymentMethod === 'Cash') cash += t;
    else if (i.paymentMethod === 'Card') card += t;
    else if (i.paymentMethod === 'Tab') tab += t;
    else other += t;
  }
  const sales = sold.reduce((s, i) => s + (Number(i.total) || 0), 0);
  const discountBills = sold.filter(i => (i.discount ?? 0) > 0);

  const itemQty = new Map<string, number>();
  for (const i of sold) for (const it of i.items) itemQty.set(it.beerName, (itemQty.get(it.beerName) ?? 0) + (Number(it.qty) || 0));
  const top = Array.from(itemQty, ([name, qty]) => ({ name, qty }))
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 3);

  // The cost of everything that left the bar in this range, free drinks included (they are a real cost).
  const cogs = invs.reduce((s, i) => s + i.items.reduce((x, it) => x + (Number(it.costTotal) || 0), 0), 0);
  const expenses = db.expenses
    .filter(e => inRange(e.date && e.date.length === 10 ? `${e.date}T12:00:00` : e.date, from, to))
    .reduce((s, e) => s + (Number(e.amount) || 0), 0);

  const v = voids.filter(x => inRange(x.at, from, to));
  const cancels = (db.itemCancels ?? []).filter(c => inRange(c.at, from, to));

  const pending = db.customers.filter(c => c.currentBalance > 0);

  return {
    label,
    bills: sold.length,
    sales: r2(sales),
    cash: r2(cash),
    card: r2(card),
    tab: r2(tab),
    other: r2(other),
    discount: r2(sold.reduce((s, i) => s + (Number(i.discount) || 0), 0)),
    discountBills: discountBills.length,
    freeBills: free.length,
    freeValue: r2(free.reduce((s, i) => s + (Number(i.complimentary?.value) || 0), 0)),
    freeCost: r2(free.reduce((s, i) => s + (Number(i.complimentary?.cost) || 0), 0)),
    voidCount: v.length,
    voidValue: r2(v.reduce((s, x) => s + (Number(x.total) || 0), 0)),
    cancelItems: cancels.reduce((s, c) => s + (Number(c.qty) || 0), 0),
    cancelValue: r2(cancels.reduce((s, c) => s + (Number(c.value) || 0), 0)),
    expenses: r2(expenses),
    cogs: r2(cogs),
    profit: r2(sales - cogs - expenses),
    top,
    lowStock: [
      ...db.taps.filter(t => t.currentLiters < 10).sort((a, b) => a.currentLiters - b.currentLiters).map(t => `${t.name} (${t.currentLiters.toFixed(1)} L)`),
      // Menu items (food etc.) that count stock and are running low
      ...(db.menuItems ?? []).filter(m => m.trackStock && m.stock <= (Number(m.lowStockAt) || 0)).map(m => `${m.name} (${m.stock} left)`),
    ].slice(0, 6),
    udhaar: r2(pending.reduce((s, c) => s + c.currentBalance, 0)),
    udhaarCustomers: pending.length,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const money = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** The WhatsApp message. Lines that would be zero or empty are left out, so the message stays short. */
export function summaryMessage(barName: string, s: DailySummary): string {
  const L: string[] = [];
  L.push(`*${barName || 'Bar'} - Daily Summary*`);
  L.push(s.label);
  L.push('');
  L.push(`Sales: *${money(s.sales)}* (${plural(s.bills, 'bill', 'bills')})`);
  const split = [`Cash ${money(s.cash)}`, `Card ${money(s.card)}`, `Tab ${money(s.tab)}`];
  if (s.other > 0) split.push(`Other ${money(s.other)}`);
  L.push(split.join(' | '));
  L.push(`Expenses: ${money(s.expenses)}`);
  L.push(`Profit (after cost + expenses): *${money(s.profit)}*`);
  const watch: string[] = [];
  if (s.discount > 0) watch.push(`Discounts: ${money(s.discount)} (${plural(s.discountBills, 'bill', 'bills')})`);
  if (s.freeBills > 0) watch.push(`Free drinks: ${plural(s.freeBills, 'bill', 'bills')}, worth ${money(s.freeValue)}, cost ${money(s.freeCost)}`);
  if (s.voidCount > 0) watch.push(`Cancelled bills: ${s.voidCount} (${money(s.voidValue)})`);
  if (s.cancelItems > 0) watch.push(`Items removed after KOT: ${s.cancelItems} (${money(s.cancelValue)})`);
  if (watch.length) {
    L.push('');
    L.push('*Check these:*');
    L.push(...watch);
  } else {
    L.push('');
    L.push('No discounts, free drinks or cancellations.');
  }
  if (s.top.length) {
    L.push('');
    L.push(`Top sellers: ${s.top.map(t => `${t.name} (${t.qty})`).join(', ')}`);
  }
  if (s.lowStock.length) {
    L.push('');
    L.push(`Low stock: ${s.lowStock.join(', ')}`);
  }
  if (s.udhaar > 0) {
    L.push('');
    L.push(`Udhaar pending: ${money(s.udhaar)} (${plural(s.udhaarCustomers, 'customer', 'customers')})`);
  }
  return L.join('\n');
}

/** Link that opens WhatsApp with the message ready. A saved number sends it to that chat. */
export function whatsappLink(message: string, phone?: string): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  const num = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${num.length >= 10 ? num : ''}?text=${encodeURIComponent(message)}`;
}
