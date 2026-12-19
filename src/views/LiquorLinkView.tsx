import { useMemo, useState } from 'react';
import { useStore } from '@/store';
import { fmtMoney } from '@/utils';
import { useLiquorCatalog } from '@/lib/useLiquorCatalog';
import { readCosts, readCutoffHour, writeCosts, writeCutoffHour } from '@/lib/exciseLink';

const timeLabel = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

export function LiquorLinkView() {
  const { db, flushExciseNow, fixUnsureExcise } = useStore();
  const { catalog, loading, offline, error, loadedAt, reload } = useLiquorCatalog(db.invoices, true);
  const [cutoff, setCutoff] = useState(readCutoffHour());
  const [costs, setCosts] = useState<Record<string, number>>(() => readCosts());
  const [sending, setSending] = useState(false);

  const liquorBills = useMemo(() => db.invoices.filter(i => i.excise).slice().reverse(), [db.invoices]);
  const waiting = liquorBills.filter(i => i.excise!.state === 'pending' && i.excise!.rows.length > 0);
  const sendingNow = liquorBills.filter(i => i.excise!.state === 'sending');
  const unsure = liquorBills.filter(i => i.excise!.state === 'unsure');
  const savedCount = liquorBills.filter(i => i.excise!.state === 'saved').length;
  const used = catalog.filter(b => b.left !== 0 || b.openMl > 0);
  const noPrice = used.filter(b => b.bottlePrice <= 0 || b.pegs.every(p => p.price <= 0));
  const noCost = used.filter(b => !(b.cost > 0));

  const sendNow = async () => {
    setSending(true);
    try {
      await flushExciseNow();
    } finally {
      setSending(false);
    }
  };

  const setCost = (brandId: string, text: string) => {
    const n = Number(text);
    const next = { ...costs };
    if (text.trim() === '' || !(n >= 0)) delete next[brandId];
    else next[brandId] = n;
    setCosts(next);
    writeCosts(next);
  };

  const input = 'bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-200 outline-none focus:border-amber-500';

  return (
    <div className="space-y-6">
      <p className="text-xs text-zinc-400 max-w-2xl">
        Pegs and bottles sold in the bill (Billing screen, Liquor tab, and Tables) are written to <b>Excise</b> the same way the
        Excise Counter does it: a whole bottle sold counts as 1 bottle, and pegs come from the open bottle; when it runs out a
        new bottle is opened and counted. If the internet is down, the bill is saved and the Excise entry waits here.
      </p>

      {/* ---------- Status ---------- */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-white text-sm">Sending to Excise</h3>
          <button onClick={sendNow} disabled={sending} className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-xs px-4 py-2 rounded-lg">
            {sending ? 'Sending...' : 'Send now'}
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
          <div className="p-3 rounded-lg border border-zinc-800 bg-zinc-950/50">
            <div className="text-[10px] text-zinc-500">In Excise</div>
            <div className="font-mono text-lg font-bold text-emerald-400">{savedCount}</div>
          </div>
          <div className="p-3 rounded-lg border border-zinc-800 bg-zinc-950/50">
            <div className="text-[10px] text-zinc-500">Waiting to send</div>
            <div className={`font-mono text-lg font-bold ${waiting.length > 0 ? 'text-amber-400' : 'text-white'}`}>{waiting.length}</div>
          </div>
          <div className="p-3 rounded-lg border border-zinc-800 bg-zinc-950/50">
            <div className="text-[10px] text-zinc-500">Sending now</div>
            <div className="font-mono text-lg font-bold text-white">{sendingNow.length}</div>
          </div>
          <div className="p-3 rounded-lg border border-zinc-800 bg-zinc-950/50">
            <div className="text-[10px] text-zinc-500">Not sure</div>
            <div className={`font-mono text-lg font-bold ${unsure.length > 0 ? 'text-red-400' : 'text-white'}`}>{unsure.length}</div>
          </div>
        </div>

        {waiting.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-mono">Waiting bills</div>
            {waiting.map(b => (
              <div key={b.id} className="text-xs text-zinc-300 border-t border-zinc-800/70 pt-1.5">
                <span className="font-mono">{b.invoiceNo}</span> • {timeLabel(b.timestamp)} • {b.excise!.rows.reduce((s, r) => s + r.bottles, 0)} bottle(s)
                {b.excise!.error && <span className="text-red-300"> • {b.excise!.error}</span>}
              </div>
            ))}
          </div>
        )}

        {unsure.length > 0 && (
          <div className="space-y-2 rounded-lg border border-red-900/50 bg-red-950/20 p-3">
            <div className="text-xs text-red-300 font-semibold">These bills are not sure. The app closed while sending, so Excise may or may not have them.</div>
            <div className="text-[11px] text-zinc-400">Open Excise → Daily sales and look for the date of the bill. Then choose what happened.</div>
            {unsure.map(b => (
              <div key={b.id} className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
                <span className="font-mono">{b.invoiceNo}</span> • {b.excise!.date} • {b.excise!.rows.reduce((s, r) => s + r.bottles, 0)} bottle(s)
                <button onClick={() => fixUnsureExcise(b.id, 'saved')} className="text-emerald-400 hover:underline">
                  It is in Excise
                </button>
                <button onClick={() => fixUnsureExcise(b.id, 'resend')} className="text-amber-400 hover:underline">
                  It is not there, send again
                </button>
              </div>
            ))}
          </div>
        )}
        {waiting.length === 0 && unsure.length === 0 && <p className="text-xs text-emerald-400">Everything is in Excise.</p>}
      </div>

      {/* ---------- Excise day ---------- */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-2">
        <h3 className="font-bold text-white text-sm">Excise day</h3>
        <p className="text-[11px] text-zinc-400 max-w-xl">
          If your bar runs past midnight, sales after midnight can still belong to the day before. Sales before this hour are written under yesterday's date.
        </p>
        <label className="flex items-center gap-2 text-xs text-zinc-300">
          A new Excise day starts at
          <select
            className={input}
            value={cutoff}
            onChange={e => {
              const n = Number(e.target.value);
              setCutoff(n);
              writeCutoffHour(n);
            }}
          >
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map(h => (
              <option key={h} value={h}>
                {h === 0 ? 'midnight (normal)' : `${h}:00 AM`}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* ---------- Brands ---------- */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-white text-sm">Cost of one bottle (for your profit)</h3>
          <button onClick={() => void reload()} disabled={loading} className="text-xs text-amber-400 hover:underline disabled:opacity-50">
            {loading ? 'Loading...' : 'Refresh brands'}
          </button>
        </div>
        {offline && (
          <p className="text-[11px] text-amber-300">
            No internet, showing the last saved list{loadedAt ? ` (${timeLabel(loadedAt)})` : ''}. {error}
          </p>
        )}
        {noPrice.length > 0 && (
          <p className="text-[11px] text-red-300">
            {noPrice.length} brand(s) have no price: {noPrice.slice(0, 4).map(b => b.name).join(', ')}. Set it in Excise → Counter → Prices.
          </p>
        )}
        {noCost.length > 0 && (
          <p className="text-[11px] text-amber-300">
            {noCost.length} brand(s) have no cost, so liquor profit will look too high until you fill it in.
          </p>
        )}
        {catalog.length === 0 ? (
          <p className="text-xs text-zinc-500">No Excise brands yet. Add brands and receive stock in the Excise page first.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-zinc-500 text-left">
                  <th className="py-1 font-medium">Brand</th>
                  <th className="py-1 font-medium text-right">Bottle price</th>
                  <th className="py-1 font-medium text-right">Stock</th>
                  <th className="py-1 font-medium text-right">Cost of 1 bottle (₹)</th>
                </tr>
              </thead>
              <tbody>
                {catalog.map(b => (
                  <tr key={b.brandId} className="border-t border-zinc-800/70 text-zinc-300">
                    <td className="py-1.5">
                      {b.name} <span className="text-zinc-500">{b.sizeMl} ml</span>
                    </td>
                    <td className="py-1.5 text-right font-mono">{fmtMoney(b.bottlePrice)}</td>
                    <td className="py-1.5 text-right font-mono">{b.left}{b.openMl > 0 ? ` + ${b.openMl} ml` : ''}</td>
                    <td className="py-1.5 text-right">
                      <input
                        type="number"
                        min="0"
                        defaultValue={costs[b.brandId] ?? ''}
                        onBlur={e => setCost(b.brandId, e.target.value)}
                        aria-label={`Cost of ${b.name}`}
                        className={`${input} w-28 py-1 text-right`}
                        placeholder="0"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[10px] text-zinc-500">
          Prices of pegs and bottles are the ones you set in Excise → Counter → Prices. The ml left in each open bottle is kept on this phone, the same as the Excise Counter.
        </p>
      </div>
    </div>
  );
}
