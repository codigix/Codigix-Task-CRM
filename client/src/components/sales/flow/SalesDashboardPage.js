import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  TrendingUp, Zap, Trophy, Filter, CircleDollarSign, Users, Activity, RefreshCw, CalendarDays, Tag, TagsIcon, ListChecks
} from 'lucide-react';
import { AreaChart, Area, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { api, useSalesBase, useSalesMeta, money } from './salesShared';
import { desk, Loading, shortMoney, monthLabel } from './deskShared';
import Select from './Select';

/**
 * Sales dashboard: forecast, velocity, win rate and pipeline at the top, then revenue, conversion,
 * won vs lost, pipeline by stage, newest deals, average deal size and growth. All figures are live:
 * /sales-desk/home (KPIs, funnel, 6-month trend, targets) and /sales-flow/board (deals).
 */

const Card = ({ title, sub, right, children, className = '' }) => (
  <div className={`bg-white border border-gray-200 rounded-xl p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] ${className}`}>
    {(title || right) && (
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="min-w-0"><h3 className="text-[15px] font-semibold text-gray-900">{title}</h3>{sub && <p className="text-[12.5px] text-gray-500 mt-0.5">{sub}</p>}</div>
        {right}
      </div>
    )}
    {children}
  </div>
);

const Stat = ({ icon: Icon, tone, label, value, hint, action, onAction }) => (
  <div className="bg-white border border-gray-200 rounded-lg p-4 min-w-0">
    <div className="flex items-start justify-between gap-2">
      <span className={`w-8 h-8 rounded flex items-center justify-center ${tone}`}><Icon size={16} /></span>
      {action && <button onClick={onAction} className="h-8 px-3 text-xs leading-none border border-gray-200 rounded-md bg-white hover:bg-gray-50 cursor-pointer shrink-0 whitespace-nowrap">{action}</button>}
    </div>
    <div className="text-[12.5px] text-gray-500 mt-3">{label}</div>
    <div className="text-[24px] font-semibold text-gray-900 tabular-nums leading-tight truncate" title={String(value)}>{value}</div>
    {hint && <div className="text-[12px] text-gray-500 mt-0.5 truncate" title={hint}>{hint}</div>}
  </div>
);

const Mini = ({ icon: Icon, tone, label, value, onReport }) => (
  <div className="bg-white border border-gray-200 rounded-lg p-4 flex items-center justify-between gap-3 min-w-0">
    <div className="flex items-center gap-3 min-w-0">
      <span className={`w-8 h-8 rounded flex items-center justify-center shrink-0 ${tone}`}><Icon size={16} /></span>
      <div className="min-w-0"><div className="text-[12.5px] text-gray-500 truncate">{label}</div><div className="text-[20px] font-semibold text-gray-900 tabular-nums truncate">{value}</div></div>
    </div>
    <button onClick={onReport} className="h-8 px-3 text-xs leading-none border border-gray-200 rounded-md bg-white hover:bg-gray-50 cursor-pointer shrink-0 whitespace-nowrap">Report</button>
  </div>
);

const Delta = ({ v, suffix = '' }) => (v == null ? null : (
  <span className={`text-[11px] px-1.5 py-0.5 rounded ${v >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{v >= 0 ? '+' : ''}{v}{suffix}</span>
));

/** Half-circle gauge made of 24 ticks; the filled ones show the percentage. */
function Gauge({ pct }) {
  const n = 26; const R = 118; const cx = 150; const cy = 140;
  const p = Math.max(0, Math.min(100, pct || 0));
  const ticks = Array.from({ length: n }, (_, i) => {
    const a = Math.PI - (i / (n - 1)) * Math.PI;
    const on = (i / (n - 1)) * 100 <= p;
    return { x1: cx + Math.cos(a) * (R - 26), y1: cy - Math.sin(a) * (R - 26), x2: cx + Math.cos(a) * R, y2: cy - Math.sin(a) * R, on };
  });
  const na = Math.PI - (p / 100) * Math.PI;
  return (
    <svg viewBox="0 0 300 160" className="w-full max-w-[320px] mx-auto" role="img" aria-label={`Win rate ${p}%`}>
      {ticks.map((t, i) => <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} stroke={t.on ? '#dc2626' : '#eef0f3'} strokeWidth="7" strokeLinecap="round" />)}
      <line x1={cx} y1={cy} x2={cx + Math.cos(na) * (R - 40)} y2={cy - Math.sin(na) * (R - 40)} stroke="#1f2937" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="5" fill="#1f2937" />
      {[0, 20, 40, 60, 80, 100].map(v => { const a = Math.PI - (v / 100) * Math.PI; return <text key={v} x={cx + Math.cos(a) * (R - 44)} y={cy - Math.sin(a) * (R - 44) + 4} fontSize="10" fill="#6b7280" textAnchor="middle">{v}</text>; })}
    </svg>
  );
}

const TOP_BTN = 'h-9 px-3 inline-flex items-center justify-center gap-2 text-[13px] leading-none bg-white border border-gray-200 rounded-md text-gray-700 hover:bg-gray-50 cursor-pointer whitespace-nowrap shrink-0';
const Toggle = ({ value, onChange, options }) => (
  <div className="h-9 inline-flex items-center bg-white border border-gray-200 rounded-md p-0.5 shrink-0">
    {options.map(([v, l]) => <button key={v} onClick={() => onChange(v)} className={`h-8 px-3 text-[13px] leading-none rounded cursor-pointer whitespace-nowrap ${value === v ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{l}</button>)}
  </div>
);

const STATUS_STYLE = { Won: 'bg-emerald-50 text-emerald-700', Lost: 'bg-red-50 text-red-700', 'On Hold': 'bg-amber-50 text-amber-700', Open: 'bg-blue-50 text-blue-700' };
const BAR_TONES = ['bg-violet-100', 'bg-emerald-100', 'bg-amber-100', 'bg-rose-100', 'bg-sky-100', 'bg-orange-100'];
const tipStyle = { fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb' };

export default function SalesDashboardPage() {
  const navigate = useNavigate();
  const base = useSalesBase();
  const meta = useSalesMeta();
  const [scope, setScope] = useState(null);
  const [home, setHome] = useState(null);
  const [board, setBoard] = useState(null);
  const [error, setError] = useState('');
  const [dealWindow, setDealWindow] = useState('weekly');
  const [revView, setRevView] = useState('weekly');

  const load = useCallback(() => {
    if (!scope) return;
    desk(`/home?scope=${scope}`).then(d => { setHome(d); setError(''); }).catch(e => setError(e.message));
    api(`/board?scope=${scope === 'team' ? 'all' : 'mine'}`).then(setBoard).catch(() => setBoard({ deals: [], kpis: {} }));
  }, [scope]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (meta && scope === null) setScope(meta.me?.isManager ? 'team' : 'mine'); }, [meta, scope]);

  const now = new Date();
  const k = home?.kpis;
  const trend = useMemo(() => (home?.trend || []).map(t => ({ ...t, label: monthLabel(t.month) })), [home]);

  const recentDeals = useMemo(() => {
    const days = dealWindow === 'weekly' ? 7 : dealWindow === 'monthly' ? 31 : 3650;
    const since = Date.now() - days * 86400000;
    return (board?.deals || []).filter(d => new Date(d.createdAt).getTime() >= since).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 6);
  }, [board, dealWindow]);

  if (error && !home) return <Loading error={error} />;
  if (!home || !k) {
    return (
      <div className="p-5 bg-[#F8FAFC] min-h-screen" aria-busy="true">
        <div className="h-8 w-56 rounded bg-gray-200 animate-pulse mb-5" />
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mb-4">{[0, 1, 2, 3].map(n => <div key={n} className="h-36 rounded-lg border border-gray-200 bg-white animate-pulse" />)}</div>
        <div className="grid xl:grid-cols-[2fr_1fr] gap-4">{[0, 1].map(n => <div key={n} className="h-72 rounded-lg border border-gray-200 bg-white animate-pulse" />)}</div>
      </div>
    );
  }

  // Figures
  const target = home.target?.wonValue || 0;
  const dayOfMonth = now.getDate();
  const velocity = Math.round((k.wonMonthValue || 0) / Math.max(1, dayOfMonth));
  const closed = k.wonMonth + k.lostMonth;
  const winRate = board?.kpis?.winRate ?? (closed ? Math.round((k.wonMonth / closed) * 100) : 0);
  const coverage = target ? (k.pipelineValue / target) : null;
  const q0 = Math.floor(now.getMonth() / 3) * 3;
  const quarter = trend.filter(t => { const m = Number(String(t.month).slice(5, 7)) - 1; const y = Number(String(t.month).slice(0, 4)); return y === now.getFullYear() && m >= q0 && m <= q0 + 2; });
  const quarterRevenue = home.periods?.quarter?.collected ?? quarter.reduce((s, t) => s + (Number(t.collected) || 0), 0);
  const sixMonthCollected = trend.reduce((s, t) => s + (Number(t.collected) || 0), 0);
  const sixMonthWon = trend.reduce((s, t) => s + (Number(t.won) || 0), 0);
  const last = trend[trend.length - 1]; const prev = trend[trend.length - 2];
  const pctChange = (a, b) => (b ? Math.round(((a - b) / b) * 1000) / 10 : null);
  const collectedDelta = last && prev ? pctChange(last.collected, prev.collected) : null;
  const avgDeal = k.wonMonth ? Math.round(k.wonMonthValue / k.wonMonth) : (k.openDeals ? Math.round(k.pipelineValue / k.openDeals) : 0);
  const funnelMax = Math.max(1, ...home.funnel.map(r => Number(r.value) || 0));
  const donut = [{ name: 'Won', value: k.wonMonth, c: '#f5a623' }, { name: 'Lost', value: k.lostMonth, c: '#dc2626' }];
  const rangeLabel = `${new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} - ${now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })}`;
  const spark = revView === 'weekly' ? (home.weeks || []).map(w => w.collected) : revView === 'monthly' ? trend.map(t => t.collected) : trend.filter(t => String(t.month).startsWith(String(now.getFullYear()))).map(t => t.collected);
  const mtd = home.periods?.month?.collected ?? k.collectedMonth; const ytd = home.periods?.year?.collected ?? sixMonthCollected;
  const goReports = () => navigate(`${base}/reports`);

  return (
    <div className="p-5 bg-[#F8FAFC] min-h-screen font-sans text-gray-900">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 mb-5">
        <h1 className="text-[22px] font-semibold leading-tight">Sales Dashboard</h1>
        <div className="flex flex-wrap items-center gap-2 sm:pr-14">
          {home.isManager && <Toggle value={home.scope} onChange={setScope} options={[['mine', 'Mine'], ['team', 'Team']]} />}
          <span className={`${TOP_BTN} cursor-default hover:bg-white`}><CalendarDays size={14} className="text-gray-400" /> {rangeLabel}</span>
          <button onClick={() => navigate(`${base}/agenda`)} className={TOP_BTN}><ListChecks size={14} /> My day{(k.followupsToday + k.followupsOverdue) ? <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[11px] leading-none">{k.followupsToday + k.followupsOverdue}</span> : null}</button>
          <button onClick={load} className={`${TOP_BTN} w-9 px-0`} title="Refresh" aria-label="Refresh"><RefreshCw size={14} /></button>
        </div>
      </div>

      <div className="mb-3"><h2 className="text-[16px] font-semibold">Reports &amp; Analytics</h2><p className="text-[12.5px] text-gray-500">Live figures from your pipeline, quotations and billing</p></div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mb-4">
        <Stat icon={TrendingUp} tone="bg-red-50 text-red-600" label="Sales forecast" value={money(Math.round(k.weightedValue))} hint={target ? `${Math.round((k.weightedValue / target) * 100)}% of ${shortMoney(target)} target` : 'Weighted open pipeline'} action="Forecast" onAction={goReports} />
        <Stat icon={Zap} tone="bg-blue-50 text-blue-600" label="Sales velocity" value={money(velocity)} hint="Won value per day this month" action="Velocity" onAction={goReports} />
        <Stat icon={Trophy} tone="bg-emerald-50 text-emerald-600" label="Win rate" value={`${winRate}%`} hint={`${k.wonMonth} won · ${k.lostMonth} lost this month`} action="Win/Loss" onAction={goReports} />
        <Stat icon={Filter} tone="bg-amber-50 text-amber-600" label="Open pipeline" value={money(Math.round(k.pipelineValue))} hint={`${k.openDeals} deals${coverage ? ` · ${coverage.toFixed(1)}x coverage` : ''}`} action="Pipeline" onAction={() => navigate(`${base}/pipeline?tab=deals`)} />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
        <Mini icon={CircleDollarSign} tone="bg-red-50 text-red-600" label="Revenue this quarter" value={money(Math.round(quarterRevenue))} onReport={() => navigate(`${base}/payments`)} />
        <Mini icon={Users} tone="bg-amber-50 text-amber-600" label="Leads this quarter" value={home.periods?.leadsQuarter ?? k.newLeadsMonth} onReport={() => navigate(`${base}/pipeline?tab=leads`)} />
        <Mini icon={Activity} tone="bg-blue-50 text-blue-600" label="Activities logged this month" value={k.activitiesMonth} onReport={() => navigate(`${base}/activities`)} />
      </div>

      <div className="grid xl:grid-cols-[2fr_1fr] gap-4 mb-4">
        <Card title="Total Revenue" sub={rangeLabel} right={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {[['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']].map(([v, l]) => (
              <button key={v} onClick={() => setRevView(v)} className={`h-9 px-4 text-[13px] leading-none whitespace-nowrap rounded-md border cursor-pointer ${revView === v ? 'bg-red-600 border-red-600 text-white' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}>{l}</button>
            ))}
          </div>}>
          <div className="grid md:grid-cols-2 gap-4 mt-2">
            {[
              { tag: 'MTD', color: 'bg-amber-500', arrow: 'border-l-amber-500', title: 'Total MTD Revenue', value: mtd, note: 'Month till date', delta: collectedDelta },
              { tag: 'YTD', color: 'bg-red-600', arrow: 'border-l-red-600', title: 'Total YTD Revenue', value: ytd, note: 'Year till date', delta: null }
            ].map(t => (
              <div key={t.tag} className="relative rounded-xl bg-gray-50 border border-gray-100 overflow-hidden flex min-h-[132px]">
                <div className={`w-[84px] shrink-0 ${t.color} text-white text-[15px] font-semibold flex items-center justify-center relative`}>{t.tag}
                  <span className={`absolute -right-3 top-1/2 -translate-y-1/2 w-0 h-0 border-y-[14px] border-y-transparent border-l-[14px] ${t.arrow}`} />
                </div>
                <div className="p-4 pl-6 min-w-0 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-[14px] text-gray-700">{t.title}</div>
                    <div className="text-[26px] font-semibold tabular-nums truncate" title={money(t.value)}>{money(Math.round(t.value))}</div>
                  </div>
                  <div className="flex items-end justify-between gap-2">
                    <div className="flex items-center gap-2 text-[12.5px] text-gray-500">{t.delta != null && <Delta v={t.delta} suffix="%" />} {t.note}</div>
                    <div className="flex items-end gap-1 h-9">{(spark.length ? spark : [0]).slice(-6).map((v, i, arr) => { const mx = Math.max(1, ...arr); return <span key={i} className="w-1.5 rounded-sm bg-violet-300" style={{ height: `${Math.max(12, Math.round((v / mx) * 100))}%` }} />; })}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 text-[12.5px] text-gray-500 flex flex-wrap gap-x-5 gap-y-1">
            <span>Outstanding to collect: <b className="text-gray-800">{money(Math.round(k.outstanding))}</b></span>
            <span>Overdue: <b className={k.overdue > 0 ? 'text-red-700' : 'text-gray-800'}>{money(Math.round(k.overdue))}</b> ({k.overdueCount})</span>
            <span>Won this year: <b className="text-gray-800">{money(Math.round(home.periods?.year?.won || sixMonthWon))}</b></span>
          </div>
        </Card>

        <Card title="Conversion Rate" sub="Won out of deals closed, last 90 days">
          <Gauge pct={winRate} />
          <div className="flex items-center gap-2 mt-1"><span className="text-[22px] font-semibold">{winRate}%</span><span className="text-[12.5px] text-gray-500">win rate</span></div>
        </Card>
      </div>

      <div className="grid xl:grid-cols-2 gap-4 mb-4">
        <Card title="Deals Won Vs Lost" sub="This month">
          <div className="flex flex-wrap items-center gap-6">
            <div className="flex-1 min-w-[220px] space-y-3">
              <div className="border border-gray-200 rounded-lg p-3 flex items-center gap-3">
                <span className="w-10 h-10 rounded border border-amber-300 bg-amber-50 text-amber-600 flex items-center justify-center"><Tag size={17} /></span>
                <div><div className="text-[13px] text-gray-600">Deals won</div><div className="text-[24px] font-semibold tabular-nums">{k.wonMonth} <span className="text-[12px] font-normal text-gray-500">{shortMoney(k.wonMonthValue)}</span></div></div>
              </div>
              <div className="border border-gray-200 rounded-lg p-3 flex items-center gap-3">
                <span className="w-10 h-10 rounded border border-red-300 bg-red-50 text-red-600 flex items-center justify-center"><TagsIcon size={17} /></span>
                <div><div className="text-[13px] text-gray-600">Deals lost</div><div className="text-[24px] font-semibold tabular-nums text-red-600">{k.lostMonth}</div></div>
              </div>
            </div>
            <div className="w-[170px] h-[170px] mx-auto relative">
              {k.wonMonth + k.lostMonth === 0 ? <div className="absolute inset-0 flex items-center justify-center text-[12px] text-gray-400 text-center px-4">No closed deals yet this month</div> : (
                <ResponsiveContainer>
                  <PieChart><Pie data={donut} dataKey="value" innerRadius={52} outerRadius={78} paddingAngle={2} stroke="none">{donut.map(d => <Cell key={d.name} fill={d.c} />)}</Pie><Tooltip contentStyle={tipStyle} /></PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </Card>

        <Card title="Sales Pipeline Overview" right={<span className="text-[12px] text-gray-500">{k.onHold ? `${k.onHold} on hold` : ''}</span>}>
          <div className="text-[24px] font-semibold tabular-nums mb-3">{money(Math.round(k.pipelineValue))} <span className="text-[12px] font-normal text-gray-500">open · weighted {shortMoney(k.weightedValue)}</span></div>
          {home.funnel.length === 0 ? <div className="text-[13px] text-gray-500 py-6 text-center">No open deals.</div> : (
            <div className="space-y-2">
              {home.funnel.map((r, i) => (
                <div key={r.stage} className="relative h-11 rounded overflow-hidden" style={{ backgroundImage: 'repeating-linear-gradient(135deg, #f3f4f6 0 3px, #ffffff 3px 7px)' }}>
                  <div className={`absolute inset-y-0 left-0 ${BAR_TONES[i % BAR_TONES.length]}`} style={{ width: `${Math.max(4, Math.round(((Number(r.value) || 0) / funnelMax) * 100))}%` }} />
                  <div className="relative h-full px-3 flex items-center justify-between text-[13px]"><span className="font-medium text-gray-800 truncate">{r.stage} - {money(Math.round(r.value))}</span><span className="text-gray-500 text-[12px] shrink-0">{r.count} deal{r.count === 1 ? '' : 's'}</span></div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="grid xl:grid-cols-2 gap-4 mb-4">
        <Card title="Recently Created Deals" right={
          <div className="w-32"><Select value={dealWindow} onChange={e => setDealWindow(e.target.value)} className="w-full h-9 px-3 text-[13px] bg-white border border-gray-200 rounded-md">
            <option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="all">All time</option>
          </Select></div>}>
          {!board ? <div className="h-40 rounded bg-gray-50 animate-pulse" /> : recentDeals.length === 0 ? <div className="text-[13px] text-gray-500 py-10 text-center">No deals created in this period.</div> : (
            <div className="-mx-5 -mb-5 overflow-x-auto">
              <table className="w-full text-left">
                <thead className="bg-gray-50 border-y border-gray-200"><tr>
                  <th className="px-5 py-2.5 text-[12.5px] font-semibold text-gray-700">Deals</th>
                  <th className="px-3 py-2.5 text-[12.5px] font-semibold text-gray-700 text-right">Value</th>
                  <th className="px-5 py-2.5 text-[12.5px] font-semibold text-gray-700">Status</th>
                </tr></thead>
                <tbody className="divide-y divide-gray-100">
                  {recentDeals.map(d => (
                    <tr key={d.id} onClick={() => navigate(`${base}/opportunity/${d.id}`)} className="hover:bg-gray-50 cursor-pointer">
                      <td className="px-5 py-3 min-w-[180px]"><div className="text-[13.5px] font-medium text-gray-900 truncate max-w-[280px]">{d.name}</div><div className="text-[12px] text-gray-500 truncate max-w-[280px]">{d.company || d.stage}</div></td>
                      <td className="px-3 py-3 text-right text-[13px] tabular-nums whitespace-nowrap">{money(d.value)}</td>
                      <td className="px-5 py-3"><span className={`px-2 py-0.5 rounded text-[11.5px] ${STATUS_STYLE[d.status] || STATUS_STYLE.Open}`}>{d.status === 'Open' ? d.stage : d.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Avg Deal Size">
          <div className="text-[24px] font-semibold tabular-nums mb-2">{money(avgDeal)} <span className="text-[12px] font-normal text-gray-500">{k.wonMonth ? 'average won deal this month' : 'average open deal (no wins yet this month)'}</span></div>
          <div className="h-[230px]">
            <ResponsiveContainer>
              <LineChart data={trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke="#e5e7eb" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} tickFormatter={shortMoney} axisLine={false} tickLine={false} width={52} />
                <Tooltip contentStyle={tipStyle} formatter={(v) => money(v)} />
                <Line type="stepAfter" dataKey="won" name="Won value" stroke="#3730a3" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <Card title="Sales Growth" sub="Won (deal value) and collected (payments), last 6 months">
        <div className="h-[300px]">
          <ResponsiveContainer>
            <AreaChart data={trend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="gWon" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#dc2626" stopOpacity="0.35" /><stop offset="100%" stopColor="#dc2626" stopOpacity="0.03" /></linearGradient>
                <linearGradient id="gCol" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#2563eb" stopOpacity="0.25" /><stop offset="100%" stopColor="#2563eb" stopOpacity="0.02" /></linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="4 4" stroke="#e5e7eb" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} tickFormatter={shortMoney} axisLine={false} tickLine={false} width={52} />
              <Tooltip contentStyle={tipStyle} formatter={(v) => money(v)} />
              <Area type="monotone" dataKey="won" name="Won" stroke="#dc2626" strokeWidth={2} fill="url(#gWon)" />
              <Area type="monotone" dataKey="collected" name="Collected" stroke="#2563eb" strokeWidth={2} fill="url(#gCol)" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <div className="flex items-center gap-4 text-[12px] text-gray-600 mt-2"><span className="flex items-center gap-1.5"><i className="w-3 h-0.5 bg-red-600 inline-block" /> Won</span><span className="flex items-center gap-1.5"><i className="w-3 h-0.5 bg-blue-600 inline-block" /> Collected</span></div>
      </Card>
    </div>
  );
}
