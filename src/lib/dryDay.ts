import { isMenuLineId } from './menuItems';

const KEY = 'vibeclans_dry_days';

/** Local date as YYYY-MM-DD. */
const today = (): string => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export function getDryDays(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveDryDays(list: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...new Set(list)].sort()));
  } catch {
    alert('Dry day save nahi hua.');
  }
}

export const isDryToday = (): boolean => getDryDays().includes(today());

/**
 * True (and shows a message) when the bill has liquor/beer and today is a dry day.
 * Call with no lines for a sale that is always liquor.
 */
export function dryDayBlocked(lines?: { beerId: string }[]): boolean {
  if (!isDryToday()) return false;
  if (lines && lines.every(l => isMenuLineId(l.beerId))) return false;
  alert('Aaj DRY DAY hai. Daaru/beer ka bill nahi ban sakta.');
  return true;
}
