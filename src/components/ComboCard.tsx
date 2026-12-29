// GitHub path: src/components/ComboCard.tsx
import { useState } from 'react';
import { useStore } from '@/store';
import { comboSaving, getCombos, saveCombos } from '@/lib/combos';

/** Owner abhi ke ticket ko combo bana sakta hai. Saving sabko dikhti hai. */
export function ComboCard({ isOwner }: { isOwner: boolean }) {
  const { cart } = useStore();
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [, setVersion] = useState(0);
  const combos = typeof window === 'undefined' ? [] : getCombos();
  const saving = comboSaving(cart);
  const normal = cart.reduce((s, i) => s + i.qty * i.unitPrice, 0);

  const update = (list: ReturnType<typeof getCombos>) => {
    saveCombos(list);
    setVersion(v => v + 1);
  };

  const add = () => {
    const p = Number(price);
    if (!name.trim() || cart.length === 0 || !(p > 0) || p >= normal) {
      alert(`Pehle ticket me items daalo, phir naam aur ₹${normal.toFixed(2)} se kam price likho.`);
      return;
    }
    update([...combos, { id: `combo-${Date.now()}`, name: name.trim(), price: p, items: cart.map(i => ({ beerId: i.beerId, qty: i.qty })) }]);
    setName('');
    setPrice('');
  };

  return (
    <div className="space-y-2">
      {saving > 0 && (
        <div className="rounded-lg border border-emerald-700 bg-emerald-950/60 px-3 py-2 text-sm font-bold text-emerald-300">
          Combo laga: ₹{saving.toFixed(2)} ki bachat
        </div>
      )}
      {isOwner && (
        <details className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-zinc-300">
          <summary className="cursor-pointer">Combo offers ({combos.length})</summary>
          <p className="mt-2 text-zinc-500">Ticket me combo ke items daalo, phir naam aur combo price likho.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input value={name} onChange={e => setName(e.target.value)} placeholder="Combo naam" className="rounded bg-zinc-800 px-2 py-1" />
            <input type="number" value={price} onChange={e => setPrice(e.target.value)} placeholder="Price ₹" className="w-24 rounded bg-zinc-800 px-2 py-1" />
            <button type="button" onClick={add} className="rounded bg-amber-500 px-3 py-1 font-semibold text-zinc-950">Save</button>
          </div>
          {combos.map(c => (
            <div key={c.id} className="mt-1 flex justify-between">
              <span>{c.name}: ₹{c.price}</span>
              <button type="button" onClick={() => update(combos.filter(x => x.id !== c.id))} className="text-red-400">Hatao</button>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
