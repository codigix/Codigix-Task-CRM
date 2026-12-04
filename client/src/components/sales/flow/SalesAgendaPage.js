import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2, Phone, Video, MapPin, Mail, MessageCircle, CheckCircle2, CalendarClock, XCircle, AlertTriangle, ExternalLink, Search, CalendarDays, ListChecks, X, Inbox, ChevronRight, ChevronDown, CornerDownRight, ChevronUp, ChevronsUpDown, Download, ChevronLeft } from 'lucide-react';
import Select from './Select';
import { api, useSalesBase, useSalesMeta, fmtDate, money, addDays, Badge, btn, CompleteFollowupModal, RescheduleModal, ScheduleModal } from './salesShared';

/** Follow-ups and meetings across all enquiries and deals: overdue, today, upcoming, done. */
const GROUPS = [
  { key: 'overdue', label: 'Overdue', tone: 'text-red-700', tile: 'border-red-200 bg-red-50/60', num: 'text-red-700', icon: AlertTriangle },
  { key: 'today', label: 'Today', tone: 'text-blue-700', tile: 'border-blue-200 /60', num: 'text-blue-700', icon: CalendarDays },
  { key: 'upcoming', label: 'Upcoming', tone: 'text-gray-800', tile: 'border-gray-200 bg-white', num: 'text-gray-900', icon: CalendarClock },
  { key: 'done', label: 'Done (last 7 days)', tone: 'text-emerald-700', tile: 'border-emerald-200 /60', num: 'text-emerald-700', icon: CheckCircle2 }
];
const isMeeting = (t) => /meet|visit|demo/i.test(t || '');
const iconFor = (t) => (/meet/i.test(t) ? Video : /visit|demo/i.test(t) ? MapPin : /mail/i.test(t) ? Mail : /whats/i.test(t) ? MessageCircle : Phone);
const TYPE_TONE = (t) => (/meet/i.test(t) ? ' text-violet-700 ring-violet-200' : /visit|demo/i.test(t) ? 'bg-orange-50 text-orange-700 ring-orange-200' : /mail/i.test(t) ? 'bg-sky-50 text-sky-700 ring-sky-200' : /whats/i.test(t) ? 'bg-green-50 text-green-700 ring-green-200' : ' text-blue-700 ring-blue-200');
const STAGE_TONE = (n) => (/won/i.test(n) ? ' text-emerald-800 ring-emerald-200' : /lost/i.test(n) ? 'bg-red-50 text-red-700 ring-red-200' : /hold/i.test(n) ? 'bg-amber-50 text-amber-800 ring-amber-200' : /negot/i.test(n) ? 'bg-orange-50 text-orange-800 ring-orange-200' : /propos|quot/i.test(n) ? ' text-violet-800 ring-violet-200' : /qualif/i.test(n) ? 'bg-teal-50 text-teal-800 ring-teal-200' : /new|enquiry/i.test(n) ? 'bg-sky-50 text-sky-800 ring-sky-200' : 'bg-indigo-50 text-indigo-800 ring-indigo-200');
const OUTCOME_TONE = (o) => (/not|no |declin|lost|cancel|unreach|busy/i.test(o) ? 'bg-red-50 text-red-700 ring-red-200' : /resched|callback|later|pending|think/i.test(o) ? 'bg-amber-50 text-amber-800 ring-amber-200' : ' text-emerald-700 ring-emerald-200');
const dayDiff = (ymd) => { const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((new Date(`${String(ymd).slice(0, 10)}T00:00:00`) - t) / 86400000); };
const dayLabel = (ymd) => {
  const n = dayDiff(ymd);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  return new Date(`${String(ymd).slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'short' });
};
const lateText = (ymd) => { const n = -dayDiff(ymd); return n <= 0 ? 'earlier today' : n === 1 ? '1 day overdue' : `${n} days overdue`; };

const Tile = ({ g, count, active, onClick }) => {
  const I = g.icon;
  return (
    <button type="button" onClick={onClick} className={`text-left rounded border p-3 cursor-pointer transition ${g.tile} ${active ? 'ring-2 ring-gray-900' : 'hover:shadow-sm'}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-gray-600"><I size={13} className={g.num} /> {g.label}</div>
      <div className={`text-2xl font-semibold tabular-nums mt-1 ${g.num}`}>{count}</div>
    </button>
  );
};

export default function SalesAgendaPage() {
  const navigate = useNavigate();
  const base = useSalesBase();
  const meta = useSalesMeta();
  // The filters live in the address (?bucket=overdue&type=meetings&scope=all&q=...&gap=1&owner=...), so the page
  // opens already filtered from a link, and a refresh or the back button keeps what you were looking at.
  const [params, setParams] = useSearchParams();
  const setParam = useCallback((k, v) => setParams(p => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true }), [setParams]);
  const scope = params.get('scope') === 'all' ? 'all' : 'mine';
  const type = ['calls', 'meetings'].includes(params.get('type')) ? params.get('type') : '';
  const bucket = ['overdue', 'today', 'upcoming', 'done'].includes(params.get('bucket')) ? params.get('bucket') : '';
  const search = params.get('q') || '';
  const gap = params.get('gap') === '1';
  const owner = params.get('owner') || '';
  const stage = params.get('stage') || '';
  const setScope = (v) => { setParams(p => { const n = new URLSearchParams(p); if (v === 'all') n.set('scope', 'all'); else n.delete('scope'); n.delete('owner'); return n; }, { replace: true }); };
  const setType = (v) => setParam('type', v);
  const setBucket = (v) => setParam('bucket', v);
  const setSearch = (v) => setParam('q', v);
  const anyFilter = Boolean(bucket || type || search || gap || owner || stage);
  const clearFilters = () => setParams(p => { const n = new URLSearchParams(); if (p.get('scope')) n.set('scope', p.get('scope')); return n; }, { replace: true });
  const [data, setData] = useState(null);
  const [completing, setCompleting] = useState(null);
  const [moving, setMoving] = useState(null);
  const [planning, setPlanning] = useState(null);
  const [busy, setBusy] = useState(null);
  const [openIds, setOpenIds] = useState(null); // enquiry keys the user opened or closed; null = use the default
  const [flash, setFlash] = useState(null);
  const [sort, setSort] = useState({ key: 'status', dir: 'asc' });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  useEffect(() => { setPage(1); }, [bucket, type, search, gap, owner, stage, scope, pageSize, sort]);

  const load = useCallback(() => { api(`/agenda?scope=${scope}`).then(setData).catch(() => setData({ items: [], counts: {} })); }, [scope]);
  useEffect(() => { setData(null); load(); }, [load]);

  const term = search.trim().toLowerCase();
  const matches = useCallback((i) => {
    if (type && (type === 'meetings') !== isMeeting(i.type)) return false;
    if (gap && (i.next || i.nextAction)) return false;
    if (owner && i.assignedName !== owner) return false;
    if (stage && (i.stage || (i.dealId ? 'Deal' : 'Enquiry')) !== stage) return false;
    if (!term) return true;
    return [i.name, i.company, i.project, i.subject, i.type, i.assignedName, i.stage, i.remarks].some(v => String(v || '').toLowerCase().includes(term));
  }, [type, term, gap, owner, stage]);
  const all = useMemo(() => (data?.items || []).filter(matches), [data, matches]);
  const counts = useMemo(() => Object.fromEntries(GROUPS.map(g => [g.key, all.filter(i => i.bucket === g.key).length])), [all]);

  const open = (i) => navigate(i.dealId ? `${base}/opportunity/${i.dealId}` : `${base}/enquiry/${i.leadId}`);
  const cancel = async (i) => {
    const reason = window.prompt(`Cancel this ${i.type.toLowerCase()}? Reason (optional):`, '');
    if (reason === null) return;
    setBusy(i.id);
    await api(`/followups/${i.id}/cancel`, { method: 'POST', body: { reason } }).catch(() => { });
    setBusy(null); load();
  };

  const short = (ymd) => (ymd ? new Date(String(ymd).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '—');
  const RANK = { overdue: 0, today: 1, upcoming: 2, done: 3 };
  const PILL = { overdue: 'bg-red-50 text-red-700 ring-red-200', today: ' text-blue-700 ring-blue-200', upcoming: 'bg-gray-100 text-gray-700 ring-gray-200', done: ' text-emerald-700 ring-emerald-200' };
  const DOT = { overdue: 'bg-red-500', today: '0', upcoming: 'bg-gray-400', done: '0' };
  const ACCENT = { overdue: 'border-l-red-500', today: 'border-l-blue-500', upcoming: 'border-l-gray-300', done: 'border-l-emerald-400' };
  const pill = (k, text) => <span className={'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ring-1 ring-inset whitespace-nowrap ' + PILL[k]}><span className={'w-1.5 h-1.5 rounded-full ' + DOT[k]} />{text}</span>;
  const IconBtn = ({ title, onClick, href, children, tone = 'text-gray-500 hover:text-gray-900 hover:bg-gray-100', ...rest }) => {
    const cls = 'w-8 h-8 inline-flex items-center justify-center rounded-md cursor-pointer transition ' + tone;
    return href ? <a href={href} title={title} aria-label={title} className={cls} {...rest}>{children}</a>
      : <button type="button" title={title} aria-label={title} onClick={onClick} className={cls}>{children}</button>;
  };

  // One row per enquiry or deal; its follow-ups form a chain underneath, in the order they were made.
  const stageOf = (i) => i.stage || (i.dealId ? 'Deal' : 'Enquiry');
  const groups = useMemo(() => {
    const map = new Map();
    all.forEach(i => {
      const key = i.dealId ? 'd' + i.dealId : 'l' + i.leadId;
      if (!map.has(key)) map.set(key, { key, first: i, items: [] });
      map.get(key).items.push(i);
    });
    const list = [...map.values()];
    list.forEach(g => {
      g.items.sort((x, y) => x.id - y.id);
      g.worst = g.items.reduce((w, i) => (RANK[i.bucket] < RANK[w] ? i.bucket : w), 'done');
      const pending = g.items.filter(i => i.bucket !== 'done');
      g.nextDue = pending.length ? pending.slice().sort((x, y) => (String(x.date) + x.time).localeCompare(String(y.date) + y.time))[0] : null;
      g.counts = { overdue: 0, today: 0, upcoming: 0, done: 0 };
      g.items.forEach(i => { g.counts[i.bucket] += 1; });
    });
    const str = (v) => String(v || '').toLowerCase();
    const val = {
      enquiry: g => str(g.first.name), stage: g => str(stageOf(g.first)), value: g => Number(g.first.value) || 0,
      deadline: g => String(g.first.deadline || '9999'), owner: g => str(g.first.assignedName),
      status: g => RANK[g.worst], next: g => String(g.nextDue ? g.nextDue.date + g.nextDue.time : '9999'), count: g => g.items.length
    }[sort.key];
    const dir = sort.dir === 'desc' ? -1 : 1;
    list.sort((x, y) => { const p = val(x); const q = val(y); return (p < q ? -1 : p > q ? 1 : 0) * dir || RANK[x.worst] - RANK[y.worst] || str(x.first.name).localeCompare(str(y.first.name)); });
    return list;
  }, [all, sort]);
  const stages = useMemo(() => [...new Set((data?.items || []).map(stageOf))].sort(), [data]);
  const pages = Math.max(1, Math.ceil(groups.length / pageSize));
  const cur = Math.min(page, pages);
  const shown = groups.slice((cur - 1) * pageSize, cur * pageSize);

  const defaultKeys = () => (groups.length <= 4 ? groups.map(x => x.key) : []);
  const isOpen = (g) => (openIds ? openIds.includes(g.key) : groups.length <= 4);
  const toggle = (g) => setOpenIds(c => { const base = c || defaultKeys(); return base.includes(g.key) ? base.filter(k => k !== g.key) : [...base, g.key]; });
  const jump = (g, id) => {
    setOpenIds(c => { const base = c || defaultKeys(); return base.includes(g.key) ? base : [...base, g.key]; });
    setFlash(id);
    setTimeout(() => document.getElementById('fu-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    setTimeout(() => setFlash(null), 1800);
  };
  const exportCsv = () => {
    const esc = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const head = ['Enquiry', 'Project', 'Stage', 'Value', 'Deadline', 'Owner', 'Follow-up', 'After', 'Type', 'Date', 'Time', 'Status', 'Outcome', 'Notes', 'Next action'];
    const rows = [];
    groups.forEach(g => g.items.forEach(i => rows.push([i.name, i.company || i.project, stageOf(i), i.value, i.deadline, i.assignedName, i.code, i.previous?.code, i.type, i.date, i.time, i.bucket, i.outcome, i.remarks, i.nextAction || i.next?.type])));
    const blob = new Blob(['\ufeff' + [head, ...rows].map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'followups.csv'; a.click(); URL.revokeObjectURL(a.href);
  };

  const th = 'px-3 py-2.5 text-left text-[11px] font-semibold text-gray-500 uppercase tracking-wider whitespace-nowrap';
  const SortTh = ({ k, children, className = '' }) => {
    const on = sort.key === k;
    const I = !on ? ChevronsUpDown : sort.dir === 'asc' ? ChevronUp : ChevronDown;
    return (
      <th className={th + ' ' + className} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => setSort(c => (c.key === k ? { key: k, dir: c.dir === 'asc' ? 'desc' : 'asc' } : { key: k, dir: 'asc' }))} className={'inline-flex items-center gap-1 uppercase tracking-wider cursor-pointer hover:text-gray-900 ' + (on ? 'text-gray-900' : '')}>
          {children}<I size={12} className={on ? 'text-gray-700' : 'text-gray-300'} />
        </button>
      </th>
    );
  };

  const chainLink = (g, ref, label) => (ref ? (
    g.items.some(x => x.id === ref.id)
      ? <button type="button" onClick={() => jump(g, ref.id)} className="text-[11.5px] font-medium text-red-700 hover:underline cursor-pointer">{label} {ref.code}</button>
      : <span className="text-[11.5px] text-gray-500">{label} {ref.code}</span>
  ) : null);

  const fuRow = (g, i, n) => {
    const done = i.bucket === 'done';
    const TypeIcon = iconFor(i.type);
    const next = i.next;
    const last = n === g.items.length - 1;
    return (
      <tr key={i.id} id={'fu-' + i.id} className={'align-top transition-colors ' + (flash === i.id ? 'bg-amber-50' : 'hover:bg-gray-50/70') + (busy === i.id ? ' opacity-50 pointer-events-none' : '')}>
        <td className="relative px-0 py-0 w-10">
          <span className={'absolute left-1/2 -translate-x-1/2 w-px bg-gray-300 ' + (n === 0 ? 'top-5' : 'top-0') + (last ? ' h-5' : ' bottom-0')} />
          <span className={'absolute left-1/2 top-3.5 -translate-x-1/2 w-[18px] h-[18px] rounded-full text-[10px] font-semibold text-white flex items-center justify-center ring-2 ring-white ' + DOT[i.bucket]}>{n + 1}</span>
        </td>
        <td className="px-3 py-2.5">
          <div className="text-[12.5px] font-semibold text-gray-900">{i.code}</div>
          <div className="mt-0.5">{i.previous ? chainLink(g, i.previous, '← after') : <span className="text-[11px] text-gray-400">First contact</span>}</div>
        </td>
        <td className="px-3 py-2.5">
          <span className={'inline-flex items-center gap-1.5 text-[12px] font-medium  ' + TYPE_TONE(i.type)}><TypeIcon size={12} className="shrink-0" /> {i.type}</span>
          {i.assignedName && <div className="text-[11.5px] text-gray-500 mt-0.5">By {i.assignedName}</div>}
        </td>
        <td className="px-3 py-2.5">
          <div className="text-[13px] font-semibold text-gray-900 tabular-nums whitespace-nowrap">{short(i.date)} <span className="font-normal text-gray-500">· {i.time || '—'}</span></div>
          <div className="mt-1">{pill(i.bucket, i.bucket === 'overdue' ? lateText(i.date) : done ? 'Done' : dayLabel(i.date))}</div>
        </td>
        <td className="px-3 py-2.5">
          {done ? (
            <>
              {i.outcome ? <span className={'inline-block text-[12px] font-medium ' + OUTCOME_TONE(i.outcome)}>{i.outcome}</span> : <span className="text-[12.5px] text-gray-400">No outcome noted</span>}
              {i.remarks && <div className="text-[12px] text-gray-600 mt-1 line-clamp-3" title={i.remarks}>{i.remarks}</div>}
            </>
          ) : <div className="text-[12.5px] text-gray-700 line-clamp-2">{i.subject || <span className="text-gray-400">Pending</span>}</div>}
        </td>
        <td className="px-3 py-2.5">
          {(i.nextAction || next) ? (
            <div>
              <div className="text-[13px] font-medium text-gray-900 break-words flex items-start gap-1"><CornerDownRight size={13} className="text-gray-300 mt-0.5 shrink-0" />{i.nextAction || next.subject || next.type}</div>
              {next ? <div className="mt-0.5 ml-4">{chainLink(g, next, '→')} <span className="text-[11.5px] text-gray-500">· {next.type} · {short(next.date)}</span></div>
                : <button onClick={() => setPlanning(i)} className="mt-0.5 ml-4 text-[12px] text-red-700 hover:underline cursor-pointer">+ Schedule it</button>}
            </div>
          ) : (
            <div>
              <div className="text-[12.5px] text-amber-700">{done ? 'No next action' : 'Set when marked done'}</div>
              <button onClick={() => setPlanning(i)} className="mt-0.5 text-[12px] text-red-700 hover:underline cursor-pointer">+ Plan next</button>
            </div>
          )}
        </td>
        <td className="px-2 py-2.5">
          {done ? <span className="inline-flex items-center gap-1 text-[12px] text-emerald-700"><CheckCircle2 size={14} /> Completed</span> : (
            <div className="flex flex-wrap items-center justify-end gap-0.5">
              <IconBtn title="Mark done" onClick={() => setCompleting(i)} tone="text-white bg-emerald-600 hover:bg-emerald-700"><CheckCircle2 size={15} /></IconBtn>
              {i.meetingLink && <IconBtn title="Join meeting" href={i.meetingLink} target="_blank" rel="noopener noreferrer" tone="text-violet-700  hover:bg-violet-100"><ExternalLink size={14} /></IconBtn>}
              {i.phone && <IconBtn title={'Call ' + i.phone} href={'tel:' + i.phone}><Phone size={15} /></IconBtn>}
              <IconBtn title="Reschedule" onClick={() => setMoving(i)}><CalendarClock size={15} /></IconBtn>
              <IconBtn title="Cancel" onClick={() => cancel(i)} tone="text-gray-400 hover:text-red-600 hover:bg-red-50"><XCircle size={15} /></IconBtn>
            </div>
          )}
        </td>
      </tr>
    );
  };

  // Child table: indented under its parent with a rail from the parent's arrow, so the hierarchy reads at a glance.
  const nested = (g) => (
    <tr key={g.key + '-fu'}>
      <td className="relative p-0 bg-slate-50 border-l-4 border-l-transparent"><span className="absolute left-1/2 -translate-x-1/2 top-0 bottom-6 w-px bg-gray-300" /></td>
      <td colSpan={6} className="p-0 bg-slate-50">
        <div className="relative pr-4 pb-4 pt-1">
          <div className="flex items-center gap-2 mb-2 text-[11.5px] text-gray-500">
            <span className="w-4 border-t border-gray-300 -ml-3" />
            <span className="font-semibold text-gray-700">Follow-up chain</span> · {g.items.length} step{g.items.length === 1 ? '' : 's'}
          </div>
          <div className="border border-gray-200 rounded-lg overflow-hidden bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <table className="w-full table-fixed text-left border-collapse">
              <colgroup><col style={{ width: '40px' }} /><col style={{ width: '13%' }} /><col style={{ width: '14%' }} /><col style={{ width: '16%' }} /><col style={{ width: '24%' }} /><col style={{ width: '20%' }} /><col style={{ width: '12%' }} /></colgroup>
              <thead><tr className="bg-gray-50 border-b border-gray-200">
                <th className={th} /><th className={th}>Follow-up</th><th className={th}>Type</th><th className={th}>When</th><th className={th}>Discussion / outcome</th><th className={th}>Next action</th><th className={th + ' text-right'}>Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-100">{g.items.map((i, n) => fuRow(g, i, n))}</tbody>
            </table>
          </div>
        </div>
      </td>
    </tr>
  );

  const mainTable = () => (
    <div className="bg-white border border-gray-200 rounded-xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
      <table className="w-full table-fixed text-left border-collapse">
        <colgroup><col style={{ width: '44px' }} /><col style={{ width: '26%' }} /><col style={{ width: '11%' }} /><col style={{ width: '14%' }} /><col style={{ width: '12%' }} /><col style={{ width: '19%' }} /><col style={{ width: '10%' }} /><col style={{ width: '8%' }} /></colgroup>
        <thead><tr className="border-b border-gray-200 bg-gray-50">
          <th className={th} />
          <SortTh k="enquiry">Enquiry &amp; project</SortTh><SortTh k="stage">Stage</SortTh><SortTh k="value">Value / deadline</SortTh><SortTh k="owner">Owner</SortTh>
          <SortTh k="status">Follow-ups</SortTh><SortTh k="next">Next due</SortTh><th className={th + ' text-right'}>Open</th>
        </tr></thead>
        {shown.map(g => {
          const i = g.first; const op = isOpen(g);
          const dl = i.deadline ? dayDiff(i.deadline) : null;
          const Chev = op ? ChevronDown : ChevronRight;
          return (
            <tbody key={g.key} className="border-t border-gray-200 first:border-t-0">
              <tr onClick={() => toggle(g)} className={'align-top cursor-pointer transition-colors ' + (op ? 'bg-slate-50' : 'hover:bg-gray-50/80')}>
                <td className={'px-3 py-3 border-l-4 ' + ACCENT[g.worst]}>
                  <span className="w-6 h-6 inline-flex items-center justify-center rounded border border-gray-200 bg-white text-gray-500"><Chev size={14} /></span>
                </td>
                <td className="px-3 py-3">
                  <div className="text-[13.5px] font-semibold text-gray-900 break-words">{i.name || '—'}</div>
                  <div className="text-[12px] text-gray-600 break-words">{i.company || i.project || <span className="text-gray-400">No project name</span>}</div>
                </td>
                <td className="px-3 py-3"><Badge text={stageOf(i)} tone={STAGE_TONE(stageOf(i))} /></td>
                <td className="px-3 py-3 text-[12.5px]">
                  <div className="font-medium text-gray-900 tabular-nums">{i.value > 0 ? money(i.value) : '—'}</div>
                  <div className={dl != null && dl < 0 ? 'text-red-600' : 'text-gray-500'}>{i.deadline ? 'Due ' + short(i.deadline) : 'No deadline'}</div>
                </td>
                <td className="px-3 py-3 text-[12.5px] text-gray-700 break-words">{i.assignedName || '—'}</td>
                <td className="px-3 py-3">
                  <div className="flex flex-wrap gap-1">
                    {['overdue', 'today', 'upcoming', 'done'].filter(k => g.counts[k]).map(k => <span key={k}>{pill(k, g.counts[k] + ' ' + k)}</span>)}
                  </div>
                </td>
                <td className="px-3 py-3 text-[12.5px]">
                  {g.nextDue ? <><div className={'font-semibold tabular-nums whitespace-nowrap ' + (g.nextDue.bucket === 'overdue' ? 'text-red-700' : g.nextDue.bucket === 'today' ? 'text-blue-700' : 'text-gray-900')}>{short(g.nextDue.date)}</div><span className={'inline-block mt-0.5 text-[11px] px-1.5 rounded ring-1 ring-inset ' + TYPE_TONE(g.nextDue.type)}>{g.nextDue.type}</span></> : <span className="text-gray-400">Nothing pending</span>}
                </td>
                <td className="px-3 py-3 text-right" onClick={e => e.stopPropagation()}>
                  <button onClick={() => open(i)} className="inline-flex items-center gap-1 text-[12px] text-red-700 hover:underline cursor-pointer"><ExternalLink size={12} /> Open</button>
                </td>
              </tr>
              {op && nested(g)}
            </tbody>
          );
        })}
      </table>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-gray-200 bg-gray-50 text-[12px] text-gray-600">
        <div className="flex items-center gap-2">
          <span>Rows per page</span>
          <select value={pageSize} onChange={e => setPageSize(Number(e.target.value))} className="h-7 px-1.5 border border-gray-300 rounded bg-white text-[12px]">{[10, 25, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}</select>
          <span className="ml-2">{(cur - 1) * pageSize + 1}–{Math.min(cur * pageSize, groups.length)} of {groups.length}</span>
        </div>
        <div className="flex items-center gap-1">
          <button onClick={() => setPage(1)} disabled={cur === 1} className="h-7 px-2 border border-gray-300 rounded bg-white disabled:opacity-40 cursor-pointer disabled:cursor-default">First</button>
          <button onClick={() => setPage(cur - 1)} disabled={cur === 1} aria-label="Previous page" className="h-7 w-7 inline-flex items-center justify-center border border-gray-300 rounded bg-white disabled:opacity-40 cursor-pointer disabled:cursor-default"><ChevronLeft size={14} /></button>
          <span className="px-2">Page {cur} of {pages}</span>
          <button onClick={() => setPage(cur + 1)} disabled={cur === pages} aria-label="Next page" className="h-7 w-7 inline-flex items-center justify-center border border-gray-300 rounded bg-white disabled:opacity-40 cursor-pointer disabled:cursor-default"><ChevronRight size={14} /></button>
          <button onClick={() => setPage(pages)} disabled={cur === pages} className="h-7 px-2 border border-gray-300 rounded bg-white disabled:opacity-40 cursor-pointer disabled:cursor-default">Last</button>
        </div>
      </div>
    </div>
  );

  const seg = (items, val, set) => (
    <div className="flex items-center gap-0.5 bg-white border border-gray-200 rounded p-0.5">
      {items.map(([k, l]) => <button key={k} onClick={() => set(k)} className={`px-2.5 h-7 text-xs font-medium rounded cursor-pointer ${val === k ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{l}</button>)}
    </div>
  );

  return (
    <div className="p-5 bg-[#F8FAFC] min-h-screen font-sans text-gray-900">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div>
          <h1 className="text-[20px] font-semibold flex items-center gap-2"><ListChecks size={20} className="text-gray-400" /> Follow-ups & meetings</h1>
          <p className="text-[12px] text-gray-500 mt-0.5">Mark each one done with how it went and plan the next step, so no enquiry goes cold.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, company, subject"
              className="h-8 w-56 pl-8 pr-7 text-xs border border-gray-200 rounded bg-white outline-none focus:border-gray-400" />
            {search && <button onClick={() => setSearch('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-gray-400 hover:text-gray-700 cursor-pointer" aria-label="Clear search"><X size={12} /></button>}
          </div>
          {seg([['', 'All'], ['calls', 'Calls & messages'], ['meetings', 'Meetings']], type, setType)}
          {seg([['mine', 'Mine'], ['all', 'Team']], scope, setScope)}
        </div>
      </div>

      {!data || !meta ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{GROUPS.map(g => <div key={g.key} className="h-[74px] rounded border border-gray-200 bg-white animate-pulse" />)}</div>
          {[0, 1, 2].map(n => <div key={n} className="h-14 rounded border border-gray-200 bg-white animate-pulse" />)}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
            {GROUPS.map(g => <Tile key={g.key} g={g} count={counts[g.key]} active={bucket === g.key} onClick={() => setBucket(bucket === g.key ? '' : g.key)} />)}
          </div>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-gray-500 mr-1">Filters</span>
            {scope === 'all' && (
              <div className="w-48"><Select value={owner} onChange={e => setParam('owner', e.target.value)} className="w-full h-8 px-3 text-[12.5px] bg-white border border-gray-200 rounded-md">
                <option value="">Everyone</option>
                {[...new Set((data?.items || []).map(i => i.assignedName).filter(Boolean))].sort().map(n => <option key={n} value={n}>{n}</option>)}
              </Select></div>
            )}
            <div className="w-40"><Select value={stage} onChange={e => setParam('stage', e.target.value)} className="w-full h-8 px-3 text-[12.5px] bg-white border border-gray-200 rounded-md"><option value="">All stages</option>{stages.map(n => <option key={n} value={n}>{n}</option>)}</Select></div>
            <button onClick={() => setParam('gap', gap ? '' : '1')} className={'h-8 px-3 text-[12.5px] rounded-full border cursor-pointer transition ' + (gap ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50')}>No next action</button>
            {bucket && <span className="h-8 px-3 inline-flex items-center gap-1.5 text-[12.5px] rounded-full bg-gray-900 text-white">{GROUPS.find(g => g.key === bucket).label}<button onClick={() => setBucket('')} aria-label="Remove" className="cursor-pointer"><X size={12} /></button></span>}
            {anyFilter && <button onClick={clearFilters} className="text-[12.5px] text-red-700 hover:underline cursor-pointer ml-1">Clear all filters</button>}
            <span className="ml-auto text-[12px] text-gray-500">{groups.length} enquir{groups.length === 1 ? 'y' : 'ies'} · {all.length} follow-up{all.length === 1 ? '' : 's'}</span>
          </div>
          {groups.length > 0 && (
            <>
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-[13px] font-semibold text-gray-800">Enquiries <span className="text-gray-400 font-normal">{groups.length}</span></h2>
                <div className="flex items-center gap-3 text-[12px]">
                  <button onClick={() => setOpenIds(shown.map(g => g.key))} className="text-gray-600 hover:text-gray-900 cursor-pointer">Expand all</button>
                  <button onClick={() => setOpenIds([])} className="text-gray-600 hover:text-gray-900 cursor-pointer">Collapse all</button>
                  <button onClick={exportCsv} className="inline-flex items-center gap-1 text-gray-600 hover:text-gray-900 cursor-pointer"><Download size={12} /> Export CSV</button>
                </div>
              </div>
              {mainTable()}
            </>
          )}
          {groups.length === 0 && !anyFilter && <div className="text-center text-sm text-gray-500 py-10 flex items-center justify-center gap-2"><Inbox size={14} className="text-gray-300" /> No follow-ups yet.</div>}
          {all.length === 0 && anyFilter && <div className="text-center text-sm text-gray-500 py-10">Nothing matches your filters. <button onClick={clearFilters} className="underline cursor-pointer">Clear filters</button></div>}
        </>
      )}
      {completing && <CompleteFollowupModal meta={meta} followup={completing} onClose={() => setCompleting(null)} onSaved={() => { setCompleting(null); load(); }} />}
      {planning && meta && <ScheduleModal meta={meta} leadId={planning.leadId} dealId={planning.dealId} initial={{ type: 'Call', date: addDays(1), time: '11:00', previousId: planning.id }} onClose={() => setPlanning(null)} onSaved={() => { setPlanning(null); load(); }} />}
      {moving && <RescheduleModal followup={moving} onClose={() => setMoving(null)} onSaved={() => { setMoving(null); load(); }} />}
    </div>
  );
}
