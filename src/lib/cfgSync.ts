import { loadState } from '@/data';
import { storeBridge } from '@/store';
import { getCloudClient } from '@/lib/adminCheck';
import { deviceId as stockDeviceId } from '@/lib/stockSync';
import { runCfgSyncWith, type CfgCtx, type CfgEvent, type CfgStats } from '@/lib/cfgCore';

export { cfgErrorHelp } from '@/lib/cfgCore';

const browserStorage: CfgCtx['storage'] = {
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
};

/** Runs the shared-settings sync for this browser: its storage, its login and its database. */
export async function runCfgSync(): Promise<CfgStats> {
  const client = getCloudClient();
  if (!client) return { at: Date.now(), uploaded: 0, applied: 0, note: 'nokey' };
  let uid = '';
  try {
    const { data } = await client.auth.getSession();
    uid = data.session?.user.id ?? '';
  } catch {
    uid = '';
  }
  return runCfgSyncWith({
    uid,
    device: stockDeviceId(),
    client,
    storage: browserStorage,
    loadDb: () => loadState(),
    apply: (events: CfgEvent[]) => {
      if (storeBridge.mergeCfg) storeBridge.mergeCfg(events);
    },
    ready: () => !!storeBridge.mergeCfg,
    now: () => Date.now(),
    online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  });
}
