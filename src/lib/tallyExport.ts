// GitHub path: src/lib/tallyExport.ts
import type { Invoice } from '@/types';
import { liquorVat } from './liquorVat';

/** Ye ledger naam Tally me bilkul aise hi bane hone chahiye. Chaho toh yahan badlo. */
export const TALLY_LEDGERS = {
  cash: 'Cash',
  card: 'Card Sales',
  tab: 'Customer Udhaar',
  other: 'Other Receipts',
  liquor: 'Liquor Sales',
  vat: 'VAT on Liquor',
  food: 'Food and Other Sales',
  tax: 'Tax on Sales',
};

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const localDate = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const paise = (n: number) => Math.round((Number(n) || 0) * 100);

/** Tally me debit = "Yes" aur minus amount, credit = "No" aur plus amount. */
const entry = (ledger: string, credit: number) =>
  credit === 0
    ? ''
    : `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${credit > 0 ? 'No' : 'Yes'}</ISDEEMEDPOSITIVE><AMOUNT>${(credit / 100).toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;

function voucher(inv: Invoice): string {
  const L = TALLY_LEDGERS;
  const party = inv.paymentMethod === 'Cash' ? L.cash : inv.paymentMethod === 'Card' ? L.card : inv.paymentMethod === 'Tab' ? L.tab : L.other;
  const total = paise(inv.total);
  const tax = paise(inv.tax);
  const lv = liquorVat(inv.items);
  // Jo bacha woh food aur baaki sale hai, isliye voucher hamesha barabar rehta hai.
  const rest = total - tax - paise(lv.amount);
  return `<TALLYMESSAGE><VOUCHER VCHTYPE="Sales" ACTION="Create"><DATE>${localDate(inv.timestamp).replace(/-/g, '')}</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>${esc(inv.invoiceNo)}</VOUCHERNUMBER><NARRATION>${esc(`Bill ${inv.invoiceNo} ${inv.customerName || ''}`.trim())}</NARRATION>${entry(party, -total)}${entry(L.liquor, paise(lv.taxable))}${entry(L.vat, paise(lv.vat))}${entry(L.food, rest)}${entry(L.tax, tax)}</VOUCHER></TALLYMESSAGE>`;
}

export function buildTallyXml(invoices: Invoice[], from: string, to: string) {
  const picked = invoices.filter(i => {
    if (!(i.total > 0)) return false;
    const d = localDate(i.timestamp);
    return (!from || d >= from) && (!to || d <= to);
  });
  const xml = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>${picked.map(voucher).join('')}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
  return { xml, count: picked.length };
}
