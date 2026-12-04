import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Receipt, Wallet, AlertTriangle, FileText, Download } from 'lucide-react';
import { useSalesBase, money, money2, fmtDate, Badge, Modal, inputCls, labelCls, btn, ErrorNote } from './salesShared';
import { desk, Loading, PageHead, Segmented, Kpi, Chips, INVOICE_STATUS_STYLE, invoicePdfUrl } from './deskShared';
import Select from './Select';
import DataTable from './DataTable';

/**
 * Invoices: Draft -> Sent -> Partially Paid -> Paid, Overdue after the due date. Invoices are
 * normally created from an accepted quotation; "New invoice" is for work billed without one.
 */

function NewInvoiceModal({ onClose, onCreated }) {
  const [customers, setCustomers] = useState([]);
  const [companyId, setCompanyId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { desk('/customers').then(d => setCustomers(d.customers)).catch(e => setError(e.message)); }, []);
  const create = async () => {
    if (!companyId) { setError('Choose the customer.'); return; }
    onCreated(companyId);
  };
  return (
    <Modal title="New invoice" onClose={onClose} width="max-w-md" footer={<><button onClick={onClose} className={btn.ghost}>Cancel</button><button onClick={create} className={btn.primary}>Continue</button></>}>
      <div className="space-y-3">
        <p className="text-[12px] text-gray-600">Billing an accepted quotation? Open it and use “Create invoice”: the lines and GST carry over. Use this for work with no quotation.</p>
        <div><label className={labelCls}>Customer</label>
          <Select value={companyId} onChange={e => setCompanyId(e.target.value)} className={inputCls}><option value="">Choose…</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name.trim()}</option>)}</Select></div>
        <ErrorNote text={error} />
      </div>
    </Modal>
  );
}

export default function InvoiceListPage() {
  const navigate = useNavigate();
  const base = useSalesBase();
  const [scope, setScope] = useState('all');
  const [status, setStatus] = useState(() => new URLSearchParams(window.location.search).get('status') || '');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    const p = new URLSearchParams({ scope }); if (status) p.set('status', status);
    desk(`/invoices?${p}`).then(d => { setData(d); setError(''); }).catch(e => setError(e.message));
  }, [scope, status]);
  useEffect(() => { load(); }, [load]);

  if (!data) return <Loading error={error} text="Loading invoices…" />;
  const c = data.counts; const t = data.totals;
  return (
    <div className="p-5 bg-[#F8FAFC] min-h-screen font-sans text-gray-900">
      <PageHead title="Invoices" sub="Tax invoices with GST, email to the client, and payments recorded against each one.">
        <Segmented value={scope} onChange={setScope} options={[['all', 'Everyone'], ['mine', 'Mine']]} />
        <button onClick={() => setAdding(true)} className={btn.primary}><Plus size={13} /> New invoice</button>
      </PageHead>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <Kpi icon={Receipt} label="Invoiced" value={money(t.invoiced)} hint={`${c.Sent + c['Partially Paid'] + c.Overdue + c.Paid} issued`} />
        <Kpi icon={Wallet} tone="text-emerald-600" label="Collected" value={money(t.collected)} hint={t.collectedMonth != null ? `${money(t.collectedMonth)} this month` : ''} />
        <Kpi icon={FileText} tone="text-blue-600" label="Still to collect" value={money(t.outstanding)} hint={`${c.Outstanding} invoice${c.Outstanding === 1 ? '' : 's'}`} onClick={() => setStatus('Outstanding')} />
        <Kpi icon={AlertTriangle} tone="text-red-600" label="Overdue" value={money(t.overdue)} hint={`${c.Overdue} invoice${c.Overdue === 1 ? '' : 's'}`} warn={t.overdue > 0} onClick={() => setStatus('Overdue')} />
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-3">
        <Chips value={status} onChange={setStatus} options={[['', 'All'], ['Draft', 'Draft', c.Draft], ['Sent', 'Sent', c.Sent], ['Partially Paid', 'Partly paid', c['Partially Paid']], ['Overdue', 'Overdue', c.Overdue], ['Paid', 'Paid', c.Paid]]} />
      </div>

      <DataTable
        rows={data.invoices} rowKey="id" onRowClick={i => navigate(`${base}/invoice/${i.id}`)} exportName="invoices"
        defaultSort={{ key: 'date', dir: 'desc' }} searchPlaceholder="Number, customer, subject" emptyIcon={Receipt}
        emptyText={status ? 'No invoices match.' : 'No invoices yet. Accept a quotation and choose “Create invoice”.'}
        columns={[
          { key: 'number', header: 'Invoice', filter: 'text', nowrap: true, render: i => <div><div className="font-semibold text-gray-900">{i.number}</div>{i.quotationNumber && <div className="text-[11px] text-gray-500">from {i.quotationNumber}</div>}</div> },
          { key: 'company', header: 'Customer', filter: 'text', render: i => <div><div className="truncate max-w-[240px] font-medium text-gray-900">{i.company}</div>{i.subject && <div className="text-[11px] text-gray-500 truncate max-w-[240px]">{i.subject}</div>}</div> },
          { key: 'status', header: 'Status', filter: 'select', nowrap: true, render: i => <div><Badge text={i.status} tone={INVOICE_STATUS_STYLE[i.status]} />{i.daysLate > 0 && <div className="text-[11px] text-red-700 mt-0.5">{i.daysLate} days late</div>}</div> },
          { key: 'date', header: 'Date', nowrap: true, value: i => String(i.date || '').slice(0, 10), render: i => <span className="text-gray-600">{fmtDate(i.date)}</span> },
          { key: 'dueDate', header: 'Due', nowrap: true, value: i => String(i.dueDate || '').slice(0, 10), render: i => <span className="text-gray-600">{i.status === 'Paid' ? '—' : fmtDate(i.dueDate)}</span> },
          { key: 'total', header: 'Total', align: 'right', nowrap: true, value: i => Number(i.total) || 0, render: i => money2(i.total) },
          { key: 'balance', header: 'Balance', align: 'right', nowrap: true, value: i => Number(i.balance) || 0, render: i => <span className={i.status === 'Overdue' ? 'text-red-700 font-medium' : ''}>{i.status === 'Draft' ? <span className="text-gray-300">—</span> : i.balance > 0 ? money2(i.balance) : <span className="text-gray-300">—</span>}</span> },
          { key: 'pdf', header: '', sortable: false, width: 44, render: i => <a href={invoicePdfUrl(i.id)} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} className="text-gray-400 hover:text-gray-800" aria-label="Open PDF"><Download size={14} /></a> }
        ]}
      />
      {adding && <NewInvoiceModal onClose={() => setAdding(false)} onCreated={(companyId) => navigate(`${base}/invoice/new?customer=${companyId}`)} />}
    </div>
  );
}
