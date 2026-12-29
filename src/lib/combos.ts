// GitHub path: src/lib/combos.ts
import type { CartItem } from '@/types';
import { readCachedGstSettings } from '@/lib/gst';

export interface Combo {
  id: string;
  name: string;
  price: number;
  items: { beerId: string; qty: number }[];
}

export type ComboLine = CartItem & { comboOff?: number };

const KEY = 'vibeclans_combos';
export const COMBO_EVENT = 'vibeclans-combos';

export function getCombos(): Combo[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveCombos(list: Combo[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    window.dispatchEvent(new Event(COMBO_EVENT));
  } catch {
    alert('Combo save nahi hua.');
  }
}

/**
 * Ticket me combo ke saare items ho toh un lines ka total kam karta hai.
 * Rate aur quantity wahi rehte hain, isliye stock pehle jaisa hi katta hai.
 * Har baar qty x rate se dobara ginta hai, toh discount do baar nahi lagta.
 */
export function applyCombos(cart: CartItem[], combos: Combo[] = getCombos()): CartItem[] {
  const lines: ComboLine[] = cart.map(l => {
    const { comboOff, ...rest } = l as ComboLine;
    return comboOff ? { ...rest, total: Math.round(rest.qty * rest.unitPrice * 100) / 100 } : rest;
  });
  // GST bill abhi rate x qty se banta hai, isliye wahan combo nahi lagta.
  if (combos.length === 0 || readCachedGstSettings().gstEnabled) return lines;

  const left = new Map(lines.map(l => [l.beerId, l.qty]));
  const off = new Map<string, number>(); // paise

  for (const c of combos) {
    if (c.items.length === 0) continue;
    const sets = Math.min(...c.items.map(i => Math.floor((left.get(i.beerId) ?? 0) / i.qty)));
    if (!(sets > 0)) continue;
    const parts = c.items.map(i => ({
      id: i.beerId,
      qty: i.qty * sets,
      value: Math.round((lines.find(l => l.beerId === i.beerId)?.unitPrice ?? 0) * 100) * i.qty * sets,
    }));
    const normal = parts.reduce((s, p) => s + p.value, 0);
    const saving = normal - Math.round(c.price * 100) * sets;
    if (saving <= 0) continue;
    let used = 0;
    parts.forEach((p, n) => {
      const share = n === parts.length - 1 ? saving - used : Math.round((saving * p.value) / normal);
      used += share;
      off.set(p.id, (off.get(p.id) ?? 0) + share);
      left.set(p.id, (left.get(p.id) ?? 0) - p.qty);
    });
  }

  return lines.map(l => {
    const p = off.get(l.beerId);
    return p ? { ...l, total: (Math.round(l.total * 100) - p) / 100, comboOff: p / 100 } : l;
  });
}

export const comboSaving = (lines: CartItem[]): number =>
  lines.reduce((s, l) => s + Math.round(((l as ComboLine).comboOff ?? 0) * 100), 0) / 100;
