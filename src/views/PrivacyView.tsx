import { useMemo, useState } from 'react';
import { useStore } from '@/store';
import { buildCustomerExport, consentStats, counterNotice, policyText } from '@/lib/privacy';

export function PrivacyView() {
  const { db, recordCustomerConsent, deleteCustomerData, savePrivacyContact } = useStore();
  const contact = db.privacyContact ?? { name: '', email: '', phone: '' };
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState('');

  const stats = useMemo(() => consentStats(db.customers), [db.customers]);
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return db.customers.filter(c => c.name.toLowerCase().includes(q) || c.phone.includes(q)).slice(0, 6);
  }, [db.customers, search]);
  const selected = db.customers.find(c => c.id === selectedId);

  const noticeText = counterNotice(db.settings.barName, db.privacyContact);
  const policy = policyText(db.settings.barName, db.privacyContact);

  const input =
    'bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-200 outline-none focus:border-amber-500';
  const label = 'text-[0.65rem] uppercase tracking-wider text-zinc-400 font-semibold font-mono';

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      alert('Copy did not work on this device.');
    }
  };

  const download = () => {
    if (!selected) return;
    const data = buildCustomerExport(db, selected.id);
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `customer-data-${selected.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'customer'}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice({ ok: true, text: 'Customer data downloaded.' });
  };

  const erase = () => {
    if (!selected) return;
    if (
      !confirm(
        `Delete ${selected.name} and remove their personal details from old bills? This cannot be undone. Old backups may still hold the data.`,
      )
    )
      return;
    const res = deleteCustomerData(selected.id);
    setNotice({ ok: res.ok, text: res.message });
    if (res.ok) {
      setSelectedId('');
      setSearch('');
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-xs text-zinc-400 max-w-2xl">
        Customers give you their name and phone number. The law now asks you to keep their agreement, show or delete
        their data when they ask, and tell them how the data is used. This page helps you do that.
      </p>

      {notice && (
        <div
          className={`text-xs rounded-lg px-3 py-2 border ${
            notice.ok
              ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
              : 'bg-red-950/40 border-red-800/60 text-red-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* ---------- Contact ---------- */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3">
        <h3 className="font-bold text-white text-sm">Who can customers contact about their data?</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block">
            <span className={label}>Name</span>
            <input className={`${input} w-full mt-1`} value={contact.name} onChange={e => savePrivacyContact({ name: e.target.value })} placeholder="e.g. Manager" />
          </label>
          <label className="block">
            <span className={label}>Email</span>
            <input className={`${input} w-full mt-1`} value={contact.email} onChange={e => savePrivacyContact({ email: e.target.value })} placeholder="privacy@yourbar.in" />
          </label>
          <label className="block">
            <span className={label}>Phone</span>
            <input className={`${input} w-full mt-1`} value={contact.phone} onChange={e => savePrivacyContact({ phone: e.target.value })} placeholder="98xxxxxxxx" />
          </label>
        </div>
      </div>

      {/* ---------- Consent ---------- */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-white text-sm">Customer consent</h3>
          <span className="text-xs text-zinc-400">
            {stats.withConsent} of {stats.total} customers agreed
          </span>
        </div>
        {stats.missing.length === 0 ? (
          <p className="text-xs text-emerald-400">Every customer with a phone or email has agreed.</p>
        ) : (
          <>
            <p className="text-xs text-zinc-400">
              These customers were saved before the consent box was added. Ask them, and press <b>Customer agreed</b>.
            </p>
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {stats.missing.map(c => (
                <div key={c.id} className="flex items-center justify-between gap-2 text-xs border-t border-zinc-800/70 pt-1.5">
                  <span className="text-zinc-300">
                    {c.name} <span className="text-zinc-500">{c.phone || c.email}</span>
                  </span>
                  <button onClick={() => recordCustomerConsent(c.id)} className="text-emerald-400 hover:underline whitespace-nowrap">
                    Customer agreed
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* ---------- Customer data tools ---------- */}
      <div className="bg-zinc-900/80 border border-zinc-800 rounded-xl p-4 space-y-3">
        <h3 className="font-bold text-white text-sm">A customer asks for their data</h3>
        <input
          className={`${input} w-full md:max-w-sm`}
          value={search}
          onChange={e => {
            setSearch(e.target.value);
            setSelectedId('');
          }}
          placeholder="Search customer by name or phone"
        />
        {!selected && matches.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {matches.map(c => (
              <button key={c.id} onClick={() => setSelectedId(c.id)} className="px-3 py-1.5 text-xs rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200">
                {c.name} {c.phone && <span className="text-zinc-500">{c.phone}</span>}
              </button>
            ))}
          </div>
        )}
        {selected && (
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-3 space-y-2">
            <div className="text-xs text-zinc-300">
              <b className="text-white">{selected.name}</b> • {selected.phone || 'no phone'} • {selected.email || 'no email'}
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={download} className="bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold px-4 py-2 rounded-lg">
                Download their data
              </button>
              <button onClick={erase} className="bg-red-700 hover:bg-red-600 text-white text-xs font-semibold px-4 py-2 rounded-lg">
                Delete their data
              </button>
            </div>
            <p className="text-[10px] text-zinc-500">
              Deleting removes the customer and their name from old bills and receipts. The money records stay for your accounts.
              GST tax invoices made for a registered buyer keep the buyer details, because the law asks you to keep them.
              A customer who still owes udhaar cannot be deleted.
            </p>
          </div>
        )}
      </div>

      {/* ---------- Texts ---------- */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-white text-xs">Notice for the billing counter</h4>
            <button onClick={() => copy('notice', noticeText)} className="text-xs text-amber-400 hover:underline">
              {copied === 'notice' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="text-[11px] leading-relaxed text-zinc-300 whitespace-pre-wrap font-sans">{noticeText}</pre>
        </div>
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-white text-xs">Privacy notice for customers</h4>
            <button onClick={() => copy('policy', policy)} className="text-xs text-amber-400 hover:underline">
              {copied === 'policy' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="text-[11px] leading-relaxed text-zinc-300 whitespace-pre-wrap font-sans max-h-64 overflow-y-auto">{policy}</pre>
          <p className="text-[10px] text-zinc-500">This is a simple starting text. Please have a lawyer or CA check it.</p>
        </div>
      </div>
    </div>
  );
}
