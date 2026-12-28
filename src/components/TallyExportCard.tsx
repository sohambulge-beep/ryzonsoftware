// GitHub path: src/components/TallyExportCard.tsx
import { useState } from 'react';
import { useStore } from '@/store';
import { TALLY_LEDGERS, buildTallyXml } from '@/lib/tallyExport';

/** CA ke liye sales ko Tally XML file me download karta hai. */
export function TallyExportCard({ from, to }: { from: string; to: string }) {
  const { db } = useStore();
  const [msg, setMsg] = useState('');

  const download = () => {
    const { xml, count } = buildTallyXml(db.invoices, from, to);
    if (count === 0) {
      setMsg('In dates me koi bill nahi hai.');
      return;
    }
    const url = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `vibeclans-tally-${from || 'start'}-to-${to || 'today'}.xml`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setMsg(`${count} bill export hue.`);
  };

  return (
    <div className="rounded-md border p-3 space-y-2 text-sm">
      <p className="font-medium">Tally sales (XML)</p>
      <p className="text-muted-foreground">
        Tally me pehle ye ledger banao: {Object.values(TALLY_LEDGERS).join(', ')}.
      </p>
      <button type="button" className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground" onClick={download}>
        Download Tally XML
      </button>
      {msg && <p>{msg}</p>}
    </div>
  );
}
