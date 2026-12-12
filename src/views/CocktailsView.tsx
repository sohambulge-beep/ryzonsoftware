import { useMemo, useState } from 'react';
import { useStore } from '@/store';
import { fmtMoney } from '@/utils';
import type { Recipe, RecipeIngredient } from '@/types';
import { marginPct, maxServings, recipeCost, usageReport } from '@/lib/cocktails';

interface Draft {
  id?: string;
  name: string;
  price: string;
  category: string;
  active: boolean;
  ingredients: { tapId: string; ml: string }[];
}

const emptyDraft = (): Draft => ({
  name: '',
  price: '',
  category: '',
  active: true,
  ingredients: [{ tapId: '', ml: '' }],
});

const RANGES = [
  { id: 'today', label: 'Today', days: 0 },
  { id: '7', label: 'Last 7 days', days: 7 },
  { id: '30', label: 'Last 30 days', days: 30 },
] as const;

export function CocktailsView() {
  const { db, saveRecipe, deleteRecipe } = useStore();
  const recipes: Recipe[] = db.recipes ?? [];
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('today');

  const tapName = (id: string) => db.taps.find(t => t.id === id)?.name ?? 'Removed item';

  // ----- live numbers for the form -----
  const draftRecipe = useMemo<Recipe | null>(() => {
    if (!draft) return null;
    const ingredients: RecipeIngredient[] = draft.ingredients
      .filter(i => i.tapId && Number(i.ml) > 0)
      .map(i => ({ tapId: i.tapId, ml: Number(i.ml) }));
    return {
      id: draft.id ?? 'draft',
      name: draft.name,
      price: Number(draft.price) || 0,
      ingredients,
      active: draft.active,
      createdAt: '',
    };
  }, [draft]);
  const draftCost = draftRecipe ? recipeCost(draftRecipe, db.taps) : 0;
  const draftMargin = draftRecipe ? marginPct(draftRecipe.price, draftCost) : 0;
  const draftCanMake = draftRecipe && draftRecipe.ingredients.length > 0 ? maxServings(draftRecipe, db.taps) : 0;

  const startEdit = (r: Recipe) => {
    setNotice(null);
    setDraft({
      id: r.id,
      name: r.name,
      price: String(r.price),
      category: r.category ?? '',
      active: r.active,
      ingredients: r.ingredients.map(i => ({ tapId: i.tapId, ml: String(i.ml) })),
    });
  };

  const setIng = (idx: number, patch: Partial<{ tapId: string; ml: string }>) =>
    setDraft(d => (d ? { ...d, ingredients: d.ingredients.map((x, i) => (i === idx ? { ...x, ...patch } : x)) } : d));

  const submit = () => {
    if (!draft) return;
    const res = saveRecipe({
      id: draft.id,
      name: draft.name,
      price: Number(draft.price) || 0,
      category: draft.category,
      active: draft.active,
      ingredients: draft.ingredients.map(i => ({ tapId: i.tapId, ml: Number(i.ml) || 0 })),
    });
    setNotice({ ok: res.ok, text: res.message });
    if (res.ok) setDraft(null);
  };

  const toggleActive = (r: Recipe) => {
    saveRecipe({
      id: r.id,
      name: r.name,
      price: r.price,
      category: r.category,
      active: !r.active,
      ingredients: r.ingredients,
    });
  };

  const remove = (r: Recipe) => {
    if (!confirm(`Delete "${r.name}"? Old bills are not changed.`)) return;
    deleteRecipe(r.id);
  };

  // ----- usage report -----
  const report = useMemo(() => {
    const def = RANGES.find(x => x.id === range)!;
    const now = new Date();
    const fromMs =
      def.days === 0
        ? new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
        : Date.now() - def.days * 86400000;
    return usageReport(db.invoices, fromMs);
  }, [db.invoices, range]);
  const soldRows = Object.entries(report.sold).sort((a, b) => b[1].qty - a[1].qty);
  const usedRows = Object.entries(report.used).sort((a, b) => b[1] - a[1]);

  const input =
    'bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-200 outline-none focus:border-amber-500';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-400 max-w-2xl">
          Make a cocktail from items in your Stock (vodka, rum, juice...). When a cocktail is billed, each ingredient
          is cut from stock in ml. Cancel Bill or Sales Return puts it back.
        </p>
        <button
          onClick={() => {
            setNotice(null);
            setDraft(emptyDraft());
          }}
          className="bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs px-4 py-2 rounded-lg"
        >
          <i className="fa-solid fa-plus mr-1.5" /> New Cocktail
        </button>
      </div>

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

      {db.taps.length === 0 && (
        <div className="text-xs rounded-lg px-3 py-2 border bg-amber-950/30 border-amber-800/50 text-amber-300">
          First add your ingredients (vodka, rum, lime juice...) in <b>Stock &amp; Kegs</b>. Then come back here to
          make cocktails from them.
        </div>
      )}

      {/* ---------- Form ---------- */}
      {draft && (
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-4">
          <h3 className="font-bold text-white text-sm">{draft.id ? 'Edit Cocktail' : 'New Cocktail'}</h3>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="block">
              <span className="text-[0.65rem] uppercase tracking-wider text-zinc-400 font-semibold font-mono">Name</span>
              <input
                className={`${input} w-full mt-1`}
                value={draft.name}
                onChange={e => setDraft({ ...draft, name: e.target.value })}
                placeholder="e.g. Long Island Iced Tea"
              />
            </label>
            <label className="block">
              <span className="text-[0.65rem] uppercase tracking-wider text-zinc-400 font-semibold font-mono">
                Selling price (₹)
              </span>
              <input
                type="number"
                min="0"
                className={`${input} w-full mt-1`}
                value={draft.price}
                onChange={e => setDraft({ ...draft, price: e.target.value })}
                placeholder="450"
              />
            </label>
            <label className="block">
              <span className="text-[0.65rem] uppercase tracking-wider text-zinc-400 font-semibold font-mono">
                Group (optional)
              </span>
              <input
                className={`${input} w-full mt-1`}
                value={draft.category}
                onChange={e => setDraft({ ...draft, category: e.target.value })}
                placeholder="Classic / Shots / Mocktail"
              />
            </label>
          </div>

          <div className="space-y-2">
            <div className="text-[0.65rem] uppercase tracking-wider text-zinc-400 font-semibold font-mono">
              Ingredients (quantity for ONE drink)
            </div>
            {draft.ingredients.map((ing, idx) => {
              const tap = db.taps.find(t => t.id === ing.tapId);
              return (
                <div key={idx} className="flex flex-wrap items-center gap-2">
                  <select
                    className={`${input} flex-1 min-w-[180px]`}
                    value={ing.tapId}
                    onChange={e => setIng(idx, { tapId: e.target.value })}
                  >
                    <option value="">Choose item from stock...</option>
                    {db.taps.map(t => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({(t.currentLiters * 1000).toFixed(0)} ml left)
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="5"
                    className={`${input} w-24`}
                    value={ing.ml}
                    onChange={e => setIng(idx, { ml: e.target.value })}
                    placeholder="ml"
                  />
                  <span className="text-[10px] text-zinc-500 w-24">
                    {tap && Number(ing.ml) > 0 ? `≈ ${fmtMoney((Number(ing.ml) / 1000) * tap.costPerLiter)}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft(d =>
                        d
                          ? {
                              ...d,
                              ingredients: d.ingredients.length > 1 ? d.ingredients.filter((_, i) => i !== idx) : d.ingredients,
                            }
                          : d,
                      )
                    }
                    className="text-red-400 hover:text-red-300 text-xs px-2"
                    title="Remove"
                  >
                    <i className="fa-solid fa-xmark" />
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => setDraft(d => (d ? { ...d, ingredients: [...d.ingredients, { tapId: '', ml: '' }] } : d))}
              className="text-xs text-amber-400 hover:underline"
            >
              + Add ingredient
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs bg-zinc-950/60 border border-zinc-800 rounded-lg px-3 py-2">
            <span className="text-zinc-400">
              Cost per drink: <b className="text-white font-mono">{fmtMoney(draftCost)}</b>
            </span>
            <span className="text-zinc-400">
              Margin:{' '}
              <b className={`font-mono ${draftMargin < 50 ? 'text-red-400' : 'text-emerald-400'}`}>
                {draftMargin.toFixed(1)}%
              </b>
            </span>
            <span className="text-zinc-400">
              Can make now: <b className="text-white font-mono">{draftCanMake}</b>
            </span>
            <label className="flex items-center gap-1.5 text-zinc-300 ml-auto cursor-pointer">
              <input
                type="checkbox"
                checked={draft.active}
                onChange={e => setDraft({ ...draft, active: e.target.checked })}
              />
              Show on billing screen
            </label>
          </div>

          <div className="flex gap-2">
            <button onClick={submit} className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs px-4 py-2 rounded-lg">
              Save Cocktail
            </button>
            <button
              onClick={() => setDraft(null)}
              className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs px-4 py-2 rounded-lg"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* ---------- Recipe cards ---------- */}
      {recipes.length === 0 && !draft ? (
        <div className="text-center py-12 text-zinc-500 text-xs border border-dashed border-zinc-800 rounded-xl">
          <i className="fa-solid fa-martini-glass-citrus text-3xl mb-2 block opacity-40" />
          No cocktails yet. Press <b>New Cocktail</b> to make your first recipe.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {recipes.map(r => {
            const cost = recipeCost(r, db.taps);
            const margin = marginPct(r.price, cost);
            const canMake = maxServings(r, db.taps);
            return (
              <div
                key={r.id}
                className={`p-4 rounded-xl border bg-zinc-900/70 space-y-3 ${
                  r.active ? 'border-zinc-800' : 'border-zinc-800 opacity-60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-white text-sm leading-snug">{r.name}</h4>
                    <p className="text-[10px] text-zinc-500">
                      {r.category ? `${r.category} • ` : ''}
                      {r.active ? 'On billing screen' : 'Hidden'}
                    </p>
                  </div>
                  <span className="font-mono font-bold text-amber-400 text-sm">{fmtMoney(r.price)}</span>
                </div>

                <ul className="text-[11px] text-zinc-300 space-y-0.5">
                  {r.ingredients.map(i => (
                    <li key={i.tapId} className="flex justify-between">
                      <span>{tapName(i.tapId)}</span>
                      <span className="font-mono text-zinc-400">{i.ml} ml</span>
                    </li>
                  ))}
                </ul>

                <div className="grid grid-cols-3 gap-2 text-center text-[10px] border-t border-zinc-800 pt-2">
                  <div>
                    <div className="text-zinc-500">Cost</div>
                    <div className="font-mono text-xs text-white">{fmtMoney(cost)}</div>
                  </div>
                  <div>
                    <div className="text-zinc-500">Margin</div>
                    <div className={`font-mono text-xs ${margin < 50 ? 'text-red-400' : 'text-emerald-400'}`}>
                      {margin.toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-500">Can make</div>
                    <div className={`font-mono text-xs ${canMake <= 3 ? 'text-red-400 font-bold' : 'text-white'}`}>
                      {canMake}
                    </div>
                  </div>
                </div>

                <div className="flex gap-2 text-[11px]">
                  <button onClick={() => startEdit(r)} className="text-amber-400 hover:underline">
                    Edit
                  </button>
                  <button onClick={() => toggleActive(r)} className="text-zinc-400 hover:underline">
                    {r.active ? 'Hide' : 'Show'}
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

      {/* ---------- Usage report ---------- */}
      <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-white text-sm">Cocktails sold &amp; ingredients used</h3>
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

        {soldRows.length === 0 ? (
          <p className="text-xs text-zinc-500">No cocktails sold in this period.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-zinc-500 text-left">
                  <th className="py-1 font-medium">Cocktail</th>
                  <th className="py-1 font-medium text-right">Sold</th>
                </tr>
              </thead>
              <tbody>
                {soldRows.map(([id, v]) => (
                  <tr key={id} className="border-t border-zinc-800/70 text-zinc-300">
                    <td className="py-1.5">{v.name}</td>
                    <td className="py-1.5 text-right font-mono">{v.qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-zinc-500 text-left">
                  <th className="py-1 font-medium">Ingredient</th>
                  <th className="py-1 font-medium text-right">Used</th>
                </tr>
              </thead>
              <tbody>
                {usedRows.map(([id, litres]) => (
                  <tr key={id} className="border-t border-zinc-800/70 text-zinc-300">
                    <td className="py-1.5">{tapName(id)}</td>
                    <td className="py-1.5 text-right font-mono">{(litres * 1000).toFixed(0)} ml</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
