import { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo, type ReactNode } from 'react';
import type { AppData, CartItem, ViewId, ModalId, Customer, Tap, Supplier, Expense, Invoice, InvoiceGst, Payment, Purchase, Settings, Recipe, RecipeIngredient, HappyHourRule, CompSettings, ItemCancel, PrivacyContact, MenuItem } from './types';
import { loadState, saveState, resetToSample, clearAllData, bootFromIdb } from './data';
import { genId, genInvoiceNo, genReceiptNo, genPoNo, todayStr } from './utils';
import { addVoidEntry, whoAmI } from './lib/voidLog';
import { addReturnEntry, type ReturnLine } from './lib/salesReturnLog';
import { applyDiscountToDb, type DiscountInput } from './lib/billDiscount';
import { resolveLinePrice, withLinePrice, validateRule } from './lib/happyHour';
import { MAX_CANCELS } from './lib/itemCancels';
import { queueStockDelta, type CfgEvent } from './lib/cfgCore';
import { eraseCustomer } from './lib/privacy';
import {
  buildLiquorLine, canReverse, deviceId, liquorLineId, exciseDateFor, flushExcise, getStockLeft, isLiquorLineId, linesToPlanLines,
  makeExciseBlock, makePlans, nonLiquorTotal, readCutoffHour, readDeletes, readOpen, restoreOpen, stockWarning, writeDeletes,
  writeOpen, type LiquorPick,
} from './lib/exciseLink';
import { applyMenuStock, buildMenuLine, isMenuLineId, menuItemFor, menuLineId, menuShortage, validateMenuItem } from './lib/menuItems';
import { buildComplimentaryInvoice, cartValue, checkComplimentary, getCompSettings, staffCompValueToday } from './lib/complimentary';
import { dryDayBlocked } from './lib/dryDay';
import { applyCombos, COMBO_EVENT } from './lib/combos';
import { applyRecipeStock, buildRecipeLine, isRecipeLineId, recipeIsValid, recipeLineId, ticketShortage } from './lib/cocktails';
import {
  alwaysInterstate,
  computeGst,
  evaluateEInvoiceApplicability,
  isInterstateSupply,
  readCachedGstSettings,
  resolveCustomerType,
  resolveGstRate,
  resolveHsn,
  type CustomerType,
} from './lib/gst';

export interface CustomerInput {
  id?: string;
  name: string;
  phone: string;
  email: string;
  tabLimit: number;
  customerType?: CustomerType;
  gstin?: string;
  legalName?: string;
  billingAddress?: string;
  stateName?: string;
  stateCode?: string;
  /** True when the customer agreed that their details are saved. */
  consent?: boolean;
}

export interface RecipeInput {
  id?: string;
  name: string;
  price: number;
  category?: string;
  ingredients: RecipeIngredient[];
  active: boolean;
}

export interface MenuItemInput {
  id?: string;
  name: string;
  price: number;
  cost: number;
  category: string;
  unit: string;
  trackStock: boolean;
  stock: number;
  lowStockAt: number;
  hsnCode?: string;
  gstRate?: number;
  active: boolean;
}

export interface HappyHourInput {
  id?: string;
  name: string;
  days: number[];
  start: string;
  end: string;
  discountType: 'percent' | 'flat' | 'fixed';
  value: number;
  appliesTo: 'all' | 'beers' | 'cocktails' | 'menu' | 'liquor' | 'items';
  itemIds: string[];
  active: boolean;
}

// ---------- Two-phone merge support ----------
export type PosEventKind = 'invoice' | 'payment' | 'purchase' | 'expense' | 'customer' | 'tap' | 'supplier' | 'void';
export interface PosEvent {
  kind: PosEventKind;
  payload: any;
}

// The merge screen lives outside this provider, so it hands the other phone's records over through this bridge.
export const storeBridge: { merge: ((events: PosEvent[]) => void) | null; mergeCfg: ((events: CfgEvent[]) => void) | null } = {
  merge: null,
  mergeCfg: null,
};

// ---- Shared settings: what a change made on the OTHER phone does here (see lib/cfgCore.ts) ----
type RecordList = 'recipes' | 'happyHours' | 'menuItems' | 'taps' | 'customers';

function applyRecordEvent(db: AppData, list: RecordList, ev: CfgEvent, keepLocal: (local: any, incoming: any) => any): AppData {
  const arr: any[] = Array.isArray((db as any)[list]) ? (db as any)[list] : [];
  const at = arr.findIndex(x => x?.id === ev.id);
  if (ev.del) return at === -1 ? db : { ...db, [list]: arr.filter(x => x?.id !== ev.id) };
  const data = ev.data;
  if (!data || typeof data !== 'object' || data.id !== ev.id) return db;
  if (at === -1) {
    // A keg or a customer is created by the two-phone merge itself; only its later changes come through here.
    return list === 'taps' || list === 'customers' ? db : { ...db, [list]: [...arr, data] };
  }
  const merged = keepLocal(arr[at], data);
  return { ...db, [list]: arr.map((x, i) => (i === at ? merged : x)) };
}

export function applyCfgEvent(db: AppData, ev: CfgEvent): AppData {
  if (!ev || typeof ev !== 'object' || typeof ev.id !== 'string') return db;
  switch (ev.entity) {
    case 'recipe':
      return applyRecordEvent(db, 'recipes', ev, (_l, d) => d);
    case 'happyHour':
      return applyRecordEvent(db, 'happyHours', ev, (_l, d) => d);
    // Counters stay as they are here: stock and money owed are changed by bills, never by a copy of the settings.
    case 'menuItem':
      return applyRecordEvent(db, 'menuItems', ev, (l, d) => ({ ...d, stock: l.stock }));
    case 'tap':
      return applyRecordEvent(db, 'taps', ev, (l, d) => ({ ...d, currentLiters: l.currentLiters }));
    case 'customer':
      return applyRecordEvent(db, 'customers', ev, (l, d) => ({ ...d, currentBalance: l.currentBalance, totalSpent: l.totalSpent }));
    case 'compSettings':
      return ev.data && typeof ev.data === 'object' ? { ...db, compSettings: ev.data } : db;
    case 'privacyContact':
      return ev.data && typeof ev.data === 'object' ? { ...db, privacyContact: ev.data } : db;
    case 'itemCancel': {
      const c = ev.data;
      if (!c || typeof c !== 'object' || typeof c.id !== 'string') return db;
      const cur = db.itemCancels ?? [];
      return cur.some(x => x.id === c.id) ? db : { ...db, itemCancels: [...cur, c].slice(-MAX_CANCELS) };
    }
    case 'stockDelta': {
      const d = Number(ev.delta);
      if (!Number.isFinite(d) || d === 0) return db;
      if (ev.target === 'menu') {
        return { ...db, menuItems: (db.menuItems ?? []).map(i => (i.id === ev.id && i.trackStock ? { ...i, stock: Math.max(0, (Number(i.stock) || 0) + d) } : i)) };
      }
      if (ev.target === 'tap') {
        return { ...db, taps: db.taps.map(t => (t.id === ev.id ? { ...t, currentLiters: Math.max(0, Math.round((t.currentLiters + d) * 1000) / 1000) } : t)) };
      }
      return db;
    }
    default:
      return db;
  }
}

// ---- Sales return (partial return of a bill) ----
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

export type ReturnBuild =
  | { error: string }
  | { refundTotal: number; lines: ReturnLine[]; invoice: Invoice; db: AppData };

// Works out what a return does, without changing anything. The same function is used for the preview,
// the check before saving, and the real change, so they can never disagree.
export function buildReturn(db: AppData, invoiceId: string, req: { beerId: string; qty: number }[]): ReturnBuild {
  // Liquor cannot be returned piece by piece: the Excise record would no longer match. Cancel the whole bill instead.
  if (req.some(r => isLiquorLineId(r.beerId))) {
    return { error: 'Liquor (pegs and bottles) cannot be returned here, because the Excise record must stay correct. Cancel the whole bill instead.' };
  }
  const inv = db.invoices.find(i => i.id === invoiceId);
  if (!inv) return { error: 'This bill was not found. It may already be cancelled.' };
  if (inv.gst) {
    return { error: 'This is a GST bill. Returns on GST bills need a proper GST credit note, so they cannot be done here.' };
  }
  const wanted = req.filter(r => r.qty > 0);
  if (wanted.length === 0) return { error: 'Choose at least one item to return.' };

  const lines: ReturnLine[] = [];
  let subtotalBack = 0;
  let fullyReturned = true;
  const newItems = inv.items.map(it => {
    const w = wanted.find(r => r.beerId === it.beerId);
    const q = w ? w.qty : 0;
    if (q > it.qty) return null; // too many
    if (q === 0) {
      fullyReturned = false;
      return it;
    }
    if (q < it.qty) fullyReturned = false;
    const ratio = q / it.qty;
    const backTotal = r2(it.total * ratio);
    subtotalBack += backTotal;
    lines.push({ beerId: it.beerId, beerName: it.beerName, qty: q, unitPrice: it.unitPrice, amount: backTotal });
    return {
      ...it,
      qty: it.qty - q,
      total: r2(it.total - backTotal),
      litersTotal: r3((it.litersTotal || 0) - (it.litersTotal || 0) * ratio),
      costTotal: r2((it.costTotal || 0) - (it.costTotal || 0) * ratio),
    };
  });
  if (newItems.some(x => x === null)) return { error: 'You cannot return more than what was billed.' };
  if (lines.length !== wanted.length) return { error: 'One of the chosen items is not on this bill.' };
  if (fullyReturned) return { error: 'You are returning everything on this bill. Use Cancel Bill in Invoices & Sales instead.' };

  const taxBack = inv.subtotal > 0 ? r2(inv.tax * (subtotalBack / inv.subtotal)) : 0;
  const refundTotal = r2(subtotalBack + taxBack);
  const onTab = inv.paymentMethod === 'Tab';
  if (onTab && refundTotal > inv.balanceDue + 0.005) {
    return {
      error: `This tab bill has only ${'₹' + inv.balanceDue.toFixed(2)} still unpaid, which is less than the ${'₹' + refundTotal.toFixed(2)} being returned. Settle it with the customer another way.`,
    };
  }

  const newSubtotal = r2(inv.subtotal - subtotalBack);
  const newTax = r2(inv.tax - taxBack);
  const newTotal = r2(newSubtotal + newTax);
  let paidAmount = inv.paidAmount;
  let balanceDue = inv.balanceDue;
  let status: Invoice['status'] = inv.status;
  if (onTab) {
    balanceDue = Math.max(0, r2(inv.balanceDue - refundTotal));
    status = balanceDue <= 0.005 ? 'Paid' : paidAmount > 0 ? 'Partial' : 'Unpaid';
  } else {
    paidAmount = newTotal;
    balanceDue = 0;
    status = 'Paid';
  }

  const invoice: Invoice = {
    ...inv,
    items: newItems as Invoice['items'],
    subtotal: newSubtotal,
    tax: newTax,
    total: newTotal,
    paidAmount,
    balanceDue,
    status,
  };

  const next: AppData = {
    ...db,
    invoices: db.invoices.map(i => (i.id === inv.id ? invoice : i)),
    taps: applyRecipeStock(
      db.taps.map(t => {
        const back = lines.reduce((s, l) => {
          if (l.beerId !== t.id) return s;
          const orig = inv.items.find(i => i.beerId === l.beerId);
          return s + (orig ? (orig.litersTotal || 0) * (l.qty / orig.qty) : 0);
        }, 0);
        return back > 0 ? { ...t, currentLiters: r3(t.currentLiters + back) } : t;
      }),
      // Cocktail lines: the returned drinks give their ingredients back to stock.
      lines.flatMap(l => {
        const orig = inv.items.find(i => i.beerId === l.beerId);
        return orig && orig.recipeId ? [{ ...orig, qty: l.qty }] : [];
      }),
      'restore',
    ),
    menuItems: applyMenuStock(
      db.menuItems,
      // Menu items (food etc.): the returned pieces go back to stock.
      lines.flatMap(l => {
        const orig = inv.items.find(i => i.beerId === l.beerId);
        return orig && isMenuLineId(orig.beerId) ? [{ beerId: orig.beerId, qty: l.qty }] : [];
      }),
      'restore',
    ),
    customers: db.customers.map(c =>
      c.id === inv.customerId
        ? {
            ...c,
            totalSpent: Math.max(0, r2((c.totalSpent || 0) - refundTotal)),
            currentBalance: onTab ? Math.max(0, r2((c.currentBalance || 0) - refundTotal)) : c.currentBalance,
          }
        : c
    ),
  };

  return { refundTotal, lines, invoice, db: next };
}

// Cancels one bill: the bill goes away, the litres go back into the keg, and the customer's totals are reversed.
// If the bill is not there (already cancelled or never arrived), nothing changes.
function applyVoid(db: AppData, id: string): AppData {
  const inv = db.invoices.find(i => i.id === id);
  if (!inv) return db;
  const onTab = inv.paymentMethod === 'Tab';
  return {
    ...db,
    invoices: db.invoices.filter(i => i.id !== id),
    taps: applyRecipeStock(
      db.taps.map(t => {
        const back = inv.items.filter(i => i.beerId === t.id).reduce((s, i) => s + (i.litersTotal || 0), 0);
        return back > 0 ? { ...t, currentLiters: t.currentLiters + back } : t;
      }),
      inv.items, // cocktail lines put their ingredients back too
      'restore',
    ),
    menuItems: applyMenuStock(db.menuItems, inv.items, 'restore'), // menu items (food etc.) go back to stock
    customers: db.customers.map(c =>
      c.id === inv.customerId
        ? {
            ...c,
            totalSpent: Math.max(0, (c.totalSpent || 0) - inv.total),
            currentBalance: onTab ? Math.max(0, (c.currentBalance || 0) - inv.balanceDue) : c.currentBalance,
          }
        : c
    ),
  };
}

// Adds one record made on another phone, with exactly the same effect it had there.
// Applying the same record twice changes nothing.
function applyPosEvent(db: AppData, ev: PosEvent): AppData {
  const p: any = ev.payload;
  if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id) return db;

  switch (ev.kind) {
    case 'supplier':
      return db.suppliers.some(s => s.id === p.id) ? db : { ...db, suppliers: [...db.suppliers, p as Supplier] };

    case 'tap':
      return db.taps.some(t => t.id === p.id) ? db : { ...db, taps: [...db.taps, p as Tap] };

    case 'customer':
      return db.customers.some(c => c.id === p.id) ? db : { ...db, customers: [...db.customers, p as Customer] };

    case 'expense':
      return db.expenses.some(e => e.id === p.id) ? db : { ...db, expenses: [...db.expenses, p as Expense] };

    case 'purchase': {
      const po = p as Purchase;
      if (
        db.purchases.some(
          x => x.id === po.id && x.beerId === po.beerId && x.date === po.date && x.litersAdded === po.litersAdded
        )
      ) {
        return db;
      }
      return {
        ...db,
        purchases: [...db.purchases, po],
        taps: db.taps.map(t =>
          t.id === po.beerId
            ? { ...t, currentLiters: t.currentLiters + po.litersAdded, costPerLiter: po.costPerLiter, supplierId: po.supplierId }
            : t
        ),
      };
    }

    case 'invoice': {
      const inv = p as Invoice;
      if (!Array.isArray(inv.items) || db.invoices.some(i => i.id === inv.id)) return db;
      const onTab = inv.paymentMethod === 'Tab';
      // Start from the bill's original state; payments made later arrive as their own records.
      const fresh: Invoice = {
        ...inv,
        paidAmount: onTab ? 0 : inv.total,
        balanceDue: onTab ? inv.total : 0,
        status: onTab ? ('Unpaid' as const) : ('Paid' as const),
      };
      return {
        ...db,
        invoices: [...db.invoices, fresh],
        taps: applyRecipeStock(
          db.taps.map(t => {
            const used = inv.items.filter(i => i.beerId === t.id).reduce((s, i) => s + (i.litersTotal || 0), 0);
            return used > 0 ? { ...t, currentLiters: Math.max(0, t.currentLiters - used) } : t;
          }),
          inv.items, // cocktail lines cut their ingredients too
          'cut',
        ),
        menuItems: applyMenuStock(db.menuItems, inv.items, 'cut'),
        customers: db.customers.map(c =>
          c.id === inv.customerId
            ? {
                ...c,
                totalSpent: (c.totalSpent || 0) + inv.total,
                currentBalance: onTab ? (c.currentBalance || 0) + inv.total : c.currentBalance,
              }
            : c
        ),
      };
    }

    case 'payment': {
      const pay = p as Payment;
      if (db.payments.some(x => x.id === pay.id)) return db;
      const cust = db.customers.find(c => c.id === pay.customerId);
      if (!cust) return { ...db, payments: [...db.payments, pay] };

      let remaining = pay.amount;
      const invoices = db.invoices.map(inv => {
        if (inv.customerId === cust.id && inv.balanceDue > 0 && remaining > 0) {
          if (remaining >= inv.balanceDue) {
            remaining -= inv.balanceDue;
            return { ...inv, paidAmount: inv.paidAmount + inv.balanceDue, balanceDue: 0, status: 'Paid' as const };
          }
          const paidNow = remaining;
          remaining = 0;
          return { ...inv, paidAmount: inv.paidAmount + paidNow, balanceDue: inv.balanceDue - paidNow, status: 'Partial' as const };
        }
        return inv;
      });
      return {
        ...db,
        payments: [...db.payments, pay],
        invoices,
        customers: db.customers.map(c =>
          c.id === cust.id ? { ...c, currentBalance: Math.max(0, (c.currentBalance || 0) - pay.amount) } : c
        ),
      };
    }

    case 'void':
      return applyVoid(db, p.id);

    default:
      return db;
  }
}

/**
 * Builds the GST breakdown for a sale when GST billing is switched on.
 * Returns null when GST is off, so the existing simple tax flow is untouched.
 */
function buildInvoiceGst(
  items: CartItem[],
  taps: Tap[],
  customer: Customer | undefined,
  menuItems?: MenuItem[],
): InvoiceGst | null {
  const settings = readCachedGstSettings();
  if (!settings.gstEnabled) return null;

  const buyerGstin = (customer?.gstin ?? '').trim().toUpperCase();
  const buyerStateCode = (customer?.stateCode ?? '').trim();
  const placeOfSupply = buyerStateCode || settings.placeOfSupply || settings.stateCode;
  const supplyType = resolveCustomerType(customer?.customerType, buyerGstin);
  const isInterstate =
    alwaysInterstate(supplyType) || isInterstateSupply(settings.stateCode, placeOfSupply);

  const lineInputs = items.map(item => {
      // A keg item or a menu item (food etc.): either one can carry its own HSN code and GST rate.
      const tap = menuItemFor(item.beerId, menuItems) ?? taps.find(t => t.id === item.beerId);
      return {
        description: item.beerName,
        // Liquor (pegs and bottles) is outside GST here: the price is the final price.
        hsnSac: isLiquorLineId(item.beerId) ? '2208' : resolveHsn(tap?.hsnCode, settings),
        quantity: item.qty,
        unitPrice: item.unitPrice,
        gstRate: isLiquorLineId(item.beerId) ? 0 : resolveGstRate(tap?.gstRate, settings),
        unit: 'NOS',
      };
    });
  const breakup = computeGst(
    lineInputs,
    { isInterstate, placeOfSupply, supplyType },
  );

  const applicability = evaluateEInvoiceApplicability({
    settings,
    buyerGstin,
    customerType: supplyType,
    lines: lineInputs.map((line, index) => ({
      hsnSac: line.hsnSac,
      gstRateConfigured: isLiquorLineId(items[index]?.beerId) || typeof (menuItemFor(items[index]?.beerId ?? '', menuItems) ?? taps.find(t => t.id === items[index]?.beerId))?.gstRate === 'number' || settings.defaultTaxConfirmed,
    })),
  });

  return {
    supplyType,
    isInterstate,
    placeOfSupply,
    sellerGstin: settings.gstin,
    sellerLegalName: settings.legalName || settings.tradeName,
    sellerAddress: [settings.addressLine1, settings.addressLine2, settings.city, settings.pincode]
      .filter(Boolean)
      .join(', '),
    sellerStateCode: settings.stateCode,
    buyerGstin,
    buyerName: customer?.legalName || customer?.name || 'Walk-in Guest',
    buyerAddress: customer?.billingAddress ?? '',
    buyerStateCode,
    einvoiceReason: applicability.reason,
    taxableTotal: breakup.taxableTotal,
    cgstTotal: breakup.cgstTotal,
    sgstTotal: breakup.sgstTotal,
    igstTotal: breakup.igstTotal,
    taxTotal: breakup.taxTotal,
    grandTotal: breakup.grandTotal,
    einvoiceRequired: applicability.required,
    lines: breakup.lines.map((line, i) => ({
      beerId: items[i]?.beerId ?? '',
      beerName: line.description,
      hsnSac: line.hsnSac,
      qty: line.quantity,
      unitPrice: line.unitPrice,
      taxableValue: line.taxableValue,
      gstRate: line.gstRate,
      gstRateConfigured: typeof taps.find(t => t.id === items[i]?.beerId)?.gstRate === 'number' || settings.defaultTaxConfirmed,
      cgstAmount: line.cgstAmount,
      sgstAmount: line.sgstAmount,
      igstAmount: line.igstAmount,
      lineTotal: line.lineTotal,
    })),
  };
}

interface ModalState {
  id: ModalId | null;
  data?: unknown;
}

interface StoreContextValue {
  db: AppData;
  cart: CartItem[];
  currentView: ViewId;
  modal: ModalState;
  navigate: (view: ViewId) => void;
  openModal: (id: ModalId, data?: unknown) => void;
  closeModal: () => void;
  clearCart: () => void;
  addToCart: (tapId: string) => void;
  addRecipeToCart: (recipeId: string) => void;
  addMenuItemToCart: (itemId: string) => void;
  saveMenuItem: (data: MenuItemInput) => { ok: boolean; message: string };
  deleteMenuItem: (id: string) => void;
  adjustMenuStock: (id: string, delta: number) => void;
  saveRecipe: (data: RecipeInput) => { ok: boolean; message: string };
  deleteRecipe: (id: string) => void;
  saveHappyHour: (data: HappyHourInput) => { ok: boolean; message: string };
  processComplimentary: (input: { reason: string; guest?: string }, isOwner: boolean) => { ok: boolean; message: string; invoiceId?: string };
  saveCompSettings: (patch: Partial<CompSettings>) => void;
  logItemCancels: (entries: ItemCancel[]) => void;
  addLiquorToCart: (pick: LiquorPick) => void;
  flushExciseNow: () => Promise<void>;
  fixUnsureExcise: (invoiceId: string, action: 'saved' | 'resend') => void;
  recordCustomerConsent: (id: string) => void;
  deleteCustomerData: (id: string) => { ok: boolean; message: string };
  savePrivacyContact: (patch: Partial<PrivacyContact>) => void;
  deleteHappyHour: (id: string) => void;
  updateCartQty: (beerId: string, delta: number) => void;
  setCartCustomer: (customerId: string) => void;
  cartCustomerId: string;
  processCheckout: (method: 'Cash' | 'Card' | 'Tab') => string | null;
  processTableCheckout: (items: CartItem[], method: 'Cash' | 'Card') => string | null;
  quickPour: (tapId: string) => void;
  saveCustomer: (data: CustomerInput) => void;
  saveBeer: (data: Partial<Tap> & { name: string; tapNumber: number }) => void;
  saveSupplier: (data: Omit<Supplier, 'id'>) => void;
  saveExpense: (data: { title: string; category: string; amount: number; paymentMethod: string }) => void;
  deleteExpense: (id: string) => void;
  savePurchase: (data: { supplierId: string; beerId: string; kegQty: number; litersPerKeg: number; costPerLiter: number }) => void;
  savePayment: (data: { customerId: string; amount: number; paymentMethod: string; notes: string }) => void;
  voidInvoice: (invoiceId: string, reason: string) => { ok: boolean; message: string };
  returnItems: (invoiceId: string, lines: { beerId: string; qty: number }[], reason: string) => { ok: boolean; message: string };
  applyDiscount: (invoiceId: string, input: DiscountInput, isOwner: boolean) => void;
  restoreData: (data: AppData) => void;
  loadSample: () => void;
  clearAll: () => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<AppData>(() => loadState());
  const [rawCart, setCart] = useState<CartItem[]>([]);
  // Combo offers: ticket ki har jagah combo wala total dikhta aur bill hota hai.
  const [comboVersion, setComboVersion] = useState(0);
  useEffect(() => {
    const refresh = () => setComboVersion(v => v + 1);
    window.addEventListener(COMBO_EVENT, refresh);
    return () => window.removeEventListener(COMBO_EVENT, refresh);
  }, []);
  const cart = useMemo(() => applyCombos(rawCart), [rawCart, comboVersion]);
  const [cartCustomerId, setCartCustomerId] = useState('');
  const [currentView, setCurrentView] = useState<ViewId>('dashboard');
  const [modal, setModal] = useState<ModalState>({ id: null });

  useEffect(() => {
    saveState(db);
  }, [db]);

  // If the safe copy (IndexedDB) is newer than what the phone storage held at start, use that newer copy.
  useEffect(() => {
    let alive = true;
    bootFromIdb()
      .then(restored => {
        if (alive && restored) setDb(restored);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const navigate = useCallback((view: ViewId) => {
    setCurrentView(view);
  }, []);

  const openModal = useCallback((id: ModalId, data?: unknown) => {
    setModal({ id, data });
  }, []);

  const closeModal = useCallback(() => {
    setModal({ id: null });
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
  }, []);

  const addToCart = useCallback((tapId: string) => {
    setDb(prev => {
      const tap = prev.taps.find(t => t.id === tapId);
      if (!tap || tap.currentLiters < 0.5) return prev;

      setCart(prevCart => {
        const existing = prevCart.find(i => i.beerId === tapId);
        if (existing) {
          if ((existing.qty + 1) * 0.5 > tap.currentLiters) {
            alert(`Cannot add more pints! Only ${tap.currentLiters.toFixed(1)}L remaining in keg.`);
            return prevCart;
          }
          return prevCart.map(i => {
            if (i.beerId !== tapId) return i;
            // Happy Hour: the line gets the rate that is valid right now (unchanged when no offer is live).
            const price = resolveLinePrice(prev.happyHours, i, tap.pricePerPint);
            return withLinePrice(
              {
                ...i,
                qty: i.qty + 1,
                litersTotal: (i.qty + 1) * 0.5,
                total: (i.qty + 1) * price.unitPrice,
                costTotal: (i.qty + 1) * 0.5 * tap.costPerLiter,
              },
              price,
            );
          });
        }
        const price = resolveLinePrice(prev.happyHours, { beerId: tap.id, unitPrice: tap.pricePerPint }, tap.pricePerPint);
        return [
          ...prevCart,
          withLinePrice(
            {
              beerId: tap.id,
              beerName: tap.name,
              qty: 1,
              unitPrice: tap.pricePerPint,
              litersTotal: 0.5,
              costTotal: 0.5 * tap.costPerLiter,
              total: price.unitPrice,
            },
            price,
          ),
        ];
      });
      return prev;
    });
  }, []);

  // Adds one cocktail to the ticket (or one more if it is already there).
  const addRecipeToCart = useCallback((recipeId: string) => {
    const recipe = (db.recipes ?? []).find(r => r.id === recipeId);
    if (!recipe || !recipe.active || !recipeIsValid(recipe)) return;
    const lineId = recipeLineId(recipe.id);
    const existing = cart.find(i => i.beerId === lineId);
    // Happy Hour rate for this cocktail right now (the normal price when no offer is live).
    const hhPrice = resolveLinePrice(db.happyHours, { beerId: lineId, unitPrice: recipe.price }, recipe.price);
    const next = existing
      ? cart.map(i => (i.beerId === lineId ? buildRecipeLine(recipe, db.taps, i.qty + 1, hhPrice) : i))
      : [...cart, buildRecipeLine(recipe, db.taps, 1, hhPrice)];
    const short = ticketShortage(next, db.taps);
    if (short) {
      alert(short);
      return;
    }
    setCart(next);
  }, [cart, db.recipes, db.taps, db.happyHours]);

  // Adds one menu item (food etc.) to the ticket, or one more if it is already there.
  const addMenuItemToCart = useCallback((itemId: string) => {
    const item = (db.menuItems ?? []).find(i => i.id === itemId);
    if (!item || !item.active) return;
    const lineId = menuLineId(item.id);
    const existing = cart.find(i => i.beerId === lineId);
    // Happy Hour rate for this item right now (the normal price when no offer is live).
    const hhPrice = resolveLinePrice(db.happyHours, { beerId: lineId, unitPrice: item.price }, item.price);
    const next = existing
      ? cart.map(i => (i.beerId === lineId ? buildMenuLine(item, i.qty + 1, hhPrice) : i))
      : [...cart, buildMenuLine(item, 1, hhPrice)];
    const short = menuShortage(next, db.menuItems);
    if (short) {
      alert(short);
      return;
    }
    setCart(next);
  }, [cart, db.menuItems, db.happyHours]);

  // Adds one peg or bottle of a liquor brand (from the Excise brand list) to the ticket.
  const addLiquorToCart = useCallback((pick: LiquorPick) => {
    const lineId = liquorLineId(pick.brandId, pick.kind, pick.ml);
    const existing = cart.find(i => i.beerId === lineId);
    const hhPrice = resolveLinePrice(db.happyHours, { beerId: lineId, unitPrice: pick.price }, pick.price);
    const next = existing
      ? cart.map(i => (i.beerId === lineId ? buildLiquorLine(pick, i.qty + 1, hhPrice) : i))
      : [...cart, buildLiquorLine(pick, 1, hhPrice)];
    // Same as the Excise Counter: warn when the Excise stock is not enough, but you can still go ahead.
    const warn = stockWarning(makePlans(linesToPlanLines(next), readOpen()), getStockLeft);
    if (warn && !confirm(`${warn} Add anyway?`)) return;
    setCart(next);
  }, [cart, db.happyHours]);

  const updateCartQty = useCallback((beerId: string, delta: number) => {
    // Liquor (pegs and bottles)
    if (isLiquorLineId(beerId)) {
      const item = cart.find(i => i.beerId === beerId);
      if (!item) return;
      const newQty = item.qty + delta;
      if (newQty <= 0) {
        setCart(cart.filter(i => i.beerId !== beerId));
        return;
      }
      const perCost = item.qty > 0 ? item.costTotal / item.qty : 0;
      const next = cart.map(i =>
        i.beerId === beerId
          ? { ...i, qty: newQty, total: Math.round(i.unitPrice * newQty * 100) / 100, costTotal: Math.round(perCost * newQty * 100) / 100 }
          : i,
      );
      if (delta > 0) {
        const warn = stockWarning(makePlans(linesToPlanLines(next), readOpen()), getStockLeft);
        if (warn && !confirm(`${warn} Add anyway?`)) return;
      }
      setCart(next);
      return;
    }
    // Menu items (food etc.) are handled here too.
    if (isMenuLineId(beerId)) {
      const item = cart.find(i => i.beerId === beerId);
      if (!item) return;
      const newQty = item.qty + delta;
      if (newQty <= 0) {
        setCart(cart.filter(i => i.beerId !== beerId));
        return;
      }
      const menuItem = menuItemFor(beerId, db.menuItems);
      if (!menuItem) return; // the item was deleted while it sat on the ticket
      const hhPrice = resolveLinePrice(db.happyHours, { beerId, unitPrice: menuItem.price }, menuItem.price);
      const next = cart.map(i => (i.beerId === beerId ? buildMenuLine(menuItem, newQty, hhPrice) : i));
      const short = delta > 0 ? menuShortage(next, db.menuItems) : null;
      if (short) {
        alert(short);
        return;
      }
      setCart(next);
      return;
    }
    // Cocktail lines are handled here; beer lines continue into the original code below, unchanged.
    if (isRecipeLineId(beerId)) {
      const item = cart.find(i => i.beerId === beerId);
      if (!item) return;
      const newQty = item.qty + delta;
      if (newQty <= 0) {
        setCart(cart.filter(i => i.beerId !== beerId));
        return;
      }
      const recipe = (db.recipes ?? []).find(r => recipeLineId(r.id) === beerId);
      if (!recipe) return; // recipe was deleted while it sat on the ticket
      const hhPrice = resolveLinePrice(db.happyHours, { beerId, unitPrice: recipe.price }, recipe.price);
      const next = cart.map(i => (i.beerId === beerId ? buildRecipeLine(recipe, db.taps, newQty, hhPrice) : i));
      const short = delta > 0 ? ticketShortage(next, db.taps) : null;
      if (short) {
        alert(short);
        return;
      }
      setCart(next);
      return;
    }
    setDb(prev => {
      const tap = prev.taps.find(t => t.id === beerId);
      setCart(prevCart => {
        const item = prevCart.find(i => i.beerId === beerId);
        if (!item) return prevCart;
        const newQty = item.qty + delta;
        if (newQty <= 0) return prevCart.filter(i => i.beerId !== beerId);
        if (tap && newQty * 0.5 > tap.currentLiters) {
          alert(`Not enough beer in keg! Remaining: ${tap.currentLiters.toFixed(1)}L`);
          return prevCart;
        }
        return prevCart.map(i => {
          if (i.beerId !== beerId) return i;
          // Happy Hour: use the rate valid right now. If the keg is gone, keep the line's own rate.
          const price = tap
            ? resolveLinePrice(prev.happyHours, i, tap.pricePerPint)
            : { unitPrice: i.unitPrice, originalUnitPrice: i.originalUnitPrice, happyHourName: i.happyHourName };
          return withLinePrice(
            {
              ...i,
              qty: newQty,
              litersTotal: newQty * 0.5,
              total: newQty * price.unitPrice,
              costTotal: newQty * 0.5 * (tap?.costPerLiter ?? i.costTotal / i.litersTotal),
            },
            price,
          );
        });
      });
      return prev;
    });
  }, [cart, db.recipes, db.taps, db.happyHours, db.menuItems]);

  const setCartCustomer = useCallback((customerId: string) => {
    setCartCustomerId(customerId);
  }, []);

  // ----- Excise link: sending the Excise entries of liquor bills (only the bills this phone made) -----
  const dbRef = useRef(db);
  dbRef.current = db;
  const inFlight = useRef<Set<string>>(new Set());
  // Bills already handed to Excise in this session. Their state on screen may be a moment behind, so this
  // list (not the screen state) is what stops the same bill from being sent twice.
  const sentOnce = useRef<Set<string>>(new Set());

  const exciseFlush = useCallback(async () => {
    const dev = deviceId();
    // A bill left "sending" by an earlier session is not sure: it may or may not have reached Excise.
    const stale = dbRef.current.invoices.filter(i => i.excise?.state === 'sending' && i.excise.device === dev && !inFlight.current.has(i.id));
    if (stale.length > 0) {
      const ids = new Set(stale.map(i => i.id));
      setDb(prev => ({
        ...prev,
        invoices: prev.invoices.map(i =>
          ids.has(i.id) && i.excise
            ? { ...i, excise: { ...i.excise, state: 'unsure' as const, error: 'The app closed while sending. Check Excise > Daily sales.' } }
            : i,
        ),
      }));
    }
    const res = await flushExcise(dbRef.current.invoices.filter(i => !sentOnce.current.has(i.id)), dev, id => {
      inFlight.current.add(id);
      sentOnce.current.add(id);
      setDb(prev => ({
        ...prev,
        invoices: prev.invoices.map(i => (i.id === id && i.excise ? { ...i, excise: { ...i.excise, state: 'sending' as const } } : i)),
      }));
    });
    if (res.updates.length > 0) {
      setDb(prev => ({
        ...prev,
        invoices: prev.invoices.map(i => {
          const u = res.updates.find(x => x.invoiceId === i.id);
          if (!u || !i.excise) return i;
          const { error: _old, ...rest } = i.excise;
          return { ...i, excise: { ...rest, state: u.state, ...(u.rowIds ? { rowIds: u.rowIds } : {}), ...(u.error ? { error: u.error } : {}) } };
        }),
      }));
      res.updates.forEach(u => {
        inFlight.current.delete(u.invoiceId);
        // A failed send may be tried again; a sent or unsure bill must never be sent again by itself.
        if (u.state === 'pending') sentOnce.current.delete(u.invoiceId);
      });
    }
  }, []);

  const scheduleExciseFlush = useCallback(() => {
    setTimeout(() => {
      void exciseFlush();
    }, 300);
  }, [exciseFlush]);

  useEffect(() => {
    const tick = () => {
      void exciseFlush();
    };
    const timer = setInterval(tick, 30000);
    const first = setTimeout(tick, 3000);
    window.addEventListener('online', tick);
    return () => {
      clearInterval(timer);
      clearTimeout(first);
      window.removeEventListener('online', tick);
    };
  }, [exciseFlush]);

  // The owner decides what to do with a bill whose Excise entry is not sure.
  const fixUnsureExcise = useCallback(
    (invoiceId: string, action: 'saved' | 'resend') => {
      setDb(prev => ({
        ...prev,
        invoices: prev.invoices.map(i => {
          if (i.id !== invoiceId || i.excise?.state !== 'unsure') return i;
          const { error: _old, ...rest } = i.excise;
          return { ...i, excise: { ...rest, state: action === 'saved' ? ('saved' as const) : ('pending' as const), ...(action === 'saved' ? { rowIds: [] } : {}) } };
        }),
      }));
      if (action === 'resend') {
        sentOnce.current.delete(invoiceId);
        scheduleExciseFlush();
      }
    },
    [scheduleExciseFlush],
  );

  const processCheckout = useCallback((method: 'Cash' | 'Card' | 'Tab'): string | null => {
    if (dryDayBlocked(cart)) return null;
    if (cart.length === 0) {
      alert('Ticket is empty! Please add items first.');
      return null;
    }

    const custObj = db.customers.find(c => c.id === cartCustomerId);

    if (method === 'Tab' && !custObj) {
      alert('Please select or register a customer before placing an order on Tab!');
      return null;
    }

    const gst = buildInvoiceGst(cart, db.taps, custObj, db.menuItems);
    const subtotal = gst ? gst.taxableTotal : cart.reduce((acc, i) => acc + i.total, 0);
    // In simple tax mode, liquor is not taxed on top (its price is the final price).
    const tax = gst ? gst.taxTotal : Number((nonLiquorTotal(cart) * db.settings.taxRate).toFixed(2));
    const total = gst ? gst.grandTotal : Number((subtotal + tax).toFixed(2));


    if (method === 'Tab' && custObj) {
      const projected = (custObj.currentBalance || 0) + total;
      if (projected > custObj.tabLimit) {
        if (!confirm(`Warning: This sale will exceed ${custObj.name}'s credit limit (₹${custObj.tabLimit.toFixed(2)}). Current Tab: ₹${custObj.currentBalance.toFixed(2)}. Proceed anyway?`)) {
          return null;
        }
      }
    }

    const isPaid = method !== 'Tab';
    const invoiceId = genId('inv');
    // Liquor on the bill: work out its Excise entry now and use up the open-bottle ml on this phone.
    const exciseRes = makeExciseBlock(cart, readOpen(), exciseDateFor(new Date(), readCutoffHour()), deviceId());
    if (exciseRes) writeOpen(exciseRes.nextOpen);
    const newInvoice: Invoice = {
      id: invoiceId,
      invoiceNo: genInvoiceNo(),
      customerId: custObj ? custObj.id : '',
      customerName: custObj ? custObj.name : 'Walk-in Guest',
      items: cart.map(i => ({ ...i })),
      subtotal,
      tax,
      total,
      paidAmount: isPaid ? total : 0,
      balanceDue: isPaid ? 0 : total,
      paymentMethod: method,
      status: isPaid ? 'Paid' : 'Unpaid',
      timestamp: new Date().toISOString(),
      ...(gst ? { gst } : {}),
      ...(exciseRes ? { excise: exciseRes.block } : {}),
    };

    setDb(prev => {
      const newTaps = prev.taps.map(t => {
        const cartItem = cart.find(i => i.beerId === t.id);
        if (cartItem) {
          return { ...t, currentLiters: Math.max(0, t.currentLiters - cartItem.litersTotal) };
        }
        return t;
      });

      const newCustomers = prev.customers.map(c => {
        if (custObj && c.id === custObj.id) {
          return {
            ...c,
            totalSpent: (c.totalSpent || 0) + total,
            currentBalance: !isPaid ? (c.currentBalance || 0) + total : c.currentBalance,
          };
        }
        return c;
      });

      return {
        ...prev,
        taps: applyRecipeStock(newTaps, cart, 'cut'), // cocktail ingredients
        menuItems: applyMenuStock(prev.menuItems, cart, 'cut'), // menu items (food etc.)
        customers: newCustomers,
        invoices: [...prev.invoices, newInvoice],
      };
    });

    setCart([]);
    setCartCustomerId('');
    if (exciseRes) scheduleExciseFlush();
    return invoiceId;
  }, [cart, cartCustomerId, db.customers, db.settings.taxRate, db.taps, db.menuItems, scheduleExciseFlush]);

  // Gives the current ticket away free (complimentary). Not a sale: no GST, nothing added to cash/card/tab.
  const processComplimentary = useCallback(
    (input: { reason: string; guest?: string }, isOwner: boolean): { ok: boolean; message: string; invoiceId?: string } => {
      if (cart.length === 0) return { ok: false, message: 'Ticket is empty! Please add items first.' };
      if (dryDayBlocked(cart)) return { ok: false, message: 'Aaj dry day hai.' };
      const check = checkComplimentary({
        reason: input.reason,
        value: cartValue(cart),
        isOwner,
        settings: getCompSettings(db),
        staffGivenToday: staffCompValueToday(db.invoices),
      });
      if (!check.ok) return { ok: false, message: check.error };

      const custObj = db.customers.find(c => c.id === cartCustomerId);
      const invoice = buildComplimentaryInvoice({
        id: genId('inv'),
        invoiceNo: genInvoiceNo(),
        cart,
        customer: custObj,
        reason: input.reason,
        guest: input.guest,
        by: whoAmI(),
        byOwner: isOwner,
      });
      // A free peg or bottle is still liquor that left the bar: it goes to Excise like a sale.
      const exciseRes = makeExciseBlock(cart, readOpen(), exciseDateFor(new Date(), readCutoffHour()), deviceId());
      if (exciseRes) {
        writeOpen(exciseRes.nextOpen);
        invoice.excise = exciseRes.block;
      }
      const lines = cart;
      setDb(prev => ({
        ...prev,
        // Stock is cut exactly like a sale, so the stock numbers stay true.
        taps: applyRecipeStock(
          prev.taps.map(t => {
            const item = lines.find(i => i.beerId === t.id);
            return item ? { ...t, currentLiters: Math.max(0, t.currentLiters - item.litersTotal) } : t;
          }),
          lines,
          'cut',
        ),
        menuItems: applyMenuStock(prev.menuItems, lines, 'cut'),
        invoices: [...prev.invoices, invoice],
      }));
      setCart([]);
      setCartCustomerId('');
      if (exciseRes) scheduleExciseFlush();
      return { ok: true, message: 'Free drink bill saved.', invoiceId: invoice.id };
    },
    [cart, cartCustomerId, db.customers, db.invoices, db.compSettings, scheduleExciseFlush],
  );

  const saveCompSettings = useCallback((patch: Partial<CompSettings>) => {
    setDb(prev => ({ ...prev, compSettings: { ...getCompSettings(prev), ...patch } }));
  }, []);

  // Writes the "removed after KOT" entries (reason + who) into the log. The oldest are dropped past the limit.
  const logItemCancels = useCallback((entries: ItemCancel[]) => {
    if (entries.length === 0) return;
    setDb(prev => ({ ...prev, itemCancels: [...(prev.itemCancels ?? []), ...entries].slice(-MAX_CANCELS) }));
  }, []);

  // The owner writes down that a customer agreed (for customers saved before the consent box existed).
  const recordCustomerConsent = useCallback((id: string) => {
    const stamp = { at: new Date().toISOString(), by: whoAmI() };
    setDb(prev => ({ ...prev, customers: prev.customers.map(c => (c.id === id && !c.consent ? { ...c, consent: stamp } : c)) }));
  }, []);

  // Removes the customer and the personal details on their old bills and receipts (money records stay).
  const deleteCustomerData = useCallback(
    (id: string): { ok: boolean; message: string } => {
      const res = eraseCustomer(db, id);
      if (!res.ok) return { ok: false, message: res.error };
      setDb(prev => {
        const again = eraseCustomer(prev, id);
        return again.ok ? again.db : prev;
      });
      if (cartCustomerId === id) setCartCustomerId('');
      const kept = res.keptTaxBills > 0 ? ` ${res.keptTaxBills} GST tax bill(s) keep the buyer details as the law needs.` : '';
      return { ok: true, message: `Customer deleted. ${res.bills} bill(s) and ${res.payments} receipt(s) cleaned.${kept}` };
    },
    [db, cartCustomerId],
  );

  const savePrivacyContact = useCallback((patch: Partial<PrivacyContact>) => {
    setDb(prev => ({ ...prev, privacyContact: { name: '', email: '', phone: '', ...prev.privacyContact, ...patch } }));
  }, []);

  const quickPour = useCallback((tapId: string) => {
    if (dryDayBlocked()) return;
    setDb(prev => {
      const tap = prev.taps.find(t => t.id === tapId);
      if (!tap) return prev;
      if (tap.currentLiters < 0.5) {
        alert(`Keg on Tap #${tap.tapNumber} (${tap.name}) is depleted! Please restock keg.`);
        return prev;
      }

      const costPerPint = tap.costPerLiter * 0.5;
      // Happy Hour: a quick pour is also sold at the offer rate while an offer is live.
      const pourPrice = resolveLinePrice(prev.happyHours, { beerId: tap.id, unitPrice: tap.pricePerPint }, tap.pricePerPint);
      const lineItem = withLinePrice(
        {
          beerId: tap.id,
          beerName: tap.name,
          qty: 1,
          unitPrice: tap.pricePerPint,
          litersTotal: 0.5,
          costTotal: costPerPint,
          total: pourPrice.unitPrice,
        },
        pourPrice,
      );
      const gst = buildInvoiceGst([lineItem], prev.taps, undefined);
      const subtotal = gst ? gst.taxableTotal : pourPrice.unitPrice;
      const tax = gst ? gst.taxTotal : Number((pourPrice.unitPrice * prev.settings.taxRate).toFixed(2));
      const total = gst ? gst.grandTotal : Number((subtotal + tax).toFixed(2));

      const newInvoice: Invoice = {
        id: genId('inv'),
        invoiceNo: genInvoiceNo(),
        customerId: '',
        customerName: 'Walk-in Guest',
        items: [lineItem],
        subtotal,
        tax,
        total,
        paidAmount: total,
        balanceDue: 0,
        paymentMethod: 'Cash',
        status: 'Paid',
        timestamp: new Date().toISOString(),
        ...(gst ? { gst } : {}),
      };

      return {
        ...prev,
        taps: prev.taps.map(t => t.id === tapId ? { ...t, currentLiters: Math.max(0, t.currentLiters - 0.5) } : t),
        invoices: [...prev.invoices, newInvoice],
      };
    });
  }, []);

  const processTableCheckout = useCallback((items: CartItem[], method: 'Cash' | 'Card'): string | null => {
    if (dryDayBlocked(items)) return null;
    if (items.length === 0) return null;
    const invoiceId = genId('inv');
    // Liquor on the bill: work out its Excise entry now and use up the open-bottle ml on this phone.
    const exciseRes = makeExciseBlock(items, readOpen(), exciseDateFor(new Date(), readCutoffHour()), deviceId());
    if (exciseRes) writeOpen(exciseRes.nextOpen);
    setDb(prev => {
      const gst = buildInvoiceGst(items, prev.taps, undefined, prev.menuItems);
      const rawSubtotal = items.reduce((sum, item) => sum + item.total, 0);
      const subtotal = gst ? gst.taxableTotal : rawSubtotal;
      // In simple tax mode, liquor is not taxed on top (its price is the final price).
      const tax = gst ? gst.taxTotal : Number((nonLiquorTotal(items) * prev.settings.taxRate).toFixed(2));
      const total = gst ? gst.grandTotal : Number((subtotal + tax).toFixed(2));
      const invoice: Invoice = {
        id: invoiceId,
        invoiceNo: genInvoiceNo(),
        customerId: '',
        customerName: 'Walk-in Guest',
        items: items.map(item => ({ ...item })),
        subtotal,
        tax,
        total,
        paidAmount: total,
        balanceDue: 0,
        paymentMethod: method,
        status: 'Paid',
        timestamp: new Date().toISOString(),
        ...(gst ? { gst } : {}),
        ...(exciseRes ? { excise: exciseRes.block } : {}),
      };
      return {
        ...prev,
        taps: applyRecipeStock(
          prev.taps.map(tap => {
            const item = items.find(candidate => candidate.beerId === tap.id);
            return item ? { ...tap, currentLiters: Math.max(0, tap.currentLiters - item.litersTotal) } : tap;
          }),
          items, // cocktail ingredients
          'cut',
        ),
        menuItems: applyMenuStock(prev.menuItems, items, 'cut'),
        invoices: [...prev.invoices, invoice],
      };
    });
    if (exciseRes) scheduleExciseFlush();
    return invoiceId;
  }, [scheduleExciseFlush]);

  const saveRecipe = useCallback((data: RecipeInput): { ok: boolean; message: string } => {
    const name = data.name.trim();
    // The same item twice in one recipe is added up into one row.
    const merged = new Map<string, number>();
    for (const i of data.ingredients) {
      if (!i.tapId || !(i.ml > 0)) continue;
      merged.set(i.tapId, Math.round(((merged.get(i.tapId) || 0) + i.ml) * 100) / 100);
    }
    const ingredients: RecipeIngredient[] = Array.from(merged, ([tapId, ml]) => ({ tapId, ml }));
    const draft: Recipe = {
      id: data.id ?? genId('rcp'),
      name,
      price: Number(data.price) || 0,
      category: (data.category ?? '').trim(),
      ingredients,
      active: data.active,
      createdAt: new Date().toISOString(),
    };
    if (!recipeIsValid(draft)) {
      return { ok: false, message: 'Give the cocktail a name, a selling price and at least one ingredient with ml.' };
    }
    const list = db.recipes ?? [];
    if (list.some(r => r.id !== draft.id && r.name.trim().toLowerCase() === name.toLowerCase())) {
      return { ok: false, message: 'A cocktail with this name already exists.' };
    }
    setDb(prev => {
      const cur = prev.recipes ?? [];
      const exists = cur.some(r => r.id === draft.id);
      return {
        ...prev,
        recipes: exists
          ? cur.map(r => (r.id === draft.id ? { ...draft, createdAt: r.createdAt } : r))
          : [...cur, draft],
      };
    });
    return { ok: true, message: 'Cocktail saved.' };
  }, [db.recipes]);

  const deleteRecipe = useCallback((id: string) => {
    // Old bills keep their own copy of the recipe numbers, so deleting is safe for history.
    setDb(prev => ({ ...prev, recipes: (prev.recipes ?? []).filter(r => r.id !== id) }));
  }, []);

  const saveMenuItem = useCallback((data: MenuItemInput): { ok: boolean; message: string } => {
    const gstRate = data.gstRate === undefined || Number.isNaN(data.gstRate) ? undefined : Number(data.gstRate);
    const draft = {
      name: data.name.trim(),
      price: Number(data.price) || 0,
      cost: Number(data.cost) || 0,
      trackStock: !!data.trackStock,
      stock: Math.max(0, Number(data.stock) || 0),
      gstRate,
    };
    const problem = validateMenuItem(draft);
    if (problem) return { ok: false, message: problem };
    const list = db.menuItems ?? [];
    const id = data.id ?? genId('itm');
    if (list.some(i => i.id !== id && i.name.trim().toLowerCase() === draft.name.toLowerCase())) {
      return { ok: false, message: 'An item with this name already exists.' };
    }
    const item: MenuItem = {
      id,
      name: draft.name,
      price: draft.price,
      cost: draft.cost,
      category: (data.category || 'Food').trim().slice(0, 40),
      unit: (data.unit || 'piece').trim().slice(0, 20),
      trackStock: draft.trackStock,
      stock: draft.trackStock ? draft.stock : 0,
      lowStockAt: Math.max(0, Number(data.lowStockAt) || 0),
      ...((data.hsnCode ?? '').trim() ? { hsnCode: (data.hsnCode ?? '').trim() } : {}),
      ...(gstRate !== undefined ? { gstRate } : {}),
      active: data.active,
      createdAt: new Date().toISOString(),
    };
    // A stock figure typed into the form is a correction: tell the other phone the DIFFERENCE.
    const before = list.find(i => i.id === id);
    if (before && before.trackStock && item.trackStock && item.stock !== before.stock) queueStockDelta('menu', id, item.stock - before.stock);
    setDb(prev => {
      const cur = prev.menuItems ?? [];
      const exists = cur.some(i => i.id === id);
      return { ...prev, menuItems: exists ? cur.map(i => (i.id === id ? { ...item, createdAt: i.createdAt } : i)) : [...cur, item] };
    });
    return { ok: true, message: 'Item saved.' };
  }, [db.menuItems]);

  const deleteMenuItem = useCallback((id: string) => {
    // Old bills keep their own copy of the name and price, so history stays correct.
    setDb(prev => ({ ...prev, menuItems: (prev.menuItems ?? []).filter(i => i.id !== id) }));
  }, []);

  // Adds or removes pieces from the stock count (for example when a delivery comes).
  const adjustMenuStock = useCallback((id: string, delta: number) => {
    // Tell the other phone about this change (as "+5", not as a new total).
    if (dbRef.current.menuItems?.find(i => i.id === id)?.trackStock) queueStockDelta('menu', id, delta);
    setDb(prev => ({
      ...prev,
      menuItems: (prev.menuItems ?? []).map(i => (i.id === id && i.trackStock ? { ...i, stock: Math.max(0, (Number(i.stock) || 0) + delta) } : i)),
    }));
  }, []);

  const saveHappyHour = useCallback((data: HappyHourInput): { ok: boolean; message: string } => {
    const clean = {
      name: data.name.trim(),
      days: Array.from(new Set(data.days)).filter(d => d >= 0 && d <= 6).sort(),
      start: data.start,
      end: data.end,
      discountType: data.discountType,
      value: Number(data.value) || 0,
      appliesTo: data.appliesTo,
      itemIds: data.appliesTo === 'items' ? data.itemIds : [],
      active: data.active,
    };
    const problem = validateRule(clean);
    if (problem) return { ok: false, message: problem };
    const list = db.happyHours ?? [];
    const id = data.id ?? genId('hh');
    if (list.some(r => r.id !== id && r.name.trim().toLowerCase() === clean.name.toLowerCase())) {
      return { ok: false, message: 'A Happy Hour with this name already exists.' };
    }
    setDb(prev => {
      const cur = prev.happyHours ?? [];
      const exists = cur.some(r => r.id === id);
      const rule: HappyHourRule = { ...clean, id, createdAt: new Date().toISOString() };
      return {
        ...prev,
        happyHours: exists ? cur.map(r => (r.id === id ? { ...rule, createdAt: r.createdAt } : r)) : [...cur, rule],
      };
    });
    return { ok: true, message: 'Happy Hour saved.' };
  }, [db.happyHours]);

  const deleteHappyHour = useCallback((id: string) => {
    // Old bills keep their own copy of the happy hour name and rate, so history stays correct.
    setDb(prev => ({ ...prev, happyHours: (prev.happyHours ?? []).filter(r => r.id !== id) }));
  }, []);

  const saveCustomer = useCallback((data: CustomerInput) => {
    const gstFields = {
      customerType: data.customerType ?? ((data.gstin ?? '').trim() ? 'B2B' as const : 'B2C' as const),
      gstin: (data.gstin ?? '').trim().toUpperCase(),
      legalName: data.legalName ?? '',
      billingAddress: data.billingAddress ?? '',
      stateName: data.stateName ?? '',
      stateCode: data.stateCode ?? '',
    };
    setDb(prev => {
      if (data.id) {
        return {
          ...prev,
          customers: prev.customers.map(c =>
            c.id === data.id
              ? { ...c, name: data.name, phone: data.phone, email: data.email, tabLimit: data.tabLimit, ...gstFields, ...(!c.consent && data.consent ? { consent: { at: new Date().toISOString(), by: whoAmI() } } : {}) }
              : c
          ),
        };
      }
      const newCustomer: Customer = {
        id: genId('cust'),
        name: data.name,
        phone: data.phone,
        email: data.email,
        tabLimit: data.tabLimit,
        currentBalance: 0,
        totalSpent: 0,
        ...gstFields,
        ...(data.consent ? { consent: { at: new Date().toISOString(), by: whoAmI() } } : {}),
      };
      return { ...prev, customers: [...prev.customers, newCustomer] };
    });
  }, []);

  const saveBeer = useCallback((data: Partial<Tap> & { name: string; tapNumber: number }) => {
    // A keg level typed into the form is a correction: tell the other phone the DIFFERENCE.
    if (data.id) {
      const was = dbRef.current.taps.find(t => t.id === data.id);
      const diff = Math.round(((data.currentLiters ?? 0) - (was?.currentLiters ?? 0)) * 1000) / 1000;
      if (was && diff !== 0) queueStockDelta('tap', data.id, diff);
    }
    setDb(prev => {
      if (data.id) {
        return {
          ...prev,
          taps: prev.taps.map(t =>
            t.id === data.id ? {
              ...t,
              name: data.name,
              tapNumber: data.tapNumber,
              brewery: data.brewery ?? 'Craft House',
              style: data.style ?? 'Ale',
              abv: data.abv ?? 5.0,
              currentLiters: data.currentLiters ?? 0,
              capacityLiters: data.capacityLiters ?? 50,
              costPerLiter: data.costPerLiter ?? 3.0,
              pricePerPint: data.pricePerPint ?? 7.0,
              hsnCode: data.hsnCode ?? t.hsnCode,
              gstRate: data.gstRate ?? t.gstRate,
            } : t
          ),
        };
      }
      const newTap: Tap = {
        id: genId('tap'),
        tapNumber: data.tapNumber,
        name: data.name,
        brewery: data.brewery ?? 'Craft House',
        style: data.style ?? 'Ale',
        abv: data.abv ?? 5.0,
        costPerLiter: data.costPerLiter ?? 3.0,
        pricePerPint: data.pricePerPint ?? 7.0,
        currentLiters: data.currentLiters ?? 0,
        capacityLiters: data.capacityLiters ?? 50,
        supplierId: prev.suppliers[0]?.id ?? '',
        ...(data.hsnCode ? { hsnCode: data.hsnCode } : {}),
        ...(typeof data.gstRate === 'number' ? { gstRate: data.gstRate } : {}),
      };
      return { ...prev, taps: [...prev.taps, newTap] };
    });
  }, []);

  const saveSupplier = useCallback((data: Omit<Supplier, 'id'>) => {
    setDb(prev => ({
      ...prev,
      suppliers: [...prev.suppliers, { ...data, id: genId('sup') }],
    }));
  }, []);

  const saveExpense = useCallback((data: { title: string; category: string; amount: number; paymentMethod: string }) => {
    const newExpense: Expense = {
      id: genId('exp'),
      title: data.title,
      category: data.category,
      amount: data.amount,
      paymentMethod: data.paymentMethod,
      date: todayStr(),
    };
    setDb(prev => ({ ...prev, expenses: [...prev.expenses, newExpense] }));
  }, []);

  const deleteExpense = useCallback((id: string) => {
    setDb(prev => ({ ...prev, expenses: prev.expenses.filter(e => e.id !== id) }));
  }, []);

  const savePurchase = useCallback((data: { supplierId: string; beerId: string; kegQty: number; litersPerKeg: number; costPerLiter: number }) => {
    const totalVolume = data.kegQty * data.litersPerKeg;
    const totalCost = totalVolume * data.costPerLiter;
    const purchase: Purchase = {
      id: genPoNo(),
      supplierId: data.supplierId,
      beerId: data.beerId,
      kegQty: data.kegQty,
      litersAdded: totalVolume,
      costPerLiter: data.costPerLiter,
      totalCost,
      date: todayStr(),
      status: 'Received',
    };
    setDb(prev => ({
      ...prev,
      purchases: [...prev.purchases, purchase],
      taps: prev.taps.map(t =>
        t.id === data.beerId
          ? { ...t, currentLiters: t.currentLiters + totalVolume, costPerLiter: data.costPerLiter, supplierId: data.supplierId }
          : t
      ),
    }));
    alert(`Success! Purchase recorded. Added +${totalVolume.toFixed(1)} Liters to the selected tap.`);
  }, []);

  const savePayment = useCallback((data: { customerId: string; amount: number; paymentMethod: string; notes: string }) => {
    setDb(prev => {
      const cust = prev.customers.find(c => c.id === data.customerId);
      if (!cust) return prev;

      const payment: Payment = {
        id: genId('pay'),
        receiptNo: genReceiptNo(),
        customerId: cust.id,
        customerName: cust.name,
        amount: data.amount,
        paymentMethod: data.paymentMethod,
        notes: data.notes || `Settled tab balance (₹${data.amount.toFixed(2)})`,
        timestamp: new Date().toISOString(),
      };

      let remainingPaid = data.amount;
      const newInvoices = prev.invoices.map(inv => {
        if (inv.customerId === cust.id && inv.balanceDue > 0 && remainingPaid > 0) {
          if (remainingPaid >= inv.balanceDue) {
            remainingPaid -= inv.balanceDue;
            return { ...inv, paidAmount: inv.paidAmount + inv.balanceDue, balanceDue: 0, status: 'Paid' as const };
          } else {
            const paidNow = remainingPaid;
            remainingPaid = 0;
            return { ...inv, paidAmount: inv.paidAmount + paidNow, balanceDue: inv.balanceDue - paidNow, status: 'Partial' as const };
          }
        }
        return inv;
      });

      const newCustomers = prev.customers.map(c =>
        c.id === cust.id ? { ...c, currentBalance: Math.max(0, (c.currentBalance || 0) - data.amount) } : c
      );

      return {
        ...prev,
        payments: [...prev.payments, payment],
        invoices: newInvoices,
        customers: newCustomers,
      };
    });
  }, []);

  // Cancels a bill with a reason. The record of the cancel is saved first; only then does the bill go away.
  const voidInvoice = useCallback((invoiceId: string, reason: string): { ok: boolean; message: string } => {
    const inv = db.invoices.find(i => i.id === invoiceId);
    if (!inv) return { ok: false, message: 'This bill was not found. It may already be cancelled.' };
    const why = reason.trim();
    if (why.length < 3) return { ok: false, message: 'Please write a reason (at least 3 letters).' };
    if (inv.paymentMethod === 'Tab' && inv.paidAmount > 0) {
      return {
        ok: false,
        message: `This udhaar bill already has ₹${inv.paidAmount.toFixed(2)} paid against it, so it cannot be cancelled here. Keep the bill and settle it with the customer.`,
      };
    }
    // Liquor on the bill: the Excise entry can be taken back only when nothing else has changed since.
    if (inv.excise) {
      const chk = canReverse(inv.excise, readOpen(), deviceId());
      if (!chk.ok) return { ok: false, message: chk.error };
    }
    const saved = addVoidEntry({
      id: inv.id,
      invoiceNo: inv.invoiceNo,
      at: new Date().toISOString(),
      reason: why.slice(0, 200),
      by: whoAmI(),
      total: inv.total,
      paymentMethod: inv.paymentMethod,
      customerName: inv.customerName,
      local: true,
    });
    if (!saved) {
      return { ok: false, message: 'Could not save the cancel record on this phone, so the bill was not cancelled.' };
    }
    if (inv.excise) {
      // Give the open-bottle ml back, and remove the Excise rows that were already sent.
      writeOpen(restoreOpen(inv.excise, readOpen()));
      const sent = inv.excise.state === 'saved' ? (inv.excise.rowIds ?? []) : [];
      if (sent.length > 0) {
        writeDeletes([...readDeletes(), ...sent]);
        scheduleExciseFlush();
      }
    }
    setDb(prev => applyVoid(prev, invoiceId));
    return { ok: true, message: `Bill ${inv.invoiceNo} cancelled.` };
  }, [db, scheduleExciseFlush]);

  // Takes some items back from a bill. The record is saved first; only then does the bill change.
  const returnItems = useCallback((invoiceId: string, lines: { beerId: string; qty: number }[], reason: string): { ok: boolean; message: string } => {
    const why = reason.trim();
    if (why.length < 3) return { ok: false, message: 'Please write a reason (at least 3 letters).' };
    const plan = buildReturn(db, invoiceId, lines);
    if ('error' in plan) return { ok: false, message: plan.error };
    const inv = db.invoices.find(i => i.id === invoiceId);
    if (!inv) return { ok: false, message: 'This bill was not found.' };
    const stamp = Date.now();
    const saved = addReturnEntry({
      id: `ret-${stamp}`,
      creditNoteNo: `CN-${String(stamp).slice(-6)}`,
      invoiceId: inv.id,
      invoiceNo: inv.invoiceNo,
      at: new Date(stamp).toISOString(),
      reason: why.slice(0, 200),
      by: whoAmI(),
      customerName: inv.customerName,
      paymentMethod: inv.paymentMethod,
      lines: plan.lines,
      refundTotal: plan.refundTotal,
    });
    if (!saved) {
      return { ok: false, message: 'Could not save the return record on this phone, so nothing was changed.' };
    }
    setDb(prev => {
      const again = buildReturn(prev, invoiceId, lines);
      return 'error' in again ? prev : again.db;
    });
    const how = inv.paymentMethod === 'Tab'
      ? `₹${plan.refundTotal.toFixed(2)} has been reduced from the customer's tab.`
      : `Give ₹${plan.refundTotal.toFixed(2)} back to the customer (${inv.paymentMethod}).`;
    return { ok: true, message: `Return saved for ${inv.invoiceNo}. ${how}` };
  }, [db]);

  // Gives a discount on a bill that was just created. Only that bill (and the customer's totals) change; stock is untouched.
  // The check runs again on the latest data, so a discount that is not allowed is simply ignored.
  const applyDiscount = useCallback((invoiceId: string, input: DiscountInput, isOwner: boolean): void => {
    const by = whoAmI();
    setDb(prev => {
      const result = applyDiscountToDb(prev, invoiceId, input, { isOwner, by });
      return 'error' in result ? prev : result.db;
    });
  }, []);

  const restoreData = useCallback((data: AppData) => {
    setDb(data);
  }, []);

  const loadSample = useCallback(() => {
    setDb(resetToSample());
  }, []);

  const clearAll = useCallback(() => {
    setDb(clearAllData());
  }, []);

  // Adds the other phone's records (all at once, in one update).
  const mergeEvents = useCallback((events: PosEvent[]) => {
    // Liquor from the other phone used up (or gave back) open-bottle ml there: keep the ml here the same.
    const here = deviceId();
    const seen = new Map<string, Invoice['excise']>();
    let open = readOpen();
    let changedOpen = false;
    const shift = (block: NonNullable<Invoice['excise']>, sign: 1 | -1) => {
      for (const b of block.brands) {
        const next = Math.max(0, (open[b.brandId] ?? 0) + sign * (b.openAfter - b.openBefore));
        open = { ...open };
        if (next > 0) open[b.brandId] = next;
        else delete open[b.brandId];
        changedOpen = true;
      }
    };
    for (const ev of events) {
      const p: any = ev.payload;
      if (ev.kind === 'invoice' && p?.excise && p.excise.device !== here && !dbRef.current.invoices.some(i => i.id === p.id)) {
        seen.set(p.id, p.excise);
        shift(p.excise, 1);
      } else if (ev.kind === 'void' && p?.id) {
        const known = dbRef.current.invoices.find(i => i.id === p.id)?.excise ?? seen.get(p.id);
        if (known && known.device !== here) shift(known, -1);
      }
    }
    if (changedOpen) writeOpen(open);
    setDb(prev => events.reduce((cur, ev) => applyPosEvent(cur, ev), prev));
  }, []);

  // Changes to settings, prices, menu and rules made on the other phone
  const mergeCfg = useCallback((events: CfgEvent[]) => {
    setDb(prev => events.reduce((cur, ev) => applyCfgEvent(cur, ev), prev));
  }, []);

  useEffect(() => {
    storeBridge.merge = mergeEvents;
    storeBridge.mergeCfg = mergeCfg;
    return () => {
      storeBridge.merge = null;
      storeBridge.mergeCfg = null;
    };
  }, [mergeEvents, mergeCfg]);

  const value: StoreContextValue = {
    db, cart, currentView, modal, navigate, openModal, closeModal,
    clearCart, addToCart, addRecipeToCart, addMenuItemToCart, saveMenuItem, deleteMenuItem, adjustMenuStock, saveRecipe, deleteRecipe, saveHappyHour, deleteHappyHour, processComplimentary, saveCompSettings, logItemCancels, addLiquorToCart, flushExciseNow: exciseFlush, fixUnsureExcise, recordCustomerConsent, deleteCustomerData, savePrivacyContact, updateCartQty, setCartCustomer, cartCustomerId,
    processCheckout, processTableCheckout, quickPour, saveCustomer, saveBeer, saveSupplier,
    saveExpense, deleteExpense, savePurchase, savePayment, voidInvoice, returnItems, applyDiscount,
    restoreData, loadSample, clearAll,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}
