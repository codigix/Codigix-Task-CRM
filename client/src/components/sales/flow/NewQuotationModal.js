import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, FileText, Code2, Megaphone } from 'lucide-react';
import { api, useSalesBase, Modal, inputCls, labelCls, btn, ErrorNote } from './salesShared';
import { proposalApi } from './deskShared';
import Select from './Select';

/**
 * One way to start any quotation. A quotation is one document with two formats: a standard
 * priced table (monthly retainer or project), or a presentation (slide deck) for IT projects
 * or digital marketing plans. Both are sent, accepted and billed the same way.
 */
const FORMATS = [
  ['standard', 'Standard quotation', 'A priced table: monthly services (keywords, reels, graphics, ads) or a project with milestones, GST, discount approval and versions.', FileText],
  ['it', 'Presentation · Software / IT', 'A slide-style quotation for ERP, CRM, IoT or apps: modules per option, fixed price, payment milestones, support and AMC.', Code2],
  ['marketing', 'Presentation · Digital marketing', 'A slide-style quotation for SEO, GMB, AEO, GEO, social media and ads: services with plan choices, roles, 3-month plan and commitments.', Megaphone]
];

export default function NewQuotationModal({ preset, onClose }) {
  const navigate = useNavigate();
  const base = useSalesBase();
  const [deals, setDeals] = useState(null);
  const [format, setFormat] = useState(preset?.format || 'standard');
  const [dealId, setDealId] = useState(preset?.deal || '');
  const [title, setTitle] = useState('');
  const [clientName, setClientName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { api('/board?scope=all').then(d => setDeals(d.deals.filter(x => !['Won', 'Lost'].includes(x.status)))).catch(e => setError(e.message)); }, []);

  const go = async () => {
    // Any format can be made by hand with no deal; the client is then typed instead of taken from the deal.
    if (format === 'standard') { navigate(`${base}/quotation/new${dealId ? `?deal=${dealId}` : ''}`); return; }
    setSaving(true); setError('');
    try { const r = await proposalApi('', { method: 'POST', body: { dealId: dealId || undefined, kind: format, title, clientName: clientName.trim() || undefined } }); navigate(`${base}/proposal/${r.id}`, { state: { fresh: true } }); } catch (e) { setError(e.message); setSaving(false); }
  };
  return (
    <Modal title="New quotation" onClose={onClose} width="max-w-2xl" footer={<><button onClick={onClose} className={btn.ghost}>Cancel</button><button onClick={go} disabled={saving} className={btn.primary}>{saving && <Loader2 size={13} className="animate-spin" />} Create and edit</button></>}>
      <div className="space-y-4">
        <div className="grid sm:grid-cols-3 gap-2">
          {FORMATS.map(([v, l, d, Icon]) => (
            <button key={v} type="button" onClick={() => setFormat(v)} className={`text-left border rounded p-3 cursor-pointer ${format === v ? 'border-blue-500 /50 ring-1 ring-blue-200' : 'border-gray-200 hover:bg-gray-50'}`}>
              <div className="flex items-center gap-1.5 text-[13px] font-semibold"><Icon size={14} /> {l}</div><div className="text-[11.5px] text-gray-600 mt-1 leading-snug">{d}</div>
            </button>
          ))}
        </div>
        <div><label className={labelCls}>Deal (optional)</label>
          <Select value={dealId} onChange={e => setDealId(e.target.value)} className={inputCls}><option value="">{deals ? 'None — enter the client by hand' : 'Loading…'}</option>{(deals || []).map(d => <option key={d.id} value={d.id}>{d.name}{d.company ? ` · ${d.company}` : ''}</option>)}</Select>
          <p className="text-[11px] text-gray-500 mt-1">Leave empty to make a manual {format === 'standard' ? 'quotation' : 'proposal'} and type the client details yourself.</p></div>
        {format !== 'standard' && !dealId && <div><label className={labelCls}>Client name (optional)</label><input value={clientName} onChange={e => setClientName(e.target.value)} placeholder="e.g. Upase Process Equipments — or edit it inside" className={inputCls} /></div>}
        {format !== 'standard' && <div><label className={labelCls}>Title (optional)</label><input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. ERP quotation for Upase Process Equipments" className={inputCls} /></div>}
        <ErrorNote text={error} />
      </div>
    </Modal>
  );
}
