/**
 * Shared settings between two phones (recipes, Happy Hour, menu items, prices, rules, cancel log...).
 *
 * The two-phone merge already shares NEW records (bills, payments, new items). It cannot share a CHANGE to an
 * existing record. This adds that, using the same cloud table (pos_events) with its own kind "cfg":
 *   - A changed or deleted record is sent as a new version with the time of the change. The newest version wins.
 *   - Counters (stock, money owed) are never overwritten. A stock change is sent as "+5" or "-2".
 *   - The log of removed items is only ever added to.
 * Nothing runs unless the two-phone merge is switched on (the same switch).
 */

export type CfgEntity =
  | 'recipe'
  | 'happyHour'
  | 'menuItem'
  | 'tap'
  | 'customer'
  | 'compSettings'
  | 'privacyContact'
  | 'itemCancel'
  | 'stockDelta';

export interface CfgEvent {
  entity: CfgEntity;
  id: string;
  /** time of the change (ms) */
  at: number;
  del?: boolean;
  data?: any;
  /** stockDelta only */
  target?: 'menu' | 'tap';
  delta?: number;
}

export interface CfgStats {
  at: number;
  uploaded: number;
  applied: number;
  note: string;
}

export const LIST_OF: Partial<Record<CfgEntity, string>> = {
  recipe: 'recipes',
  happyHour: 'happyHours',
  menuItem: 'menuItems',
  tap: 'taps',
  customer: 'customers',
};
const DELETABLE: CfgEntity[] = ['recipe', 'happyHour', 'menuItem'];
const SINGLE: Partial<Record<CfgEntity, string>> = { compSettings: 'compSettings', privacyContact: 'privacyContact' };
const KNOWN: CfgEntity[] = ['recipe', 'happyHour', 'menuItem', 'tap', 'customer', 'compSettings', 'privacyContact', 'itemCancel', 'stockDelta'];

const MERGE_ON_PREFIX = 'pt_evt_on:';
const META_PREFIX = 'pt_cfg_meta:';
const PUB_PREFIX = 'pt_cfg_pub:';
const CURSOR_PREFIX = 'pt_cfg_cursor:';
const HOLD_PREFIX = 'pt_cfg_hold:';
const STATS_PREFIX = 'pt_cfg_stats:';
export const OUTBOX_KEY = 'pt_cfg_outbox';
const OVERLAP_MS = 120000;
const HOLD_MAX_MS = 14 * 86400000;
const MAX_PUB = 20000;
const MAX_OUTBOX = 500;

// ---------- what counts as "the settings" of a record (counters are left out) ----------
export function syncFields(entity: CfgEntity, rec: any): any {
  if (!rec || typeof rec !== 'object') return rec;
  const o: any = { ...rec };
  if (entity === 'tap') delete o.currentLiters;
  else if (entity === 'customer') {
    delete o.currentBalance;
    delete o.totalSpent;
  } else if (entity === 'menuItem') delete o.stock;
  return o;
}

function stable(v: any): string {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v)
    .sort()
    .filter(k => v[k] !== undefined)
    .map(k => `${JSON.stringify(k)}:${stable(v[k])}`)
    .join(',')}}`;
}

export function hashOf(v: any): string {
  const s = stable(v);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16) + ':' + s.length;
}

// ---------- the local records ----------
export interface LocalRec {
  key: string;
  entity: CfgEntity;
  id: string;
  rec: any;
  h: string;
}

export function snapshot(db: any): LocalRec[] {
  const out: LocalRec[] = [];
  for (const [entity, list] of Object.entries(LIST_OF)) {
    const arr: any[] = Array.isArray(db?.[list as string]) ? db[list as string] : [];
    for (const rec of arr) {
      if (!rec || typeof rec.id !== 'string' || !rec.id) continue;
      out.push({ key: `${entity}:${rec.id}`, entity: entity as CfgEntity, id: rec.id, rec, h: hashOf(syncFields(entity as CfgEntity, rec)) });
    }
  }
  for (const [entity, field] of Object.entries(SINGLE)) {
    const rec = db?.[field as string];
    if (rec && typeof rec === 'object') out.push({ key: `${entity}:main`, entity: entity as CfgEntity, id: 'main', rec, h: hashOf(rec) });
  }
  return out;
}

// ---------- phone-side storage, so two phones can be tested side by side ----------
export interface CfgStorage {
  get(k: string): string | null;
  set(k: string, v: string): void;
  remove(k: string): void;
  keys?: () => string[];
}

export interface CfgCtx {
  uid: string;
  device: string;
  client: any;
  storage: CfgStorage;
  loadDb: () => any;
  apply: (events: CfgEvent[]) => void;
  now: () => number;
  online?: () => boolean;
  /** false when the POS is not open on this screen yet, so changes cannot be handed over */
  ready?: () => boolean;
}

const readJson = <T,>(s: CfgStorage, k: string, fallback: T): T => {
  try {
    const raw = s.get(k);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (s: CfgStorage, k: string, v: unknown) => {
  try {
    s.set(k, JSON.stringify(v));
  } catch {
    /* storage blocked: it is simply done again next time */
  }
};

interface Meta {
  h: string;
  at: number;
  del?: boolean;
  seen?: boolean;
  /** when a change from the other phone was applied here (the screen may need a moment to catch up) */
  ap?: number;
}
const APPLY_SETTLE_MS = 3000;

const browserStorage = (): CfgStorage => ({
  get: k => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => localStorage.setItem(k, v),
  remove: k => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  },
  keys: () => {
    const out: string[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k) out.push(k);
      }
    } catch {
      /* ignore */
    }
    return out;
  },
});

/** Is the two-phone merge switched on on this phone (for any account)? Used to decide whether to note stock changes. */
export function anyMergeOn(storage: CfgStorage = browserStorage()): boolean {
  try {
    const keys = storage.keys ? storage.keys() : [];
    return keys.some(k => k.startsWith(MERGE_ON_PREFIX) && storage.get(k) === '1');
  } catch {
    return false;
  }
}

/** A stock change made by hand ("+5 pieces", a corrected keg level). Sent as a change, never as a new total. */
export function queueStockDelta(target: 'menu' | 'tap', id: string, delta: number, storage: CfgStorage = browserStorage(), force = false, now = Date.now()): boolean {
  if (!id || !Number.isFinite(delta) || delta === 0) return false;
  if (!force && !anyMergeOn(storage)) return false;
  const box = readJson<{ key: string; payload: CfgEvent }[]>(storage, OUTBOX_KEY, []);
  const key = `stock:${target}:${id}:${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  box.push({ key, payload: { entity: 'stockDelta', id, at: now, target, delta } });
  writeJson(storage, OUTBOX_KEY, box.slice(-MAX_OUTBOX));
  return true;
}

let busy = false;

export async function runCfgSyncWith(ctx: CfgCtx): Promise<CfgStats> {
  const out: CfgStats = { at: ctx.now(), uploaded: 0, applied: 0, note: '' };
  if (busy) {
    out.note = 'busy';
    return out;
  }
  if (!ctx.uid || !ctx.client) {
    out.note = 'nosession';
    return out;
  }
  if (ctx.storage.get(MERGE_ON_PREFIX + ctx.uid) !== '1') {
    out.note = 'off';
    return out;
  }
  if (ctx.online && !ctx.online()) {
    out.note = 'offline';
    return out;
  }
  busy = true;
  try {
    const { uid, client, storage } = ctx;
    const metaKey = META_PREFIX + uid;
    const meta = readJson<Record<string, Meta>>(storage, metaKey, {});
    const pub = new Set<string>(readJson<string[]>(storage, PUB_PREFIX + uid, []));
    const hold = readJson<{ at: number; held: number; ev: CfgEvent }[]>(storage, HOLD_PREFIX + uid, []);

    const savePub = () => {
      const arr = Array.from(pub);
      writeJson(storage, PUB_PREFIX + uid, arr.length > MAX_PUB ? arr.slice(arr.length - MAX_PUB) : arr);
    };

    // ===== what the other phone changed =====
    const downloadAndApply = async () => {
      const cursor = storage.get(CURSOR_PREFIX + uid) || '';
      const since = cursor ? new Date(Math.max(0, new Date(cursor).getTime() - OVERLAP_MS)).toISOString() : '1970-01-01T00:00:00Z';
      const rows: any[] = [];
      let lastAt = cursor;
      for (let page = 0, from = 0; page < 20; page++, from += 500) {
        const { data, error } = await client
          .from('pos_events')
          .select('kind, event_key, payload, device_id, created_at')
          .eq('user_id', uid)
          .eq('kind', 'cfg')
          .gte('created_at', since)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, from + 499);
        if (error) throw new Error(error.message ?? String(error));
        const got = data ?? [];
        rows.push(...got);
        if (got.length < 500) break;
      }
      for (const r of rows) if (String(r.created_at) > lastAt) lastAt = String(r.created_at);

      const db0 = ctx.loadDb();
      const has = (e: CfgEntity, id: string) => {
        const list = LIST_OF[e];
        return list ? (Array.isArray(db0?.[list]) ? db0[list] : []).some((x: any) => x?.id === id) : true;
      };
      const incoming = rows
        .filter(r => !pub.has(`cfg|${r.event_key}`) && String(r.device_id ?? '') !== ctx.device)
        .map(r => ({ key: String(r.event_key), ev: r.payload as CfgEvent }))
        .filter(x => x.ev && KNOWN.includes(x.ev.entity) && typeof x.ev.id === 'string' && Number.isFinite(x.ev.at))
        .sort((a, b) => a.ev.at - b.ev.at);

      const toApply: CfgEvent[] = [];
      const consider = (ev: CfgEvent, fromHold: boolean): boolean => {
        if (ev.entity === 'stockDelta' || ev.entity === 'itemCancel') {
          toApply.push(ev);
          return true;
        }
        const key = `${ev.entity}:${ev.id}`;
        const m = meta[key];
        if (m && ev.at <= m.at) return true; // an older or equal version: nothing to do
        // A changed price/phone of a keg or customer can only be applied once that record exists on this phone.
        if ((ev.entity === 'tap' || ev.entity === 'customer') && !has(ev.entity, ev.id)) {
          if (!fromHold) hold.push({ at: ctx.now(), held: ctx.now(), ev });
          return false;
        }
        meta[key] = { h: ev.del ? 'deleted' : hashOf(syncFields(ev.entity, ev.data)), at: ev.at, del: !!ev.del, seen: m?.seen, ap: ctx.now() };
        toApply.push(ev);
        return true;
      };
      // changes held from an earlier run are tried again first
      const stillHeld: typeof hold = [];
      for (const h of hold.splice(0)) {
        if (ctx.now() - h.held > HOLD_MAX_MS) continue;
        if (!consider(h.ev, true)) stillHeld.push(h);
      }
      hold.push(...stillHeld);
      for (const x of incoming) consider(x.ev, false);
      for (const r of rows) pub.add(`cfg|${r.event_key}`);

      if (toApply.length > 0) {
        if (ctx.ready && !ctx.ready()) {
          out.note = 'The POS is not open on this screen yet.';
          throw new Error(out.note);
        }
        ctx.apply(toApply);
        out.applied = toApply.length;
      }
      writeJson(storage, metaKey, meta);
      writeJson(storage, HOLD_PREFIX + uid, hold);
      savePub();
      if (lastAt) {
        try {
          storage.set(CURSOR_PREFIX + uid, lastAt);
        } catch {
          /* ignore */
        }
      }
    };

    // ===== what was changed on THIS phone =====
    const publishLocal = async () => {
      const db = ctx.loadDb();
      const fresh: { key: string; payload: CfgEvent }[] = [];
      const present = new Set<string>();
      const settling = (m?: Meta) => !!m?.ap && ctx.now() - m.ap < APPLY_SETTLE_MS;
      for (const r of snapshot(db)) {
        present.add(r.key);
        const m = meta[r.key];
        if (settling(m)) continue; // the other phone's change was just applied here: not our change
        // Kegs and customers are created and shared by the two-phone merge itself. The first time they are seen
        // here they are only noted as "this is how it is now", so an older copy is never sent as a new change.
        if (!m && (r.entity === 'tap' || r.entity === 'customer')) {
          meta[r.key] = { h: r.h, at: 0, seen: true };
          continue;
        }
        if (!m || m.h !== r.h || m.del) {
          const at = ctx.now();
          meta[r.key] = { h: r.h, at, seen: true };
          fresh.push({ key: `${r.key}:${at}`, payload: { entity: r.entity, id: r.id, at, data: r.rec } });
        } else if (!m.seen) {
          meta[r.key] = { ...m, seen: true };
        }
      }
      // a record that was here and is now gone was deleted on this phone
      for (const [key, m] of Object.entries({ ...meta })) {
        const [entity, ...rest] = key.split(':');
        const id = rest.join(':');
        if (!DELETABLE.includes(entity as CfgEntity) || m.del || !m.seen || present.has(key) || settling(m)) continue;
        const at = ctx.now();
        meta[key] = { h: 'deleted', at, del: true, seen: true };
        fresh.push({ key: `${key}:${at}`, payload: { entity: entity as CfgEntity, id, at, del: true } });
      }
      // the log of removed items is only added to
      for (const c of Array.isArray(db?.itemCancels) ? db.itemCancels : []) {
        if (!c || typeof c.id !== 'string' || pub.has(`cfg|itemCancel:${c.id}`)) continue;
        fresh.push({ key: `itemCancel:${c.id}`, payload: { entity: 'itemCancel', id: c.id, at: ctx.now(), data: c } });
      }
      // stock changes made by hand on this phone
      const box = readJson<{ key: string; payload: CfgEvent }[]>(storage, OUTBOX_KEY, []);
      for (const b of box) if (!pub.has(`cfg|${b.key}`)) fresh.push(b);

      for (let i = 0; i < fresh.length; i += 100) {
        const chunk = fresh.slice(i, i + 100);
        const upRows = chunk.map(f => ({ user_id: uid, kind: 'cfg', event_key: f.key, payload: f.payload, device_id: ctx.device }));
        const { error } = await client.from('pos_events').upsert(upRows, { onConflict: 'user_id,kind,event_key', ignoreDuplicates: true });
        if (error) throw new Error(error.message ?? String(error));
        for (const f of chunk) pub.add(`cfg|${f.key}`);
        out.uploaded += chunk.length;
      }
      writeJson(storage, metaKey, meta);
      savePub();
      if (box.length > 0) writeJson(storage, OUTBOX_KEY, box.filter(b => !pub.has(`cfg|${b.key}`)));
    };

    // A phone that has never synced adopts what is in the cloud first (its copy may be old). Every later run
    // sends its own changes first, so a change made here is never wiped by an older change from the other phone.
    const firstRun = !storage.get(CURSOR_PREFIX + uid) && Object.keys(meta).length === 0;
    if (firstRun) {
      await downloadAndApply();
      await publishLocal();
    } else {
      await publishLocal();
      await downloadAndApply();
    }
    out.at = ctx.now();
    writeJson(storage, STATS_PREFIX + uid, out);
    return out;
  } finally {
    busy = false;
  }
}

/** A short help text when the cloud table refuses the new kind of record. */
export function cfgErrorHelp(message: string): string {
  if (/check constraint|violates|pos_events_kind/i.test(message)) {
    return `${message}. Your cloud table only allows the old kinds of records. In the cloud project open the SQL editor and run: alter table public.pos_events drop constraint if exists pos_events_kind_check;`;
  }
  return message;
}
