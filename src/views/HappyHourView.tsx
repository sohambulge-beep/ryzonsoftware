import { useEffect, useMemo, useState } from 'react';
import { useStore } from '@/store';
import { fmtMoney } from '@/utils';
import type { HappyHourRule } from '@/types';
import { DAY_LABELS, fmt12, happyHourReport, isRuleLive, offerPrice, ruleSummary } from '@/lib/happyHour';

interface Draft {
  id?: string;
  name: string;
  days: number[];
  start: string;
  end: string;
  discountType: 'percent' | 'flat' | 'fixed';
  value: string;
  appliesTo: 'all' | 'beers' | 'cocktails' | 'menu' | 'liquor' | 'items';
  itemIds: string[];
  active: boolean;
}

const emptyDraft = (): Draft => ({
  name: '',
  days: [0, 1, 2, 3, 4, 5, 6],
  start: '17:00',
  end: '20:00',
  discountType: 'percent',
  value: '',
  appliesTo: 'all',
  itemIds: [],
  active: true,
});

// Monday first on screen, but days are stored as 0 = Sunday ... 6 = Saturday.
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const RANGES = [
  { id: 'today', label: 'Today', days: 0 },
  { id: '7', label: 'Last 7 days', days: 7 },
  { id: '30', label: 'Last 30 days', days: 30 },
] as const;

export function HappyHourView() {
  const { db, saveHappyHour, deleteHappyHour } = useStore();
  const rules: HappyHourRule[] = db.happyHours ?? [];
  const recipes = db.recipes ?? [];
  const menuItems = db.menuItems ?? [];
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('today');

  // Re-check the clock every 30 seconds so "LIVE NOW" stays correct.
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick(n => n + 1), 30000);
    return () => clearInterval(t);
  }, []);
  const now = new Date();

  const itemName = (id: string) =>
    db.taps.find(t => t.id === id)?.name ?? recipes.find(r => r.id === id)?.name ?? menuItems.find(m => m.id === id)?.name ?? 'Removed item';

  const startEdit = (r: HappyHourRule) => {
    setNotice(null);
    setDraft({
      id: r.id,
      name: r.name,
      days: [...r.days],
      start: r.start,
      end: r.end,
      discountType: r.discountType,
      value: String(r.value),
      appliesTo: r.appliesTo,
      itemIds: [...(r.itemIds ?? [])],
      active: r.active,
    });
  };

  const submit = () => {
    if (!draft) return;
    const res = saveHappyHour({
      id: draft.id,
      name: draft.name,
      days: draft.days,
      start: draft.start,
      end: draft.end,
      discountType: draft.discountType,
      value: Number(draft.value) || 0,
      appliesTo: draft.appliesTo,
      itemIds: draft.itemIds,
      active: draft.active,
    });
    setNotice({ ok: res.ok, text: res.message });
    if (res.ok) setDraft(null);
  };

  const toggleActive = (r: HappyHourRule) =>
    saveHappyHour({
      id: r.id,
      name: r.name,
      days: r.days,
      start: r.start,
      end: r.end,
      discountType: r.discountType,
      value: r.value,
      appliesTo: r.appliesTo,
      itemIds: r.itemIds ?? [],
      active: !r.active,
    });

  const remove = (r: HappyHourRule) => {
    if (!confirm(`Delete "${r.name}"? Old bills are not changed.`)) return;
    deleteHappyHour(r.id);
  };

  const toggleDay = (d: number) =>
    setDraft(x => (x ? { ...x, days: x.days.includes(d) ? x.days.filter(v => v !== d) : [...x.days, d] } : x));
  const toggleItem = (id: string) =>
    setDraft(x => (x ? { ...x, itemIds: x.itemIds.includes(id) ? x.itemIds.filter(v => v !== id) : [...x.itemIds, id] } : x));

  // Example for the form: what a Rs 500 item would cost.
  const example = useMemo(() => {
    if (!draft) return null;
    const v = Number(draft.value);
    if (!(v > 0)) return null;
    const probe = { discountType: draft.discountType, value: v } as HappyHourRule;
    return offerPrice(probe, 500);
  }, [draft]);

  const report = useMemo(() => {
    const def = RANGES.find(x => x.id === range)!;
    const n = new Date();
    const fromMs =
      def.days === 0 ? new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() : Date.now() - def.days * 86400000;
    return happyHourReport(db.invoices, fromMs);
  }, [db.invoices, range]);

  const liveNow = rules.filter(r => isRuleLive(r, now));

  const input =
    'bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-200 outline-none focus:border-amber-500';
  const label = 'text-[0.65rem] uppercase tracking-wider text-zinc-400 font-semibold font-mono';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-400 max-w-2xl">
          Set a day and time, and the billing screen lowers the rate by itself while the Happy Hour is running. Nothing
          to change by hand: after the end time the normal rate comes back.
        </p>
        <button
          onClick={() => {
            setNotice(null);
            setDraft(emptyDraft());
          }}
          className="bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs px-4 py-2 rounded-lg"
        >
          <i className="fa-solid fa-plus mr-1.5" /> New Happy Hour
        </button>
      </div>

      {liveNow.length > 0 && (
        <div className="text-xs rounded-lg px-3 py-2 border bg-emerald-950/40 border-emerald-800/60 text-emerald-300">
          <b>LIVE NOW:</b> {liveNow.map(r => `${r.name} (till ${fmt12(r.end)})`).join(' • ')}
        </div>
      )}

      {notice && (
        <div
          className={`text-xs rounded-lg px-3 py-2 border ${
            notice.ok
              ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
              : 'bg-red-950/40 border-red-800/60 text-red-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* ---------- Form ---------- */}
      {draft && (
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-4">
          <h3 className="font-bold text-white text-sm">{draft.id ? 'Edit Happy Hour' : 'New Happy Hour'}</h3>

          <label className="block">
            <span className={label}>Name</span>
            <input
              className={`${input} w-full mt-1 md:max-w-sm`}
              value={draft.name}
              onChange={e => setDraft({ ...draft, name: e.target.value })}
              placeholder="e.g. Evening Happy Hour"
            />
          </label>

          <div className="space-y-1.5">
            <div className={label}>Days</div>
            <div className="flex flex-wrap gap-1.5">
              {DAY_ORDER.map(d => (
                <button
                  key={d}
                  type="button"
                  onClick={() => toggleDay(d)}
                  className={`px-3 py-1.5 text-xs rounded font-bold ${
                    draft.days.includes(d) ? 'bg-amber-500 text-zinc-950' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                  }`}
                >
                  {DAY_LABELS[d]}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setDraft({ ...draft, days: [0, 1, 2, 3, 4, 5, 6] })}
                className="px-2 text-[11px] text-amber-400 hover:underline"
              >
                Every day
              </button>
              <button
                type="button"
                onClick={() => setDraft({ ...draft, days: [1, 2, 3, 4, 5] })}
                className="px-2 text-[11px] text-amber-400 hover:underline"
              >
                Mon-Fri
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <label className="block">
              <span className={label}>Starts</span>
              <input
                type="time"
                className={`${input} w-full mt-1`}
                value={draft.start}
                onChange={e => setDraft({ ...draft, start: e.target.value })}
              />
            </label>
            <label className="block">
              <span className={label}>Ends</span>
              <input
                type="time"
                className={`${input} w-full mt-1`}
                value={draft.end}
                onChange={e => setDraft({ ...draft, end: e.target.value })}
              />
            </label>
            <label className="block">
              <span className={label}>Discount type</span>
              <select
                className={`${input} w-full mt-1`}
                value={draft.discountType}
                onChange={e => setDraft({ ...draft, discountType: e.target.value as Draft['discountType'] })}
              >
                <option value="percent">Percent off (%)</option>
                <option value="flat">Rupees off (₹ each)</option>
                <option value="fixed">Fixed price (₹)</option>
              </select>
            </label>
            <label className="block">
              <span className={label}>
                {draft.discountType === 'percent' ? 'Percent' : draft.discountType === 'flat' ? 'Rupees off' : 'Price'}
              </span>
              <input
                type="number"
                min="0"
                className={`${input} w-full mt-1`}
                value={draft.value}
                onChange={e => setDraft({ ...draft, value: e.target.value })}
                placeholder={draft.discountType === 'percent' ? '20' : '50'}
              />
            </label>
          </div>
          <p className="text-[10px] text-zinc-500">
            {draft.appliesTo === 'liquor' && (
              <b className="text-amber-400"> Check your state's excise rules before selling liquor below its normal price. </b>
            )}
            If the end time is earlier than the start time (for example 10:00 PM to 2:00 AM) the offer runs past midnight.
            {example !== null && (
              <>
                {' '}
                Example: an item of {fmtMoney(500)} will cost <b className="text-emerald-400">{fmtMoney(example)}</b>.
              </>
            )}
          </p>

          <div className="space-y-1.5">
            <div className={label}>Applies to</div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', 'Everything (not liquor)'],
                  ['beers', 'All beers'],
                  ['cocktails', 'All cocktails'],
                  ['menu', 'All food & items'],
                  ['liquor', 'All liquor'],
                  ['items', 'Selected items'],
                ] as const
              ).map(([id, text]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDraft({ ...draft, appliesTo: id })}
                  className={`px-3 py-1.5 text-xs rounded font-bold ${
                    draft.appliesTo === id ? 'bg-pink-500 text-zinc-950' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                  }`}
                >
                  {text}
                </button>
              ))}
            </div>
            {draft.appliesTo === 'items' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 max-h-48 overflow-y-auto scrollbar-thin border border-zinc-800 rounded-lg p-2">
                {db.taps.length + recipes.length + menuItems.length === 0 && (
                  <div className="text-xs text-zinc-500">Add items in Stock &amp; Kegs first.</div>
                )}
                {db.taps.map(t => (
                  <label key={t.id} className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                    <input type="checkbox" checked={draft.itemIds.includes(t.id)} onChange={() => toggleItem(t.id)} />
                    {t.name}
                  </label>
                ))}
                {recipes.map(r => (
                  <label key={r.id} className="flex items-center gap-2 text-xs text-pink-300 cursor-pointer">
                    <input type="checkbox" checked={draft.itemIds.includes(r.id)} onChange={() => toggleItem(r.id)} />
                    {r.name} (cocktail)
                  </label>
                ))}
                {menuItems.map(m => (
                  <label key={m.id} className="flex items-center gap-2 text-xs text-lime-300 cursor-pointer">
                    <input type="checkbox" checked={draft.itemIds.includes(m.id)} onChange={() => toggleItem(m.id)} />
                    {m.name} (menu item)
                  </label>
                ))}
              </div>
            )}
          </div>

          <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
            <input type="checkbox" checked={draft.active} onChange={e => setDraft({ ...draft, active: e.target.checked })} />
            Turned on
          </label>

          <div className="flex gap-2">
            <button onClick={submit} className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs px-4 py-2 rounded-lg">
              Save Happy Hour
            </button>
            <button onClick={() => setDraft(null)} className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs px-4 py-2 rounded-lg">
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* ---------- Rule list ---------- */}
      {rules.length === 0 && !draft ? (
        <div className="text-center py-12 text-zinc-500 text-xs border border-dashed border-zinc-800 rounded-xl">
          <i className="fa-solid fa-clock text-3xl mb-2 block opacity-40" />
          No Happy Hour yet. Press <b>New Happy Hour</b> to make your first offer.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {rules.map(r => {
            const live = isRuleLive(r, now);
            return (
              <div
                key={r.id}
                className={`p-4 rounded-xl border bg-zinc-900/70 space-y-2 ${live ? 'border-emerald-700/70' : 'border-zinc-800'} ${
                  r.active ? '' : 'opacity-60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="font-bold text-white text-sm leading-snug">{r.name}</h4>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                      live
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : r.active
                          ? 'bg-zinc-800 text-zinc-400'
                          : 'bg-red-500/10 text-red-300'
                    }`}
                  >
                    {live ? 'LIVE NOW' : r.active ? 'SCHEDULED' : 'OFF'}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-300">{ruleSummary(r)}</p>
                {r.appliesTo === 'items' && (
                  <p className="text-[10px] text-zinc-500">{r.itemIds.map(itemName).join(', ')}</p>
                )}
                <div className="flex gap-3 text-[11px] pt-1">
                  <button onClick={() => startEdit(r)} className="text-amber-400 hover:underline">
                    Edit
                  </button>
                  <button onClick={() => toggleActive(r)} className="text-zinc-400 hover:underline">
                    {r.active ? 'Turn off' : 'Turn on'}
                  </button>
                  <button onClick={() => remove(r)} className="text-red-400 hover:underline ml-auto">
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ---------- Report ---------- */}
      <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-white text-sm">Happy Hour sales &amp; discount given</h3>
          <div className="flex gap-1.5">
            {RANGES.map(r => (
              <button
                key={r.id}
                onClick={() => setRange(r.id)}
                className={`px-2.5 py-1 text-xs rounded font-bold ${
                  range === r.id ? 'bg-amber-500 text-zinc-950' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
        {report.rows.length === 0 ? (
          <p className="text-xs text-zinc-500">No Happy Hour sales in this period.</p>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-zinc-500 text-left">
                <th className="py-1 font-medium">Offer</th>
                <th className="py-1 font-medium text-right">Items sold</th>
                <th className="py-1 font-medium text-right">Sales</th>
                <th className="py-1 font-medium text-right">Discount given</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map(r => (
                <tr key={r.name} className="border-t border-zinc-800/70 text-zinc-300">
                  <td className="py-1.5">{r.name}</td>
                  <td className="py-1.5 text-right font-mono">{r.qty}</td>
                  <td className="py-1.5 text-right font-mono">{fmtMoney(r.sales)}</td>
                  <td className="py-1.5 text-right font-mono text-amber-400">{fmtMoney(r.discount)}</td>
                </tr>
              ))}
              <tr className="border-t border-zinc-700 text-white font-bold">
                <td className="py-1.5">Total</td>
                <td />
                <td className="py-1.5 text-right font-mono">{fmtMoney(report.totalSales)}</td>
                <td className="py-1.5 text-right font-mono text-amber-400">{fmtMoney(report.totalDiscount)}</td>
              </tr>
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
