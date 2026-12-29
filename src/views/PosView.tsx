import { useState, useMemo, useEffect } from 'react';
import { useStore } from '@/store';
import { fmtMoney } from '@/utils';
import { DiscountBox } from '@/components/DiscountBox';
import { ServiceChargeBox } from '@/components/ServiceChargeBox';
import { checkDiscount, checkServiceCharge, type DiscountInput } from '@/lib/billDiscount';
import { useOwnerAccess } from '@/lib/ownerAccess';
import { readCachedGstSettings } from '@/lib/gst';
import { CreditGuardBox } from '@/components/CreditGuardBox';
import { checkCredit, creditBlockMessage } from '@/lib/creditLimit';
import { tr } from '@/i18n/engine';
import { maxServings, recipeIsValid, recipeLineId } from '@/lib/cocktails';
import { isLowStock, isMenuLineId, menuLineId } from '@/lib/menuItems';
import { useLiquorCatalog } from '@/lib/useLiquorCatalog';
import { isLiquorLineId, liquorLineId, nonLiquorTotal, type LiquorBrand } from '@/lib/exciseLink';
import { bestOffer, fmt12, liveRules } from '@/lib/happyHour';
import { COMP_REASONS, cartCost, cartValue } from '@/lib/complimentary';
import { DryDayCard } from '@/components/DryDayCard';
import { ComboCard } from '@/components/ComboCard';

const CATEGORIES = ['all', 'IPA', 'Stout', 'Lager', 'Wheat'];

/** Shows the normal price crossed out and the Happy Hour price next to it (only while an offer is live). */
function PriceTag({ base, price }: { base: number; price?: number }) {
  if (price === undefined) return <>{fmtMoney(base)}</>;
  return (
    <>
      <span className="line-through text-zinc-500 mr-1 font-normal">{fmtMoney(base)}</span>
      <span className="text-emerald-400">{fmtMoney(price)}</span>
    </>
  );
}

export function PosView() {
  const { db, cart, addToCart, addRecipeToCart, updateCartQty, clearCart, setCartCustomer, cartCustomerId, processCheckout, applyDiscount, openModal, processComplimentary, addMenuItemToCart, addLiquorToCart } = useStore();
  const { isOwner } = useOwnerAccess();
  const [discount, setDiscount] = useState<DiscountInput | null>(null);
  const [serviceCharge, setServiceCharge] = useState<number | null>(null);
  const [discountKey, setDiscountKey] = useState(0);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  // The grid shows beer taps (as before) or the cocktail recipes.
  const [menu, setMenu] = useState<'taps' | 'cocktails' | 'items' | 'liquor'>('taps');
  // Re-check the clock every 30 seconds so Happy Hour prices switch on and off by themselves.
  const [, setClockTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setClockTick(n => n + 1), 30000);
    return () => clearInterval(t);
  }, []);
  const nowDate = new Date();
  const liveOffers = liveRules(db.happyHours, nowDate);

  const filtered = useMemo(() => {
    return db.taps.filter(t => {
      const matchSearch = t.name.toLowerCase().includes(search.toLowerCase()) || t.brewery.toLowerCase().includes(search.toLowerCase()) || t.style.toLowerCase().includes(search.toLowerCase());
      const matchCat = category === 'all' || t.style.toLowerCase().includes(category.toLowerCase());
      return matchSearch && matchCat;
    });
  }, [db.taps, search, category]);

  // Liquor (pegs and bottles) from the Excise brand list. Only loaded when the Liquor tab is used.
  const liquor = useLiquorCatalog(db.invoices);
  const liquorList = useMemo(() => {
    const q = search.toLowerCase();
    return liquor.catalog.filter(b => b.name.toLowerCase().includes(q) || (b.category ?? '').toLowerCase().includes(q));
  }, [liquor.catalog, search]);
  const pickOf = (b: LiquorBrand, kind: 'peg' | 'bottle', ml: number, price: number) => ({
    brandId: b.brandId, name: b.name, sizeMl: b.sizeMl, kind, ml, price, cost: b.cost,
  });

  const menuList = useMemo(() => {
    const q = search.toLowerCase();
    return (db.menuItems ?? []).filter(i => i.active && (i.name.toLowerCase().includes(q) || (i.category ?? '').toLowerCase().includes(q)));
  }, [db.menuItems, search]);

  const cocktails = useMemo(() => {
    const q = search.toLowerCase();
    return (db.recipes ?? []).filter(
      r => r.active && recipeIsValid(r) && (r.name.toLowerCase().includes(q) || (r.category ?? '').toLowerCase().includes(q)),
    );
  }, [db.recipes, search]);

  const subtotal = cart.reduce((s, i) => s + i.total, 0);
  // Discount is not offered on GST bills yet (their tax and e-invoice records need a separate step).
  const gstOn = readCachedGstSettings().gstEnabled;
  // Liquor (pegs and bottles) is sold at its fixed price: no discount on it and no tax added on top.
  const eligibleTotal = nonLiquorTotal(cart);
  const discountCheck = discount && !gstOn ? checkDiscount(eligibleTotal, discount, isOwner) : null;
  const discountAmount = discountCheck && discountCheck.ok ? discountCheck.amount : 0;
  const netSubtotal = Number((subtotal - discountAmount).toFixed(2));
  // Service charge is optional, worked out on the items after discount, and taxed along with them.
  const serviceCheck = serviceCharge && !gstOn ? checkServiceCharge(netSubtotal, serviceCharge) : null;
  const serviceAmount = serviceCheck && serviceCheck.ok ? serviceCheck.amount : 0;
  const taxable = Number((netSubtotal + serviceAmount).toFixed(2));
  const tax = Number((((eligibleTotal - discountAmount) + serviceAmount) * db.settings.taxRate).toFixed(2));
  const total = Number((taxable + tax).toFixed(2));

  const resetDiscount = () => {
    setDiscount(null);
    setServiceCharge(null);
    setDiscountKey(k => k + 1);
  };

  // An empty ticket cannot have a discount.
  useEffect(() => {
    if (cart.length === 0) resetDiscount();
  }, [cart.length]);

  // ----- Free Drink (complimentary) -----
  const [freeOpen, setFreeOpen] = useState(false);
  const [freeReason, setFreeReason] = useState('');
  const [freeOther, setFreeOther] = useState('');
  const [freeGuest, setFreeGuest] = useState('');
  const [freeError, setFreeError] = useState('');
  useEffect(() => {
    if (cart.length === 0) {
      setFreeOpen(false);
      setFreeError('');
    }
  }, [cart.length]);

  const giveFree = () => {
    const reason = freeReason === 'Other' ? freeOther : freeReason;
    const res = processComplimentary({ reason, guest: freeGuest }, isOwner);
    if (!res.ok) {
      setFreeError(res.message);
      return;
    }
    setFreeOpen(false);
    setFreeReason('');
    setFreeOther('');
    setFreeGuest('');
    setFreeError('');
    resetDiscount();
    if (res.invoiceId) openModal('invoiceView', res.invoiceId);
  };

  const checkout = (method: 'Cash' | 'Card' | 'Tab') => {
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
    // Staff cannot put a bill on tab if it takes the customer over the credit limit. The owner can (and is asked to confirm).
    if (method === 'Tab') {
      const cust = db.customers.find(c => c.id === cartCustomerId);
      const blocked = creditBlockMessage(checkCredit(cust, total), cust?.name ?? '', isOwner);
      if (blocked) {
        alert(tr(blocked));
        return;
      }
    }
    const invId = processCheckout(method);
    if (invId) {
      if (!gstOn && (discount || serviceCharge)) {
        applyDiscount(
          invId,
          {
            mode: discount?.mode ?? 'amount',
            value: discount?.value ?? 0,
            reason: discount?.reason ?? '',
            serviceChargePct: serviceCharge ?? undefined,
          },
          isOwner,
        );
      }
      resetDiscount();
      openModal('invoiceView', invId);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Menu & Taps */}
      <div className="lg:col-span-7 space-y-4">
        <DryDayCard isOwner={isOwner} />
        <ComboCard isOwner={isOwner} />
        {liveOffers.length > 0 && (
          <div className="text-xs rounded-lg px-3 py-2 border bg-emerald-950/40 border-emerald-800/60 text-emerald-300">
            <i className="fa-solid fa-clock mr-1.5" />
            <b>HAPPY HOUR LIVE:</b> {liveOffers.map(r => `${r.name} (till ${fmt12(r.end)})`).join(' • ')}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-zinc-900/70 p-3 rounded-xl border border-zinc-800">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <i className="fa-solid fa-magnifying-glass text-zinc-400 text-sm pl-2" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search beer style, brewery or name..."
              className="bg-transparent text-sm w-full outline-none text-zinc-200"
            />
          </div>
          <div className="flex gap-1.5">
            {(['taps', 'cocktails', 'items', 'liquor'] as const).map(m => (
              <button
                key={m}
                onClick={() => setMenu(m)}
                className={`px-2.5 py-1 text-xs rounded font-bold transition ${
                  menu === m ? 'bg-pink-500 text-zinc-950' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                }`}
              >
                {m === 'taps' ? 'Beers' : m === 'cocktails' ? 'Cocktails' : m === 'items' ? 'Items' : 'Liquor'}
              </button>
            ))}
          </div>
          <div className={`flex gap-1.5 ${menu !== 'taps' ? 'hidden' : ''}`}>
            {CATEGORIES.map(cat => (
              <button
                key={cat}
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-1 text-xs rounded font-bold transition ${
                  category === cat ? 'bg-amber-500 text-zinc-950' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                }`}
              >
                {cat === 'all' ? 'All' : cat}
              </button>
            ))}
          </div>
        </div>

        {menu === 'liquor' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
              <span>
                {liquor.offline ? (
                  <span className="text-amber-300">No internet: showing the last saved stock.</span>
                ) : (
                  <>Stock is from Excise. Bottles and pegs sold here are written to Excise.</>
                )}
              </span>
              <button type="button" onClick={() => void liquor.reload()} disabled={liquor.loading} className="text-amber-400 hover:underline disabled:opacity-50">
                {liquor.loading ? 'Loading...' : 'Refresh'}
              </button>
            </div>
            {!liquor.hasData && !liquor.loading && (
              <div className="text-center py-10 text-zinc-500 text-xs">No liquor brands loaded yet. Add brands in the Excise page and connect to the internet once.</div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {liquorList.map(b => {
                const noStock = b.left <= 0 && b.openMl <= 0;
                return (
                  <div key={b.brandId} className={`p-3 rounded-xl border bg-gradient-to-b from-[#1e1830] to-[#181411] space-y-2 ${noStock ? 'border-red-900/40 opacity-70' : 'border-zinc-800'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="font-bold text-white text-xs leading-snug">{b.name}</h4>
                        <p className="text-[10px] text-zinc-500">{b.category} • {b.sizeMl} ml bottle</p>
                      </div>
                      <div className="text-right text-[10px] font-mono">
                        <div className={noStock ? 'text-red-400 font-bold' : 'text-zinc-300'}>{b.left} bottle(s)</div>
                        {b.openMl > 0 && <div className="text-purple-300">open: {b.openMl} ml</div>}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {b.pegs.map(p => (
                        <button
                          key={p.ml}
                          type="button"
                          disabled={p.price <= 0}
                          onClick={() => addLiquorToCart(pickOf(b, 'peg', p.ml, p.price))}
                          title={p.price <= 0 ? 'Set the price in Excise > Counter > Prices' : ''}
                          className="px-2.5 py-1.5 rounded-lg bg-purple-600/20 hover:bg-purple-600/40 disabled:opacity-40 border border-purple-500/30 text-[11px] text-purple-100 font-semibold"
                        >
                          {p.ml} ml • {fmtMoney(p.price)}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={b.bottlePrice <= 0}
                        onClick={() => addLiquorToCart(pickOf(b, 'bottle', 0, b.bottlePrice))}
                        title={b.bottlePrice <= 0 ? 'Set the price in Excise > Counter > Prices' : ''}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/40 disabled:opacity-40 border border-amber-500/30 text-[11px] text-amber-100 font-semibold"
                      >
                        Bottle • {fmtMoney(b.bottlePrice)}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {menu === 'items' && (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {menuList.length === 0 ? (
              <div className="col-span-3 text-center py-12 text-zinc-500 text-xs">
                No items yet. Add food and snacks in the Menu Items page.
              </div>
            ) : (
              menuList.map(m => {
                const out = m.trackStock && m.stock <= 0;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={out}
                    onClick={() => !out && addMenuItemToCart(m.id)}
                    className={`p-3 rounded-xl border flex flex-col justify-between transition-all text-left touch-manipulation ${
                      out
                        ? 'opacity-40 border-red-900/40 bg-zinc-900/30 cursor-not-allowed'
                        : 'bg-gradient-to-b from-[#1f2a18] to-[#181411] border-zinc-800 cursor-pointer hover:border-lime-500/60 hover:-translate-y-0.5 active:border-lime-500/60'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-lime-500/20 text-lime-300 font-bold">
                          {(m.category || 'ITEM').toUpperCase()}
                        </span>
                        {m.trackStock && (
                          <span className={`text-[10px] font-mono ${isLowStock(m) ? 'text-red-400 font-bold' : 'text-zinc-400'}`}>
                            {m.stock} left
                          </span>
                        )}
                      </div>
                      <h4 className="font-bold text-white text-xs leading-snug line-clamp-2">{m.name}</h4>
                      <p className="text-[10px] text-zinc-400">per {m.unit || 'piece'}</p>
                    </div>
                    <div className="mt-3 pt-2 border-t border-zinc-800/80 flex items-center justify-between">
                      <span className="text-xs font-bold font-mono text-amber-400">
                        <PriceTag base={m.price} price={bestOffer(db.happyHours, menuLineId(m.id), m.price, nowDate)?.price} />
                      </span>
                      <span className="text-[10px] font-bold px-2 py-1 rounded bg-zinc-800 text-zinc-300">
                        {out ? 'OUT OF STOCK' : '+ Add'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}

        {menu === 'cocktails' && (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {cocktails.length === 0 ? (
              <div className="col-span-3 text-center py-12 text-zinc-500 text-xs">
                No cocktails yet. Add recipes in the Cocktail Recipes page.
              </div>
            ) : (
              cocktails.map(r => {
                const canMake = maxServings(r, db.taps);
                const isOut = canMake < 1;
                return (
                  <button
                    key={r.id}
                    type="button"
                    disabled={isOut}
                    onClick={() => !isOut && addRecipeToCart(r.id)}
                    className={`p-3 rounded-xl border flex flex-col justify-between transition-all text-left touch-manipulation ${
                      isOut
                        ? 'opacity-40 border-red-900/40 bg-zinc-900/30 cursor-not-allowed'
                        : 'bg-gradient-to-b from-[#2a1824] to-[#181411] border-zinc-800 cursor-pointer hover:border-pink-500/60 hover:-translate-y-0.5 active:border-pink-500/60'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-pink-500/20 text-pink-300 font-bold">
                          {r.category ? r.category.toUpperCase() : 'COCKTAIL'}
                        </span>
                        <span className={`text-[10px] font-mono ${canMake <= 3 ? 'text-red-400 font-bold' : 'text-zinc-400'}`}>
                          {canMake} left
                        </span>
                      </div>
                      <h4 className="font-bold text-white text-xs leading-snug line-clamp-2">{r.name}</h4>
                      <p className="text-[10px] text-zinc-400">{r.ingredients.length} ingredients</p>
                    </div>
                    <div className="mt-3 pt-2 border-t border-zinc-800/80 flex items-center justify-between">
                      <span className="text-xs font-bold font-mono text-amber-400">
                        <PriceTag base={r.price} price={bestOffer(db.happyHours, recipeLineId(r.id), r.price, nowDate)?.price} />
                      </span>
                      <span className="text-[10px] font-bold px-2 py-1 rounded bg-zinc-800 text-zinc-300">
                        {isOut ? 'OUT OF STOCK' : '+ Add Drink'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}

        <div className={`grid grid-cols-2 md:grid-cols-3 gap-3 ${menu !== 'taps' ? 'hidden' : ''}`}>
          {filtered.length === 0 ? (
            <div className="col-span-3 text-center py-12 text-zinc-500 text-xs">No beer taps match search query.</div>
          ) : filtered.map(t => {
            const isOut = t.currentLiters < 0.5;
            return (
              <button
                key={t.id}
                type="button"
                disabled={isOut}
                onClick={() => !isOut && addToCart(t.id)}
                className={`p-3 rounded-xl border flex flex-col justify-between transition-all text-left touch-manipulation ${
                  isOut
                    ? 'opacity-40 border-red-900/40 bg-zinc-900/30 cursor-not-allowed'
                    : 'bg-gradient-to-b from-[#271e16] to-[#181411] border-zinc-800 cursor-pointer hover:border-amber-500/60 hover:-translate-y-0.5 active:border-amber-500/60'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">TAP #{t.tapNumber}</span>
                    <span className={`text-[10px] font-mono ${t.currentLiters < 5 ? 'text-red-400 font-bold' : 'text-zinc-400'}`}>{t.currentLiters.toFixed(1)}L left</span>
                  </div>
                  <h4 className="font-bold text-white text-xs leading-snug line-clamp-1">{t.name}</h4>
                  <p className="text-[10px] text-zinc-400">{t.brewery} &bull; {t.style} ({t.abv}%)</p>
                </div>
                <div className="mt-3 pt-2 border-t border-zinc-800/80 flex items-center justify-between">
                  <span className="text-xs font-bold font-mono text-amber-400">
                    <PriceTag base={t.pricePerPint} price={bestOffer(db.happyHours, t.id, t.pricePerPint, nowDate)?.price} />
                  </span>
                  <span className={`text-[10px] font-bold px-2 py-1 rounded transition ${isOut ? '' : 'bg-zinc-800 group-hover:bg-amber-500 group-hover:text-zinc-950'} text-zinc-300`}>
                    {isOut ? 'TAPPED OUT' : '+ Add Pint'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Cart */}
      <div className="lg:col-span-5 bg-zinc-900/90 border border-zinc-800 rounded-xl p-4 flex flex-col h-[calc(100vh-140px)] lg:sticky lg:top-0">
        <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
          <div className="flex items-center gap-2">
            <i className="fa-solid fa-receipt text-amber-400" />
            <h3 className="font-bold text-white text-sm">Active Pour Ticket</h3>
          </div>
          <button onClick={() => { clearCart(); resetDiscount(); }} className="text-xs text-red-400 hover:underline px-2 py-1">Clear</button>
        </div>

        <div className="py-3 border-b border-zinc-800/80">
          <label className="text-[0.65rem] uppercase tracking-wider text-zinc-400 mb-1.5 block font-semibold font-mono">Assign Customer / Tab (Optional)</label>
          <div className="flex gap-2">
            <select
              value={cartCustomerId}
              onChange={e => setCartCustomer(e.target.value)}
              className="flex-1 bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-1.5 text-xs text-zinc-200 outline-none focus:border-amber-500"
            >
              <option value="">Walk-in Guest</option>
              {db.customers.map(c => (
                <option key={c.id} value={c.id}>{c.name} (Tab: {fmtMoney(c.currentBalance)} / {fmtMoney(c.tabLimit)})</option>
              ))}
            </select>
            <button onClick={() => openModal('customer')} className="bg-zinc-800 border border-zinc-700 text-zinc-300 hover:bg-zinc-700 rounded-lg px-3 py-1.5 text-xs" title="Add New Customer">+</button>
          </div>
          <CreditGuardBox customer={db.customers.find(c => c.id === cartCustomerId)} billTotal={total} isOwner={isOwner} />
        </div>

        <div className="flex-1 overflow-y-auto scrollbar-thin py-3 space-y-2">
          {cart.length === 0 ? (
            <div className="text-center py-12 text-zinc-500 text-xs">
              <i className="fa-solid fa-beer-mug-empty text-3xl mb-2 block opacity-40" />
              Tap beers from the grid to add to current order
            </div>
          ) : cart.map(item => (
            <div key={item.beerId} className="p-2.5 rounded-lg bg-zinc-950/70 border border-zinc-800 flex items-center justify-between text-xs">
              <div className="flex-1 pr-2">
                <div className="font-bold text-zinc-200 truncate">{item.beerName}</div>
                <div className="text-[10px] text-zinc-400 font-mono">
                  {item.recipeId ? `${fmtMoney(item.unitPrice)}/drink` : isMenuLineId(item.beerId) ? `${fmtMoney(item.unitPrice)}/each` : isLiquorLineId(item.beerId) ? `${fmtMoney(item.unitPrice)}/${item.pegMl ? 'peg' : 'bottle'}` : <>{fmtMoney(item.unitPrice)}/pt &bull; {item.litersTotal.toFixed(1)}L</>}
                </div>
                {item.originalUnitPrice !== undefined && (
                  <div className="text-[10px] font-mono text-emerald-400">
                    HAPPY HOUR <span className="line-through text-zinc-500">{fmtMoney(item.originalUnitPrice)}</span>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center bg-zinc-900 border border-zinc-700 rounded-lg">
                  <button onClick={() => updateCartQty(item.beerId, -1)} className="px-3 py-1.5 text-zinc-400 hover:text-white text-sm">-</button>
                  <span className="px-2 font-mono text-xs font-bold text-amber-400">{item.qty}</span>
                  <button onClick={() => updateCartQty(item.beerId, 1)} className="px-3 py-1.5 text-zinc-400 hover:text-white text-sm">+</button>
                </div>
                <span className="font-mono font-bold text-white w-14 text-right">{fmtMoney(item.total)}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="pt-3 border-t border-zinc-800 space-y-2 text-xs">
          <div className="flex justify-between text-zinc-400">
            <span>Subtotal</span>
            <span className="font-mono text-zinc-200">{fmtMoney(subtotal)}</span>
          </div>
          {cart.length > 0 && (
            <DiscountBox
              key={discountKey}
              subtotal={subtotal}
              isOwner={isOwner}
              blockedReason={gstOn ? 'Discount is not available on GST bills yet.' : undefined}
              onChange={setDiscount}
            />
          )}
          {discountAmount > 0 && (
            <div className="flex justify-between text-emerald-400">
              <span>Discount</span>
              <span className="font-mono">-{fmtMoney(discountAmount)}</span>
            </div>
          )}
          {cart.length > 0 && (
            <ServiceChargeBox
              key={`sc-${discountKey}`}
              base={netSubtotal}
              disabled={gstOn}
              onChange={setServiceCharge}
            />
          )}
          {serviceAmount > 0 && (
            <div className="flex justify-between text-zinc-300">
              <span>Service charge ({serviceCharge}%)</span>
              <span className="font-mono">+{fmtMoney(serviceAmount)}</span>
            </div>
          )}
          <div className="flex justify-between text-zinc-400">
            <span>Tax ({(db.settings.taxRate * 100).toFixed(1)}%)</span>
            <span className="font-mono text-zinc-200">{fmtMoney(tax)}</span>
          </div>
          <div className="flex justify-between text-sm font-bold text-white pt-1 border-t border-zinc-800/80">
            <span>Total Due</span>
            <span className="font-mono text-amber-400 text-base">{fmtMoney(total)}</span>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-2">
            <button onClick={() => checkout('Cash')} className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2 px-1 rounded-lg text-xs flex flex-col items-center justify-center gap-1 transition">
              <i className="fa-solid fa-money-bill" /> Cash
            </button>
            <button onClick={() => checkout('Card')} className="bg-sky-600 hover:bg-sky-500 text-white font-semibold py-2 px-1 rounded-lg text-xs flex flex-col items-center justify-center gap-1 transition">
              <i className="fa-solid fa-credit-card" /> Card / POS
            </button>
            <button onClick={() => checkout('Tab')} className="bg-amber-600 hover:bg-amber-500 text-white font-semibold py-2 px-1 rounded-lg text-xs flex flex-col items-center justify-center gap-1 transition">
              <i className="fa-solid fa-file-invoice-dollar" /> Put on Tab
            </button>
          </div>
          {cart.length > 0 && (
            <div className="pt-1 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setFreeOpen(o => !o);
                  setFreeError('');
                }}
                className="w-full text-[11px] text-rose-300 hover:text-rose-200 py-1.5 rounded-lg border border-dashed border-rose-500/40 hover:border-rose-400/70 transition"
              >
                <i className="fa-solid fa-gift mr-1.5" /> Free Drink (Complimentary)
              </button>
              {freeOpen && (
                <div className="p-3 rounded-xl bg-zinc-950/70 border border-rose-900/50 space-y-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-mono">Why is it free?</div>
                  <div className="flex flex-wrap gap-1.5">
                    {[...COMP_REASONS, 'Other'].map(r => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setFreeReason(r)}
                        className={`px-2.5 py-1 text-[11px] rounded font-semibold ${
                          freeReason === r ? 'bg-rose-500 text-white' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  {freeReason === 'Other' && (
                    <input
                      value={freeOther}
                      onChange={e => setFreeOther(e.target.value)}
                      placeholder="Write the reason"
                      className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-200 outline-none focus:border-rose-500"
                    />
                  )}
                  <input
                    value={freeGuest}
                    onChange={e => setFreeGuest(e.target.value)}
                    placeholder="Guest name (optional)"
                    className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-200 outline-none focus:border-rose-500"
                  />
                  <div className="text-[11px] text-zinc-400">
                    Worth <b className="text-white font-mono">{fmtMoney(cartValue(cart))}</b> • Cost to you{' '}
                    <b className="text-white font-mono">{fmtMoney(cartCost(cart))}</b> • Bill will be{' '}
                    <b className="text-emerald-400 font-mono">{fmtMoney(0)}</b>
                  </div>
                  {freeError && <div className="text-[11px] text-red-300">{freeError}</div>}
                  <button
                    type="button"
                    onClick={giveFree}
                    disabled={!freeReason}
                    className="w-full bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-semibold py-2 rounded-lg text-xs transition"
                  >
                    Give Free
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
