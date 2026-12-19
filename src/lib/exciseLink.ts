import { supabase } from '@/integrations/supabase/client';
import type { CartItem, ExciseBlock, Invoice } from '@/types';
import type { StockRow } from '@/lib/exciseSalesService';
import type { ExciseBrand } from '@/lib/exciseService';

/**
 * Liquor in the billing screen, linked to Excise.
 *
 * Spirits and bottled beer are sold in pegs or whole bottles. They are NOT kegs, so they come from your Excise
 * brand list. This file lets the main bill sell them and writes the Excise records the same way the Excise
 * Counter does:
 *   - A whole bottle sold counts as 1 bottle in Daily sales.
 *   - Pegs are taken from the OPEN bottle. When the open bottle runs out, a new bottle is opened and that
 *     counts as 1 bottle in Daily sales.
 *   - The ml left in each open bottle and the peg prices are the SAME ones the Excise Counter uses
 *     (same keys on this phone), so the two screens always agree.
 *
 * Nothing here changes the Excise Counter. If the internet is down the bill is still saved; the Excise entry
 * waits on the bill and is sent as soon as the phone is online.
 */

// ---------- the same storage keys as the Excise Counter ----------
export const CFG_KEY = 'taptrack_peg_cfg';
export const OPEN_KEY = 'taptrack_open_ml';
// ---------- keys used only by this link ----------
export const COST_KEY = 'pt_liquor_cost';
export const CUTOFF_KEY = 'pt_excise_cutoff_hour';
export const DEVICE_KEY = 'pt_device_id';
export const DELETE_KEY = 'pt_excise_deletes';
export const CATALOG_KEY = 'pt_liquor_catalog_cache';

export const DEFAULT_SIZES = [30, 60];

// ---------- line ids ----------
export const LIQUOR_PREFIX = 'exb:';
export const isLiquorLineId = (id: string | undefined | null): boolean =>
  typeof id === 'string' && id.startsWith(LIQUOR_PREFIX);
/** "b" means a whole bottle; a number means a peg of that many ml. */
export const liquorLineId = (brandId: string, kind: 'peg' | 'bottle', ml: number): string =>
  `${LIQUOR_PREFIX}${brandId}:${kind === 'bottle' ? 'b' : ml}`;
export const brandIdOfLine = (id: string): string => (isLiquorLineId(id) ? id.slice(LIQUOR_PREFIX.length).split(':')[0] : id);

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// ---------- reading what the Excise Counter saved on this phone (same rules as the Counter) ----------
export interface PegCfg {
  sizes: number[];
  prices: Record<string, Record<string, string>>;
}
export type OpenMap = Record<string, number>;

export function readCfg(): PegCfg {
  try {
    const raw = localStorage.getItem(CFG_KEY);
    const p: any = raw ? JSON.parse(raw) : null;
    const sizes: number[] = Array.isArray(p?.sizes)
      ? p.sizes.filter((n: any) => Number.isInteger(n) && n >= 5 && n <= 500).slice(0, 4)
      : [];
    const prices: PegCfg['prices'] = {};
    if (p && p.prices && typeof p.prices === 'object' && !Array.isArray(p.prices)) {
      for (const [bid, row] of Object.entries<any>(p.prices)) {
        if (row && typeof row === 'object' && !Array.isArray(row)) {
          const clean: Record<string, string> = {};
          for (const [k, v] of Object.entries<any>(row)) if (typeof v === 'string') clean[k] = v;
          prices[bid] = clean;
        }
      }
    }
    return { sizes: sizes.length > 0 ? sizes : DEFAULT_SIZES, prices };
  } catch {
    return { sizes: DEFAULT_SIZES, prices: {} };
  }
}

export function readOpen(): OpenMap {
  try {
    const raw = localStorage.getItem(OPEN_KEY);
    const p: any = raw ? JSON.parse(raw) : null;
    const out: OpenMap = {};
    if (p && typeof p === 'object' && !Array.isArray(p)) {
      for (const [k, v] of Object.entries<any>(p)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = Math.floor(v);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writeOpen(m: OpenMap): boolean {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify(m));
    return true;
  } catch {
    return false;
  }
}

/** Cost of one whole bottle, per brand, written by the owner on the Liquor page (rupees). */
export function readCosts(): Record<string, number> {
  try {
    const raw = localStorage.getItem(COST_KEY);
    const p: any = raw ? JSON.parse(raw) : null;
    const out: Record<string, number> = {};
    if (p && typeof p === 'object' && !Array.isArray(p)) {
      for (const [k, v] of Object.entries<any>(p)) if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeCosts(m: Record<string, number>): boolean {
  try {
    localStorage.setItem(COST_KEY, JSON.stringify(m));
    return true;
  } catch {
    return false;
  }
}

/** The hour (0 to 12) before which a sale still belongs to YESTERDAY's Excise day. 0 = normal calendar day. */
export function readCutoffHour(): number {
  try {
    const n = Number(localStorage.getItem(CUTOFF_KEY));
    return Number.isInteger(n) && n >= 0 && n <= 12 ? n : 0;
  } catch {
    return 0;
  }
}

export function writeCutoffHour(h: number): boolean {
  try {
    localStorage.setItem(CUTOFF_KEY, String(Math.max(0, Math.min(12, Math.floor(h) || 0))));
    return true;
  } catch {
    return false;
  }
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The Excise date of a sale. With a cutoff of 4, a sale at 1 AM belongs to the day before. */
export function exciseDateFor(now: Date, cutoffHour: number): string {
  const d = new Date(now.getTime());
  if (cutoffHour > 0 && d.getHours() < cutoffHour) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** An id for this phone/browser, so a bill is sent to Excise only by the phone that made it. */
export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = `dev_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return 'dev_unknown';
  }
}

// ---------- prices and the brand list ----------
/** The price (rupees) of a peg or a bottle: the one saved on the Excise Counter, else in proportion to the brand rate. */
export function priceFor(cfg: PegCfg, brandId: string, sizeMl: number, rate: number, kind: 'peg' | 'bottle', ml: number): number {
  const key = kind === 'bottle' ? 'b' : String(ml);
  const saved = cfg.prices[brandId]?.[key];
  let text: string;
  if (saved !== undefined && saved !== '') text = saved;
  else if (kind === 'bottle') text = String(rate);
  else if (sizeMl <= 0 || rate <= 0) text = '0';
  else text = String(Math.round((rate * ml) / sizeMl));
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 ? r2(n) : 0;
}

export interface LiquorBrand {
  brandId: string;
  name: string;
  category: string;
  sizeMl: number;
  /** Whole bottles in stock (received - sold), after the bills that are still waiting to be sent. */
  left: number;
  /** ml left in the open bottle. */
  openMl: number;
  bottlePrice: number;
  pegs: { ml: number; price: number }[];
  /** Cost of one whole bottle (rupees), 0 when the owner has not set it. */
  cost: number;
}

/** Bottles that were billed but are not yet in Excise (sending, waiting or unsure), per brand. */
export function pendingBottles(invoices: Pick<Invoice, 'excise'>[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const inv of invoices) {
    const e = inv.excise;
    if (!e || e.state === 'saved') continue;
    for (const r of e.rows) out[r.brand_id] = (out[r.brand_id] || 0) + r.bottles;
  }
  return out;
}

/** The brands the billing screen can sell. Brands never used are hidden unless `showAll`. */
export function buildCatalog(
  rows: StockRow[],
  brands: Pick<ExciseBrand, 'id' | 'rate'>[],
  cfg: PegCfg,
  open: OpenMap,
  costs: Record<string, number>,
  pending: Record<string, number>,
  showAll = false,
): LiquorBrand[] {
  const rateOf = new Map(brands.map(b => [b.id, Number(b.rate) || 0]));
  return rows
    .filter(r => showAll || r.received !== 0 || r.sold !== 0 || (open[r.brand_id] ?? 0) > 0)
    .map(r => {
      const rate = rateOf.get(r.brand_id) ?? 0;
      return {
        brandId: r.brand_id,
        name: r.name,
        category: r.category,
        sizeMl: r.size_ml,
        left: r.received - r.sold - (pending[r.brand_id] || 0),
        openMl: open[r.brand_id] ?? 0,
        bottlePrice: priceFor(cfg, r.brand_id, r.size_ml, rate, 'bottle', 0),
        pegs: cfg.sizes.map(ml => ({ ml, price: priceFor(cfg, r.brand_id, r.size_ml, rate, 'peg', ml) })),
        cost: costs[r.brand_id] ?? 0,
      };
    });
}

// ---------- bill lines ----------
export interface LiquorPick {
  brandId: string;
  name: string;
  sizeMl: number;
  kind: 'peg' | 'bottle';
  /** peg size in ml (ignored for a bottle) */
  ml: number;
  /** selling price of one peg or one bottle (rupees) */
  price: number;
  /** cost of one whole bottle (rupees), 0 if unknown */
  cost: number;
}

/** Cost of ONE piece (a peg is its share of the bottle). */
export function pieceCost(p: Pick<LiquorPick, 'kind' | 'ml' | 'sizeMl' | 'cost'>): number {
  if (!(p.cost > 0)) return 0;
  return p.kind === 'bottle' ? p.cost : p.sizeMl > 0 ? r2((p.cost * p.ml) / p.sizeMl) : 0;
}

/** The bill line for `qty` pegs or bottles. */
export function buildLiquorLine(p: LiquorPick, qty: number, price?: { unitPrice: number; originalUnitPrice?: number; happyHourName?: string }): CartItem {
  const unitPrice = price ? price.unitPrice : p.price;
  const line: CartItem = {
    beerId: liquorLineId(p.brandId, p.kind, p.ml),
    beerName: p.kind === 'bottle' ? `${p.name} ${p.sizeMl}ml bottle` : `${p.name} ${p.ml}ml peg`,
    qty,
    unitPrice,
    litersTotal: 0, // not a keg item
    costTotal: r2(pieceCost(p) * qty),
    total: r2(unitPrice * qty),
    exciseBrandId: p.brandId,
    pegMl: p.kind === 'bottle' ? 0 : p.ml,
    brandSizeMl: p.sizeMl,
  };
  if (price && price.originalUnitPrice !== undefined) {
    line.originalUnitPrice = price.originalUnitPrice;
    line.happyHourName = price.happyHourName;
  }
  return line;
}

export const liquorLines = <T extends { beerId: string }>(lines: T[]): T[] => lines.filter(l => isLiquorLineId(l.beerId));

/** Total of the liquor lines (these carry no GST/tax added on top: the price is the final price). */
export const liquorTotal = (lines: { beerId: string; total: number }[]): number =>
  r2(lines.reduce((s, l) => (isLiquorLineId(l.beerId) ? s + (Number(l.total) || 0) : s), 0));

/** Total of everything that is NOT liquor (tax in simple mode is charged only on these). */
export const nonLiquorTotal = (lines: { beerId: string; total: number }[]): number =>
  r2(lines.reduce((s, l) => (isLiquorLineId(l.beerId) ? s : s + (Number(l.total) || 0)), 0));

// ---------- stock left, remembered from the last time the Excise stock was loaded ----------
let stockLeft: Record<string, number> = {};
export const setStockLeft = (m: Record<string, number>) => {
  stockLeft = { ...m };
};
export const getStockLeft = (brandId: string): number | undefined => stockLeft[brandId];

// ---------- the Excise plan (same rules as the Excise Counter) ----------
export interface PlanLine {
  brandId: string;
  name: string;
  sizeMl: number;
  pegMl: number; // 0 = whole bottle
  qty: number;
}

export interface BrandPlan {
  brandId: string;
  name: string;
  sizeMl: number;
  whole: number;
  pegMl: number;
  openBefore: number;
  toOpen: number;
  openAfter: number;
  /** bottles written to Excise Daily sales */
  record: number;
}

export function linesToPlanLines(lines: { beerId: string; beerName: string; qty: number; exciseBrandId?: string; pegMl?: number; brandSizeMl?: number }[]): PlanLine[] {
  return liquorLines(lines)
    .filter(l => (Number(l.qty) || 0) > 0)
    .map(l => ({
      brandId: l.exciseBrandId ?? brandIdOfLine(l.beerId),
      name: l.beerName,
      sizeMl: Number(l.brandSizeMl) || 0,
      pegMl: Number(l.pegMl) || 0,
      qty: Number(l.qty) || 0,
    }));
}

export function makePlans(lines: PlanLine[], open: OpenMap): BrandPlan[] {
  const byBrand = new Map<string, PlanLine[]>();
  for (const l of lines) {
    if (l.qty <= 0) continue;
    const arr = byBrand.get(l.brandId) ?? [];
    arr.push(l);
    byBrand.set(l.brandId, arr);
  }
  const plans: BrandPlan[] = [];
  byBrand.forEach((ls, brandId) => {
    const size = ls[0].sizeMl;
    let whole = 0;
    let pegMl = 0;
    for (const l of ls) {
      if (l.pegMl <= 0) whole += l.qty;
      else pegMl += l.qty * l.pegMl;
    }
    const openBefore = open[brandId] ?? 0;
    let toOpen = 0;
    if (pegMl > 0 && size > 0 && pegMl > openBefore) toOpen = Math.ceil((pegMl - openBefore) / size);
    const openAfter = pegMl > 0 ? openBefore + toOpen * size - pegMl : openBefore;
    plans.push({ brandId, name: ls[0].name.replace(/ \d+ml (peg|bottle)$/, ''), sizeMl: size, whole, pegMl, openBefore, toOpen, openAfter, record: whole + toOpen });
  });
  return plans;
}

/** A message when some brand needs more bottles than the stock (counting bills not yet sent), else null. */
export function stockWarning(plans: BrandPlan[], left: (brandId: string) => number | undefined): string | null {
  const over = plans.filter(p => {
    const l = left(p.brandId);
    return l !== undefined && p.record > l;
  });
  if (over.length === 0) return null;
  return `${over.map(p => p.name).join(', ')}: needs more bottles than the stock in Excise.`;
}

// ---------- the Excise record kept on the bill ----------
/**
 * Works out what a bill with liquor does in Excise: the bottles to record and the open-bottle ml before/after.
 * Returns null when the bill has no liquor. Nothing is written here.
 */
export function makeExciseBlock(
  lines: { beerId: string; beerName: string; qty: number; exciseBrandId?: string; pegMl?: number; brandSizeMl?: number }[],
  open: OpenMap,
  date: string,
  device: string,
): { block: ExciseBlock; nextOpen: OpenMap } | null {
  const planLines = linesToPlanLines(lines);
  if (planLines.length === 0) return null;
  const plans = makePlans(planLines, open);
  const nextOpen: OpenMap = { ...open };
  for (const p of plans) {
    if (p.pegMl > 0) {
      if (p.openAfter > 0) nextOpen[p.brandId] = p.openAfter;
      else delete nextOpen[p.brandId];
    }
  }
  const rows = plans.filter(p => p.record > 0).map(p => ({ brand_id: p.brandId, bottles: p.record }));
  const block: ExciseBlock = {
    device,
    date,
    rows,
    brands: plans.filter(p => p.pegMl > 0).map(p => ({ brandId: p.brandId, name: p.name, openBefore: p.openBefore, openAfter: p.openAfter })),
    // Nothing to send when no bottle was opened (all pegs came from the open bottle).
    state: rows.length === 0 ? 'saved' : 'pending',
    ...(rows.length === 0 ? { rowIds: [] } : {}),
  };
  return { block, nextOpen };
}

export type ReverseCheck = { ok: true } | { ok: false; error: string };

/** Can this bill's Excise effect be undone safely right now? */
export function canReverse(block: ExciseBlock, open: OpenMap, thisDevice: string): ReverseCheck {
  if (block.device !== thisDevice) {
    return { ok: false, error: 'This bill has liquor and was made on another phone. Cancel it on that phone, so Excise stays correct.' };
  }
  if (block.state === 'sending') {
    return { ok: false, error: 'The Excise entry of this bill is being sent right now. Please wait a few seconds and try again.' };
  }
  if (block.state === 'unsure') {
    return { ok: false, error: 'The Excise entry of this bill is not sure (the app closed while sending). Open the Liquor & Excise page and fix it first.' };
  }
  const blocked = block.brands.find(b => (open[b.brandId] ?? 0) !== b.openAfter);
  if (blocked) {
    return {
      ok: false,
      error: `Another sale used the open ${blocked.name} bottle after this bill. Cancel the later bill first, or fix the ml under Excise → Counter → Prices.`,
    };
  }
  return { ok: true };
}

/** The open-bottle ml as it was before this bill. */
export function restoreOpen(block: ExciseBlock, open: OpenMap): OpenMap {
  const next: OpenMap = { ...open };
  for (const b of block.brands) {
    if (b.openBefore > 0) next[b.brandId] = b.openBefore;
    else delete next[b.brandId];
  }
  return next;
}

// ---------- the waiting list for deleting Excise rows (after a cancelled bill) ----------
export function readDeletes(): string[] {
  try {
    const raw = localStorage.getItem(DELETE_KEY);
    const p: any = raw ? JSON.parse(raw) : [];
    return Array.isArray(p) ? p.filter((x: any) => typeof x === 'string' && x) : [];
  } catch {
    return [];
  }
}

export function writeDeletes(ids: string[]): boolean {
  try {
    localStorage.setItem(DELETE_KEY, JSON.stringify(Array.from(new Set(ids))));
    return true;
  } catch {
    return false;
  }
}

// ---------- sending to Excise ----------
export interface SendUpdate {
  invoiceId: string;
  state: ExciseBlock['state'];
  rowIds?: string[];
  error?: string;
}

let sending = false;

/**
 * Sends the waiting Excise entries of THIS phone's bills, and deletes the rows of cancelled bills.
 * `markSending` is called before each network call so the bill cannot be cancelled in the middle of it.
 * Nothing here throws: a failure is reported in the returned updates and tried again later.
 */
export async function flushExcise(
  invoices: Pick<Invoice, 'id' | 'excise'>[],
  device: string,
  markSending: (invoiceId: string) => void,
  client: any = supabase,
): Promise<{ updates: SendUpdate[]; deleted: number; deleteError?: string }> {
  const updates: SendUpdate[] = [];
  let deleted = 0;
  let deleteError: string | undefined;
  if (sending) return { updates, deleted };
  sending = true;
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { updates, deleted };

    // 1) bills made here that are waiting
    for (const inv of invoices) {
      const e = inv.excise;
      if (!e || e.device !== device || e.state !== 'pending' || e.rows.length === 0) continue;
      markSending(inv.id);
      try {
        const payload = e.rows.map(r => ({ brand_id: r.brand_id, sale_date: e.date, bottles: r.bottles }));
        const res = await client.from('excise_daily_sales').insert(payload).select('id');
        if (res.error) throw new Error(res.error.message ?? String(res.error));
        const ids: string[] = Array.isArray(res.data) ? res.data.map((d: any) => String(d?.id ?? '')).filter(Boolean) : [];
        if (ids.length !== e.rows.length) {
          updates.push({ invoiceId: inv.id, state: 'unsure', error: 'Excise did not confirm all the entries. Check Excise → Daily sales.' });
        } else {
          updates.push({ invoiceId: inv.id, state: 'saved', rowIds: ids });
        }
      } catch (err: any) {
        updates.push({ invoiceId: inv.id, state: 'pending', error: String(err?.message ?? err).slice(0, 160) });
      }
    }

    // 2) rows of cancelled bills
    const ids = readDeletes();
    if (ids.length > 0) {
      try {
        const res = await client.from('excise_daily_sales').delete().in('id', ids).select('id');
        if (res.error) throw new Error(res.error.message ?? String(res.error));
        deleted = Array.isArray(res.data) ? res.data.length : 0;
        writeDeletes([]);
      } catch (err: any) {
        deleteError = String(err?.message ?? err).slice(0, 160);
      }
    }
    return { updates, deleted, deleteError };
  } finally {
    sending = false;
  }
}
