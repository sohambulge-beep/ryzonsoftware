// GitHub path: src/lib/liquorVat.ts
import { isLiquorLineId } from './exciseLink';

/** VAT % on liquor. Apne CA se confirm karke yahan badlo. */
export const LIQUOR_VAT_PERCENT = 10;

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Liquor price is the final price, so VAT is already inside it.
 * This only shows how much of the liquor amount is VAT. The bill total does not change.
 */
export function liquorVat(lines: { beerId: string; total: number }[]) {
  const amount = r2(lines.filter(l => isLiquorLineId(l.beerId)).reduce((s, l) => s + (Number(l.total) || 0), 0));
  const vat = r2((amount * LIQUOR_VAT_PERCENT) / (100 + LIQUOR_VAT_PERCENT));
  return { amount, vat, taxable: r2(amount - vat) };
}
