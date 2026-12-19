import { useState, useEffect, useMemo } from 'react';
import { useStore } from '@/store';
import { fmtMoney, fmtTime } from '@/utils';
import type { DiningTable, TableOrder, KotItem, KotRecord } from '@/types';
import { bestOffer, resolveLinePrice, withLinePrice } from '@/lib/happyHour';
import { hasUnsentChanges, mergeKotItems, moveTargets } from '@/lib/tableMove';
import { isMenuLineId, menuItemFor, menuLineId, menuShortage } from '@/lib/menuItems';
import { useLiquorCatalog } from '@/lib/useLiquorCatalog';
import {
  buildLiquorLine, getStockLeft, isLiquorLineId, linesToPlanLines, makePlans, nonLiquorTotal, pieceCost, readOpen, stockWarning,
  type LiquorBrand,
} from '@/lib/exciseLink';
import { CANCEL_REASONS, buildCancelEntries, reasonOk, removedItems } from '@/lib/itemCancels';
import { whoAmI } from '@/lib/voidLog';
import { genId } from '@/utils';
import * as svc from '@/lib/tablesKotService';
import { TableFormModal } from '@/modals/TableFormModal';
import { KotPrintModal } from '@/modals/KotPrintModal';
import { DiscountBox } from '@/components/DiscountBox';
import { ServiceChargeBox } from '@/components/ServiceChargeBox';
import { checkDiscount, checkServiceCharge, type DiscountInput } from '@/lib/billDiscount';
import { useOwnerAccess } from '@/lib/ownerAccess';
import { readCachedGstSettings } from '@/lib/gst';

const STATUS_CARD: Record<string, string> = {
  'Free': 'border-emerald-700/60 bg-emerald-950/30 hover:border-emerald-500',
  'Occupied': 'border-amber-600/60 bg-amber-950/30 hover:border-amber-500',
  'Bill Pending': 'border-rose-700/60 bg-rose-950/30 hover:border-rose-500',
};

const STATUS_BADGE: Record<string, string> = {
  'Free': 'bg-emerald-500/20 text-emerald-300 border border-emerald-700/50',
  'Occupied': 'bg-amber-500/20 text-amber-300 border border-amber-700/50',
  'Bill Pending': 'bg-rose-500/20 text-rose-300 border border-rose-700/50',
};

export function TablesKotView() {
  const { db, processTableCheckout, applyDiscount, openModal, logItemCancels } = useStore();
  const { isOwner } = useOwnerAccess();

  const [tables, setTables] = useState<DiningTable[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [order, setOrder] = useState<TableOrder | null>(null);
  const [kots, setKots] = useState<KotRecord[]>([]);
  const [draft, setDraft] = useState<KotItem[]>([]);
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  // Move / Merge panel
  const [moveOpen, setMoveOpen] = useState(false);
  // Reason asked when items that were already sent to the kitchen are removed
  const [cancelReason, setCancelReason] = useState('');
  const [cancelOther, setCancelOther] = useState('');
  const [cancelError, setCancelError] = useState('');

  const [tableModal, setTableModal] = useState<{ open: boolean; table: DiningTable | null }>({ open: false, table: null });
  const [printKot, setPrintKot] = useState<KotRecord | null>(null);

  // Optional discount and service charge for the bill that is being settled.
  const [discount, setDiscount] = useState<DiscountInput | null>(null);
  const [serviceCharge, setServiceCharge] = useState<number | null>(null);
  const [adjustKey, setAdjustKey] = useState(0);
  const resetAdjustments = () => {
    setDiscount(null);
    setServiceCharge(null);
    setAdjustKey(k => k + 1);
  };

  const selected = tables.find(t => t.id === selectedId) ?? null;

  const loadTables = async () => {
    try {
      setTables(await svc.fetchTables());
      setLoadError('');
    } catch (e: any) {
      setLoadError(e?.message ?? 'Failed to load tables');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTables();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const counts = useMemo(() => ({
    free: tables.filter(t => t.status === 'Free').length,
    occupied: tables.filter(t => t.status === 'Occupied').length,
    pending: tables.filter(t => t.status === 'Bill Pending').length,
  }), [tables]);

  const openTable = async (t: DiningTable) => {
    resetAdjustments();
    setSelectedId(t.id);
    setSearch('');
    setNote('');
    setOrder(null);
    setDraft([]);
    setKots([]);
    try {
      const o = await svc.fetchOpenOrder(t.id);
      if (o) {
        setOrder(o);
        setDraft(o.items.map(i => ({ ...i })));
        setKots(await svc.fetchOrderKots(o.id));
      }
    } catch (e: any) {
      alert(e?.message ?? 'Failed to open table');
    }
  };

  // ----- order item helpers -----
  const addItem = (tapId: string) => {
    const tap = db.taps.find(t => t.id === tapId);
    if (!tap) return;
    if (tap.currentLiters < 0.5) {
      alert(`${tap.name} is tapped out!`);
      return;
    }
    setDraft(prev => {
      const existing = prev.find(i => i.beerId === tapId);
      const newQty = (existing?.qty ?? 0) + 1;
      if (newQty * 0.5 > tap.currentLiters) {
        alert(`Keg me sirf ${tap.currentLiters.toFixed(1)}L bacha hai!`);
        return prev;
      }
      if (existing) {
        // Happy Hour: the line gets the rate valid right now (unchanged when no offer is live).
        return prev.map(i =>
          i.beerId === tapId ? withLinePrice({ ...i, qty: newQty }, resolveLinePrice(db.happyHours, i, tap.pricePerPint)) : i,
        );
      }
      const base = { beerId: tap.id, beerName: tap.name, qty: 1, unitPrice: tap.pricePerPint };
      return [...prev, withLinePrice(base, resolveLinePrice(db.happyHours, base, tap.pricePerPint))];
    });
  };

  // Food / menu items: counted in pieces, priced by the piece.
  const addMenuItem = (itemId: string) => {
    const item = (db.menuItems ?? []).find(i => i.id === itemId);
    if (!item || !item.active) return;
    const lineId = menuLineId(item.id);
    setDraft(prev => {
      const existing = prev.find(i => i.beerId === lineId);
      const newQty = (existing?.qty ?? 0) + 1;
      const short = menuShortage([{ beerId: lineId, qty: newQty }], db.menuItems);
      if (short) {
        alert(short);
        return prev;
      }
      const base = { beerId: lineId, beerName: item.name, qty: newQty, unitPrice: item.price };
      const priced = withLinePrice(existing ? { ...existing, qty: newQty } : base, resolveLinePrice(db.happyHours, base, item.price));
      return existing ? prev.map(i => (i.beerId === lineId ? priced : i)) : [...prev, priced];
    });
  };

  const setDraftQty = (beerId: string, qty: number) => {
    if (qty <= 0) {
      setDraft(prev => prev.filter(i => i.beerId !== beerId));
      return;
    }
    if (isLiquorLineId(beerId)) {
      const nextDraft = draft.map(i => (i.beerId === beerId ? { ...i, qty } : i));
      const grew = qty > (draft.find(i => i.beerId === beerId)?.qty ?? 0);
      if (grew) {
        const warn = stockWarning(makePlans(linesToPlanLines(nextDraft as any), readOpen()), getStockLeft);
        if (warn && !confirm(`${warn} Add anyway?`)) return;
      }
      setDraft(nextDraft);
      return;
    }
    if (isMenuLineId(beerId)) {
      const item = menuItemFor(beerId, db.menuItems);
      const short = menuShortage([{ beerId, qty }], db.menuItems);
      if (short) {
        alert(short);
        return;
      }
      setDraft(prev =>
        prev.map(i =>
          i.beerId === beerId
            ? item
              ? withLinePrice({ ...i, qty }, resolveLinePrice(db.happyHours, i, item.price))
              : { ...i, qty }
            : i,
        ),
      );
      return;
    }
    const tap = db.taps.find(t => t.id === beerId);
    if (tap && qty * 0.5 > tap.currentLiters) {
      alert(`Keg me sirf ${tap.currentLiters.toFixed(1)}L bacha hai!`);
      return;
    }
    setDraft(prev =>
      prev.map(i =>
        i.beerId === beerId
          ? tap
            ? withLinePrice({ ...i, qty }, resolveLinePrice(db.happyHours, i, tap.pricePerPint))
            : { ...i, qty }
          : i,
      ),
    );
  };

  const subtotal = draft.reduce((s, i) => s + i.qty * i.unitPrice, 0);
  // Liquor (pegs and bottles) is sold at its fixed price: no discount on it and no tax added on top.
  const eligibleTotal = nonLiquorTotal(draft.map(i => ({ beerId: i.beerId, total: i.qty * i.unitPrice })));
  const tax = Number((eligibleTotal * db.settings.taxRate).toFixed(2));
  const total = Number((subtotal + tax).toFixed(2));

  // The final bill: items, minus discount, plus service charge, then tax on that. Not offered on GST bills yet.
  const gstOn = readCachedGstSettings().gstEnabled;
  const discountCheck = discount && !gstOn ? checkDiscount(eligibleTotal, discount, isOwner) : null;
  const discountAmount = discountCheck && discountCheck.ok ? discountCheck.amount : 0;
  const netSubtotal = Number((subtotal - discountAmount).toFixed(2));
  const serviceCheck = serviceCharge && !gstOn ? checkServiceCharge(netSubtotal, serviceCharge) : null;
  const serviceAmount = serviceCheck && serviceCheck.ok ? serviceCheck.amount : 0;
  const billTaxable = Number((netSubtotal + serviceAmount).toFixed(2));
  const billTax = Number((((eligibleTotal - discountAmount) + serviceAmount) * db.settings.taxRate).toFixed(2));
  const billTotal = Number((billTaxable + billTax).toFixed(2));

  const filteredTaps = useMemo(() => {
    const q = search.toLowerCase();
    return db.taps.filter(t => t.name.toLowerCase().includes(q) || t.brewery.toLowerCase().includes(q) || t.style.toLowerCase().includes(q));
  }, [db.taps, search]);

  // Liquor (pegs and bottles) from the Excise brand list
  const liquor = useLiquorCatalog(db.invoices);
  const filteredLiquor = useMemo(() => {
    const q = search.toLowerCase();
    return liquor.catalog.filter(b => b.name.toLowerCase().includes(q) || (b.category ?? '').toLowerCase().includes(q));
  }, [liquor.catalog, search]);

  const addLiquor = (b: LiquorBrand, kind: 'peg' | 'bottle', ml: number, price: number) => {
    const pick = { brandId: b.brandId, name: b.name, sizeMl: b.sizeMl, kind, ml, price, cost: b.cost };
    const line = buildLiquorLine(pick, 1);
    const lineId = line.beerId;
    const existing = draft.find(i => i.beerId === lineId);
    const nextDraft = existing
      ? draft.map(i => (i.beerId === lineId ? { ...i, qty: i.qty + 1 } : i))
      : [...draft, { beerId: lineId, beerName: line.beerName, qty: 1, unitPrice: price, exciseBrandId: b.brandId, pegMl: line.pegMl, brandSizeMl: b.sizeMl, unitCost: pieceCost(pick) }];
    // Same as the Excise Counter: warn when the Excise stock is not enough, but you can still go ahead.
    const warn = stockWarning(makePlans(linesToPlanLines(nextDraft as any), readOpen()), getStockLeft);
    if (warn && !confirm(`${warn} Add anyway?`)) return;
    setDraft(nextDraft);
  };

  const filteredMenu = useMemo(() => {
    const q = search.toLowerCase();
    return (db.menuItems ?? []).filter(m => m.active && (m.name.toLowerCase().includes(q) || (m.category ?? '').toLowerCase().includes(q)));
  }, [db.menuItems, search]);

  // ----- actions -----
  const takeOrder = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const o = await svc.startOrder(selected.id);
      setOrder(o);
      setDraft([]);
      await loadTables();
    } catch (e: any) {
      alert(e?.message ?? 'Failed to start order');
    } finally {
      setBusy(false);
    }
  };

  // Items already sent to the kitchen that are being removed now (these need a reason).
  const removedNow = order ? removedItems(order.items, draft) : [];

  const sendToKitchen = async () => {
    if (!order || !selected) return;
    if (draft.length === 0) {
      alert('Pehle menu se items add karo!');
      return;
    }
    // Removing a sent item needs a reason, so the owner can see who removes what.
    const reason = cancelReason === 'Other' ? cancelOther : cancelReason;
    if (removedNow.length > 0 && !reasonOk(reason)) {
      setCancelError(cancelReason ? 'Please write the reason (at least 3 letters).' : 'Please choose why the items are being removed.');
      return;
    }
    setBusy(true);
    try {
      const kot = await svc.pushKot({
        orderId: order.id,
        tableId: selected.id,
        previousItems: order.items,
        finalItems: draft,
        note,
      });
      // The kitchen order went through, so write down what was removed, why, and by whom.
      if (removedNow.length > 0) {
        logItemCancels(buildCancelEntries({ removed: removedNow, table: selected.name, reason, by: whoAmI(), newId: () => genId('can') }));
      }
      setCancelReason('');
      setCancelOther('');
      setCancelError('');
      setOrder({ ...order, items: draft.map(i => ({ ...i })) });
      setKots(prev => [...prev, kot]);
      setPrintKot(kot);
      setNote('');
    } catch (e: any) {
      alert(e?.message ?? 'KOT failed');
    } finally {
      setBusy(false);
    }
  };

  const generateBill = async () => {
    if (!selected) return;
    if (!confirm(`Generate bill for ${selected.name}? Table "Bill Pending" ho jayega.`)) return;
    setBusy(true);
    try {
      await svc.updateTable(selected.id, { status: 'Bill Pending' });
      await loadTables();
    } catch (e: any) {
      alert(e?.message ?? 'Failed');
    } finally {
      setBusy(false);
    }
  };

  const backToOrder = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await svc.updateTable(selected.id, { status: 'Occupied' });
      resetAdjustments();
      await loadTables();
    } catch (e: any) {
      alert(e?.message ?? 'Failed');
    } finally {
      setBusy(false);
    }
  };

  const cancelOrder = async () => {
    if (!order || !selected) return;
    if (!confirm(`Cancel ${selected.name} ka order? Saare items hat jayenge.`)) return;
    setBusy(true);
    try {
      await svc.cancelOrder(order.id, selected.id);
      setOrder(null); setDraft([]); setKots([]); setSelectedId(null);
      await loadTables();
    } catch (e: any) {
      alert(e?.message ?? 'Failed');
    } finally {
      setBusy(false);
    }
  };

  // ----- move / merge this table's order -----
  const afterMove = async (dest: DiningTable) => {
    setMoveOpen(false);
    await loadTables();
    await openTable(dest);
  };

  const moveTable = async (dest: DiningTable) => {
    if (!order || !selected) return;
    if (hasUnsentChanges(order.items, draft)) {
      alert('Pehle "Send to Kitchen" dabao ya naye changes hata do, phir table badlo.');
      return;
    }
    if (!confirm(`${selected.name} ka poora order ${dest.name} pe move karein? ${selected.name} Free ho jayega.`)) return;
    setBusy(true);
    try {
      await svc.moveOrder(order.id, selected.id, dest.id, selected.status === 'Bill Pending' ? 'Bill Pending' : 'Occupied');
      await afterMove(dest);
    } catch (e: any) {
      alert(e?.message ?? 'Table move failed');
      await loadTables();
    } finally {
      setBusy(false);
    }
  };

  const mergeInto = async (dest: DiningTable) => {
    if (!order || !selected) return;
    if (hasUnsentChanges(order.items, draft)) {
      alert('Pehle "Send to Kitchen" dabao ya naye changes hata do, phir tables merge karo.');
      return;
    }
    setBusy(true);
    try {
      const targetOrder = await svc.fetchOpenOrder(dest.id);
      if (!targetOrder) {
        alert(`${dest.name} pe koi open order nahi mila. Table list refresh karke dobara try karo.`);
        await loadTables();
        return;
      }
      if (!confirm(`${selected.name} ko ${dest.name} me merge karein? Saare items ${dest.name} ke bill me chale jayenge aur ${selected.name} Free ho jayega.`)) return;
      await svc.mergeOrders({
        sourceOrderId: order.id,
        sourceTableId: selected.id,
        targetOrderId: targetOrder.id,
        targetItemsBefore: targetOrder.items,
        mergedItems: mergeKotItems(targetOrder.items, order.items),
      });
      await afterMove(dest);
    } catch (e: any) {
      alert(e?.message ?? 'Merge failed');
      await loadTables();
    } finally {
      setBusy(false);
    }
  };

  const settle = async (method: 'Cash' | 'Card') => {
    if (!order || !selected) return;
    if (draft.length === 0) {
      alert('Order me items nahi hain!');
      return;
    }
    if (!gstOn) {
      if (discount) {
        const check = checkDiscount(subtotal, discount, isOwner);
        if (!check.ok) {
          alert(check.error);
          return;
        }
      }
      if (serviceCharge) {
        const check = checkServiceCharge(netSubtotal, serviceCharge);
        if (!check.ok) {
          alert(check.error);
          return;
        }
      }
    }
    if (!confirm(`Settle ${selected.name} — ${fmtMoney(billTotal)} via ${method}? Invoice generate hogi.`)) return;
    setBusy(true);
    try {
      const items = draft.map(i => {
        const tap = db.taps.find(t => t.id === i.beerId);
        // A menu item (food etc.) uses no litres; its cost is the cost of the pieces.
        const menuItem = menuItemFor(i.beerId, db.menuItems);
        return {
          beerId: i.beerId,
          beerName: i.beerName,
          qty: i.qty,
          unitPrice: i.unitPrice,
          litersTotal: isMenuLineId(i.beerId) || isLiquorLineId(i.beerId) ? 0 : i.qty * 0.5,
          costTotal: isLiquorLineId(i.beerId)
            ? i.qty * (i.unitCost ?? 0)
            : isMenuLineId(i.beerId)
              ? i.qty * (menuItem?.cost ?? 0)
              : i.qty * 0.5 * (tap?.costPerLiter ?? 0),
          total: i.qty * i.unitPrice,
          ...(isLiquorLineId(i.beerId) ? { exciseBrandId: i.exciseBrandId, pegMl: i.pegMl, brandSizeMl: i.brandSizeMl } : {}),
          ...(i.originalUnitPrice !== undefined ? { originalUnitPrice: i.originalUnitPrice, happyHourName: i.happyHourName } : {}),
        };
      });
      const invoiceId = processTableCheckout(items, method);
      if (invoiceId) {
        if (!gstOn && (discount || serviceCharge)) {
          applyDiscount(
            invoiceId,
            {
              mode: discount?.mode ?? 'amount',
              value: discount?.value ?? 0,
              reason: discount?.reason ?? '',
              serviceChargePct: serviceCharge ?? undefined,
            },
            isOwner,
          );
        }
        resetAdjustments();
        await svc.settleOrder(order.id, selected.id, invoiceId);
        openModal('invoiceView', invoiceId);
        setOrder(null); setDraft([]); setKots([]); setSelectedId(null);
        await loadTables();
      }
    } catch (e: any) {
      alert(e?.message ?? 'Settle failed');
    } finally {
      setBusy(false);
    }
  };

  const saveTable = async (data: { name: string; seats: number }) => {
    setBusy(true);
    try {
      if (tableModal.table) {
        await svc.updateTable(tableModal.table.id, data);
      } else {
        await svc.createTable({ ...data, sortOrder: tables.length + 1 });
      }
      setTableModal({ open: false, table: null });
      await loadTables();
    } catch (e: any) {
      alert(e?.message ?? 'Save failed');
    } finally {
      setBusy(false);
    }
  };

  const removeTable = async (t: DiningTable) => {
    if (t.status !== 'Free') {
      alert('Table pe active order hai — pehle settle ya cancel karo!');
      return;
    }
    if (!confirm(`Delete table "${t.name}"?`)) return;
    setBusy(true);
    try {
      await svc.deleteTable(t.id);
      if (selectedId === t.id) { setSelectedId(null); setOrder(null); setDraft([]); setKots([]); }
      await loadTables();
    } catch (e: any) {
      alert(e?.message ?? 'Delete failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2 text-xs font-mono">
          <span className="px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-800/50">Free: {counts.free}</span>
          <span className="px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-800/50">Occupied: {counts.occupied}</span>
          <span className="px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-800/50">Bill Pending: {counts.pending}</span>
        </div>
        <button
          onClick={() => setTableModal({ open: true, table: null })}
          className="bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold px-4 py-2 rounded-lg text-sm transition flex items-center gap-2"
        >
          <i className="fa-solid fa-plus" /> Add Table
        </button>
      </div>

      {loadError && (
        <div className="p-4 rounded-xl border border-red-800 bg-red-950/40 text-red-200 text-sm">
          <i className="fa-solid fa-triangle-exclamation mr-2" />
          <b>Tables load nahi hue:</b> {loadError}
          <div className="mt-2 text-xs text-red-300">
            Solution: Supabase Dashboard → SQL Editor → neeche diya migration SQL run karo (Step 0), phir page refresh karo.
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Table grid */}
        <div className="lg:col-span-7">
          {loading ? (
            <div className="text-center py-16 text-zinc-500 text-sm">Loading tables...</div>
          ) : tables.length === 0 ? (
            <div className="text-center py-16 text-zinc-500 text-sm border border-dashed border-zinc-800 rounded-xl">
              <i className="fa-solid fa-utensils text-3xl mb-3 block opacity-40" />
              Koi table nahi hai. "Add Table" dabake shuru karo.
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {tables.map(t => (
                <div key={t.id} className={`relative rounded-xl border p-4 transition ${STATUS_CARD[t.status]} ${selectedId === t.id ? 'ring-2 ring-amber-500' : ''}`}>
                  <button type="button" onClick={() => openTable(t)} className="w-full text-left cursor-pointer">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="font-bold text-white">{t.name}</div>
                        <div className="text-[11px] text-zinc-400 mt-0.5"><i className="fa-solid fa-chair mr-1" />{t.seats} seats</div>
                      </div>
                      <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${STATUS_BADGE[t.status]}`}>{t.status}</span>
                    </div>
                    {t.status !== 'Free' && order && selectedId === t.id && (
                      <div className="mt-2 text-[11px] font-mono text-amber-300">Order open • {fmtTime(order.opened_at)}</div>
                    )}
                  </button>
                  <div className="absolute top-2 right-2 flex gap-1 opacity-0 hover:opacity-100 focus-within:opacity-100 transition mt-6">
                    <button onClick={() => setTableModal({ open: true, table: t })} title="Edit table" className="w-6 h-6 rounded bg-zinc-800 text-zinc-300 text-[10px] hover:bg-zinc-700">
                      <i className="fa-solid fa-pen" />
                    </button>
                    <button onClick={() => removeTable(t)} title="Delete table" className="w-6 h-6 rounded bg-zinc-800 text-red-400 text-[10px] hover:bg-red-950">
                      <i className="fa-solid fa-trash" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Order panel */}
        <div className="lg:col-span-5 bg-zinc-900/90 border border-zinc-800 rounded-xl p-4 lg:sticky lg:top-0">
          {!selected ? (
            <div className="text-center py-16 text-zinc-500 text-xs">
              <i className="fa-solid fa-arrow-pointer text-3xl mb-3 block opacity-40" />
              Order lene ke liye kisi table pe click karo
            </div>
          ) : !order ? (
            <div className="text-center py-10">
              <div className="font-bold text-white text-lg">{selected.name}</div>
              <div className="text-xs text-zinc-400 mt-1 mb-5">{selected.seats} seats • Free</div>
              <button onClick={takeOrder} disabled={busy} className="bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold px-6 py-2.5 rounded-lg text-sm transition">
                <i className="fa-solid fa-receipt mr-2" />Take Order
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
                <div>
                  <div className="font-bold text-white">{selected.name}</div>
                  <div className="text-[11px] text-zinc-400 font-mono">Opened {fmtTime(order.opened_at)} • <span className={selected.status === 'Bill Pending' ? 'text-rose-400 font-bold' : 'text-amber-400 font-bold'}>{selected.status}</span></div>
                </div>
                <div className="flex items-center gap-3">
                  <button onClick={() => setMoveOpen(o => !o)} disabled={busy} className="text-[11px] text-amber-400 hover:underline disabled:opacity-50">Move / Merge</button>
                  <button onClick={cancelOrder} disabled={busy} className="text-[11px] text-red-400 hover:underline disabled:opacity-50">Cancel Order</button>
                </div>
              </div>

              {moveOpen && (() => {
                const { free, occupied } = moveTargets(tables, selected.id);
                const canMerge = selected.status === 'Occupied';
                return (
                  <div className="p-3 rounded-xl bg-zinc-950/70 border border-zinc-800 space-y-3 text-xs">
                    <div className="font-bold text-white">Move or merge {selected.name}</div>
                    <div className="space-y-1.5">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-mono">Move to a free table</div>
                      {free.length === 0 ? (
                        <div className="text-zinc-500 text-[11px]">No free table right now.</div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {free.map(t => (
                            <button key={t.id} onClick={() => moveTable(t)} disabled={busy} className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold">
                              Move to {t.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-mono">Merge into a table that has an order</div>
                      {!canMerge ? (
                        <div className="text-zinc-500 text-[11px]">Bill is already generated for this table. Press back to order first to merge.</div>
                      ) : occupied.length === 0 ? (
                        <div className="text-zinc-500 text-[11px]">No other table has an open order.</div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {occupied.map(t => (
                            <button key={t.id} onClick={() => mergeInto(t)} disabled={busy} className="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold">
                              Merge into {t.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <p className="text-[10px] text-zinc-500">Items already sent to the kitchen are not sent again. Send new items to the kitchen first, then move or merge.</p>
                  </div>
                );
              })()}

              {selected.status === 'Bill Pending' ? (
                <>
                  <div className="p-4 rounded-xl bg-rose-950/30 border border-rose-900/50 space-y-1.5 text-sm">
                    <div className="text-rose-300 font-bold text-xs uppercase tracking-wider font-mono mb-2">Bill Ready</div>
                    <div className="flex justify-between text-zinc-400 text-xs"><span>Items</span><span className="font-mono">{draft.reduce((s, i) => s + i.qty, 0)}</span></div>
                    <div className="flex justify-between text-zinc-400 text-xs"><span>Subtotal</span><span className="font-mono">{fmtMoney(subtotal)}</span></div>
                    <DiscountBox
                      key={`d-${adjustKey}`}
                      subtotal={subtotal}
                      isOwner={isOwner}
                      blockedReason={gstOn ? 'Discount and service charge are not available on GST bills yet.' : undefined}
                      onChange={setDiscount}
                    />
                    {discountAmount > 0 && (
                      <div className="flex justify-between text-emerald-400 text-xs"><span>Discount</span><span className="font-mono">-{fmtMoney(discountAmount)}</span></div>
                    )}
                    <ServiceChargeBox
                      key={`s-${adjustKey}`}
                      base={netSubtotal}
                      disabled={gstOn}
                      onChange={setServiceCharge}
                    />
                    {serviceAmount > 0 && (
                      <div className="flex justify-between text-zinc-300 text-xs"><span>Service charge ({serviceCharge}%)</span><span className="font-mono">+{fmtMoney(serviceAmount)}</span></div>
                    )}
                    <div className="flex justify-between text-zinc-400 text-xs"><span>Tax ({(db.settings.taxRate * 100).toFixed(1)}%)</span><span className="font-mono">{fmtMoney(billTax)}</span></div>
                    <div className="flex justify-between text-white font-bold pt-1 border-t border-rose-900/50"><span>Total</span><span className="font-mono text-amber-400">{fmtMoney(billTotal)}</span></div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => settle('Cash')} disabled={busy} className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold py-2.5 rounded-lg text-sm transition"><i className="fa-solid fa-money-bill mr-1" /> Cash</button>
                    <button onClick={() => settle('Card')} disabled={busy} className="bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold py-2.5 rounded-lg text-sm transition"><i className="fa-solid fa-credit-card mr-1" /> Card</button>
                  </div>
                  <button onClick={backToOrder} disabled={busy} className="w-full bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-300 py-2 rounded-lg text-sm transition">Back to Order (edit)</button>
                </>
              ) : (
                <>
                  {/* Menu */}
                  <div>
                    <div className="flex items-center gap-2 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 mb-2">
                      <i className="fa-solid fa-magnifying-glass text-zinc-500 text-xs" />
                      <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search menu (POS products)..." className="bg-transparent text-xs w-full outline-none text-zinc-200" />
                    </div>
                    <div className="grid grid-cols-2 gap-2 max-h-44 overflow-y-auto scrollbar-thin pr-1">
                      {filteredTaps.map(t => {
                        const out = t.currentLiters < 0.5;
                        return (
                          <button key={t.id} type="button" disabled={out} onClick={() => addItem(t.id)}
                            className={`p-2 rounded-lg border text-left text-[11px] transition ${out ? 'opacity-40 border-red-900/40 cursor-not-allowed' : 'bg-zinc-950/70 border-zinc-800 hover:border-amber-500/60 cursor-pointer'}`}>
                            <div className="font-bold text-zinc-200 truncate">{t.name}</div>
                            <div className="flex justify-between mt-1 font-mono">
                              <span className="text-amber-400">
                                {(() => {
                                  const o = bestOffer(db.happyHours, t.id, t.pricePerPint);
                                  return o ? (
                                    <>
                                      <span className="line-through text-zinc-500 mr-1">{fmtMoney(t.pricePerPint)}</span>
                                      <span className="text-emerald-400">{fmtMoney(o.price)}</span>
                                    </>
                                  ) : (
                                    fmtMoney(t.pricePerPint)
                                  );
                                })()}
                              </span>
                              <span className={t.currentLiters < 5 ? 'text-red-400' : 'text-zinc-500'}>{t.currentLiters.toFixed(0)}L</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    {filteredMenu.length > 0 && (
                      <>
                        <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono mt-3 mb-1.5">Food &amp; items</div>
                        <div className="grid grid-cols-2 gap-2 max-h-44 overflow-y-auto scrollbar-thin pr-1">
                          {filteredMenu.map(m => {
                            const out = m.trackStock && m.stock <= 0;
                            const offer = bestOffer(db.happyHours, menuLineId(m.id), m.price);
                            return (
                              <button key={m.id} type="button" disabled={out} onClick={() => addMenuItem(m.id)}
                                className={`p-2 rounded-lg border text-left text-[11px] transition ${out ? 'opacity-40 border-red-900/40 cursor-not-allowed' : 'bg-zinc-950/70 border-zinc-800 hover:border-lime-500/60 cursor-pointer'}`}>
                                <div className="font-bold text-zinc-200 truncate">{m.name}</div>
                                <div className="flex justify-between mt-1 font-mono">
                                  <span className="text-amber-400">
                                    {offer ? (
                                      <>
                                        <span className="line-through text-zinc-500 mr-1">{fmtMoney(m.price)}</span>
                                        <span className="text-emerald-400">{fmtMoney(offer.price)}</span>
                                      </>
                                    ) : (
                                      fmtMoney(m.price)
                                    )}
                                  </span>
                                  {m.trackStock && <span className={m.stock <= m.lowStockAt ? 'text-red-400' : 'text-zinc-500'}>{m.stock}</span>}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                    {filteredLiquor.length > 0 && (
                      <>
                        <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono mt-3 mb-1.5">
                          Liquor {liquor.offline && <span className="text-amber-300 normal-case">(no internet: last saved stock)</span>}
                        </div>
                        <div className="space-y-1.5 max-h-52 overflow-y-auto scrollbar-thin pr-1">
                          {filteredLiquor.map(b => (
                            <div key={b.brandId} className="p-2 rounded-lg border border-zinc-800 bg-zinc-950/70 text-[11px]">
                              <div className="flex justify-between gap-2">
                                <span className="font-bold text-zinc-200 truncate">{b.name} <span className="text-zinc-500">{b.sizeMl}ml</span></span>
                                <span className={`font-mono ${b.left <= 0 && b.openMl <= 0 ? 'text-red-400' : 'text-zinc-500'}`}>{b.left}{b.openMl > 0 ? ` +${b.openMl}ml` : ''}</span>
                              </div>
                              <div className="flex flex-wrap gap-1 mt-1">
                                {b.pegs.map(p => (
                                  <button key={p.ml} type="button" disabled={p.price <= 0} onClick={() => addLiquor(b, 'peg', p.ml, p.price)}
                                    className="px-2 py-1 rounded bg-purple-600/20 hover:bg-purple-600/40 disabled:opacity-40 border border-purple-500/30 text-purple-100 font-semibold">
                                    {p.ml}ml {fmtMoney(p.price)}
                                  </button>
                                ))}
                                <button type="button" disabled={b.bottlePrice <= 0} onClick={() => addLiquor(b, 'bottle', 0, b.bottlePrice)}
                                  className="px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/40 disabled:opacity-40 border border-amber-500/30 text-amber-100 font-semibold">
                                  Bottle {fmtMoney(b.bottlePrice)}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Draft order */}
                  <div className="space-y-1.5 max-h-48 overflow-y-auto scrollbar-thin">
                    {draft.length === 0 ? (
                      <div className="text-center py-4 text-zinc-500 text-[11px]">Menu se items add karo, phir "Send to Kitchen" dabao</div>
                    ) : draft.map(i => (
                      <div key={i.beerId} className="p-2 rounded-lg bg-zinc-950/70 border border-zinc-800 flex items-center justify-between text-xs">
                        <div className="flex-1 pr-2 min-w-0">
                          <div className="font-bold text-zinc-200 truncate">{i.beerName}</div>
                          <div className="text-[10px] text-zinc-400 font-mono">
                            {fmtMoney(i.unitPrice)}/pt
                            {i.originalUnitPrice !== undefined && (
                              <span className="ml-1 text-emerald-400">
                                HAPPY HOUR <span className="line-through text-zinc-500">{fmtMoney(i.originalUnitPrice)}</span>
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="flex items-center bg-zinc-900 border border-zinc-700 rounded-md">
                            <button onClick={() => setDraftQty(i.beerId, i.qty - 1)} className="px-2 py-1 text-zinc-400 hover:text-white">-</button>
                            <span className="px-1.5 font-mono text-[11px] font-bold text-amber-400">{i.qty}</span>
                            <button onClick={() => setDraftQty(i.beerId, i.qty + 1)} className="px-2 py-1 text-zinc-400 hover:text-white">+</button>
                          </div>
                          <span className="font-mono font-bold text-white w-16 text-right">{fmtMoney(i.qty * i.unitPrice)}</span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <input value={note} onChange={e => setNote(e.target.value)} placeholder="Kitchen note (optional)..." className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-200 outline-none focus:border-amber-500" />

                  <div className="flex justify-between text-xs text-zinc-400 pt-1">
                    <span>Subtotal <span className="text-zinc-500">+ tax {(db.settings.taxRate * 100).toFixed(1)}%</span></span>
                    <span className="font-mono text-zinc-200">{fmtMoney(total)}</span>
                  </div>

                  {removedNow.length > 0 && (
                    <div className="p-3 rounded-xl bg-zinc-950/70 border border-orange-900/60 space-y-2">
                      <div className="text-[11px] text-orange-300 font-semibold">
                        Removing: {removedNow.map(i => `${i.qty} x ${i.beerName}`).join(', ')}. Why?
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[...CANCEL_REASONS, 'Other'].map(r => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => {
                              setCancelReason(r);
                              setCancelError('');
                            }}
                            className={`px-2.5 py-1 text-[11px] rounded font-semibold ${
                              cancelReason === r ? 'bg-orange-500 text-zinc-950' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                      {cancelReason === 'Other' && (
                        <input
                          value={cancelOther}
                          onChange={e => setCancelOther(e.target.value)}
                          placeholder="Write the reason"
                          className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-200 outline-none focus:border-orange-500"
                        />
                      )}
                      {cancelError && <div className="text-[11px] text-red-300">{cancelError}</div>}
                    </div>
                  )}

                  <button onClick={sendToKitchen} disabled={busy || draft.length === 0} className="w-full bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-bold py-2.5 rounded-lg text-sm transition">
                    <i className="fa-solid fa-kitchen-set mr-2" />Send to Kitchen (KOT)
                  </button>
                  <button onClick={generateBill} disabled={busy || draft.length === 0} className="w-full bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-zinc-200 font-semibold py-2 rounded-lg text-sm transition">
                    <i className="fa-solid fa-file-invoice-dollar mr-2" />Generate Bill
                  </button>
                </>
              )}

              {/* KOT history */}
              {kots.length > 0 && (
                <div className="pt-3 border-t border-zinc-800">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-mono mb-2">KOT History</div>
                  <div className="space-y-1.5 max-h-32 overflow-y-auto scrollbar-thin">
                    {kots.map(k => (
                      <div key={k.id} className="flex items-center justify-between text-[11px] bg-zinc-950/60 border border-zinc-800 rounded-lg px-2.5 py-1.5">
                        <span className="font-mono text-zinc-300">
                          <span className="text-amber-400 font-bold">#{k.kot_no}</span> {k.type} • {k.items.reduce((s, i) => s + i.qty, 0)} items • {fmtTime(k.created_at)}
                        </span>
                        <button onClick={() => setPrintKot(k)} className="text-zinc-400 hover:text-amber-400" title="Reprint"><i className="fa-solid fa-print" /></button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <TableFormModal open={tableModal.open} table={tableModal.table} onClose={() => setTableModal({ open: false, table: null })} onSave={saveTable} />
      {printKot && selected && <KotPrintModal kot={printKot} tableName={selected.name} onClose={() => setPrintKot(null)} />}
    </div>
  );
}
