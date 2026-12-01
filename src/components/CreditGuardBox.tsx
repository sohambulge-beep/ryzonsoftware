import { fmtMoney } from '@/utils';
import { checkCredit } from '@/lib/creditLimit';
import type { Customer } from '@/types';

interface Props {
  customer: Customer | undefined;
  billTotal: number; // the bill being made (0 when the ticket is empty)
  isOwner: boolean;
}

// Shows, under the customer box of the billing screen, how much credit the customer has used and what this bill would do.
export function CreditGuardBox({ customer, billTotal, isOwner }: Props) {
  const c = checkCredit(customer, billTotal);
  if (!c) return null;

  const tone =
    c.status === 'over'
      ? 'border-rose-700/60 bg-rose-950/30 text-rose-200'
      : c.status === 'near'
        ? 'border-amber-600/50 bg-amber-950/25 text-amber-200'
        : 'border-zinc-700/70 bg-zinc-900/40 text-zinc-300';
  const bar = c.status === 'over' ? '#ef4444' : c.status === 'near' ? '#f59e0b' : '#10b981';
  const barPct = Math.min(100, c.afterPct);

  return (
    <div className={`mt-2 rounded-lg border p-2.5 text-[11px] space-y-1.5 ${tone}`}>
      <div className="flex items-center justify-between">
        <span>Credit used</span>
        <span className="font-mono">
          {fmtMoney(c.used)} / {fmtMoney(c.limit)}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
        <div className="h-full rounded-full" style={{ width: `${barPct}%`, background: bar }} />
      </div>
      <div className="space-y-0.5">
        {c.status === 'over' ? (
          c.billTotal > 0 ? (
            <div>
              {isOwner
                ? `This bill is ${fmtMoney(c.over)} over the limit. You will be asked to confirm.`
                : `This bill is ${fmtMoney(c.over)} over the limit. Only the owner can put it on Tab.`}
            </div>
          ) : (
            <div>{`Already ${fmtMoney(c.over)} over the credit limit.`}</div>
          )
        ) : c.limit <= 0 ? (
          <div>No credit limit is set for this customer.</div>
        ) : (
          <>
            {c.status === 'near' && <div>Close to the credit limit.</div>}
            <div>{`Credit available: ${fmtMoney(c.available)}`}</div>
            {c.billTotal > 0 && <div>{`After this bill: ${fmtMoney(c.after)}`}</div>}
          </>
        )}
      </div>
    </div>
  );
}
