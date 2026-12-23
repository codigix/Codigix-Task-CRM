import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  X, Loader2, Phone, Mail, MessageCircle, Users, MapPin, StickyNote, CalendarClock, CheckCircle2, XCircle, PauseCircle,
  ArrowRightLeft, FileText, Send, Receipt, Wallet, Trophy, ThumbsDown, RotateCcw, UserCheck, Clock, Video, AlertTriangle, PlusCircle, RefreshCw, Eye
} from 'lucide-react';
import { API_BASE_URL } from '../../../config/environment';
import Select from './Select';

/**
 * Shared pieces for the sales flow pages (pipeline, lead / deal workspaces, quotations,
 * agenda). Server: server/routes/sales-flow-routes.js.
 */

export const api = async (path, opts = {}) => {
  const res = await fetch(`${API_BASE_URL}/sales-flow${path}`, {
    ...opts,
    headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
};
export const pdfUrl = (id, download) => `${API_BASE_URL}/sales-flow/quotations/${id}/pdf${download ? '?download=1' : ''}`;

/** "/sales/<designation>/<username>" for links between the sales pages. */
export const useSalesBase = () => {
  const { designation, username } = useParams();
  const seg = window.location.pathname.split('/')[1] || 'sales';
  return `/${seg}/${designation}/${username}`;
};

export const money = (n, cur = 'INR') => `${cur === 'INR' ? '₹' : `${cur} `}${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
export const money2 = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const ymd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** A date from the API (a DATE column arrives as local midnight in UTC) as the local YYYY-MM-DD, never a day early. */
export const dayOf = (v) => { if (!v) return ''; const s = String(v); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ymd(new Date(v)); };
export const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
export const fmtDate = (v) => (v ? new Date(String(v).length === 10 ? `${v}T12:00:00` : v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const fmtWhen = (v) => { if (!v) return '—'; const d = new Date(v); return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`; };
export const relDay = (v) => {
  if (!v) return '';
  const d = new Date(String(v).replace(' ', 'T'));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const dd = new Date(d); dd.setHours(0, 0, 0, 0);
  const diff = Math.round((dd - today) / 86400000);
  if (diff === 0) return `Today ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff < 0) return `${-diff} days overdue`;
  if (diff < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' });
  return fmtDate(d);
};
/** "today", "3 days ago", "2 months ago" for something that already happened. */
export const ago = (v) => {
  if (!v) return '';
  const d = new Date(String(v).replace(' ', 'T'));
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  if (days < 365) return `${Math.round(days / 30)} month${Math.round(days / 30) === 1 ? '' : 's'} ago`;
  return fmtDate(d);
};
export const isOverdue = (v) => v && new Date(String(v).replace(' ', 'T')) < new Date();

export const LEAD_STATUS_STYLE = {
  New: 'bg-sky-50 text-sky-800 ring-sky-200', Contacted: ' text-blue-800 ring-blue-200', Qualified: ' text-emerald-800 ring-emerald-200',
  Unqualified: 'bg-gray-100 text-gray-700 ring-gray-300', Lost: 'bg-red-50 text-red-700 ring-red-200', 'On Hold': 'bg-amber-50 text-amber-800 ring-amber-200',
  'Converted to Deal': ' text-violet-800 ring-violet-200'
};
export const QUOTE_STATUS_STYLE = {
  Draft: 'bg-gray-100 text-gray-700 ring-gray-300', 'Pending Approval': 'bg-amber-50 text-amber-800 ring-amber-200', Approved: 'bg-sky-50 text-sky-800 ring-sky-200',
  Sent: ' text-blue-800 ring-blue-200', Accepted: ' text-emerald-800 ring-emerald-200', Declined: 'bg-red-50 text-red-700 ring-red-200',
  Revised: 'bg-gray-50 text-gray-500 ring-gray-200', Expired: 'bg-orange-50 text-orange-800 ring-orange-200', Finalized: ' text-emerald-800 ring-emerald-200'
};
export const Badge = ({ text, tone }) => <span className={`inline-flex items-center text-[11px] font-medium  whitespace-nowrap ${tone || 'bg-gray-100 text-gray-700 ring-gray-200'}`}>{text}</span>;
export const stageTone = (name, status) => {
  if (status === 'On Hold') return 'bg-amber-50 text-amber-800 ring-amber-200';
  if (/won/i.test(name) || status === 'Won') return ' text-emerald-800 ring-emerald-200';
  if (/lost/i.test(name) || status === 'Lost') return 'bg-red-50 text-red-700 ring-red-200';
  return 'bg-indigo-50 text-indigo-800 ring-indigo-200';
};

export const inputCls = 'w-full h-9 text-[13px] border border-gray-300 rounded px-2.5 outline-none focus:border-blue-500 bg-white';
export const labelCls = 'block text-xs font-semibold text-gray-700 mb-1';
export const btn = {
  primary: 'h-8 px-3 text-xs font-medium rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-60 cursor-pointer inline-flex items-center gap-1.5',
  blue: 'h-8 px-3 text-xs font-medium rounded bg-red-600 text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer inline-flex items-center gap-1.5',
  green: 'h-8 px-3 text-xs font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer inline-flex items-center gap-1.5',
  ghost: 'h-8 px-3 text-xs rounded border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-60 cursor-pointer inline-flex items-center gap-1.5',
  danger: 'h-8 px-3 text-xs rounded border border-red-200 text-red-700 bg-white hover:bg-red-50 disabled:opacity-60 cursor-pointer inline-flex items-center gap-1.5'
};

export function Modal({ title, onClose, children, width = 'max-w-lg', footer }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[1300] flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <div className={`relative w-full ${width} max-h-[90vh] flex flex-col bg-white rounded-xl shadow-2xl`}>
        <div className="px-5 py-3.5 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-gray-900">{title}</h2>
          <button onClick={onClose} className="p-1 rounded hover:bg-gray-100 text-gray-500 cursor-pointer" aria-label="Close"><X size={17} /></button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-gray-200 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

/** Same props as Modal, but opens as a panel sliding in from the right edge. */
export function Drawer({ title, onClose, children, width = 'max-w-2xl', footer }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[1300] flex justify-end" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} aria-hidden="true" />
      <div className={`relative w-full ${width} h-full flex flex-col bg-white shadow-2xl`} style={{ animation: 'drawerIn .2s ease-out' }}>
        <style>{'@keyframes drawerIn{from{transform:translateX(100%)}to{transform:translateX(0)}}'}</style>
        <div className="px-5 py-3.5 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-gray-900">{title}</h2>
          <button onClick={onClose} className="p-1 rounded hover:bg-gray-100 text-gray-500 cursor-pointer" aria-label="Close"><X size={17} /></button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-gray-200 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

export const ErrorNote = ({ text }) => (text ? <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">{text}</div> : null);

/** Next follow-up fields, reused by "log communication", "complete follow-up" and new leads. */
export function NextStepFields({ value, onChange, types, people, compact }) {
  const v = value || {};
  const set = (k, x) => onChange({ ...v, [k]: x });
  return (
    <div className={`grid ${compact ? 'grid-cols-2' : 'grid-cols-2 md:grid-cols-4'} gap-2`}>
      <div><label className={labelCls}>Type</label>
        <Select value={v.type || 'Call'} onChange={e => set('type', e.target.value)} className={inputCls}>{types.map(t => <option key={t}>{t}</option>)}</Select></div>
      <div><label className={labelCls}>Date</label><input type="date" value={v.date || ''} min={ymd()} onChange={e => set('date', e.target.value)} className={inputCls} /></div>
      <div><label className={labelCls}>Time</label><input type="time" value={v.time || '11:00'} onChange={e => set('time', e.target.value)} className={inputCls} /></div>
      <div><label className={labelCls}>Assign to</label>
        <Select value={v.assignedTo || ''} onChange={e => set('assignedTo', e.target.value)} className={inputCls}>
          <option value="">Me</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select></div>
      <div className={compact ? 'col-span-2' : 'col-span-2 md:col-span-4'}><label className={labelCls}>Purpose</label>
        <input value={v.subject || ''} onChange={e => set('subject', e.target.value)} placeholder="e.g. Share revised quotation, demo of the website" className={inputCls} /></div>
      {/meet|visit|demo/i.test(v.type || '') && (
        <div className={compact ? 'col-span-2' : 'col-span-2 md:col-span-4'}><label className={labelCls}>{/google meet/i.test(v.type) ? 'Meeting link' : 'Location / link'}</label>
          <input value={v.location || v.meetingLink || ''} onChange={e => onChange({ ...v, [/google meet/i.test(v.type) ? 'meetingLink' : 'location']: e.target.value })} className={inputCls} placeholder={/google meet/i.test(v.type) ? 'https://meet.google.com/…' : 'Client office, Baner'} /></div>
      )}
    </div>
  );
}

const QUICK_OUTCOMES = {
  Call: ['Interested', 'Asked for quotation', 'Call back later', 'Not reachable', 'Negotiating price', 'Not interested'],
  WhatsApp: ['Replied', 'Asked for quotation', 'No reply yet', 'Shared details'],
  Email: ['Replied', 'Asked for quotation', 'No reply yet', 'Shared details'],
  Meeting: ['Requirement understood', 'Asked for quotation', 'Demo done', 'Price discussed', 'Decision pending', 'Not a fit'],
  Visit: ['Requirement understood', 'Asked for quotation', 'Price discussed', 'Decision pending'],
  Note: [], SMS: ['Replied', 'No reply yet']
};
/** The client asked for a quotation / proposal: the page offers to create one right away. */
export const asksForQuote = (outcome) => /quotation|proposal/i.test(String(outcome || ''));

/** Log a call / email / WhatsApp / meeting / visit / note, with an optional next step. */
export function LogCommunicationModal({ meta, leadId, dealId, defaultChannel = 'Call', onClose, onSaved }) {
  const [channel, setChannel] = useState(defaultChannel);
  const [direction, setDirection] = useState('out');
  const [outcome, setOutcome] = useState('');
  const [summary, setSummary] = useState('');
  const [duration, setDuration] = useState('');
  const [planNext, setPlanNext] = useState(true);
  const [next, setNext] = useState({ type: 'Call', date: addDays(2), time: '11:00' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const icons = { Call: Phone, Email: Mail, WhatsApp: MessageCircle, Meeting: Users, Visit: MapPin, Note: StickyNote, SMS: MessageCircle };
  const save = async () => {
    setSaving(true); setError('');
    try {
      await api('/communications', { method: 'POST', body: { leadId, dealId, channel, direction, outcome, summary, durationMin: duration, next: planNext && channel !== 'Note' ? next : null } });
      onSaved({ outcome });
    } catch (e) { setError(e.message); setSaving(false); }
  };
  return (
    <Modal title="Log communication" onClose={onClose} width="max-w-2xl"
      footer={<><button onClick={onClose} className={btn.ghost}>Cancel</button><button onClick={save} disabled={saving} className={btn.primary}>{saving && <Loader2 size={13} className="animate-spin" />} Save</button></>}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {meta.channels.map(c => {
            const I = icons[c] || StickyNote; return (
              <button key={c} type="button" onClick={() => { setChannel(c); setOutcome(''); }}
                className={`h-8 px-3 text-xs rounded border inline-flex items-center gap-1.5 cursor-pointer ${channel === c ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}><I size={13} /> {c}</button>
            );
          })}
        </div>
        {channel !== 'Note' && (
          <div className="flex flex-wrap items-center gap-3 text-[13px]">
            <label className="flex items-center gap-1.5 cursor-pointer"><input type="radio" checked={direction === 'out'} onChange={() => setDirection('out')} /> We contacted the client</label>
            <label className="flex items-center gap-1.5 cursor-pointer"><input type="radio" checked={direction === 'in'} onChange={() => setDirection('in')} /> Client contacted us</label>
            {['Call', 'Meeting', 'Visit'].includes(channel) && <label className="flex items-center gap-1.5">Minutes <input value={duration} onChange={e => setDuration(e.target.value.replace(/\D/g, ''))} className="w-16 h-7 border border-gray-300 rounded px-2" /></label>}
          </div>
        )}
        {(QUICK_OUTCOMES[channel] || []).length > 0 && (
          <div>
            <label className={labelCls}>Outcome</label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_OUTCOMES[channel].map(o => <button key={o} type="button" onClick={() => setOutcome(outcome === o ? '' : o)} className={`h-7 px-2.5 text-xs rounded border cursor-pointer ${outcome === o ? 'bg-red-600 text-white border-blue-600' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}>{o}</button>)}
            </div>
          </div>
        )}
        <div>
          <label className={labelCls}>{channel === 'Note' ? 'Note' : 'What was discussed'} <span className="text-red-600">*</span></label>
          <textarea autoFocus value={summary} onChange={e => setSummary(e.target.value)} rows={4} className="w-full text-[13px] border border-gray-300 rounded p-2.5 outline-none focus:border-blue-500"
            placeholder={channel === 'Note' ? 'Anything the team should know' : 'Requirements, budget, objections, decision maker, what they asked for…'} />
        </div>
        {channel !== 'Note' && (
          <div className="border border-gray-200 rounded p-3 bg-gray-50/60">
            <label className="flex items-center gap-2 text-[13px] font-medium text-gray-800 cursor-pointer mb-2"><input type="checkbox" checked={planNext} onChange={e => setPlanNext(e.target.checked)} /> Plan the next step</label>
            {planNext && <NextStepFields value={next} onChange={setNext} types={meta.followupTypes} people={meta.people} />}
          </div>
        )}
        <ErrorNote text={error} />
      </div>
    </Modal>
  );
}

export function ScheduleModal({ meta, leadId, dealId, onClose, onSaved, initial }) {
  const [v, setV] = useState(initial || { type: 'Call', date: addDays(1), time: '11:00' });
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setSaving(true); setError('');
    try { await api('/followups', { method: 'POST', body: { leadId, dealId, ...v, notes } }); onSaved(); } catch (e) { setError(e.message); setSaving(false); }
  };
  return (
    <Modal title="Schedule follow-up or meeting" onClose={onClose} width="max-w-2xl"
      footer={<><button onClick={onClose} className={btn.ghost}>Cancel</button><button onClick={save} disabled={saving} className={btn.primary}>{saving && <Loader2 size={13} className="animate-spin" />} Schedule</button></>}>
      <div className="space-y-3">
        <NextStepFields value={v} onChange={setV} types={meta.followupTypes} people={meta.people} />
        <div><label className={labelCls}>Notes for whoever does it</label><textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} className="w-full text-[13px] border border-gray-300 rounded p-2.5 outline-none focus:border-blue-500" /></div>
        <ErrorNote text={error} />
      </div>
    </Modal>
  );
}

/** Close a follow-up with how it went, and plan the next one. */
export const NEXT_ACTIONS = ['Schedule demo', 'Send proposal', 'Send quotation', 'Call again', 'Negotiate price', 'Collect documents', 'Follow up on payment', 'Close the deal'];

// Outcomes read as good, bad or neutral, so the choice is clear at a glance; some suggest the next action.
const GOOD_OUTCOME = /interested$|asked for quotation|replied|demo done|requirement understood|shared details|price discussed/i;
const BAD_OUTCOME = /not interested|not reachable|not a fit|no reply|no response/i;
const OUTCOME_NEXT = [[/asked for quotation/i, 'Send quotation'], [/call back later|not reachable|no reply|no response/i, 'Call again'], [/negotiat|price discussed/i, 'Negotiate price'], [/demo done/i, 'Send proposal'], [/^interested$/i, 'Schedule demo'], [/requirement understood/i, 'Send proposal']];
const QUICK_DAYS = [['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7], ['In 2 weeks', 14]];

// Module-scope so its identity is stable: defining it inside the component remounts the textarea on every keystroke (caret jumps to 0 → reversed typing).
const Step = ({ n, title, hint, children }) => (
  <section>
    <div className="flex items-baseline gap-2 mb-2"><span className="w-5 h-5 rounded-full bg-gray-900 text-white text-[11px] font-semibold inline-flex items-center justify-center shrink-0">{n}</span><h3 className="text-[13px] font-semibold text-gray-900">{title}</h3>{hint && <span className="text-[11.5px] text-gray-500">{hint}</span>}</div>
    {children}
  </section>
);

export function CompleteFollowupModal({ meta, followup, onClose, onSaved }) {
  const [nextAction, setNextAction] = useState('');
  const [nextTouched, setNextTouched] = useState(false);
  const [outcome, setOutcome] = useState('');
  const [notes, setNotes] = useState('');
  const [planNext, setPlanNext] = useState(true);
  const [next, setNext] = useState({ type: 'Call', date: addDays(3), time: '11:00' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const channel = /meet|visit|demo/i.test(followup.type) ? 'Meeting' : /whatsapp/i.test(followup.type) ? 'WhatsApp' : /email/i.test(followup.type) ? 'Email' : 'Call';
  const prev = followup.previous;
  const pickOutcome = (o) => {
    const on = outcome === o ? '' : o;
    setOutcome(on);
    if (on && !nextTouched) setNextAction((OUTCOME_NEXT.find(([re]) => re.test(on)) || [])[1] || '');
  };
  const save = async () => {
    if (!notes.trim() && !outcome) { setError('Pick an outcome or write how it went.'); return; }
    setSaving(true); setError('');
    try { await api('/followups/' + followup.id + '/complete', { method: 'POST', body: { outcome, notes, nextAction, next: planNext ? { ...next, subject: next.subject || nextAction || undefined } : null } }); onSaved({ outcome }); } catch (e) { setError(e.message); setSaving(false); }
  };
  const when = [followup.date && fmtDate(followup.date), followup.time].filter(Boolean).join(' · ');
  return (
    <Drawer title="Mark follow-up done" onClose={onClose} width="max-w-xl"
      footer={<><button onClick={onClose} className={btn.ghost}>Cancel</button><button onClick={save} disabled={saving} className={btn.green}>{saving && <Loader2 size={13} className="animate-spin" />} {planNext ? 'Mark done & schedule next' : 'Mark done'}</button></>}>
      <div className="space-y-5">
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[14px] font-semibold text-gray-900 truncate">{followup.name || followup.type}</div>
              {(followup.company || followup.project) && <div className="text-[12.5px] text-gray-600 truncate">{followup.company || followup.project}</div>}
            </div>
            <span className="shrink-0 text-[12px] px-2 py-0.5 rounded-full bg-white border border-gray-200 text-gray-700">{followup.type}</span>
          </div>
          <div className="text-[12px] text-gray-500 mt-1.5">{when}{followup.subject ? ' · ' + followup.subject : ''}</div>
          {prev && <div className="mt-2.5 pt-2.5 border-t border-gray-200 text-[12px] text-gray-600"><span className="font-medium text-gray-700">Last time ({prev.code}):</span> {prev.remarks || prev.outcome || prev.subject || prev.type}</div>}
        </div>

        <Step n={1} title="Outcome">
          <div className="flex flex-wrap gap-1.5">
            {(QUICK_OUTCOMES[channel] || []).map(o => {
              const on = outcome === o;
              const tone = on ? (BAD_OUTCOME.test(o) ? 'bg-red-600 border-red-600 text-white' : GOOD_OUTCOME.test(o) ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-gray-900 border-gray-900 text-white')
                : (BAD_OUTCOME.test(o) ? 'bg-white border-red-200 text-red-700 hover:bg-red-50' : GOOD_OUTCOME.test(o) ? 'bg-white border-emerald-200 text-emerald-700 hover:' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50');
              return <button key={o} type="button" onClick={() => pickOutcome(o)} className={'h-8 px-3 text-[12.5px] rounded-full border cursor-pointer transition ' + tone}>{o}</button>;
            })}
          </div>
        </Step>

        <Step n={2} title="How it went">
          <textarea autoFocus value={notes} onChange={e => setNotes(e.target.value)} rows={4} className="w-full text-[13px] border border-gray-300 rounded-lg p-2.5 outline-none focus:border-gray-500" placeholder="What was discussed and agreed" />
        </Step>

        <Step n={3} title="Next action" hint="what happens next with this lead">
          <div className="flex flex-wrap gap-1.5 mb-2">
            {NEXT_ACTIONS.map(a => <button key={a} type="button" onClick={() => { setNextTouched(true); setNextAction(nextAction === a ? '' : a); }} className={'h-8 px-3 text-[12.5px] rounded-full border cursor-pointer transition ' + (nextAction === a ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50')}>{a}</button>)}
          </div>
          <input value={nextAction} onChange={e => { setNextTouched(true); setNextAction(e.target.value); }} placeholder="Or type it, e.g. Share the ERP demo link" className={inputCls} />
        </Step>

        <Step n={4} title="Schedule the next step">
          <div className="rounded-lg border border-gray-200 p-3.5">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-[13px] text-gray-800">Book the next follow-up now</span>
              <span className={'w-10 h-6 rounded-full p-0.5 transition ' + (planNext ? 'bg-emerald-600' : 'bg-gray-300')}><input type="checkbox" className="sr-only" checked={planNext} onChange={e => setPlanNext(e.target.checked)} /><span className={'block w-5 h-5 rounded-full bg-white transition-transform ' + (planNext ? 'translate-x-4' : '')} /></span>
            </label>
            {planNext && (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_DAYS.map(([l, d]) => <button key={l} type="button" onClick={() => setNext({ ...next, date: addDays(d) })} className={'h-7 px-2.5 text-xs rounded-md border cursor-pointer ' + (next.date === addDays(d) ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50')}>{l}</button>)}
                </div>
                <NextStepFields value={next} onChange={setNext} types={meta.followupTypes} people={meta.people} compact />
              </div>
            )}
          </div>
        </Step>
        <ErrorNote text={error} />
      </div>
    </Drawer>
  );
}

const RESCHEDULE_DAYS = [['Today', 0], ['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7], ['In 2 weeks', 14]];
const RESCHEDULE_TIMES = ['09:00', '11:00', '14:00', '16:00', '18:00'];
const RESCHEDULE_REASONS = ['Client asked to call later', 'Client busy', 'Not reachable', 'I am unavailable', 'Waiting for documents'];

export function RescheduleModal({ followup, onClose, onSaved }) {
  const [date, setDate] = useState(addDays(1));
  const [time, setTime] = useState(String(followup.time || '11:00').slice(0, 5));
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (!date) { setError('Choose a date.'); return; }
    setSaving(true); setError('');
    try { await api('/followups/' + followup.id + '/reschedule', { method: 'POST', body: { date, time, reason } }); onSaved(); } catch (e) { setError(e.message); setSaving(false); }
  };
  const nice = (d, t) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' }) + (t ? ' · ' + t : '') : '—');
  const chip = (on) => 'h-8 px-3 text-[12.5px] rounded-full border cursor-pointer transition ' + (on ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50');
  return (
    <Modal title={'Reschedule ' + (followup.type || 'follow-up')} onClose={onClose} width="max-w-lg"
      footer={<><button onClick={onClose} className={btn.ghost}>Cancel</button><button onClick={save} disabled={saving} className={btn.primary}>{saving && <Loader2 size={13} className="animate-spin" />} Reschedule</button></>}>
      <div className="space-y-5">
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3.5">
          <div className="text-[14px] font-semibold text-gray-900 truncate">{followup.name || followup.type}</div>
          {(followup.company || followup.project) && <div className="text-[12.5px] text-gray-600 truncate">{followup.company || followup.project}</div>}
          <div className="mt-2.5 flex items-center gap-2 text-[12.5px]">
            <span className="px-2 py-1 rounded-md bg-white border border-gray-200 text-gray-500 line-through decoration-gray-300">{nice(followup.date, followup.time)}</span>
            <span className="text-gray-400">→</span>
            <span className="px-2 py-1 rounded-md  border border-emerald-200 text-emerald-800 font-medium">{nice(date, time)}</span>
          </div>
        </div>

        <div>
          <label className={labelCls}>New date</label>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {RESCHEDULE_DAYS.map(([l, d]) => <button key={l} type="button" onClick={() => setDate(addDays(d))} className={chip(date === addDays(d))}>{l}</button>)}
          </div>
          <input type="date" value={date} min={ymd()} onChange={e => setDate(e.target.value)} className={inputCls} />
        </div>

        <div>
          <label className={labelCls}>Time</label>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {RESCHEDULE_TIMES.map(t => <button key={t} type="button" onClick={() => setTime(t)} className={chip(time === t)}>{t}</button>)}
          </div>
          <input type="time" value={time} onChange={e => setTime(e.target.value)} className={inputCls} />
        </div>

        <div>
          <label className={labelCls}>Why <span className="text-gray-400 font-normal">(optional, kept in the history)</span></label>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {RESCHEDULE_REASONS.map(r => <button key={r} type="button" onClick={() => setReason(reason === r ? '' : r)} className={chip(reason === r)}>{r}</button>)}
          </div>
          <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Or write your own reason" className={inputCls} />
        </div>
        <ErrorNote text={error} />
      </div>
    </Modal>
  );
}

/** 12-hour time from a stored "HH:mm". */
const time12 = (hm) => { if (!hm) return ''; const [h, m] = String(hm).split(':'); const H = Number(h); return `${((H + 11) % 12) + 1}:${m} ${H < 12 ? 'AM' : 'PM'}`; };
const FU_OPEN = (f) => ['Scheduled', 'Pending', 'Overdue'].includes(f.status);
const fuIcon = (t) => (/meet/i.test(t) ? Video : /visit|demo/i.test(t) ? MapPin : /mail/i.test(t) ? Mail : /whats/i.test(t) ? MessageCircle : Phone);
/** "Tomorrow / Today / 3d overdue" pill tone + text for an open follow-up's date. */
const fuDay = (date) => {
  const d = new Date(`${String(date).slice(0, 10)}T00:00:00`); const t = new Date(); t.setHours(0, 0, 0, 0);
  const n = Math.round((d - t) / 86400000);
  if (n < 0) return ['bg-red-50 text-red-700 ring-red-200', `${-n}d overdue`];
  if (n === 0) return ['bg-blue-50 text-blue-700 ring-blue-200', 'Today'];
  if (n === 1) return ['bg-amber-50 text-amber-700 ring-amber-200', 'Tomorrow'];
  return ['bg-gray-100 text-gray-600 ring-gray-200', `in ${n}d`];
};

/** Follow-ups of a lead/deal with done / reschedule / cancel. onChanged gets { outcome } when one is marked done.
 *  Default: compact cards of the open ones. table=true: a full table of every follow-up (used on the lead page). */
// Read-only details of one follow-up (or a logged contact), opened from the eye button.
function FollowupView({ followup: f, onClose }) {
  const Icon = fuIcon(f.type);
  const done = f.status === 'Completed'; const cancelled = f.status === 'Cancelled';
  const Row = ({ label, children }) => children ? (
    <div className="grid grid-cols-[110px_1fr] gap-2 py-1.5 border-b border-gray-50 text-[13px]"><span className="text-gray-500 text-xs pt-0.5">{label}</span><span className="text-gray-900 break-words">{children}</span></div>
  ) : null;
  return (
    <Modal title="Follow-up details" onClose={onClose} width="max-w-md"
      footer={<button onClick={onClose} className={btn.ghost}>Close</button>}>
      <div className="space-y-1">
        <div className="flex items-center gap-2 mb-2"><span className="w-8 h-8 rounded bg-gray-100 text-gray-600 flex items-center justify-center shrink-0"><Icon size={15} /></span>
          <div><div className="text-[14px] font-semibold text-gray-900">{f.subject || f.type}</div><div className={`text-[11.5px] ${done ? 'text-emerald-700' : cancelled ? 'text-gray-400' : 'text-gray-500'}`}>{f.status || 'Open'}</div></div></div>
        <Row label="Type">{f.type}</Row>
        <Row label="When">{[f.date && fmtDate(f.date), time12(f.time)].filter(Boolean).join(' · ')}</Row>
        <Row label="Assigned to">{f.assignedName}</Row>
        <Row label="Priority">{f.priority}</Row>
        <Row label="Location">{f.location}</Row>
        <Row label="Duration">{f.duration}</Row>
        <Row label="Meeting link">{f.meetingLink && <a href={f.meetingLink} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline break-all">{f.meetingLink}</a>}</Row>
        <Row label="Outcome">{f.outcome}</Row>
        <Row label={done ? 'What happened' : 'Notes'}>{f.remarks || f.notes}</Row>
      </div>
    </Modal>
  );
}

export function FollowupList({ items, meta, onChanged, emptyText = 'Nothing scheduled.', table = false }) {
  const [completing, setCompleting] = useState(null);
  const [moving, setMoving] = useState(null);
  const [viewing, setViewing] = useState(null);
  const cancel = async (f) => {
    const reason = window.prompt(`Cancel this ${f.type.toLowerCase()}? Reason (optional):`, '');
    if (reason === null) return;
    await api(`/followups/${f.id}/cancel`, { method: 'POST', body: { reason } }).catch(() => { });
    onChanged();
  };
  const modals = <>{completing && <CompleteFollowupModal meta={meta} followup={completing} onClose={() => setCompleting(null)} onSaved={(r) => { setCompleting(null); onChanged(r); }} />}{moving && <RescheduleModal followup={moving} onClose={() => setMoving(null)} onSaved={() => { setMoving(null); onChanged(); }} />}{viewing && <FollowupView followup={viewing} onClose={() => setViewing(null)} />}</>;
  if (!table) {
    const open = items.filter(FU_OPEN);
    if (!open.length) return <div className="text-xs text-gray-500 py-2">{emptyText}</div>;
    return (
      <div className="space-y-2">
        {open.map(f => {
          const Icon = fuIcon(f.type);
          return (
            <div key={f.id} className={`p-3 rounded border ${f.overdue ? 'border-red-200 bg-red-50/40' : 'border-gray-200 bg-white'}`}>
              <div className="flex items-start gap-2">
                <span className={`w-7 h-7 rounded flex items-center justify-center shrink-0 ${f.overdue ? 'bg-red-100 text-red-700' : ' text-blue-700'}`}><Icon size={13} /></span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-gray-900">{f.type}{f.subject ? ` · ${f.subject}` : ''}</div>
                  <div className={`text-[11px] ${f.overdue ? 'text-red-700 font-medium' : 'text-gray-500'}`}>
                    {f.overdue && <AlertTriangle size={11} className="inline -mt-0.5 mr-0.5" />}{fmtDate(f.date)} {f.time} · {f.assignedName || 'Unassigned'}
                    {f.meetingLink && <> · <a href={f.meetingLink} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline">Join</a></>}{f.location ? ` · ${f.location}` : ''}
                  </div>
                  {f.notes && <div className="text-[12px] text-gray-600 mt-0.5">{f.notes}</div>}
                </div>
              </div>
              <div className="flex gap-1.5 mt-2 pl-9">
                <button onClick={() => setCompleting(f)} className={btn.green}><CheckCircle2 size={13} /> Done</button>
                <button onClick={() => setMoving(f)} className={btn.ghost}><CalendarClock size={13} /> Reschedule</button>
                <button onClick={() => cancel(f)} className={btn.ghost}><XCircle size={13} /> Cancel</button>
              </div>
            </div>
          );
        })}
        {modals}
      </div>
    );
  }
  if (!items.length) return <div className="text-xs text-gray-500 py-2">{emptyText}</div>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12.5px] border-collapse">
        <thead><tr className="text-left text-[10.5px] uppercase tracking-wide text-gray-400 border-b border-gray-200">
          <th className="font-medium py-2 px-2">Follow-up</th><th className="font-medium py-2 px-2">Type</th><th className="font-medium py-2 px-2">When</th><th className="font-medium py-2 px-2">Discussion / outcome</th><th className="font-medium py-2 px-2 text-right">Actions</th>
        </tr></thead>
        <tbody>
          {items.map(f => {
            const Icon = fuIcon(f.type); const open = FU_OPEN(f);
            const done = f.status === 'Completed'; const cancelled = f.status === 'Cancelled';
            const [pillCls, pillText] = fuDay(f.date);
            return (
              <tr key={f.id} className={`border-b border-gray-100 align-top ${f.overdue ? 'bg-red-50/40' : 'hover:bg-gray-50/60'}`}>
                <td className="py-2.5 px-2">
                  <div className="font-medium text-gray-900">{f.subject || 'Follow-up'}</div>
                  <div className="text-[11px] text-gray-400">{done ? 'Completed' : cancelled ? 'Cancelled' : 'Open'}</div>
                </td>
                <td className="py-2.5 px-2">
                  <span className="inline-flex items-center gap-1 font-medium text-gray-700"><Icon size={13} className="text-gray-400 shrink-0" />{f.type}</span>
                  {f.assignedName && <div className="text-[11px] text-gray-400">By {f.assignedName}</div>}
                </td>
                <td className="py-2.5 px-2 whitespace-nowrap">
                  <div className="font-semibold text-gray-900 tabular-nums">{fmtDate(f.date)} <span className="font-normal text-gray-500">· {time12(f.time) || '—'}</span></div>
                  {open && <span className={`inline-block mt-1 px-1.5 py-0.5 rounded-full text-[10.5px] font-medium ring-1 ring-inset ${pillCls}`}>{pillText}</span>}
                </td>
                <td className="py-2.5 px-2">
                  {done ? (<><span className="text-emerald-700 font-medium">{f.outcome || 'No outcome noted'}</span>{f.remarks && <div className="text-[11.5px] text-gray-500 mt-0.5">{f.remarks}</div>}</>)
                    : cancelled ? <span className="text-gray-400">Cancelled</span>
                    : <span className="text-gray-700">{f.notes || <span className="text-gray-400">Pending</span>}</span>}
                </td>
                <td className="py-2.5 px-2 text-right whitespace-nowrap">
                  <div className="inline-flex items-center justify-end gap-0.5">
                    <button title="View details" onClick={() => setViewing(f)} className="p-1 rounded text-gray-500 hover:bg-gray-100 cursor-pointer"><Eye size={15} /></button>
                    {open ? (<>
                      <button title="Mark done" onClick={() => setCompleting(f)} className="p-1 rounded text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer"><CheckCircle2 size={15} /></button>
                      {f.meetingLink && <a title="Join meeting" href={f.meetingLink} target="_blank" rel="noopener noreferrer" className="p-1 rounded text-violet-700 hover:bg-violet-100 inline-flex"><Video size={15} /></a>}
                      <button title="Reschedule" onClick={() => setMoving(f)} className="p-1 rounded text-gray-500 hover:bg-gray-100 cursor-pointer"><CalendarClock size={15} /></button>
                      <button title="Cancel" onClick={() => cancel(f)} className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"><XCircle size={15} /></button>
                    </>) : done ? <span className="inline-flex items-center gap-1 text-[12px] text-emerald-700"><CheckCircle2 size={14} /> Done</span> : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {modals}
    </div>
  );
}

const EVENT_ICON = {
  communication: MessageCircle, created: PlusCircle, status: ArrowRightLeft, stage: ArrowRightLeft, converted: RefreshCw, scheduled: CalendarClock,
  rescheduled: CalendarClock, cancelled: XCircle, followup_done: CheckCircle2, quotation: FileText, revision: RotateCcw, approval: UserCheck,
  invoice: Receipt, payment: Wallet, accepted: CheckCircle2, declined: ThumbsDown, won: Trophy, lost: XCircle, hold: PauseCircle, resume: Clock, assigned: UserCheck
};
const EVENT_TONE = {
  payment: 'bg-emerald-100 text-emerald-700', invoice: 'bg-indigo-50 text-indigo-700', won: 'bg-emerald-100 text-emerald-700', accepted: 'bg-emerald-100 text-emerald-700', followup_done: ' text-emerald-700',
  lost: 'bg-red-100 text-red-700', declined: 'bg-red-50 text-red-700', cancelled: 'bg-gray-100 text-gray-500', hold: 'bg-amber-100 text-amber-800',
  communication: ' text-blue-700', quotation: ' text-violet-700', revision: 'bg-orange-50 text-orange-700', approval: 'bg-amber-50 text-amber-800'
};
const CHANNEL_ICON = { Call: Phone, Email: Mail, WhatsApp: MessageCircle, Meeting: Users, Visit: MapPin, Note: StickyNote, SMS: MessageCircle };

export function Timeline({ items, filter = 'all' }) {
  const list = items.filter(i => filter === 'all' || (filter === 'communication' ? ['communication', 'followup_done'].includes(i.kind) : filter === 'quotation' ? ['quotation', 'revision', 'approval', 'accepted', 'declined'].includes(i.kind) || i.quotationId : !['communication', 'followup_done'].includes(i.kind)));
  if (!list.length) return <div className="text-xs text-gray-500 py-6 text-center">Nothing here yet.</div>;
  return (
    <ol className="relative border-l border-gray-200 ml-3.5 space-y-4">
      {list.map(i => {
        const Icon = i.kind === 'communication' ? (CHANNEL_ICON[i.meta?.channel] || MessageCircle) : (EVENT_ICON[i.kind] || ArrowRightLeft);
        return (
          <li key={i.id} className="ml-5">
            <span className={`absolute -left-3.5 w-7 h-7 rounded flex items-center justify-center ring-4 ring-white ${EVENT_TONE[i.kind] || 'bg-gray-100 text-gray-600'}`}><Icon size={13} /></span>
            <div className="text-[13px] text-gray-900 font-medium">{i.title}</div>
            <div className="text-[11px] text-gray-500">{fmtWhen(i.at)}{i.by ? ` · ${i.by}` : ''}{i.meta?.durationMin ? ` · ${i.meta.durationMin} min` : ''}</div>
            {i.body && <div className="mt-1 text-[12.5px] text-gray-700 whitespace-pre-wrap bg-gray-50 border border-gray-100 rounded p-2">{i.body}</div>}
          </li>
        );
      })}
    </ol>
  );
}

/** Ask for a reason (and a date for "on hold"). */
export function ReasonModal({ title, needDate, dateLabel = 'On hold until', reasonLabel = 'Reason', presets = [], confirmText = 'Save', tone = 'primary', onClose, onConfirm, extra }) {
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(addDays(14));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setSaving(true); setError('');
    try { await onConfirm({ reason, date }); } catch (e) { setError(e.message); setSaving(false); }
  };
  return (
    <Modal title={title} onClose={onClose} width="max-w-md"
      footer={<><button onClick={onClose} className={btn.ghost}>Cancel</button><button onClick={go} disabled={saving} className={btn[tone] || btn.primary}>{saving && <Loader2 size={13} className="animate-spin" />} {confirmText}</button></>}>
      <div className="space-y-3">
        {extra}
        {needDate && <div><label className={labelCls}>{dateLabel}</label><input type="date" value={date} min={ymd()} onChange={e => setDate(e.target.value)} className={inputCls} /></div>}
        {presets.length > 0 && <div className="flex flex-wrap gap-1.5">{presets.map(p => <button key={p} type="button" onClick={() => setReason(p)} className={`h-7 px-2.5 text-xs rounded border cursor-pointer ${reason === p ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}>{p}</button>)}</div>}
        <div><label className={labelCls}>{reasonLabel}</label><textarea autoFocus value={reason} onChange={e => setReason(e.target.value)} rows={3} className="w-full text-[13px] border border-gray-300 rounded p-2.5 outline-none focus:border-blue-500" /></div>
        <ErrorNote text={error} />
      </div>
    </Modal>
  );
}

export const LOST_REASONS = ['Price too high', 'Chose a competitor', 'No budget', 'No response', 'Requirement changed', 'Not a fit'];
export const HOLD_REASONS = ['Client busy / travelling', 'Budget next quarter', 'Waiting for internal approval', 'Project postponed'];

export function useSalesMeta() {
  const [meta, setMeta] = useState(null);
  useEffect(() => { api('/meta').then(setMeta).catch(() => setMeta({ stages: [], leadStatuses: [], channels: ['Call', 'Email', 'WhatsApp', 'Meeting', 'Note'], followupTypes: ['Call', 'Meeting', 'Email', 'WhatsApp'], people: [], me: {}, quotation: { defaultTaxPct: 18, discountApprovalPct: 10, validityDays: 15 } })); }, []);
  return meta;
}
export { Send };
