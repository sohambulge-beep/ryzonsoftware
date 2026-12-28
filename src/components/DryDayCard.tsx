import { useEffect, useState } from 'react';
import { getDryDays, isDryToday, saveDryDays } from '@/lib/dryDay';

/** Red warning on a dry day. The owner can also add or remove dry day dates here. */
export function DryDayCard({ isOwner }: { isOwner: boolean }) {
  const [days, setDays] = useState<string[]>([]);
  const [date, setDate] = useState('');

  useEffect(() => setDays(getDryDays()), []);

  const update = (next: string[]) => {
    saveDryDays(next);
    setDays(getDryDays());
  };

  return (
    <div className="space-y-2">
      {days.length > 0 && isDryToday() && (
        <div className="rounded-lg border border-red-700 bg-red-950/60 px-3 py-2 text-sm font-bold text-red-300">
          DRY DAY: aaj daaru/beer ki billing band hai.
        </div>
      )}
      {isOwner && (
        <details className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-zinc-300">
          <summary className="cursor-pointer">Dry days ({days.length})</summary>
          <div className="mt-2 flex gap-2">
            <input type="date" value={date} onChange={e => setDate(e.target.value)} className="rounded bg-zinc-800 px-2 py-1" />
            <button
              type="button"
              onClick={() => { if (date) update([...days, date]); setDate(''); }}
              className="rounded bg-amber-500 px-3 py-1 font-semibold text-zinc-950"
            >
              Add
            </button>
          </div>
          {days.map(d => (
            <div key={d} className="mt-1 flex justify-between">
              <span>{d}</span>
              <button type="button" onClick={() => update(days.filter(x => x !== d))} className="text-red-400">Hatao</button>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
