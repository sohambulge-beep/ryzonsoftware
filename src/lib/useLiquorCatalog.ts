import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Invoice } from '@/types';
import { getStockSummary, type StockRow } from '@/lib/exciseSalesService';
import { listExciseBrands, type ExciseBrand } from '@/lib/exciseService';
import { CATALOG_KEY, buildCatalog, pendingBottles, readCfg, readCosts, readOpen, setStockLeft, type LiquorBrand } from '@/lib/exciseLink';

interface Raw {
  rows: StockRow[];
  brands: Pick<ExciseBrand, 'id' | 'rate'>[];
  at: string;
}

function readCache(): Raw | null {
  try {
    const raw = localStorage.getItem(CATALOG_KEY);
    const p: any = raw ? JSON.parse(raw) : null;
    return p && Array.isArray(p.rows) && Array.isArray(p.brands) ? (p as Raw) : null;
  } catch {
    return null;
  }
}

/**
 * The liquor brands the billing screen can sell, with prices, stock left and the open-bottle ml.
 * The Excise stock is loaded from the internet; the last copy is kept on the phone, so billing still works offline.
 */
export function useLiquorCatalog(invoices: Pick<Invoice, 'excise'>[], showAll = false) {
  const [raw, setRaw] = useState<Raw | null>(() => readCache());
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rows, brands] = await Promise.all([getStockSummary(), listExciseBrands()]);
      const next: Raw = { rows, brands: brands.map(b => ({ id: b.id, rate: b.rate })), at: new Date().toISOString() };
      setRaw(next);
      setOffline(false);
      setError('');
      try {
        localStorage.setItem(CATALOG_KEY, JSON.stringify(next));
      } catch {
        /* the copy is simply not remembered */
      }
    } catch (e: any) {
      setOffline(true);
      setError(String(e?.message ?? e).slice(0, 140));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const catalog: LiquorBrand[] = useMemo(
    () => (raw ? buildCatalog(raw.rows, raw.brands, readCfg(), readOpen(), readCosts(), pendingBottles(invoices), showAll) : []),
    // The open-bottle ml and prices are read fresh whenever the bills change.
    [raw, invoices, showAll],
  );

  // Remember the stock left, so adding one more peg can warn when the stock is not enough.
  useEffect(() => {
    const m: Record<string, number> = {};
    for (const b of catalog) m[b.brandId] = b.left;
    setStockLeft(m);
  }, [catalog]);

  return { catalog, loading, offline, error, loadedAt: raw?.at ?? '', hasData: !!raw, reload: load };
}
