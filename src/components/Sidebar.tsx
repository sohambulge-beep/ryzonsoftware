import { useStore } from '@/store';
import type { ViewId } from '@/types';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { usePlan, type FeatureId } from '@/lib/plan';
import { useRole, filterItemsForRole } from '@/components/RoleGuard';
import {
  applyTextSize,
  cleanHidden,
  menuMode,
  readHidden,
  readTextSize,
  saveHidden,
  saveTextSize,
  simpleHidden,
  toggleId,
  type TextSize,
} from '@/lib/menuPrefs';

const NAV_ITEMS: {
  section: string;
  items: { id: ViewId; label: string; icon: string; iconClass?: string; badge?: string }[];
}[] = [
  {
    section: 'Core Management',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: 'fa-solid fa-gauge-high' },
      { id: 'pos', label: 'Point of Sale', icon: 'fa-solid fa-cash-register', iconClass: 'text-amber-400' },
      { id: 'billing', label: 'Invoices & Sales', icon: 'fa-solid fa-receipt' },
      { id: 'returns', label: 'Sales Returns', icon: 'fa-solid fa-rotate-left', iconClass: 'text-rose-400' },
      { id: 'gst', label: 'GST & e-Invoice', icon: 'fa-solid fa-file-invoice', iconClass: 'text-emerald-400' },
      { id: 'customers', label: 'Customers & Tabs', icon: 'fa-solid fa-users' },
      { id: 'expenses', label: 'Expenses', icon: 'fa-solid fa-money-bill-wave' },
      { id: 'inventory', label: 'Stock & Kegs', icon: 'fa-solid fa-boxes-stacked' },
      { id: 'stockaudit', label: 'Stock Audit', icon: 'fa-solid fa-clipboard-check', iconClass: 'text-amber-400' },
      { id: 'menu', label: 'Menu Items', icon: 'fa-solid fa-utensils', iconClass: 'text-lime-400' },
      { id: 'liquorlink', label: 'Liquor & Excise Link', icon: 'fa-solid fa-wine-bottle', iconClass: 'text-purple-400' },
      { id: 'cocktails', label: 'Cocktail Recipes', icon: 'fa-solid fa-martini-glass-citrus', iconClass: 'text-pink-400' },
      { id: 'happyhour', label: 'Happy Hour', icon: 'fa-solid fa-clock', iconClass: 'text-emerald-400' },
      { id: 'complimentary', label: 'Free Drinks', icon: 'fa-solid fa-gift', iconClass: 'text-rose-400' },
      { id: 'cancels', label: 'Cancelled Items', icon: 'fa-solid fa-ban', iconClass: 'text-orange-400' },
      { id: 'privacy', label: 'Privacy & Consent', icon: 'fa-solid fa-user-shield', iconClass: 'text-sky-400' },
      { id: 'tableskot', label: 'Tables & KOT', icon: 'fa-solid fa-chair', iconClass: 'text-amber-400' },
      { id: 'excise', label: 'Excise', icon: 'fa-solid fa-wine-bottle', iconClass: 'text-amber-400' },
      { id: 'bank', label: 'Bank', icon: 'fa-solid fa-building-columns', iconClass: 'text-emerald-400' },
      { id: 'export', label: 'Export', icon: 'fa-solid fa-file-export', iconClass: 'text-cyan-400' },
      { id: 'activity', label: 'Activity log', icon: 'fa-solid fa-clock-rotate-left', iconClass: 'text-cyan-400' },
      { id: 'staff', label: 'Staff', icon: 'fa-solid fa-user-tie', iconClass: 'text-amber-400' },
    ],
  },
  {
    section: 'Business Tracker',
    items: [
      { id: 'owner', label: 'Owner Dashboard', icon: 'fa-solid fa-store', iconClass: 'text-amber-300' },
      { id: 'insights', label: 'Business Insights', icon: 'fa-solid fa-lightbulb', iconClass: 'text-amber-400' },
      { id: 'suppliers', label: 'Suppliers & Purchases', icon: 'fa-solid fa-truck', iconClass: 'text-amber-400' },
      { id: 'payments', label: 'Customer Payments', icon: 'fa-solid fa-hand-holding-dollar', iconClass: 'text-emerald-400' },
      { id: 'profitloss', label: 'Profit & Loss', icon: 'fa-solid fa-chart-line', iconClass: 'text-cyan-400' },
      { id: 'reports', label: 'Reports & Analytics', icon: 'fa-solid fa-clipboard-list', iconClass: 'text-indigo-400' },
      { id: 'backup', label: 'Backup & Restore', icon: 'fa-solid fa-database', iconClass: 'text-rose-400' },
    ],
  },
];

const VIEW_FEATURE: Partial<Record<ViewId, FeatureId>> = {
  expenses: 'expenses',
  profitloss: 'profit',
  insights: 'insights',
};

// Label and icon of every page, used by the "Recent" shortcuts at the top.
const ITEM_LOOKUP = new Map<ViewId, { label: string; icon: string; iconClass?: string }>();
for (const g of NAV_ITEMS) {
  for (const it of g.items) {
    ITEM_LOOKUP.set(it.id, { label: it.label, icon: it.icon, iconClass: it.iconClass });
  }
}
ITEM_LOOKUP.set('settings', { label: 'Settings & Plan', icon: 'fa-solid fa-gear' });

const ALL_NAV_IDS: string[] = NAV_ITEMS.flatMap(g => g.items.map(i => i.id as string));

const RECENT_KEY = 'pt_recent_views';
const MAX_KEPT = 8;
const SHOW_RECENT = 3;

const GUIDE_KEY = 'pt_guide_hidden';
const DEFAULT_BAR_NAME = 'My Bar';

interface GuideStep {
  id: string;
  label: string;
  hint: string;
  view: ViewId;
  done: boolean;
}

function readRecents(): ViewId[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: ViewId[] = [];
    for (const x of parsed) {
      if (typeof x === 'string' && !seen.has(x) && ITEM_LOOKUP.has(x as ViewId)) {
        seen.add(x);
        out.push(x as ViewId);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { db, currentView, navigate } = useStore();
  const { hasFeature, plan } = usePlan();
  const { role, permissions, loading: roleLoading } = useRole();
  const [clock, setClock] = useState('');
  const [recents, setRecents] = useState<ViewId[]>([]);
  const [recentsReady, setRecentsReady] = useState(false);
  const [guideHidden, setGuideHidden] = useState(true);
  const [backupDone, setBackupDone] = useState(false);
  const [hidden, setHidden] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [textSize, setTextSize] = useState<TextSize>('normal');

  // Settings & Plan is for the owner (or someone the owner gave the permission to).
  const permissionList: string[] = permissions;
  const canSettings = roleLoading || role === 'owner' || permissionList.includes('settings');

  useEffect(() => {
    const update = () => {
      setClock(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, []);

  // The saved list is read only after the page has opened, so the server and the browser show the same thing.
  useEffect(() => {
    setRecents(readRecents());
    setRecentsReady(true);
  }, []);

  useEffect(() => {
    if (!recentsReady) return;
    setRecents(prev => [currentView, ...prev.filter(x => x !== currentView)].slice(0, MAX_KEPT));
  }, [currentView, recentsReady]);

  useEffect(() => {
    if (!recentsReady) return;
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recents));
    } catch {
      // storage can be blocked; the shortcuts just will not be remembered
    }
  }, [recents, recentsReady]);

  // The guide stays hidden until the saved choice is read, so the first screen does not flicker.
  useEffect(() => {
    try {
      setGuideHidden(localStorage.getItem(GUIDE_KEY) === '1');
    } catch {
      setGuideHidden(false);
    }
  }, []);

  useEffect(() => {
    try {
      setBackupDone(!!localStorage.getItem('pt_auto_last_at'));
    } catch {
      // ignore
    }
  }, [db, currentView]);

  // The person's own menu choices are read only after the page has opened (keeps server and browser the same).
  useEffect(() => {
    setHidden(readHidden(ALL_NAV_IDS));
    const size = readTextSize();
    setTextSize(size);
    applyTextSize(size);
  }, []);

  function updateHidden(next: string[]) {
    const clean = cleanHidden(next, ALL_NAV_IDS);
    setHidden(clean);
    saveHidden(clean);
  }

  function chooseTextSize(size: TextSize) {
    setTextSize(size);
    saveTextSize(size);
    applyTextSize(size);
  }

  function hideGuide() {
    setGuideHidden(true);
    try {
      localStorage.setItem(GUIDE_KEY, '1');
    } catch {
      // ignore
    }
  }

  const totalExpenses = db.expenses.reduce((s, e) => s + e.amount, 0);
  const totalDue = db.customers.reduce((s, c) => s + c.currentBalance, 0);
  const lowStock = db.taps.filter(t => t.currentLiters < 10).length;

  const badges: Partial<Record<ViewId, string>> = {
    pos: 'Live',
    billing: String(db.invoices.length),
    customers: String(db.customers.length),
    expenses: `₹${Math.round(totalExpenses)}`,
    inventory: `${lowStock} Taps`,
    payments: `₹${Math.round(totalDue)}`,
  };

  // Pages this person is allowed to see (same rules as the list below).
  const allowedIds = new Set<ViewId>();
  for (const group of NAV_ITEMS) {
    const list = roleLoading ? group.items : filterItemsForRole(group.items, role, permissions);
    for (const item of list) {
      const feature = VIEW_FEATURE[item.id];
      if (!feature || hasFeature(feature)) allowedIds.add(item.id);
    }
  }
  if (canSettings) allowedIds.add('settings');

  const recentItems = recents
    .filter(id => id !== currentView && id !== 'dashboard' && allowedIds.has(id) && ITEM_LOOKUP.has(id) && !hidden.includes(id))
    .slice(0, SHOW_RECENT)
    .map(id => ({ id, ...ITEM_LOOKUP.get(id)! }));

  const barName = String(db.settings?.barName ?? '').trim();
  const steps: GuideStep[] = [
    {
      id: 'name',
      label: 'Set your bar name and tax',
      hint: 'Open Settings and type your own business name.',
      view: 'settings',
      done: barName !== '' && barName !== DEFAULT_BAR_NAME,
    },
    {
      id: 'taps',
      label: 'Add your beers (taps)',
      hint: 'Open Stock & Kegs and add each beer with its price.',
      view: 'inventory',
      done: db.taps.length > 0,
    },
    {
      id: 'customers',
      label: 'Add a regular customer',
      hint: 'Optional. Open Customers & Tabs to add one.',
      view: 'customers',
      done: db.customers.length > 0,
    },
    {
      id: 'bill',
      label: 'Make your first bill',
      hint: 'Open Point of Sale and bill one pint.',
      view: 'pos',
      done: db.invoices.length > 0,
    },
    {
      id: 'backup',
      label: 'Turn on cloud backup',
      hint: 'Open Excise, then the Cloud backup tab (or My account) and sign in.',
      view: 'excise',
      done: backupDone,
    },
  ];
  const doneCount = steps.filter(s => s.done).length;
  const showGuide =
    !guideHidden &&
    doneCount < steps.length &&
    allowedIds.has('inventory') &&
    allowedIds.has('pos') &&
    allowedIds.has('settings');

  return (
    <>
      {open && <button type="button" aria-label="Close menu" className="fixed inset-0 w-full h-full bg-black/60 z-40 md:hidden cursor-default" onClick={onClose} />}
      <aside
        className={`w-64 bg-zinc-950 border-r border-zinc-800 flex flex-col z-50 flex-shrink-0 fixed md:static top-0 bottom-0 transition-transform duration-300 ${
          open ? 'translate-x-0 shadow-2xl' : '-translate-x-full md:translate-x-0'
        }`}
      >
        {/* Logo */}
        <div className="px-5 py-5 border-b border-zinc-800/80 flex items-center justify-between">
          <button type="button" className="flex items-center gap-3 cursor-pointer" onClick={() => navigate('dashboard')}>
            <div className="w-10 h-10 bg-gradient-to-br from-amber-400 to-amber-600 rounded-xl flex items-center justify-center shadow-lg shadow-amber-500/20 text-zinc-950 font-bold">
              <i className="fa-solid fa-beer-mug-empty text-xl" />
            </div>
            <div>
              <div className="flex items-center leading-none">
                <span className="font-display text-2xl font-bold tracking-tight text-amber-400">TAP</span>
                <span className="font-display text-2xl font-bold tracking-tight text-white">TRACK</span>
              </div>
              <span className="text-[10px] text-zinc-500 font-mono tracking-wider uppercase">Bar OS & Tracker</span>
            </div>
          </button>
          <button className="md:hidden text-zinc-400 hover:text-white p-2" onClick={onClose}>
            <i className="fa-solid fa-xmark text-lg" />
          </button>
        </div>

        {/* Navigation */}
        <div className="px-3 py-4 flex-1 overflow-y-auto scrollbar-thin space-y-5">
          {showGuide && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-amber-400">
                  Getting started
                </span>
                <span className="text-[11px] font-mono text-zinc-400">
                  {`${doneCount} of ${steps.length}`}
                </span>
              </div>
              <div className="mb-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full bg-amber-500"
                  style={{ width: `${Math.round((doneCount * 100) / steps.length)}%` }}
                />
              </div>
              <div className="space-y-1">
                {steps.map(step => (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => {
                      navigate(step.view);
                      onClose();
                    }}
                    className="flex w-full items-start gap-x-2.5 rounded-md px-1.5 py-2 text-left text-sm touch-manipulation hover:bg-zinc-800/70 active:bg-zinc-800"
                  >
                    <i
                      className={`${
                        step.done ? 'fa-solid fa-circle-check text-emerald-400' : 'fa-regular fa-circle text-zinc-500'
                      } mt-0.5 w-4 text-center`}
                    />
                    <span className="flex-1">
                      <span className={step.done ? 'text-zinc-500 line-through' : 'text-zinc-200'}>{step.label}</span>
                      {!step.done && <span className="block text-[11px] text-zinc-500">{step.hint}</span>}
                    </span>
                  </button>
                ))}
              </div>
              <button type="button" className="mt-2 text-[11px] text-zinc-500 underline" onClick={hideGuide}>
                Hide guide
              </button>
            </div>
          )}

          {recentItems.length > 0 && (
            <div>
              <div className="text-[11px] font-mono uppercase tracking-wider px-3 mb-2 font-semibold text-zinc-500">
                Recent
              </div>
              <nav className="space-y-1">
                {recentItems.map(item => (
                  <button
                    key={`recent-${item.id}`}
                    type="button"
                    onClick={() => {
                      navigate(item.id);
                      onClose();
                    }}
                    className="nav-link w-full flex items-center gap-x-3 px-3.5 py-2.5 rounded-lg text-sm cursor-pointer transition-colors duration-150 touch-manipulation text-left text-zinc-300 hover:bg-zinc-800 active:bg-zinc-800"
                  >
                    <i className={`${item.icon} w-5 text-center ${item.iconClass ?? 'text-zinc-400'}`} />
                    <span className="flex-1">{item.label}</span>
                  </button>
                ))}
              </nav>
            </div>
          )}

          {NAV_ITEMS.map(group => {
            const items = (roleLoading ? group.items : filterItemsForRole(group.items, role, permissions)).filter(item => {
              const feature = VIEW_FEATURE[item.id];
              return !feature || hasFeature(feature);
            });
            const visible = editing ? items : items.filter(item => !hidden.includes(item.id));
            if (visible.length === 0) return null;
            return (
            <div key={group.section}>
              <div
                className={`text-[11px] font-mono uppercase tracking-wider px-3 mb-2 font-semibold ${
                  group.section === 'Business Tracker' ? 'text-amber-400/90 flex items-center gap-1.5' : 'text-zinc-500'
                }`}
              >
                {group.section === 'Business Tracker' && <i className="fa-solid fa-bolt text-[10px]" />}
                {group.section}
              </div>
              <nav className="space-y-1">
                {visible.map(item => {
                  const isHidden = hidden.includes(item.id);
                  const locked = item.id === 'dashboard';
                  return (
                  <button
                    key={item.id}
                    onClick={() => {
                      if (editing) {
                        if (!locked) updateHidden(toggleId(hidden, item.id, ALL_NAV_IDS));
                        return;
                      }
                      navigate(item.id); onClose();
                    }}
                    type="button"
                    className={`nav-link w-full flex items-center gap-x-3 px-3.5 py-3.5 rounded-lg text-sm cursor-pointer transition-colors duration-150 touch-manipulation text-left ${
                      editing && isHidden ? 'opacity-45' : ''
                    } ${
                      currentView === item.id && !editing
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : 'text-zinc-300 hover:bg-zinc-800 active:bg-zinc-800'
                    }`}
                  >
                    <i className={`${item.icon} w-5 text-center ${currentView === item.id && !editing ? 'text-zinc-950' : item.iconClass ?? 'text-zinc-400'}`} />
                    <span className="flex-1">{item.label}</span>
                    {editing ? (
                      <i
                        className={`fa-solid ${locked ? 'fa-lock' : isHidden ? 'fa-eye-slash' : 'fa-eye'} ml-auto text-xs ${
                          isHidden ? 'text-zinc-500' : 'text-emerald-400'
                        }`}
                      />
                    ) : (
                      <>
                        {item.id === 'pos' && (
                          <span className={`ml-auto text-[10px] font-mono px-1.5 py-0.5 rounded ${
                            currentView === item.id ? 'bg-zinc-900/30 text-zinc-900' : 'bg-amber-500/20 text-amber-400'
                          }`}>Live</span>
                        )}
                        {badges[item.id] && item.id !== 'pos' && (
                          <span className={`ml-auto text-[10px] font-mono px-2 py-0.5 rounded-full ${
                            item.id === 'expenses' ? 'bg-red-950/80 border border-red-900/40 text-red-300' :
                            item.id === 'inventory' ? 'bg-amber-500/20 text-amber-300' :
                            item.id === 'payments' ? 'bg-amber-500/10 border border-amber-500/30 text-amber-400' :
                            'bg-zinc-800 text-zinc-300'
                          }`}>{badges[item.id]}</span>
                        )}
                      </>
                    )}
                  </button>
                  );
                })}
              </nav>
            </div>
            );
          })}

          {/* My menu: simple / full / customize, and bigger text */}
          <div className="rounded-lg border border-zinc-700/70 p-3 space-y-2.5">
            <div className="text-[11px] font-mono uppercase tracking-wider font-semibold text-amber-400/90">My menu</div>
            <div className="flex flex-wrap gap-1.5">
              {([
                ['simple', 'Simple'],
                ['full', 'Full'],
              ] as const).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    updateHidden(mode === 'simple' ? simpleHidden(ALL_NAV_IDS) : []);
                    setEditing(false);
                  }}
                  className={`rounded-md border px-3 py-2 text-xs touch-manipulation ${
                    !editing && menuMode(hidden, ALL_NAV_IDS) === mode
                      ? 'border-amber-500 bg-amber-500/20 text-amber-200'
                      : 'border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setEditing(v => !v)}
                className={`rounded-md border px-3 py-2 text-xs touch-manipulation ${
                  editing ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200' : 'border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                }`}
              >
                {editing ? 'Done' : 'Customize'}
              </button>
            </div>
            {editing && (
              <p className="text-[11px] text-zinc-400">Tap a screen to hide or show it. A green eye means it is shown.</p>
            )}
            {!editing && hidden.length > 0 && (
              <p className="text-[11px] text-zinc-400">Hidden screens can still be opened from the Search button at the top.</p>
            )}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-zinc-400 mr-1">Text size:</span>
              {([
                ['normal', 'Normal'],
                ['large', 'Large'],
              ] as const).map(([size, label]) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => chooseTextSize(size)}
                  className={`rounded-md border px-3 py-2 text-xs touch-manipulation ${
                    textSize === size ? 'border-amber-500 bg-amber-500/20 text-amber-200' : 'border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Pricing Link */}
          <div className="mt-5">
            <div className="text-[11px] font-mono uppercase tracking-wider px-3 mb-2 font-semibold text-zinc-500">
              Account
            </div>
            <nav className="space-y-1">
              {canSettings && (
                <button
                  type="button"
                  onClick={() => { navigate('settings'); onClose(); }}
                  className={`nav-link w-full flex items-center gap-x-3 px-3.5 py-3.5 rounded-lg text-sm cursor-pointer transition-colors duration-150 touch-manipulation text-left ${
                    currentView === 'settings' ? 'bg-amber-500 text-zinc-950 font-semibold' : 'text-zinc-300 hover:bg-zinc-800 active:bg-zinc-800'
                  }`}
                >
                  <i className={`fa-solid fa-gear w-5 text-center ${currentView === 'settings' ? 'text-zinc-950' : 'text-zinc-400'}`} />
                  <span className="flex-1">Settings & Plan</span>
                </button>
              )}
              <Link
                to="/pricing"
                className="nav-link w-full flex items-center gap-x-3 px-3.5 py-3.5 rounded-lg text-sm cursor-pointer transition-colors duration-150 touch-manipulation text-left text-zinc-300 hover:bg-zinc-800 active:bg-zinc-800"
              >
                <i className="fa-solid fa-tag w-5 text-center text-amber-400" />
                <span className="flex-1">Pricing</span>
              </Link>
            </nav>
          </div>
        </div>

        {/* System Status */}
        <div className="p-3 border-t border-zinc-800/80 bg-zinc-900/40">
          <div className="flex items-center justify-between text-xs text-zinc-400 mb-1">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" /> Taphouse Mode
            </span>
            <span className="font-mono text-amber-400 text-[11px]">{clock}</span>
          </div>
          <div className="text-[11px] text-zinc-500 truncate">TapTrack v2.4 &bull; {plan === 'premium' ? 'All Modules Active' : `${plan === 'pro' ? 'Pro' : 'Basic'} Plan Active`}</div>
        </div>
      </aside>
    </>
  );
}
