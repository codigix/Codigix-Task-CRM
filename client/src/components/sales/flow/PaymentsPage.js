import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Wallet, Download, Trash2, Plus } from 'lucide-react';
import { useSalesBase, money, money2, fmtDate, ymd, Modal, inputCls, labelCls, btn, ErrorNote } from './salesShared';
import { desk, Loading, PageHead, Segmented, Kpi, Card, HBars, receiptPdfUrl, Chips } from './deskShared';
import Select from './Select';
import DataTable from './DataTable';

/**
 * Payments received, newest first, with the receipt for each. Payments are recorded on the
 * invoice (so the balance and status stay right); "Record payment" here picks the invoice first.
 */

const firstOfMonth = () => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth(), 1)); };
const RANGES = [['month', 'This month'], ['last', 'Last month'], ['quarter', 'Last 90 days'], ['year', 'This year']];
const rangeFor = (k) => {
  const d = new Date();
  if (k === 'last') return { from: ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: ymd(new Date(d.getFullYear(), d.getMonth(), 0)) };
  if (k === 'quarter') return { from: ymd(new Date(Date.now() - 90 * 86400000)), to: ymd() };
  if (k === 'year') return { from: `${d.getFullYear()}-01-01`, to: ymd() };
  return { from: firstOfMonth(), to: ymd() };
};

function PickInvoiceModal({ onClose, onPicked }) {
  const [list, setList] = useState(null);
  const [id, setId] = useState('');
  useEffect(() => { desk('/invoices?status=Outstanding').then(d => setList(d.invoices)); }, []);
  return (
    <Modal title="Record payment" onClose={onClose} width="max-w-md" footer={<><button onClick={onClose} className={btn.ghost}>Cancel</button><button disabled={!id} onClick={() => onPicked(id)} className={btn.primary}>Continue</button></>}>
      {!list ? <div className="text-sm text-gray-500">Loading…</div> : list.length === 0 ? <div className="text-[13px] text-gray-600">No invoice is waiting for payment. Issue an invoice first (send it or mark it as sent).</div> : (
        <div><label className={labelCls}>Which invoice was paid?</label>
          <Select value={id} onChange={e => setId(e.target.value)} className={inputCls}><option value="">Choose…</option>{list.map(i => <option key={i.id} value={i.id}>{i.number} · {i.company} · due {money2(i.balance)}</option>)}</Select></div>
      )}
    </Modal>
  );
}

export default function PaymentsPage() {
  const navigate = useNavigate();
  const base = useSalesBase();
  const [scope, setScope] = useState('all');
  const [range, setRange] = useState('month');
  const [mode, setMode] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);

  const load = useCallback(() => {
    const r = rangeFor(range);
    const p = new URLSearchParams({ scope, from: r.from, to: r.to }); if (mode) p.set('mode', mode);
    desk(`/payments?${p}`).then(d => { setData(d); setError(''); }).catch(e => setError(e.message));
  }, [scope, range, mode]);
  useEffect(() => { load(); }, [load]);

  if (!data) return <Loading error={error} text="Loading payments…" />;
  const remove = async (p) => {
    const reason = window.prompt(`Why is payment ${p.receipt} of ${money2(p.amount)} being removed?`);
    if (!reason) return;
    try { await desk(`/payments/${p.id}`, { method: 'DELETE', body: { reason } }); load(); } catch (e) { setError(e.message); }
  };

  return (
    <div className="p-5 bg-[#F8FAFC] min-h-screen font-sans text-gray-900">
      <PageHead title="Payments" sub="Money received against invoices. Every payment has a numbered receipt.">
        <Segmented value={scope} onChange={setScope} options={[['all', 'Everyone'], ['mine', 'Mine']]} />
        <button onClick={() => setPicking(true)} className={btn.green}><Plus size={13} /> Record payment</button>
      </PageHead>

      <div className="flex flex-wrap items-center gap-3 mb-3">
        <Chips value={range} onChange={setRange} options={RANGES} />
      </div>

      <div className="grid xl:grid-cols-[1fr_300px] gap-4">
        <div className="min-w-0">
          <DataTable
            rows={data.payments} rowKey="id" exportName="payments" defaultSort={{ key: 'date', dir: 'desc' }}
            searchPlaceholder="Receipt, invoice, customer, reference" emptyIcon={Wallet} emptyText="No payments in this period."
            columns={[
              { key: 'receipt', header: 'Receipt', filter: 'text', nowrap: true, render: p => <div><div className="font-semibold text-gray-900">{p.receipt}</div><div className="text-[11px] text-gray-500">{p.by}</div></div> },
              { key: 'date', header: 'Date', nowrap: true, value: p => String(p.date || '').slice(0, 10), render: p => <span className="text-gray-600">{fmtDate(p.date)}</span> },
              { key: 'company', header: 'Customer', filter: 'text', render: p => <button onClick={() => p.companyId && navigate(`${base}/customer/${p.companyId}`)} className="text-left hover:text-blue-700 cursor-pointer truncate max-w-[200px] font-medium">{p.company || '—'}</button> },
              { key: 'invoice', header: 'Invoice', filter: 'text', value: p => p.invoice || 'Advance', render: p => (p.invoiceId ? <div><button onClick={() => navigate(`${base}/invoice/${p.invoiceId}`)} className="text-blue-700 hover:underline cursor-pointer">{p.invoice}</button>{p.invoiceBalance > 0 && <div className="text-[11px] text-gray-500">{money2(p.invoiceBalance)} still due</div>}</div> : <span className="text-[12px] text-blue-800  border border-blue-200 rounded px-1.5 py-0.5">Advance</span>) },
              { key: 'mode', header: 'Mode', filter: 'select', render: p => <div className="text-gray-700">{p.mode}{p.reference && <div className="text-[11px] text-gray-500 truncate max-w-[150px]">{p.reference}</div>}</div> },
              { key: 'amount', header: 'Amount', align: 'right', nowrap: true, value: p => Number(p.amount) || 0, render: p => <span className="font-semibold">{money2(p.amount)}</span> },
              { key: 'actions', header: '', sortable: false, width: 70, render: p => <div className="flex items-center gap-2 justify-end"><a href={receiptPdfUrl(p.id)} target="_blank" rel="noopener noreferrer" className="text-gray-400 hover:text-gray-800" aria-label="Receipt PDF"><Download size={14} /></a>{data.canDelete && <button onClick={() => remove(p)} className="text-gray-300 hover:text-red-600 cursor-pointer" aria-label="Remove payment"><Trash2 size={14} /></button>}</div> }
            ]}
          />
        </div>
        <div className="space-y-4">
          <Kpi icon={Wallet} tone="text-emerald-600" label="Received" value={money(data.totals.amount)} hint={`${data.totals.count} payment${data.totals.count === 1 ? '' : 's'}`} />
          <Card title="By mode"><HBars rows={data.totals.byMode} labelKey="mode" valueKey="amount" format={money} sub={(r) => `${r.count}`} empty="No payments yet." />
            {data.totals.byMode.length > 1 && <div className="mt-3 pt-3 border-t border-gray-100 flex flex-wrap gap-1.5">{[['', 'All'], ...data.totals.byMode.map(m => [m.mode, m.mode])].map(([v, l]) => <button key={v} onClick={() => setMode(v)} className={`h-6 px-2 text-[11px] rounded border cursor-pointer ${mode === v ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-300 text-gray-600'}`}>{l}</button>)}</div>}
          </Card>
          <ErrorNote text={error} />
        </div>
      </div>
      {picking && <PickInvoiceModal onClose={() => setPicking(false)} onPicked={(id) => navigate(`${base}/invoice/${id}?pay=1`)} />}
    </div>
  );
}
