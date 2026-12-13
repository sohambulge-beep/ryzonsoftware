import type { DiningTable, KotItem } from '@/types';

/**
 * Table Move / Merge helpers (no database here, only the rules).
 *
 *  - Move  : the whole order goes from one table to a FREE table.
 *  - Merge : the whole order is added into another table that already has an order. The first table becomes free.
 */

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Adds the items of `source` into `target` and returns the new list.
 *  - The same item on both tables becomes ONE line with the quantities added up
 *    (the bill and the stock cut need one line per item).
 *  - If the two lines had different rates (for example one was ordered in Happy Hour and the other was not),
 *    the line gets the average rate, so the total of the bill stays the same as before the merge.
 *  - Cancelled lines are left out.
 */
export function mergeKotItems(target: KotItem[], source: KotItem[]): KotItem[] {
  const out: KotItem[] = target.filter(i => !i.cancelled).map(i => ({ ...i }));
  for (const s of source) {
    if (s.cancelled || !(s.qty > 0)) continue;
    const at = out.findIndex(o => o.beerId === s.beerId);
    if (at === -1) {
      out.push({ ...s });
      continue;
    }
    const cur = out[at];
    const qty = cur.qty + s.qty;
    const sameRate = cur.unitPrice === s.unitPrice;
    const merged: KotItem = {
      ...cur,
      qty,
      unitPrice: sameRate ? cur.unitPrice : r2((cur.unitPrice * cur.qty + s.unitPrice * s.qty) / qty),
    };
    const sameOffer = cur.originalUnitPrice === s.originalUnitPrice && cur.happyHourName === s.happyHourName;
    if (!sameRate && !sameOffer) {
      // Mixed Happy Hour and normal rate: the line becomes a plain averaged line.
      delete merged.originalUnitPrice;
      delete merged.happyHourName;
    }
    out[at] = merged;
  }
  return out;
}

/** True when the screen shows items that were not sent to the kitchen yet (so moving now would lose them). */
export function hasUnsentChanges(saved: KotItem[], draft: KotItem[]): boolean {
  const key = (list: KotItem[]) =>
    list
      .filter(i => !i.cancelled)
      .map(i => `${i.beerId}:${i.qty}`)
      .sort()
      .join('|');
  return key(saved) !== key(draft);
}

/** Which tables can receive this table's order? Free tables for a move, busy tables for a merge. */
export function moveTargets(
  tables: DiningTable[],
  currentId: string,
): { free: DiningTable[]; occupied: DiningTable[] } {
  const others = tables.filter(t => t.id !== currentId);
  return {
    free: others.filter(t => t.status === 'Free'),
    // A table whose bill is already generated is left out on purpose.
    occupied: others.filter(t => t.status === 'Occupied'),
  };
}
