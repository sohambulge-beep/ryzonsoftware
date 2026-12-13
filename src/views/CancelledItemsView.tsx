import { useMemo, useState } from 'react';
import { useStore } from '@/store';
import { fmtMoney } from '@/utils';
import { cancelReport } from '@/lib/itemCancels';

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

export function CancelledItemsView() {
  const { db } = useStore();
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('today');
  const [showAll, setShowAll] = useState(false);

  const report = useMemo(() => {
    const def = RANGES.find(x => x.id === range)!;
    const n = new Date();
    const fromMs =
      def.days === 0 ? new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() : Date.now() - def.days * 86400000;
    return cancelReport(db.itemCancels ?? [], fromMs);
  }, [db.itemCancels, range]);

  const rows = showAll ? report.entries : report.entries.slice(0, 15);

  const table = (title: string, head: string, data: { name: string; count: number; qty: number; value: number }[]) => (
    <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4">
      <h4 className="font-bold text-white text-xs mb-2">{title}</h4>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-zinc-500 text-left">
            <th className="py-1 font-medium">{head}</th>
            <th className="py-1 font-medium text-right">Qty</th>
            <th className="py-1 font-medium text-right">Worth</th>
          </tr>
        </thead>
        <tbody>
          {data.slice(0, 8).map(r => (
            <tr key={r.name} className="border-t border-zinc-800/70 text-zinc-300">
              <td className="py-1.5 break-all">{r.name}</td>
              <td className="py-1.5 text-right font-mono">{r.qty}</td>
              <td className="py-1.5 text-right font-mono">{fmtMoney(r.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-6">
      <p className="text-xs text-zinc-400 max-w-2xl">
        When a waiter removes an item that was already sent to the kitchen, the app asks for a reason and writes it
        here with the name of the person. This is how you see if the same person keeps removing items.
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-white text-sm">Items removed after the kitchen order</h3>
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

      <div className="grid grid-cols-2 gap-3 max-w-md">
        <div className="p-3 rounded-xl border border-zinc-800 bg-zinc-900/70">
          <div className="text-[10px] text-zinc-500">Items removed</div>
          <div className="font-mono text-lg font-bold text-white">{report.qty}</div>
        </div>
        <div className="p-3 rounded-xl border border-zinc-800 bg-zinc-900/70">
          <div className="text-[10px] text-zinc-500">Worth (selling price)</div>
          <div className="font-mono text-lg font-bold text-orange-400">{fmtMoney(report.value)}</div>
        </div>
      </div>

      {report.count === 0 ? (
        <div className="text-center py-10 text-zinc-500 text-xs border border-dashed border-zinc-800 rounded-xl">
          <i className="fa-solid fa-ban text-3xl mb-2 block opacity-40" />
          No items were removed in this period.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {table('By reason', 'Reason', report.byReason)}
            {table('Who removed', 'Person', report.byPerson)}
            {table('Which items', 'Item', report.byItem)}
          </div>

          <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4">
            <h4 className="font-bold text-white text-xs mb-2">Every removal</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-zinc-500 text-left">
                    <th className="py-1 font-medium">When</th>
                    <th className="py-1 font-medium">Table</th>
                    <th className="py-1 font-medium">Item</th>
                    <th className="py-1 font-medium text-right">Qty</th>
                    <th className="py-1 font-medium">Reason</th>
                    <th className="py-1 font-medium">Removed by</th>
                    <th className="py-1 font-medium text-right">Worth</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(e => (
                    <tr key={e.id} className="border-t border-zinc-800/70 text-zinc-300 align-top">
                      <td className="py-1.5 whitespace-nowrap">{timeLabel(e.at)}</td>
                      <td className="py-1.5 whitespace-nowrap">{e.table}</td>
                      <td className="py-1.5">{e.item}</td>
                      <td className="py-1.5 text-right font-mono">{e.qty}</td>
                      <td className="py-1.5">{e.reason}</td>
                      <td className="py-1.5 break-all">{e.by}</td>
                      <td className="py-1.5 text-right font-mono">{fmtMoney(e.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {report.entries.length > 15 && (
              <button onClick={() => setShowAll(v => !v)} className="mt-2 text-xs text-amber-400 hover:underline">
                {showAll ? 'Show fewer' : `Show all ${report.entries.length}`}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
