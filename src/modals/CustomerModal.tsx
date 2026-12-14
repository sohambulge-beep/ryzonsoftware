import { useEffect, useState } from 'react';
import { Modal } from '@/components/Modal';
import { useStore } from '@/store';
import { CUSTOMER_TYPES, type CustomerType } from '@/lib/gst';
import { consentProblem } from '@/lib/privacy';

export function CustomerModal() {
  const { modal, closeModal, saveCustomer, db } = useStore();
  const open = modal.id === 'customer';
  const editId = modal.data as string | undefined;

  const existing = editId ? db.customers.find(c => c.id === editId) : undefined;

  const [name, setName] = useState(existing?.name ?? '');
  const [phone, setPhone] = useState(existing?.phone ?? '');
  const [email, setEmail] = useState(existing?.email ?? '');
  const [limit, setLimit] = useState(existing?.tabLimit ?? 200);
  const [customerType, setCustomerType] = useState<CustomerType>(
    (existing?.customerType as CustomerType | undefined) ?? (existing?.gstin ? 'B2B' : 'B2C'),
  );
  const [gstin, setGstin] = useState(existing?.gstin ?? '');
  const [legalName, setLegalName] = useState(existing?.legalName ?? '');
  const [billingAddress, setBillingAddress] = useState(existing?.billingAddress ?? '');
  const [stateName, setStateName] = useState(existing?.stateName ?? '');
  const [stateCode, setStateCode] = useState(existing?.stateCode ?? '');
  // Privacy: the customer must agree before their phone/email is saved
  const [consent, setConsent] = useState(!!existing?.consent);
  const [consentError, setConsentError] = useState('');

  // Every time the form is opened, start from the right customer (or a blank form).
  // Before this, the form kept the last customer's values, and Edit could show someone else's details.
  useEffect(() => {
    if (!open) return;
    setName(existing?.name ?? '');
    setPhone(existing?.phone ?? '');
    setEmail(existing?.email ?? '');
    setLimit(existing?.tabLimit ?? 200);
    setCustomerType((existing?.customerType as CustomerType | undefined) ?? (existing?.gstin ? 'B2B' : 'B2C'));
    setGstin(existing?.gstin ?? '');
    setLegalName(existing?.legalName ?? '');
    setBillingAddress(existing?.billingAddress ?? '');
    setStateName(existing?.stateName ?? '');
    setStateCode(existing?.stateCode ?? '');
    setConsent(!!existing?.consent);
    setConsentError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editId]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const problem = consentProblem({ phone, email }, existing, consent);
    if (problem) {
      setConsentError(problem);
      return;
    }
    saveCustomer({
      id: editId,
      name: name.trim(),
      phone: phone.trim(),
      email: email.trim(),
      tabLimit: Number(limit) || 200,
      customerType,
      gstin: gstin.trim().toUpperCase(),
      legalName: legalName.trim(),
      billingAddress: billingAddress.trim(),
      stateName: stateName.trim(),
      stateCode: (stateCode || gstin.slice(0, 2)).trim(),
      consent,
    });
    closeModal();
  };

  const inputClass = 'w-full bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-200 outline-none focus:border-amber-500 transition';
  const labelClass = 'block text-[0.65rem] uppercase tracking-wider text-zinc-400 mb-1.5 font-semibold font-mono';

  return (
    <Modal open={open} onClose={closeModal} title={editId ? 'Edit Customer' : 'Add New Customer'} icon="fa-solid fa-user">
      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div>
          <label className={labelClass}>Full Name *</label>
          <input value={name} onChange={e => setName(e.target.value)} className={inputClass} placeholder="e.g. John Doe" required />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelClass}>Phone Number</label>
            <input value={phone} onChange={e => setPhone(e.target.value)} className={inputClass} placeholder="e.g. 555-4421" />
          </div>
          <div>
            <label className={labelClass}>Credit / Tab Limit (₹)</label>
            <input type="number" value={limit} onChange={e => setLimit(Number(e.target.value))} min={0} step={10} className={inputClass} />
          </div>
        </div>
        <div>
          <label className={labelClass}>Email Address</label>
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} className={inputClass} placeholder="john@example.com" />
        </div>
        <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-3 space-y-1.5">
          {existing?.consent ? (
            <p className="text-[11px] text-emerald-400">
              <i className="fa-solid fa-circle-check mr-1" /> Customer agreed on {new Date(existing.consent.at).toLocaleDateString('en-IN')}
            </p>
          ) : (
            <label className="flex items-start gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={consent}
                onChange={e => {
                  setConsent(e.target.checked);
                  setConsentError('');
                }}
              />
              <span>Customer agrees that we save their name, phone and email for billing, udhaar and offers.</span>
            </label>
          )}
          {consentError && <p className="text-[11px] text-red-300">{consentError}</p>}
        </div>
        <div className="pt-2 border-t border-zinc-800 space-y-3">
          <p className="text-[0.65rem] uppercase tracking-wider text-emerald-400 font-semibold font-mono">GST Billing Details (optional)</p>
          <div>
            <label className={labelClass}>Customer Type</label>
            <select value={customerType} onChange={e => setCustomerType(e.target.value as CustomerType)} className={inputClass}>
              {CUSTOMER_TYPES.map(t => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
            <p className="text-[11px] text-zinc-500 mt-1">
              {CUSTOMER_TYPES.find(t => t.id === customerType)?.hint}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>GSTIN</label>
              <input value={gstin} onChange={e => { setGstin(e.target.value.toUpperCase()); if (e.target.value.length >= 2) setStateCode(e.target.value.slice(0, 2)); }} className={inputClass} placeholder="27ABCDE1234F1Z5" maxLength={15} />
            </div>
            <div>
              <label className={labelClass}>Legal / Trade Name</label>
              <input value={legalName} onChange={e => setLegalName(e.target.value)} className={inputClass} placeholder="Registered business name" />
            </div>
          </div>
          <div>
            <label className={labelClass}>Billing Address</label>
            <input value={billingAddress} onChange={e => setBillingAddress(e.target.value)} className={inputClass} placeholder="Street, area, city, pincode" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>State</label>
              <input value={stateName} onChange={e => setStateName(e.target.value)} className={inputClass} placeholder="e.g. Maharashtra" />
            </div>
            <div>
              <label className={labelClass}>State Code</label>
              <input value={stateCode} onChange={e => setStateCode(e.target.value)} className={inputClass} placeholder="27" maxLength={2} />
            </div>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={closeModal} className="bg-zinc-800 border border-zinc-700 text-zinc-300 hover:bg-zinc-700 font-medium rounded-lg py-2 px-4 text-sm transition">Cancel</button>
          <button type="submit" className="bg-gradient-to-br from-amber-400 to-amber-600 text-zinc-900 font-semibold rounded-lg py-2 px-4 text-sm hover:brightness-110 transition">Save Customer</button>
        </div>
      </form>
    </Modal>
  );
}
