import type { AppData, Customer, PrivacyContact } from '@/types';

/**
 * Privacy and consent for customer data (names, phone numbers, emails).
 *
 *  - Consent: when a customer's name/phone/email is saved, the app writes down that the customer agreed.
 *  - Customer rights: the owner can download everything stored about a customer, or erase it.
 *  - Texts: a short notice for the counter and a policy text, filled with the bar's own details.
 */

export const ERASED_NAME = 'Deleted customer';

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** A message when the form cannot be saved yet, or null when it is fine. */
export function consentProblem(
  form: { phone: string; email: string },
  existing: Customer | undefined,
  checked: boolean,
): string | null {
  const hasPersonalData = form.phone.trim().length > 0 || form.email.trim().length > 0;
  if (hasPersonalData && !existing?.consent && !checked) {
    return 'Please tick the box: the customer agreed that we save their phone/email.';
  }
  return null;
}

export function consentStats(customers: Customer[]): { total: number; withConsent: number; missing: Customer[] } {
  const missing = customers.filter(c => !c.consent && (c.phone.trim() || c.email.trim()));
  const withConsent = customers.filter(c => !!c.consent).length;
  return { total: customers.length, withConsent, missing };
}

/** Everything stored about one customer, ready to give to them. */
export function buildCustomerExport(db: AppData, customerId: string, now: Date = new Date()) {
  const c = db.customers.find(x => x.id === customerId);
  if (!c) return null;
  return {
    exportedAt: now.toISOString(),
    business: db.settings.barName,
    customer: { ...c },
    bills: db.invoices
      .filter(i => i.customerId === customerId)
      .map(i => ({
        invoiceNo: i.invoiceNo,
        date: i.timestamp,
        total: i.total,
        paymentMethod: i.paymentMethod,
        items: i.items.map(it => ({ item: it.beerName, qty: it.qty, amount: it.total })),
      })),
    payments: db.payments
      .filter(p => p.customerId === customerId)
      .map(p => ({ receiptNo: p.receiptNo, date: p.timestamp, amount: p.amount, method: p.paymentMethod })),
  };
}

export type EraseResult =
  | { ok: true; db: AppData; bills: number; payments: number; keptTaxBills: number }
  | { ok: false; error: string };

/**
 * Removes a customer and the personal details on their old bills and receipts.
 * The money records stay (they are needed for accounts), only the person is taken out.
 *  - A customer who still owes money cannot be erased until the udhaar is cleared.
 *  - Tax invoices made for a GST-registered buyer keep the buyer details (the law asks the business to keep them).
 */
export function eraseCustomer(db: AppData, customerId: string): EraseResult {
  const c = db.customers.find(x => x.id === customerId);
  if (!c) return { ok: false, error: 'Customer not found.' };
  if (Math.abs(c.currentBalance) > 0.005) {
    return {
      ok: false,
      error: `This customer still has udhaar of ₹${r2(c.currentBalance).toFixed(2)}. Clear the balance first, then delete.`,
    };
  }
  let bills = 0;
  let keptTaxBills = 0;
  const invoices = db.invoices.map(i => {
    if (i.customerId !== customerId) return i;
    const taxBuyer = !!i.gst && !!i.gst.buyerGstin;
    if (taxBuyer) {
      keptTaxBills += 1;
      return { ...i, customerId: '' };
    }
    bills += 1;
    return {
      ...i,
      customerId: '',
      customerName: ERASED_NAME,
      ...(i.gst ? { gst: { ...i.gst, buyerName: ERASED_NAME, buyerAddress: '' } } : {}),
    };
  });
  let payments = 0;
  const payList = db.payments.map(p => {
    if (p.customerId !== customerId) return p;
    payments += 1;
    return { ...p, customerId: '', customerName: ERASED_NAME };
  });
  return {
    ok: true,
    db: { ...db, customers: db.customers.filter(x => x.id !== customerId), invoices, payments: payList },
    bills,
    payments,
    keptTaxBills,
  };
}

const contactLine = (c?: PrivacyContact): string => {
  const parts = [c?.name, c?.email, c?.phone].map(x => (x ?? '').trim()).filter(Boolean);
  return parts.length ? parts.join(', ') : 'the bar manager';
};

/** A short notice for the billing counter. */
export function counterNotice(barName: string, c?: PrivacyContact): string {
  return [
    `${barName || 'Our bar'} saves your name and phone number only for billing, udhaar (credit) and, if you agree, offers.`,
    'We do not sell your details. You can ask us to show or delete your details any time.',
    `Contact: ${contactLine(c)}`,
  ].join('\n');
}

/** A plain policy text the bar can show to customers. It is a starting point, to be checked by a lawyer. */
export function policyText(barName: string, c?: PrivacyContact): string {
  const bar = barName || 'Our bar';
  return [
    `PRIVACY NOTICE - ${bar}`,
    '',
    'What we save: your name, phone number, email (if you give it), your bills and any udhaar (credit) amount.',
    '',
    'Why we save it: to make your bill, to keep the udhaar account, to send your bill on WhatsApp, and, only if you agree, to tell you about offers.',
    '',
    'Who can see it: our staff who need it for billing. We do not sell it. We share it only where the law requires it (for example tax invoices) or with the services we use to run the bar software.',
    '',
    'How long we keep it: while you are our customer and for the time the law requires us to keep bills and accounts.',
    '',
    'Your rights: you can ask to see your details, correct them, or have them deleted. Bills we must keep by law will stay, but without your personal details where the law allows.',
    '',
    `Questions or complaints: ${contactLine(c)}`,
  ].join('\n');
}
