import { useMemo, useState } from 'react';
import { useStore } from '@/store';
import { fmtMoney } from '@/utils';
import { compReport, getCompSettings } from '@/lib/complimentary';

const RANGES = [
  { id: 'today', label: 'Today', days: 0 },
  { id: '7', label: 'Last 7 days', days: 7 },
  { id: '30', label: 'Last 30 days', days: 30 },
] as const;

const timeLabel = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

export function ComplimentaryView() {
  const { db, saveCompSettings } = useStore();
  const settings = getCompSettings(db);
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('today');
  const [showAll, setShowAll] = useState(false);

  const report = useMemo(() => {
    const def = RANGES.find(x => x.id === range)!;
    const n = new Date();
    const fromMs =
      def.days === 0 ? new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() : Date.now() - def.days * 86400000;
    return compReport(db.invoices, fromMs);
  }, [db.invoices, range]);

  const bills = showAll ? report.bills : report.bills.slice(0, 10);
  const input =
    'bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-200 outline-none focus:border-amber-500';
  const label = 'text-[0.65rem] uppercase tracking-wider text-zinc-400 font-semibold font-mono';

  return (
    <div className="space-y-6">
      <p className="text-xs text-zinc-400 max-w-2xl">
        Every free drink is written down here with the reason, who gave it, what it would have sold for and what it
        cost you. Free drinks are given from the billing screen with the <b>Free Drink</b> button. Stock is cut as usual.
      </p>

      {/* ---------- Rules for staff ---------- */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3">
        <h3 className="font-bold text-white text-sm">Rules for staff</h3>
        <p className="text-[11px] text-zinc-500">The owner can always give free drinks. These limits are for staff only.</p>
        <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.staffAllowed}
            onChange={e => saveCompSettings({ staffAllowed: e.target.checked })}
          />
          Staff can give free drinks
        </label>
        <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl ${settings.staffAllowed ? '' : 'opacity-50'}`}>
          <label className="block">
            <span className={label}>Most per bill (₹, 0 = no limit)</span>
            <input
              type="number"
              min="0"
              disabled={!settings.staffAllowed}
              className={`${input} w-full mt-1`}
              value={settings.staffMaxPerBill}
              onChange={e => saveCompSettings({ staffMaxPerBill: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label className="block">
            <span className={label}>Most per day (₹, 0 = no limit)</span>
            <input
              type="number"
              min="0"
              disabled={!settings.staffAllowed}
              className={`${input} w-full mt-1`}
              value={settings.staffDailyCap}
              onChange={e => saveCompSettings({ staffDailyCap: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
        </div>
      </div>

      {/* ---------- Period ---------- */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-white text-sm">Free drinks given</h3>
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

      {/* ---------- Summary ---------- */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3 rounded-xl border border-zinc-800 bg-zinc-900/70">
          <div className="text-[10px] text-zinc-500">Free bills</div>
          <div className="font-mono text-lg font-bold text-white">{report.count}</div>
        </div>
        <div className="p-3 rounded-xl border border-zinc-800 bg-zinc-900/70">
          <div className="text-[10px] text-zinc-500">Worth (selling price)</div>
          <div className="font-mono text-lg font-bold text-amber-400">{fmtMoney(report.value)}</div>
        </div>
        <div className="p-3 rounded-xl border border-zinc-800 bg-zinc-900/70">
          <div className="text-[10px] text-zinc-500">Cost to you</div>
          <div className="font-mono text-lg font-bold text-red-400">{fmtMoney(report.cost)}</div>
        </div>
        <div className="p-3 rounded-xl border border-zinc-800 bg-zinc-900/70">
          <div className="text-[10px] text-zinc-500">Share of sales</div>
          <div className={`font-mono text-lg font-bold ${report.pct > 5 ? 'text-red-400' : 'text-emerald-400'}`}>
            {report.pct.toFixed(1)}%
          </div>
        </div>
      </div>
      {report.pct > 5 && (
        <div className="text-xs rounded-lg px-3 py-2 border bg-red-950/40 border-red-800/60 text-red-300">
          Free drinks are more than 5% of what you could have sold. Check who is giving them below.
        </div>
      )}

      {report.count === 0 ? (
        <div className="text-center py-10 text-zinc-500 text-xs border border-dashed border-zinc-800 rounded-xl">
          <i className="fa-solid fa-gift text-3xl mb-2 block opacity-40" />
          No free drinks in this period.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4">
              <h4 className="font-bold text-white text-xs mb-2">By reason</h4>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-zinc-500 text-left">
                    <th className="py-1 font-medium">Reason</th>
                    <th className="py-1 font-medium text-right">Bills</th>
                    <th className="py-1 font-medium text-right">Worth</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byReason.map(r => (
                    <tr key={r.name} className="border-t border-zinc-800/70 text-zinc-300">
                      <td className="py-1.5">{r.name}</td>
                      <td className="py-1.5 text-right font-mono">{r.count}</td>
                      <td className="py-1.5 text-right font-mono">{fmtMoney(r.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4">
              <h4 className="font-bold text-white text-xs mb-2">Who gave them</h4>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-zinc-500 text-left">
                    <th className="py-1 font-medium">Person</th>
                    <th className="py-1 font-medium text-right">Bills</th>
                    <th className="py-1 font-medium text-right">Worth</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byPerson.map(r => (
                    <tr key={r.name} className="border-t border-zinc-800/70 text-zinc-300">
                      <td className="py-1.5 break-all">{r.name}</td>
                      <td className="py-1.5 text-right font-mono">{r.count}</td>
                      <td className="py-1.5 text-right font-mono">{fmtMoney(r.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4">
            <h4 className="font-bold text-white text-xs mb-2">Free bills</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-zinc-500 text-left">
                    <th className="py-1 font-medium">When</th>
                    <th className="py-1 font-medium">Bill</th>
                    <th className="py-1 font-medium">Given by</th>
                    <th className="py-1 font-medium">Reason</th>
                    <th className="py-1 font-medium">Items</th>
                    <th className="py-1 font-medium text-right">Worth</th>
                    <th className="py-1 font-medium text-right">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {bills.map(b => (
                    <tr key={b.id} className="border-t border-zinc-800/70 text-zinc-300 align-top">
                      <td className="py-1.5 whitespace-nowrap">{timeLabel(b.timestamp)}</td>
                      <td className="py-1.5 font-mono whitespace-nowrap">{b.invoiceNo}</td>
                      <td className="py-1.5 break-all">
                        {b.complimentary?.by}
                        {b.complimentary?.byOwner ? ' (owner)' : ''}
                      </td>
                      <td className="py-1.5">
                        {b.complimentary?.reason}
                        {b.complimentary?.guest ? ` • ${b.complimentary.guest}` : ''}
                      </td>
                      <td className="py-1.5">{b.items.map(i => `${i.qty} x ${i.beerName}`).join(', ')}</td>
                      <td className="py-1.5 text-right font-mono">{fmtMoney(b.complimentary?.value ?? 0)}</td>
                      <td className="py-1.5 text-right font-mono text-red-400">{fmtMoney(b.complimentary?.cost ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {report.bills.length > 10 && (
              <button onClick={() => setShowAll(v => !v)} className="mt-2 text-xs text-amber-400 hover:underline">
                {showAll ? 'Show fewer' : `Show all ${report.bills.length}`}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
