import type { AppData, Invoice } from '@/types';
import { isLiquorLineId } from '@/lib/exciseLink';

export type DiscountMode = 'amount' | 'percent';

/**
 * What the cashier adds to a bill after the items: an optional discount and an optional service charge.
 * (It keeps the name DiscountInput so the store does not need any change.)
 * value = 0 means "no discount". serviceChargePct missing or 0 means "no service charge".
 */
export interface DiscountInput {
  mode: DiscountMode;
  value: number;
  reason: string;
  serviceChargePct?: number;
}

/** Staff (anyone who is not the owner) can give at most this much, as a percent of the bill. */
export const STAFF_MAX_PERCENT = 10;

/** The most service charge that can be added to one bill, as a percent. */
export const MAX_SERVICE_CHARGE_PERCENT = 25;

// All money maths below is done in paise (whole numbers) so totals always add up exactly.
const toPaise = (n: number): number => Math.round(((Number(n) || 0) + Number.EPSILON) * 100);
const fromPaise = (p: number): number => p / 100;
const money = (p: number): string => `₹${(p / 100).toFixed(2)}`;

export type DiscountCheck = { ok: true; amount: number } | { ok: false; error: string };

/** Checks a discount against the bill's subtotal (before tax) and returns the discount in rupees. */
export function checkDiscount(subtotal: number, input: DiscountInput, isOwner: boolean): DiscountCheck {
  const grossPaise = toPaise(subtotal);
  if (grossPaise <= 0) return { ok: false, error: 'Add items to the bill first.' };

  const value = Number(input.value);
  if (!Number.isFinite(value) || value <= 0) return { ok: false, error: 'Enter a discount of more than 0.' };
  if (input.mode === 'percent' && value > 100) {
    return { ok: false, error: 'A percent discount cannot be more than 100%.' };
  }

  const paise = input.mode === 'percent' ? Math.round((grossPaise * value) / 100) : toPaise(value);
  if (paise <= 0) return { ok: false, error: 'This discount is too small to count.' };
  if (paise > grossPaise) {
    return { ok: false, error: `Discount cannot be more than the bill (${money(grossPaise)}).` };
  }
  if (!isOwner && paise * 100 > grossPaise * STAFF_MAX_PERCENT) {
    return { ok: false, error: `Staff can give up to ${STAFF_MAX_PERCENT}% discount. Ask the owner for more.` };
  }
  if (String(input.reason ?? '').trim().length < 3) {
    return { ok: false, error: 'Please write a reason (at least 3 letters).' };
  }
  return { ok: true, amount: fromPaise(paise) };
}

/**
 * Checks a service charge. `base` is the bill's items total (after any discount, before tax).
 * Returns the service charge in rupees.
 */
export function checkServiceCharge(base: number, pct: number): DiscountCheck {
  const basePaise = toPaise(base);
  if (basePaise <= 0) return { ok: false, error: 'Add items to the bill first.' };

  const p = Number(pct);
  if (!Number.isFinite(p) || p <= 0) return { ok: false, error: 'Enter a service charge of more than 0%.' };
  if (p > MAX_SERVICE_CHARGE_PERCENT) {
    return { ok: false, error: `Service charge cannot be more than ${MAX_SERVICE_CHARGE_PERCENT}%.` };
  }
  const paise = Math.round((basePaise * p) / 100);
  if (paise <= 0) return { ok: false, error: 'This service charge is too small to count.' };
  return { ok: true, amount: fromPaise(paise) };
}

/**
 * Shares a discount across the bill's lines in proportion to each line, to the exact paisa.
 * Used so item totals, profit, stock reports and sales returns all see the discounted price.
 */
export function allocateDiscount(lineTotals: number[], discount: number): number[] {
  const parts = lineTotals.map(toPaise);
  const total = parts.reduce((a, b) => a + b, 0);
  const d = Math.min(toPaise(discount), total);
  if (total <= 0 || d <= 0) return lineTotals.map(() => 0);

  const raw = parts.map(p => (p * d) / total);
  const shares = raw.map(r => Math.floor(r));
  let left = d - shares.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < order.length && left > 0; k++) {
    shares[order[k].i] += 1;
    left -= 1;
  }
  return shares.map(fromPaise);
}

export type DiscountBuild =
  | { error: string }
  | { amount: number; serviceCharge: number; invoice: Invoice; db: AppData };

/**
 * Works out the bill after a discount and/or a service charge, without changing anything outside the returned copy.
 * - The discount is shared into the item totals, so profit, reports and sales returns see the real price.
 * - The service charge is worked out on the items after the discount. It is kept out of the item lines
 *   (so pint counts stay right) and is added into the bill's subtotal. Tax is worked out on the whole subtotal.
 * GST bills are not changed here (their tax and e-invoice records need a separate, careful step).
 */
export function applyDiscountToDb(
  db: AppData,
  invoiceId: string,
  input: DiscountInput,
  ctx: { isOwner: boolean; by: string },
): DiscountBuild {
  const inv = db.invoices.find(i => i.id === invoiceId);
  if (!inv) return { error: 'This bill was not found.' };
  if (inv.gst) return { error: 'Discount and service charge are not available on GST bills yet.' };

  const wantsDiscount = Number(input.value) > 0;
  const wantsService = Number(input.serviceChargePct) > 0;
  if (!wantsDiscount && !wantsService) return { error: 'There is nothing to add to this bill.' };
  if (wantsDiscount && (inv.discount ?? 0) > 0) return { error: 'This bill already has a discount.' };
  if (wantsService && (inv.serviceCharge ?? 0) > 0) return { error: 'This bill already has a service charge.' };
  if (wantsDiscount && (inv.serviceCharge ?? 0) > 0) {
    return { error: 'Give the discount before adding the service charge.' };
  }

  let items = inv.items;
  let discountAmount = 0;
  if (wantsDiscount) {
    // Liquor (pegs and bottles) is sold at its fixed price: a bill discount is shared only over the other items.
    const eligible = items.map(it => !isLiquorLineId(it.beerId));
    const grossPaise = items.reduce((s, it, i) => (eligible[i] ? s + toPaise(it.total) : s), 0);
    if (grossPaise <= 0) return { error: 'A discount does not apply to liquor. This bill has no other items.' };
    const check = checkDiscount(fromPaise(grossPaise), input, ctx.isOwner);
    if (!check.ok) return { error: check.error };
    const idx = items.map((_, i) => i).filter(i => eligible[i]);
    const shares = allocateDiscount(idx.map(i => items[i].total), check.amount);
    items = items.map((it, i) => {
      const k = idx.indexOf(i);
      return k === -1 ? it : { ...it, total: fromPaise(toPaise(it.total) - toPaise(shares[k])) };
    });
    discountAmount = check.amount;
  }

  const itemsPaise = items.reduce((s, it) => s + toPaise(it.total), 0);
  let serviceAmount = 0;
  if (wantsService) {
    const sc = checkServiceCharge(fromPaise(itemsPaise), Number(input.serviceChargePct));
    if (!sc.ok) return { error: sc.error };
    serviceAmount = sc.amount;
  }

  const newSubtotal = fromPaise(itemsPaise + toPaise(serviceAmount));
  // Tax is worked out on everything except liquor (its price is the final price).
  const taxBasePaise = items.reduce((s, it) => (isLiquorLineId(it.beerId) ? s : s + toPaise(it.total)), 0) + toPaise(serviceAmount);
  const newTax = Number((fromPaise(taxBasePaise) * db.settings.taxRate).toFixed(2));
  const newTotal = Number((newSubtotal + newTax).toFixed(2));
  const delta = fromPaise(toPaise(inv.total) - toPaise(newTotal));

  const onTab = inv.paymentMethod === 'Tab';
  let paidAmount = inv.paidAmount;
  let balanceDue: number;
  let status: Invoice['status'];
  if (onTab) {
    balanceDue = Math.max(0, fromPaise(toPaise(newTotal) - toPaise(paidAmount)));
    status = balanceDue <= 0.005 ? 'Paid' : paidAmount > 0 ? 'Partial' : 'Unpaid';
  } else {
    paidAmount = newTotal;
    balanceDue = 0;
    status = 'Paid';
  }

  const invoice: Invoice = {
    ...inv,
    items,
    subtotal: newSubtotal,
    tax: newTax,
    total: newTotal,
    paidAmount,
    balanceDue,
    status,
    ...(wantsDiscount
      ? { discount: discountAmount, discountReason: input.reason.trim().slice(0, 200), discountBy: ctx.by }
      : {}),
    ...(wantsService ? { serviceCharge: serviceAmount, serviceChargePct: Number(input.serviceChargePct) } : {}),
  };

  const next: AppData = {
    ...db,
    invoices: db.invoices.map(i => (i.id === inv.id ? invoice : i)),
    customers: db.customers.map(c =>
      c.id === inv.customerId
        ? {
            ...c,
            totalSpent: Math.max(0, fromPaise(toPaise(c.totalSpent || 0) - toPaise(delta))),
            currentBalance: onTab
              ? Math.max(0, fromPaise(toPaise(c.currentBalance || 0) - toPaise(delta)))
              : c.currentBalance,
          }
        : c,
    ),
  };

  return { amount: discountAmount, serviceCharge: serviceAmount, invoice, db: next };
}
