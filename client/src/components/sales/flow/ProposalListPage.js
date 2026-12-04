import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Loader2, FileText, Code2, Megaphone, Download } from 'lucide-react';
import { api, useSalesBase, money, fmtDate, Badge, Modal, inputCls, labelCls, btn, ErrorNote } from './salesShared';
import { proposalApi, proposalPdfUrl, Loading, PageHead, Segmented, Chips, PROPOSAL_STATUS_STYLE } from './deskShared';
import Select from './Select';
import DataTable from './DataTable';

/**
 * Proposals: slide-style decks for a client (cover, about, summary, modules or services, priced
 * options, budget and timeline, support, AMC, notes). A deck is edited per client, sent, and once
 * the client picks an option it becomes a GST quotation.
 */

const KINDS = [
  ['it', 'Software / IT project', 'ERP, CRM, IoT, apps, websites: modules per option, fixed price, payment milestones, support and AMC.', Code2],
  ['marketing', 'Digital marketing plan', 'SEO, GMB, AEO, GEO, social media, Meta and Google Ads: plans priced from keywords, reels and creatives per month.', Megaphone]
];

function NewProposalModal({ onClose, onCreated, preset }) {
  const [deals, setDeals] = useState(null);
  const [kind, setKind] = useState('it');
  const [dealId, setDealId] = useState(preset?.deal || '');
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { api('/board?scope=all').then(d => setDeals(d.deals.filter(x => !['Won', 'Lost'].includes(x.status)))).catch(e => setError(e.message)); }, []);
  const save = async () => {
    if (!dealId) { setError('Choose the deal this proposal is for.'); return; }
    setSaving(true); setError('');
    try { const r = await proposalApi('', { method: 'POST', body: { dealId, kind, title } }); onCreated(r.id); } catch (e) { setError(e.message); setSaving(false); }
  };
  return (
    <Modal title="New proposal" onClose={onClose} width="max-w-xl" footer={<><button onClick={onClose} className={btn.ghost}>Cancel</button><button onClick={save} disabled={saving} className={btn.primary}>{saving && <Loader2 size={13} className="animate-spin" />} Create and edit</button></>}>
      <div className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-2">
          {KINDS.map(([v, l, d, Icon]) => (
            <button key={v} type="button" onClick={() => setKind(v)} className={`text-left border rounded p-3 cursor-pointer ${kind === v ? 'border-blue-500 /50 ring-1 ring-blue-200' : 'border-gray-200 hover:bg-gray-50'}`}>
              <div className="flex items-center gap-1.5 text-[13px] font-semibold"><Icon size={14} /> {l}</div><div className="text-[11.5px] text-gray-600 mt-1 leading-snug">{d}</div>
            </button>
          ))}
        </div>
        <div><label className={labelCls}>Deal</label>
          <Select value={dealId} onChange={e => setDealId(e.target.value)} className={inputCls}><option value="">{deals ? 'Choose…' : 'Loading…'}</option>{(deals || []).map(d => <option key={d.id} value={d.id}>{d.name}{d.company ? ` · ${d.company}` : ''}</option>)}</Select>
          <p className="text-[11px] text-gray-500 mt-1">Create the deal first from an enquiry (Convert to deal) or from the customer's page.</p></div>
        <div><label className={labelCls}>Title (optional)</label><input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. ERP proposal for Upase Process Equipments" className={inputCls} /></div>
        <ErrorNote text={error} />
      </div>
    </Modal>
  );
}

export default function ProposalListPage() {
  const navigate = useNavigate();
  const base = useSalesBase();
  const params = new URLSearchParams(window.location.search);
  const [scope, setScope] = useState('all');
  const [status, setStatus] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(params.get('new') === '1');

  const load = useCallback(() => {
    const p = new URLSearchParams({ scope }); if (status) p.set('status', status);
    proposalApi(`?${p}`).then(d => { setData(d); setError(''); }).catch(e => setError(e.message));
  }, [scope, status]);
  useEffect(() => { load(); }, [load]);
  if (!data) return <Loading error={error} text="Loading proposals…" />;
  const c = data.counts;

  return (
    <div className="p-5 bg-[#F8FAFC] min-h-screen font-sans text-gray-900">
      <PageHead title="Proposals" sub="Presentation-style proposals for clients: modules or services, options with prices, budget and timeline, support and AMC.">
        <Segmented value={scope} onChange={setScope} options={[['all', 'Everyone'], ['mine', 'Mine']]} />
        <button onClick={() => setAdding(true)} className={btn.primary}><Plus size={13} /> New proposal</button>
      </PageHead>
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <Chips value={status} onChange={setStatus} options={[['', 'All'], ['Draft', 'Draft', c.Draft], ['Sent', 'Sent', c.Sent], ['Accepted', 'Accepted', c.Accepted], ['Declined', 'Declined', c.Declined]]} />
      </div>
      <DataTable
        rows={data.proposals} rowKey="id" onRowClick={p => navigate(`${base}/proposal/${p.id}`)} exportName="proposals"
        defaultSort={{ key: 'updatedAt', dir: 'desc' }} searchPlaceholder="Number, client, title" emptyIcon={FileText} emptyText="No proposals yet. Create one from a deal."
        columns={[
          { key: 'number', header: 'Proposal', filter: 'text', nowrap: true, render: p => <div><div className="font-semibold text-gray-900">{p.number}</div><div className="text-[11.5px] text-gray-500 truncate max-w-[300px]">{p.title}</div></div> },
          { key: 'client', header: 'Client', filter: 'text', render: p => <div><div className="truncate max-w-[220px] font-medium text-gray-900">{p.client}</div></div> },
          { key: 'kind', header: 'Type', filter: 'select', value: p => (p.kind === 'marketing' ? 'Digital marketing' : 'Software / IT'), render: p => <span className="text-[12px] text-gray-700 inline-flex items-center gap-1">{p.kind === 'marketing' ? <><Megaphone size={11} /> Digital marketing</> : <><Code2 size={11} /> Software / IT</>}</span> },
          { key: 'status', header: 'Status', filter: 'select', nowrap: true, render: p => <div><Badge text={p.status} tone={PROPOSAL_STATUS_STYLE[p.status]} />{p.chosenOption && <div className="text-[11px] text-gray-500 mt-0.5">Option {p.chosenOption}</div>}</div> },
          { key: 'maxTotal', header: 'Options / value', align: 'right', value: p => Number(p.maxTotal) || 0, render: p => <div className="text-[12px] text-gray-700">{p.options.length} option{p.options.length === 1 ? '' : 's'}{p.maxTotal > 0 && <div className="text-gray-500 tabular-nums">{p.minTotal === p.maxTotal ? money(p.minTotal) : `${money(p.minTotal)} – ${money(p.maxTotal)}`} <span className="text-[10.5px]">incl. GST</span></div>}</div> },
          { key: 'createdBy', header: 'Owner', filter: 'select', value: p => p.createdBy || '', render: p => <span className="text-[12px] text-gray-600">{p.createdBy || '—'}</span> },
          { key: 'updatedAt', header: 'Updated', nowrap: true, value: p => String(p.updatedAt || ''), render: p => <span className="text-[12px] text-gray-500">{fmtDate(p.updatedAt)}</span>, csv: p => String(p.updatedAt || '').slice(0, 10) },
          { key: 'pdf', header: '', sortable: false, width: 44, render: p => <a href={proposalPdfUrl(p.id)} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} className="text-gray-400 hover:text-gray-800" aria-label="Open PDF"><Download size={14} /></a> }
        ]}
      />
      {adding && <NewProposalModal preset={{ deal: params.get('deal') }} onClose={() => setAdding(false)} onCreated={(id) => navigate(`${base}/proposal/${id}`)} />}
    </div>
  );
}
