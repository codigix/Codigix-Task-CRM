import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Loader2, Building2, Wallet, Briefcase, Trophy, Phone, Mail } from 'lucide-react';
import { useSalesBase, money, ago, Badge, Modal, inputCls, labelCls, btn, ErrorNote } from './salesShared';
import { desk, Loading, PageHead, Segmented, Kpi, Chips, CUSTOMER_TYPE_STYLE } from './deskShared';
import DataTable from './DataTable';

/**
 * Customers: every company with what matters about the relationship (open deals, won value,
 * money owed) in one row. Opens the customer record.
 */

export function NewCustomerModal({ onClose, onSaved }) {
  const [f, setF] = useState({ name: '', phone: '', email: '', city: '', state: '', gstin: '', address: '', industry: '', contact: { name: '', phone: '', email: '', position: '' } });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const setC = (k, v) => setF(x => ({ ...x, contact: { ...x.contact, [k]: v } }));
  const save = async () => {
    setSaving(true); setError('');
    try { const d = await desk('/customers', { method: 'POST', body: f }); onSaved(d.id); } catch (e) { setError(e.message); setSaving(false); }
  };
  return (
    <Modal title="New customer" onClose={onClose} width="max-w-2xl"
      footer={<><button onClick={onClose} className={btn.ghost}>Cancel</button><button onClick={save} disabled={saving} className={btn.primary}>{saving && <Loader2 size={13} className="animate-spin" />} Save customer</button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><label className={labelCls}>Company / customer name <span className="text-red-600">*</span></label><input autoFocus value={f.name} onChange={e => set('name', e.target.value)} className={inputCls} /></div>
          <div><label className={labelCls}>Phone</label><input value={f.phone} onChange={e => set('phone', e.target.value)} className={inputCls} /></div>
          <div><label className={labelCls}>Email</label><input type="email" value={f.email} onChange={e => set('email', e.target.value)} className={inputCls} /></div>
          <div><label className={labelCls}>City</label><input value={f.city} onChange={e => set('city', e.target.value)} className={inputCls} /></div>
          <div><label className={labelCls}>State (decides CGST+SGST or IGST)</label><input value={f.state} onChange={e => set('state', e.target.value)} placeholder="Maharashtra" className={inputCls} /></div>
          <div><label className={labelCls}>GSTIN</label><input value={f.gstin} onChange={e => set('gstin', e.target.value.toUpperCase())} className={inputCls} /></div>
          <div><label className={labelCls}>Industry</label><input value={f.industry} onChange={e => set('industry', e.target.value)} className={inputCls} /></div>
          <div className="col-span-2"><label className={labelCls}>Address</label><input value={f.address} onChange={e => set('address', e.target.value)} className={inputCls} /></div>
        </div>
        <div className="border border-gray-200 rounded p-3 bg-gray-50/60">
          <div className="text-[13px] font-medium text-gray-800 mb-2">Main contact person (optional)</div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className={labelCls}>Name</label><input value={f.contact.name} onChange={e => setC('name', e.target.value)} className={inputCls} /></div>
            <div><label className={labelCls}>Role</label><input value={f.contact.position} onChange={e => setC('position', e.target.value)} placeholder="Owner, Manager…" className={inputCls} /></div>
            <div><label className={labelCls}>Phone</label><input value={f.contact.phone} onChange={e => setC('phone', e.target.value)} className={inputCls} /></div>
            <div><label className={labelCls}>Email</label><input value={f.contact.email} onChange={e => setC('email', e.target.value)} className={inputCls} /></div>
          </div>
        </div>
        <ErrorNote text={error} />
      </div>
    </Modal>
  );
}

const ContactsList = lazy(() => import('../../common/Contacts'));

/** One page for the companies you sell to and the people at them. ?tab=contacts opens the people. */
export default function CustomersPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'contacts' ? 'contacts' : 'customers';
  const pick = (t) => setParams(t === 'contacts' ? { tab: 'contacts' } : {}, { replace: true });
  const tabs = (
    <div className="flex gap-1 border-b border-gray-200 px-5 pt-3 bg-[#F8FAFC]">
      {[['customers', 'Customers'], ['contacts', 'Contacts']].map(([k, l]) => (
        <button key={k} onClick={() => pick(k)} className={`px-3 py-2 text-[13px] font-medium -mb-px border-b-2 cursor-pointer ${tab === k ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>{l}</button>
      ))}
    </div>
  );
  if (tab === 'contacts') {
    return (
      <div className="bg-[#F8FAFC] min-h-screen">
        {tabs}
        <Suspense fallback={<div className="p-8 text-sm text-gray-500 flex items-center gap-2"><Loader2 size={15} className="animate-spin" /> Loading contacts…</div>}><ContactsList /></Suspense>
      </div>
    );
  }
  return <div className="bg-[#F8FAFC]">{tabs}<CustomersTable /></div>;
}

function CustomersTable() {
  const navigate = useNavigate();
  const base = useSalesBase();
  const [scope, setScope] = useState('all');
  const [type, setType] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    const p = new URLSearchParams({ scope }); if (type) p.set('type', type);
    desk(`/customers?${p}`).then(d => { setData(d); setError(''); }).catch(e => setError(e.message));
  }, [scope, type]);
  useEffect(() => { load(); }, [load]);

  if (!data) return <Loading error={error} text="Loading customers…" />;
  const c = data.counts;

  return (
    <div className="p-5 bg-[#F8FAFC] min-h-screen font-sans text-gray-900">
      <PageHead title="Customers" sub="Everyone you sell to: deals, quotations, invoices and what is owed, in one place.">
        <Segmented value={scope} onChange={setScope} options={[['all', 'Everyone'], ['mine', 'Mine']]} />
        <button onClick={() => setAdding(true)} className={btn.primary}><Plus size={13} /> New customer</button>
      </PageHead>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <Kpi icon={Building2} label="Customers & prospects" value={c.all} hint={`${c.Customer} paying · ${c.Prospect} prospects`} />
        <Kpi icon={Briefcase} tone="text-indigo-600" label="Open pipeline" value={money(data.totals.pipelineValue)} />
        <Kpi icon={Trophy} tone="text-emerald-600" label="Won to date" value={money(data.totals.wonValue)} />
        <Kpi icon={Wallet} tone="text-red-600" label="To collect" value={money(data.totals.outstanding)} hint={`${c.dues} customer${c.dues === 1 ? ' owes' : 's owe'} money`} warn={data.totals.outstanding > 0} onClick={() => setType('dues')} />
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-3">
        <Chips value={type} onChange={setType} options={[['', 'All', c.all], ['Customer', 'Customers', c.Customer], ['Prospect', 'Prospects', c.Prospect], ['dues', 'Owes money', c.dues], ['Inactive', 'Inactive', c.Inactive]]} />
      </div>

      <DataTable
        rows={data.customers} rowKey="id" onRowClick={x => navigate(`${base}/customer/${x.id}`)} exportName="customers"
        defaultSort={{ key: 'name', dir: 'asc' }} searchPlaceholder="Name, phone, GSTIN, city" emptyIcon={Building2}
        emptyText={c.all === 0 ? 'No customers yet. Add your first customer, or convert an enquiry into a deal and it appears here.' : 'No customers match.'}
        columns={[
          { key: 'name', header: 'Customer', filter: 'text', value: x => x.name.trim(), render: x => <div><div className="font-semibold text-gray-900 truncate max-w-[260px]">{x.name.trim()}</div><div className="flex items-center gap-1.5 mt-0.5">{x.city && <span className="text-[11px] text-gray-500">{x.city}</span>}</div></div> },
          { key: 'type', header: 'Type', filter: 'select', nowrap: true, render: x => <Badge text={x.type} tone={CUSTOMER_TYPE_STYLE[x.type]} /> },
          { key: 'contact', header: 'Contact', filter: 'text', value: x => x.contact?.name || '', render: x => (x.contact ? <div className="text-[12px] text-gray-700"><div className="truncate max-w-[180px]">{x.contact.name}</div><div className="text-gray-500 flex items-center gap-2">{(x.contact.phone || x.phone) && <span className="inline-flex items-center gap-0.5"><Phone size={10} />{x.contact.phone || x.phone}</span>}{x.contact.email && <Mail size={10} />}</div></div> : <span className="text-gray-400 text-[12px]">{x.phone || '—'}</span>) },
          { key: 'owner', header: 'Owner', filter: 'select', value: x => x.owner || '', render: x => <span className="text-[12px] text-gray-600">{x.owner || '—'}</span> },
          { key: 'openDeals', header: 'Open deals', align: 'right', value: x => Number(x.openDeals) || 0, render: x => (x.openDeals ? <div>{x.openDeals}<div className="text-[11px] text-gray-500">{money(x.pipelineValue)}</div></div> : <span className="text-gray-300">—</span>) },
          { key: 'wonValue', header: 'Won', align: 'right', value: x => Number(x.wonValue) || 0, render: x => (x.wonDeals ? <div>{money(x.wonValue)}<div className="text-[11px] text-gray-500">{x.wonDeals} deal{x.wonDeals === 1 ? '' : 's'}</div></div> : <span className="text-gray-300">—</span>) },
          { key: 'invoiced', header: 'Invoiced', align: 'right', value: x => Number(x.invoiced) || 0, render: x => (x.invoiced ? money(x.invoiced) : <span className="text-gray-300">—</span>) },
          { key: 'outstanding', header: 'Owes', align: 'right', value: x => Number(x.outstanding) || 0, render: x => <span className={x.overdue ? 'text-red-700 font-medium' : ''}>{x.outstanding > 0 ? <>{money(x.outstanding)}{x.overdue > 0 && <div className="text-[11px]">{money(x.overdue)} overdue</div>}</> : <span className="text-gray-300">—</span>}</span> },
          { key: 'lastActivity', header: 'Last activity', nowrap: true, value: x => String(x.lastActivity || ''), render: x => <span className="text-[12px] text-gray-500">{x.lastActivity ? ago(x.lastActivity) : '—'}</span> },
          { key: 'city', header: 'City', filter: 'select', hidden: true, value: x => x.city || '' },
          { key: 'gstin', header: 'GSTIN', hidden: true, value: x => x.gstin || '' }
        ]}
      />
      {adding && <NewCustomerModal onClose={() => setAdding(false)} onSaved={(id) => navigate(`${base}/customer/${id}`)} />}
    </div>
  );
}
