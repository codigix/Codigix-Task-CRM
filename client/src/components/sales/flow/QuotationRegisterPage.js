import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, FileText, AlertTriangle, Plus, Presentation, Send, CheckCircle2, ShieldCheck } from 'lucide-react';
import { api, pdfUrl, useSalesBase, money, fmtDate, Badge, QUOTE_STATUS_STYLE, btn } from './salesShared';
import { proposalPdfUrl, Kpi } from './deskShared';
import NewQuotationModal from './NewQuotationModal';
import DataTable from './DataTable';

/**
 * Every quotation (latest version of each), by status, with the approvals queue first. Standard
 * quotations and presentation quotations (decks) are the same thing in two formats, so they share
 * this list, one number series and the same statuses.
 */
const STATUSES = ['Pending Approval', 'Draft', 'Approved', 'Sent', 'Accepted', 'Declined'];

export default function QuotationRegisterPage() {
  const navigate = useNavigate();
  const base = useSalesBase();
  const [status, setStatus] = useState('');
  const [scope, setScope] = useState('all');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const params = new URLSearchParams(window.location.search);
  const [adding, setAdding] = useState(params.get('new') === '1');

  // the table filters, sorts and searches in the browser, so the whole list is loaded once per scope
  const load = useCallback(() => {
    api(`/quotations?${new URLSearchParams({ scope })}`).then(d => { setData(d); setError(''); }).catch(e => setError(e.message));
  }, [scope]);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => (data ? [
    ...data.quotations.map(q => ({ key: `q${q.id}`, deck: false, id: q.id, number: q.base, version: `v${q.version}${q.versionCount > 1 ? ` of ${q.versionCount}` : ''}`, subject: q.subject || '', client: q.client.name || q.company || '', deal: q.dealName || '', status: q.expired ? 'Expired' : q.status, total: Number(q.total) || 0, validUntil: q.validUntil, updatedAt: q.updatedAt, format: 'Standard' })),
    ...(data.decks || []).map(d => ({ key: `d${d.id}`, deck: true, id: d.id, number: d.number, version: '', subject: d.title || '', client: d.client || '', deal: d.dealName || '', status: d.status, total: Number(d.total) || 0, validUntil: null, updatedAt: d.updatedAt, format: d.kind === 'marketing' ? 'Digital marketing deck' : 'Software / IT deck' }))
  ] : []), [data]);

  const counts = useMemo(() => { const c = {}; rows.forEach(r => { c[r.status] = (c[r.status] || 0) + 1; }); return c; }, [rows]);
  const sum = (sts) => rows.filter(r => sts.includes(r.status)).reduce((s, r) => s + r.total, 0);
  const shownRows = status ? rows.filter(r => r.status === status) : rows;

  const columns = [
    {
      key: 'number', header: 'Quotation', filter: 'text', nowrap: true,
      render: q => (
        <div>
          <div className="flex items-center gap-1.5 font-mono text-[12px] font-semibold text-gray-900">{q.number}
            {q.version && <span className="font-sans text-[10px] text-gray-500 bg-gray-100 rounded px-1">{q.version}</span>}
            {q.deck && <span title="Presentation format" className="inline-flex items-center gap-0.5 font-sans text-[10px] text-violet-700  ring-1 ring-violet-200 rounded px-1"><Presentation size={9} /> Deck</span>}
          </div>
          <div className="text-[11px] text-gray-500 truncate max-w-[260px] font-sans">{q.subject || q.format}</div>
        </div>
      )
    },
    { key: 'client', header: 'Client', filter: 'text', render: q => <div className="text-gray-900 font-medium">{q.client || '—'}</div> },
    { key: 'deal', header: 'Deal', filter: 'text', render: q => <span className="text-gray-600">{q.deal || '—'}</span> },
    { key: 'format', header: 'Format', filter: 'select', hidden: true },
    { key: 'status', header: 'Status', filter: 'select', render: q => <Badge text={q.status} tone={QUOTE_STATUS_STYLE[q.status]} />, nowrap: true },
    { key: 'total', header: 'Total', align: 'right', nowrap: true, render: q => <span className="font-semibold text-gray-900">{q.total > 0 ? money(q.total) : '—'}</span>, csv: q => q.total },
    { key: 'validUntil', header: 'Valid until', nowrap: true, value: q => (q.validUntil ? String(q.validUntil).slice(0, 10) : ''), render: q => <span className={q.status === 'Expired' ? 'text-orange-700 font-medium' : 'text-gray-600'}>{q.validUntil ? fmtDate(q.validUntil) : '—'}</span> },
    { key: 'updatedAt', header: 'Updated', nowrap: true, value: q => String(q.updatedAt || ''), render: q => <span className="text-gray-600">{fmtDate(q.updatedAt)}</span>, csv: q => String(q.updatedAt || '').slice(0, 10) },
    { key: 'pdf', header: '', sortable: false, width: 44, render: q => <a href={q.deck ? proposalPdfUrl(q.id) : pdfUrl(q.id, true)} target={q.deck ? '_blank' : undefined} rel="noopener noreferrer" onClick={e => e.stopPropagation()} className="p-1 text-gray-500 hover:text-gray-900 inline-block" title="Download PDF"><Download size={14} /></a> }
  ];

  return (
    <div className="p-5 bg-[#F8FAFC] min-h-screen font-sans text-gray-900">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div>
          <h1 className="text-[20px] font-semibold">Quotations</h1>
          <p className="text-[12px] text-gray-500 mt-0.5">Standard and presentation quotations in one list. Revisions are kept as versions; only the latest is shown.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 bg-white border border-gray-200 rounded p-0.5">
            {[['all', 'Team'], ['mine', 'Mine']].map(([k, l]) => <button key={k} onClick={() => setScope(k)} className={`px-2.5 h-7 text-xs font-medium rounded cursor-pointer ${scope === k ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{l}</button>)}
          </div>
          <button onClick={() => setAdding(true)} className={btn.primary}><Plus size={13} /> New quotation</button>
        </div>
      </div>

      {data && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
          <Kpi icon={ShieldCheck} tone="text-amber-600" label="Waiting for approval" value={counts['Pending Approval'] || 0} hint={money(sum(['Pending Approval']))} warn={(counts['Pending Approval'] || 0) > 0} onClick={() => setStatus(status === 'Pending Approval' ? '' : 'Pending Approval')} />
          <Kpi icon={FileText} tone="text-gray-600" label="Drafts and approved" value={(counts.Draft || 0) + (counts.Approved || 0)} hint={money(sum(['Draft', 'Approved']))} onClick={() => setStatus(status === 'Draft' ? '' : 'Draft')} />
          <Kpi icon={Send} tone="text-blue-600" label="Awaiting client" value={counts.Sent || 0} hint={money(sum(['Sent']))} onClick={() => setStatus(status === 'Sent' ? '' : 'Sent')} />
          <Kpi icon={CheckCircle2} tone="text-emerald-600" label="Accepted" value={counts.Accepted || 0} hint={money(sum(['Accepted']))} onClick={() => setStatus(status === 'Accepted' ? '' : 'Accepted')} />
        </div>
      )}

      {counts['Pending Approval'] > 0 && status !== 'Pending Approval' && (
        <button onClick={() => setStatus('Pending Approval')} className="mb-3 w-full text-left text-[13px] bg-amber-50 border border-amber-200 rounded px-3 py-2 flex items-center gap-2 cursor-pointer">
          <AlertTriangle size={14} className="text-amber-700" /> {counts['Pending Approval']} quotation{counts['Pending Approval'] === 1 ? '' : 's'} waiting for discount approval.
        </button>
      )}

      <div className="flex flex-wrap gap-1.5 mb-3">
        <button onClick={() => setStatus('')} className={`h-7 px-3 text-xs rounded-full border cursor-pointer ${!status ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-300 text-gray-700'}`}>All <span className="opacity-60 tabular-nums">{rows.length}</span></button>
        {STATUSES.map(s => <button key={s} onClick={() => setStatus(status === s ? '' : s)} className={`h-7 px-3 text-xs rounded-full border cursor-pointer ${status === s ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-300 text-gray-700'}`}>{s} <span className="opacity-60 tabular-nums">{counts[s] || 0}</span></button>)}
      </div>

      <DataTable
        columns={columns} rows={shownRows} rowKey="key" loading={!data && !error} error={error}
        onRowClick={q => navigate(`${base}/${q.deck ? 'proposal' : 'quotation'}/${q.id}`)}
        defaultSort={{ key: 'updatedAt', dir: 'desc' }} exportName="quotations" searchPlaceholder="Number, client, deal, subject"
        emptyIcon={FileText} emptyText="No quotations here. Choose “New quotation” to make one for a deal."
      />
      {adding && <NewQuotationModal preset={{ deal: params.get('deal'), format: params.get('format') }} onClose={() => setAdding(false)} />}
    </div>
  );
}
