import { useMemo, useState } from 'react';
import { useStore } from '@/store';
import { fmtMoney } from '@/utils';
import type { MenuItem } from '@/types';
import { MENU_CATEGORIES, isLowStock, marginOf } from '@/lib/menuItems';

interface Draft {
  id?: string;
  name: string;
  price: string;
  cost: string;
  category: string;
  unit: string;
  trackStock: boolean;
  stock: string;
  lowStockAt: string;
  hsnCode: string;
  gstRate: string;
  active: boolean;
}

const emptyDraft = (): Draft => ({
  name: '',
  price: '',
  cost: '',
  category: 'Food',
  unit: 'plate',
  trackStock: false,
  stock: '',
  lowStockAt: '5',
  hsnCode: '',
  gstRate: '',
  active: true,
});

export function MenuItemsView() {
  const { db, saveMenuItem, deleteMenuItem, adjustMenuStock } = useStore();
  const items: MenuItem[] = db.menuItems ?? [];
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [addQty, setAddQty] = useState<Record<string, string>>({});

  const categories = useMemo(() => Array.from(new Set(items.map(i => i.category).filter(Boolean))), [items]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter(i => (category === 'all' || i.category === category) && (!q || i.name.toLowerCase().includes(q)));
  }, [items, search, category]);
  const lowCount = items.filter(isLowStock).length;

  const startEdit = (i: MenuItem) => {
    setNotice(null);
    setDraft({
      id: i.id,
      name: i.name,
      price: String(i.price),
      cost: String(i.cost),
      category: i.category,
      unit: i.unit,
      trackStock: i.trackStock,
      stock: String(i.stock),
      lowStockAt: String(i.lowStockAt),
      hsnCode: i.hsnCode ?? '',
      gstRate: i.gstRate === undefined ? '' : String(i.gstRate),
      active: i.active,
    });
  };

  const submit = () => {
    if (!draft) return;
    const res = saveMenuItem({
      id: draft.id,
      name: draft.name,
      price: Number(draft.price) || 0,
      cost: Number(draft.cost) || 0,
      category: draft.category,
      unit: draft.unit,
      trackStock: draft.trackStock,
      stock: Number(draft.stock) || 0,
      lowStockAt: Number(draft.lowStockAt) || 0,
      hsnCode: draft.hsnCode,
      gstRate: draft.gstRate.trim() === '' ? undefined : Number(draft.gstRate),
      active: draft.active,
    });
    setNotice({ ok: res.ok, text: res.message });
    if (res.ok) setDraft(null);
  };

  const toggleActive = (i: MenuItem) =>
    saveMenuItem({
      id: i.id,
      name: i.name,
      price: i.price,
      cost: i.cost,
      category: i.category,
      unit: i.unit,
      trackStock: i.trackStock,
      stock: i.stock,
      lowStockAt: i.lowStockAt,
      hsnCode: i.hsnCode,
      gstRate: i.gstRate,
      active: !i.active,
    });

  const remove = (i: MenuItem) => {
    if (!confirm(`Delete "${i.name}"? Old bills are not changed.`)) return;
    deleteMenuItem(i.id);
  };

  const addStock = (i: MenuItem) => {
    const n = Number(addQty[i.id]);
    if (!(n > 0)) return;
    adjustMenuStock(i.id, n);
    setAddQty(q => ({ ...q, [i.id]: '' }));
  };

  const input =
    'bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-200 outline-none focus:border-amber-500';
  const label = 'text-[0.65rem] uppercase tracking-wider text-zinc-400 font-semibold font-mono';
  const margin = draft ? Math.round((((Number(draft.price) || 0) - (Number(draft.cost) || 0)) / (Number(draft.price) || 1)) * 1000) / 10 : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-400 max-w-2xl">
          Food, snacks, soft drinks, cigarettes, a jug or a bucket: anything sold by the piece. Beer from the keg stays in
          Stock &amp; Kegs. These items show in the billing screen under <b>Items</b> and in Tables &amp; KOT.
        </p>
        <button
          onClick={() => {
            setNotice(null);
            setDraft(emptyDraft());
          }}
          className="bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs px-4 py-2 rounded-lg"
        >
          <i className="fa-solid fa-plus mr-1.5" /> New Item
        </button>
      </div>

      {notice && (
        <div
          className={`text-xs rounded-lg px-3 py-2 border ${
            notice.ok ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300' : 'bg-red-950/40 border-red-800/60 text-red-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {lowCount > 0 && (
        <div className="text-xs rounded-lg px-3 py-2 border bg-amber-950/30 border-amber-800/50 text-amber-300">
          {lowCount} item(s) are running low on stock.
        </div>
      )}

      {/* ---------- Form ---------- */}
      {draft && (
        <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-4">
          <h3 className="font-bold text-white text-sm">{draft.id ? 'Edit Item' : 'New Item'}</h3>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <label className="block md:col-span-2">
              <span className={label}>Name</span>
              <input className={`${input} w-full mt-1`} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Chicken Tikka" />
            </label>
            <label className="block">
              <span className={label}>Selling price (₹)</span>
              <input type="number" min="0" className={`${input} w-full mt-1`} value={draft.price} onChange={e => setDraft({ ...draft, price: e.target.value })} placeholder="320" />
            </label>
            <label className="block">
              <span className={label}>Cost to you (₹)</span>
              <input type="number" min="0" className={`${input} w-full mt-1`} value={draft.cost} onChange={e => setDraft({ ...draft, cost: e.target.value })} placeholder="120" />
            </label>
            <label className="block">
              <span className={label}>Category</span>
              <input list="menu-categories" className={`${input} w-full mt-1`} value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value })} />
              <datalist id="menu-categories">
                {MENU_CATEGORIES.map(c => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
            <label className="block">
              <span className={label}>One piece is a</span>
              <input className={`${input} w-full mt-1`} value={draft.unit} onChange={e => setDraft({ ...draft, unit: e.target.value })} placeholder="plate / piece / bottle" />
            </label>
            <label className="block">
              <span className={label}>GST rate % (optional)</span>
              <input type="number" min="0" max="28" className={`${input} w-full mt-1`} value={draft.gstRate} onChange={e => setDraft({ ...draft, gstRate: e.target.value })} placeholder="5" />
            </label>
            <label className="block">
              <span className={label}>HSN / SAC (optional)</span>
              <input className={`${input} w-full mt-1`} value={draft.hsnCode} onChange={e => setDraft({ ...draft, hsnCode: e.target.value })} placeholder="996331" />
            </label>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-3 space-y-2">
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input type="checkbox" checked={draft.trackStock} onChange={e => setDraft({ ...draft, trackStock: e.target.checked })} />
              Count stock for this item (leave off for items cooked fresh)
            </label>
            {draft.trackStock && (
              <div className="grid grid-cols-2 gap-3 max-w-md">
                <label className="block">
                  <span className={label}>Stock in hand</span>
                  <input type="number" min="0" className={`${input} w-full mt-1`} value={draft.stock} onChange={e => setDraft({ ...draft, stock: e.target.value })} />
                </label>
                <label className="block">
                  <span className={label}>Warn when this few left</span>
                  <input type="number" min="0" className={`${input} w-full mt-1`} value={draft.lowStockAt} onChange={e => setDraft({ ...draft, lowStockAt: e.target.value })} />
                </label>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs bg-zinc-950/60 border border-zinc-800 rounded-lg px-3 py-2">
            <span className="text-zinc-400">
              Margin: <b className={`font-mono ${margin < 40 ? 'text-red-400' : 'text-emerald-400'}`}>{margin.toFixed(1)}%</b>
            </span>
            <label className="flex items-center gap-1.5 text-zinc-300 ml-auto cursor-pointer">
              <input type="checkbox" checked={draft.active} onChange={e => setDraft({ ...draft, active: e.target.checked })} />
              Show on billing screen
            </label>
          </div>

          <div className="flex gap-2">
            <button onClick={submit} className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs px-4 py-2 rounded-lg">
              Save Item
            </button>
            <button onClick={() => setDraft(null)} className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs px-4 py-2 rounded-lg">
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* ---------- List ---------- */}
      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <input className={`${input} w-full sm:w-64`} value={search} onChange={e => setSearch(e.target.value)} placeholder="Search items" />
          <div className="flex flex-wrap gap-1.5">
            {['all', ...categories].map(c => (
              <button
                key={c}
                onClick={() => setCategory(c)}
                className={`px-2.5 py-1 text-xs rounded font-bold ${
                  category === c ? 'bg-amber-500 text-zinc-950' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                }`}
              >
                {c === 'all' ? 'All' : c}
              </button>
            ))}
          </div>
        </div>
      )}

      {items.length === 0 && !draft ? (
        <div className="text-center py-12 text-zinc-500 text-xs border border-dashed border-zinc-800 rounded-xl">
          <i className="fa-solid fa-utensils text-3xl mb-2 block opacity-40" />
          No items yet. Press <b>New Item</b> to add your first dish or snack.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {shown.map(i => (
            <div key={i.id} className={`p-4 rounded-xl border bg-zinc-900/70 space-y-2 ${i.active ? 'border-zinc-800' : 'border-zinc-800 opacity-60'}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="font-bold text-white text-sm leading-snug">{i.name}</h4>
                  <p className="text-[10px] text-zinc-500">
                    {i.category} • per {i.unit || 'piece'}
                    {i.gstRate !== undefined ? ` • GST ${i.gstRate}%` : ''} • {i.active ? 'On billing screen' : 'Hidden'}
                  </p>
                </div>
                <span className="font-mono font-bold text-amber-400 text-sm">{fmtMoney(i.price)}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-[10px] border-t border-zinc-800 pt-2">
                <div>
                  <div className="text-zinc-500">Cost</div>
                  <div className="font-mono text-xs text-white">{fmtMoney(i.cost)}</div>
                </div>
                <div>
                  <div className="text-zinc-500">Margin</div>
                  <div className={`font-mono text-xs ${marginOf(i) < 40 ? 'text-red-400' : 'text-emerald-400'}`}>{marginOf(i).toFixed(1)}%</div>
                </div>
                <div>
                  <div className="text-zinc-500">Stock</div>
                  <div className={`font-mono text-xs ${isLowStock(i) ? 'text-red-400 font-bold' : 'text-white'}`}>{i.trackStock ? i.stock : 'not counted'}</div>
                </div>
              </div>
              {i.trackStock && (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    value={addQty[i.id] ?? ''}
                    onChange={e => setAddQty(q => ({ ...q, [i.id]: e.target.value }))}
                    placeholder="Add stock"
                    className={`${input} w-28 py-1`}
                    aria-label={`Add stock for ${i.name}`}
                  />
                  <button onClick={() => addStock(i)} className="text-[11px] text-emerald-400 hover:underline">
                    Add
                  </button>
                </div>
              )}
              <div className="flex gap-3 text-[11px]">
                <button onClick={() => startEdit(i)} className="text-amber-400 hover:underline">
                  Edit
                </button>
                <button onClick={() => toggleActive(i)} className="text-zinc-400 hover:underline">
                  {i.active ? 'Hide' : 'Show'}
                </button>
                <button onClick={() => remove(i)} className="text-red-400 hover:underline ml-auto">
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
