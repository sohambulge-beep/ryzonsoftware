import type { Customer } from "@/types";

// Credit (tab / udhaar) limit of a customer. It only reads; it never changes any data.
// All money is worked out in paise (whole numbers) so the totals are always exact.

export type CreditStatus = "ok" | "near" | "over";

export interface CreditCheck {
  status: CreditStatus;
  limit: number; // the customer's credit limit
  used: number; // what the customer already owes
  billTotal: number; // the bill being made
  after: number; // what the customer would owe after this bill
  available: number; // credit still free before this bill
  over: number; // how much the new balance is above the limit (0 if within)
  usedPct: number; // already used, as a percent of the limit (0 to 100)
  afterPct: number; // after this bill, as a percent of the limit
}

const toPaise = (n: number): number => Math.round(((Number(n) || 0) + Number.EPSILON) * 100);
const fromPaise = (p: number): number => p / 100;

type CreditCustomer = Pick<Customer, "currentBalance" | "tabLimit">;

export function checkCredit(customer: CreditCustomer | undefined | null, billTotal: number): CreditCheck | null {
  if (!customer) return null;
  const limitP = Math.max(0, toPaise(customer.tabLimit));
  const usedP = Math.max(0, toPaise(customer.currentBalance));
  const billP = Math.max(0, toPaise(billTotal));
  const afterP = usedP + billP;
  const overP = Math.max(0, afterP - limitP);
  const availP = Math.max(0, limitP - usedP);
  const pct = (p: number) => (limitP > 0 ? (p / limitP) * 100 : p > 0 ? 100 : 0);
  return {
    status: overP > 0 ? "over" : pct(afterP) >= 80 ? "near" : "ok",
    limit: fromPaise(limitP),
    used: fromPaise(usedP),
    billTotal: fromPaise(billP),
    after: fromPaise(afterP),
    available: fromPaise(availP),
    over: fromPaise(overP),
    usedPct: Math.min(100, pct(usedP)),
    afterPct: pct(afterP),
  };
}

const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// The message shown when a bill must NOT be put on tab. Only staff are stopped; the owner can always go ahead
// (the checkout then asks the owner to confirm). Returns null when the bill may go ahead.
export function creditBlockMessage(check: CreditCheck | null, customerName: string, isOwner: boolean): string | null {
  if (!check || check.status !== "over" || isOwner) return null;
  if (check.limit <= 0) {
    return `${customerName} has no credit limit set, so only the owner can put this bill on Tab.`;
  }
  return `${customerName}'s credit limit is ${money(check.limit)}. This bill would bring the balance to ${money(check.after)}, which is ${money(check.over)} over the limit. Only the owner can approve this.`;
}
