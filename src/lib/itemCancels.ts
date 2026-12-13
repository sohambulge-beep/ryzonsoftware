import type { ItemCancel, KotItem } from '@/types';

/**
 * Cancelled items (removed from a table AFTER the kitchen order was sent).
 *
 * This is the second big leak in a bar: an item is served, the staff removes it from the order, and the money
 * is pocketed. Now every removal needs a reason, and the owner can see who removes what.
 */

export const CANCEL_REASONS = [
  'Customer changed mind',
  'Wrong order / mistake',
  'Item not available',
  'Delay / complaint',
] as const;

/** Maximum entries kept on the phone (oldest are dropped first) so storage never grows without limit. */
export const MAX_CANCELS = 3000;

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Items that were sent before but are fewer (or gone) in the new list. Same rule the kitchen slip uses. */
export function removedItems(previous: KotItem[], next: KotItem[]): KotItem[] {
  const out: KotItem[] = [];
  for (const p of previous) {
    if (p.cancelled) continue;
    const fin = next.find(i => i.beerId === p.beerId && !i.cancelled);
    const diff = p.qty - (fin?.qty ?? 0);
    if (diff > 0) out.push({ ...p, qty: diff });
  }
  return out;
}

/** One log entry per removed item. */
export function buildCancelEntries(a: {
  removed: KotItem[];
  table: string;
  reason: string;
  by: string;
  now?: Date;
  newId: () => string;
}): ItemCancel[] {
  const at = (a.now ?? new Date()).toISOString();
  return a.removed.map(i => ({
    id: a.newId(),
    at,
    table: a.table,
    item: i.beerName,
    qty: i.qty,
    value: r2(i.qty * (Number(i.unitPrice) || 0)),
    reason: a.reason.trim().slice(0, 120),
    by: a.by || 'Unknown',
  }));
}

/** Can this reason be accepted? (at least 3 letters) */
export const reasonOk = (reason: string): boolean => String(reason ?? '').trim().length >= 3;

export interface CancelReport {
  entries: ItemCancel[];
  count: number;
  qty: number;
  value: number;
  byReason: { name: string; count: number; qty: number; value: number }[];
  byPerson: { name: string; count: number; qty: number; value: number }[];
  byItem: { name: string; count: number; qty: number; value: number }[];
}

/** Cancelled items from `fromMs` (and before `toMs`, when given), newest first. */
export function cancelReport(all: ItemCancel[], fromMs: number, toMs = Infinity): CancelReport {
  const entries = all
    .filter(e => {
      const t = Date.parse(e.at);
      return !Number.isNaN(t) && t >= fromMs && t < toMs;
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const group = (key: (e: ItemCancel) => string) => {
    const m = new Map<string, { name: string; count: number; qty: number; value: number }>();
    for (const e of entries) {
      const k = key(e) || 'Unknown';
      const row = m.get(k) ?? { name: k, count: 0, qty: 0, value: 0 };
      row.count += 1;
      row.qty += Number(e.qty) || 0;
      row.value = r2(row.value + (Number(e.value) || 0));
      m.set(k, row);
    }
    return Array.from(m.values()).sort((a, b) => b.value - a.value);
  };
  return {
    entries,
    count: entries.length,
    qty: entries.reduce((s, e) => s + (Number(e.qty) || 0), 0),
    value: r2(entries.reduce((s, e) => s + (Number(e.value) || 0), 0)),
    byReason: group(e => e.reason),
    byPerson: group(e => e.by),
    byItem: group(e => e.item),
  };
}
