// GitHub path: src/components/SetupChecklist.tsx
import { useStore } from '@/store';
import { getDryDays } from '@/lib/dryDay';
import { useOwnerAccess } from '@/lib/ownerAccess';

/** Naye bar ke liye setup ke steps. Sab poora hote hi ye card chhup jaata hai. */
export function SetupChecklist() {
  const { db, navigate } = useStore();
  const { isOwner } = useOwnerAccess();

  const steps = [
    { label: 'Bar ka naam aur tax set karo', view: 'settings', done: db.settings.barName !== 'My Bar' },
    { label: 'Beer tap ya menu item add karo', view: 'menu', done: db.taps.length > 0 || (db.menuItems?.length ?? 0) > 0 },
    { label: 'Dry day ki dates daalo', view: 'pos', done: getDryDays().length > 0 },
    { label: 'Pehla bill banao', view: 'pos', done: db.invoices.length > 0 },
  ] as const;

  const count = steps.filter(s => s.done).length;
  if (!isOwner || count === steps.length) return null;

  return (
    <div className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-4">
      <div className="text-sm font-bold text-amber-300">
        Bar setup: {count}/{steps.length} ho gaya
      </div>
      <div className="mt-2 space-y-1">
        {steps.map(s => (
          <button
            key={s.label}
            type="button"
            onClick={() => navigate(s.view)}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-zinc-200 hover:bg-zinc-800"
          >
            <span>{s.done ? '✅' : '⬜'}</span>
            <span className={s.done ? 'text-zinc-500 line-through' : ''}>{s.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
