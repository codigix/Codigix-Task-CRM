import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X, ChevronUp, ChevronDown, ChevronsUpDown, ChevronLeft, ChevronRight, Download, Columns3, Filter, Loader2, Inbox } from 'lucide-react';

/**
 * The sales department's table. One component so every list looks and behaves the same:
 *   - click a header to sort (again to reverse)
 *   - a filter row: pick a value for "select" columns, type for "text" columns
 *   - quick search across the whole row
 *   - choose which columns show
 *   - page size and paging, with a "x-y of N" count
 *   - export what you are looking at (filters and sort applied) to CSV
 *
 * columns: [{
 *   key, header, render(row), value(row) (used to sort, filter, search and export; default row[key]),
 *   align: 'left'|'right'|'center', width, filter: 'select' | 'text' | false, sortable (default true),
 *   hidden (start hidden), csv(row) (export value), nowrap
 * }]
 */
const toText = (v) => (v == null ? '' : String(v));
const cmp = (a, b) => {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const na = Number(a); const nb = Number(b);
  if (a !== '' && b !== '' && !Number.isNaN(na) && !Number.isNaN(nb) && toText(a).trim() !== '' && toText(b).trim() !== '') return na - nb;
  return toText(a).localeCompare(toText(b), undefined, { numeric: true, sensitivity: 'base' });
};
const alignCls = { left: 'text-left', right: 'text-right', center: 'text-center' };

export default function DataTable({
  columns, rows, rowKey = 'id', onRowClick, loading = false, error = '', emptyText = 'Nothing to show.', emptyIcon: EmptyIcon = Inbox,
  defaultSort, pageSizes = [10, 25, 50, 100], defaultPageSize = 10, exportName = 'export', searchPlaceholder = 'Search this table', toolbar, rowClass,
  footerNote
}) {
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({});
  const [showFilters, setShowFilters] = useState(false);
  const [sort, setSort] = useState(defaultSort || null); // { key, dir }
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const [hiddenCols, setHiddenCols] = useState(() => new Set(columns.filter(c => c.hidden).map(c => c.key)));
  const [colMenu, setColMenu] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!colMenu) return undefined;
    const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setColMenu(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [colMenu]);

  const valueOf = (c, row) => (c.value ? c.value(row) : row[c.key]);
  const visible = columns.filter(c => !hiddenCols.has(c.key));

  // distinct values for the "select" filters, from all the rows
  const options = useMemo(() => {
    const out = {};
    columns.filter(c => c.filter === 'select').forEach(c => {
      out[c.key] = [...new Set(rows.map(r => toText(valueOf(c, r))).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, columns]);

  const activeFilters = Object.entries(filters).filter(([, v]) => v);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    let list = rows.filter(r => {
      for (const [k, v] of activeFilters) {
        const c = columns.find(x => x.key === k); if (!c) continue;
        const val = toText(valueOf(c, r));
        if (c.filter === 'select' ? val !== v : !val.toLowerCase().includes(String(v).toLowerCase())) return false;
      }
      if (term && !columns.some(c => toText(valueOf(c, r)).toLowerCase().includes(term))) return false;
      return true;
    });
    if (sort) {
      const c = columns.find(x => x.key === sort.key);
      if (c) { const d = sort.dir === 'desc' ? -1 : 1; list = [...list].sort((a, b) => cmp(valueOf(c, a), valueOf(c, b)) * d); }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, search, filters, sort, columns]);

  useEffect(() => { setPage(1); }, [search, filters, sort, pageSize]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const cur = Math.min(page, pages);
  const shown = filtered.slice((cur - 1) * pageSize, cur * pageSize);
  const from = filtered.length ? (cur - 1) * pageSize + 1 : 0;
  const to = Math.min(cur * pageSize, filtered.length);

  const toggleSort = (c) => {
    if (c.sortable === false) return;
    setSort(s => (s && s.key === c.key ? (s.dir === 'asc' ? { key: c.key, dir: 'desc' } : null) : { key: c.key, dir: 'asc' }));
  };
  const clearAll = () => { setFilters({}); setSearch(''); };
  const anyFilter = activeFilters.length > 0 || search.trim();
  const hasFilterCols = columns.some(c => c.filter);

  const exportCsv = () => {
    const esc = (v) => '"' + toText(v).replace(/"/g, '""') + '"';
    const cols = columns.filter(c => !hiddenCols.has(c.key) && c.header);
    const lines = [cols.map(c => esc(c.header)).join(','), ...filtered.map(r => cols.map(c => esc(c.csv ? c.csv(r) : valueOf(c, r))).join(','))];
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = exportName.replace(/\.csv$/i, '') + '.csv'; a.click(); URL.revokeObjectURL(a.href);
  };

  const cellBase = 'px-3 py-2.5';
  return (
    <div className="bg-white border border-gray-200 rounded-xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 border-b border-gray-200">
        <div className="relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder={searchPlaceholder} className="h-8 w-64 pl-8 pr-7 text-xs border border-gray-300 rounded-md outline-none focus:border-blue-500 bg-white" />
          {search && <button onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-gray-400 hover:text-gray-700 cursor-pointer"><X size={12} /></button>}
        </div>
        {hasFilterCols && (
          <button onClick={() => setShowFilters(v => !v)} className={'h-8 px-2.5 text-xs rounded-md border inline-flex items-center gap-1.5 cursor-pointer ' + (showFilters || activeFilters.length ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50')}>
            <Filter size={12} /> Filters{activeFilters.length ? ` (${activeFilters.length})` : ''}
          </button>
        )}
        {anyFilter && <button onClick={clearAll} className="text-xs text-red-700 hover:underline cursor-pointer">Clear</button>}
        <div className="ml-auto flex items-center gap-2">
          {toolbar}
          <div className="relative" ref={menuRef}>
            <button onClick={() => setColMenu(v => !v)} className="h-8 px-2.5 text-xs rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 inline-flex items-center gap-1.5 cursor-pointer"><Columns3 size={13} /> Columns</button>
            {colMenu && (
              <div className="absolute right-0 top-full mt-1 w-48 bg-white border border-gray-200 rounded-lg shadow-xl z-30 py-1.5 text-xs">
                {columns.filter(c => c.header).map(c => (
                  <label key={c.key} className="flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 cursor-pointer">
                    <input type="checkbox" checked={!hiddenCols.has(c.key)} onChange={() => setHiddenCols(s => { const n = new Set(s); if (n.has(c.key)) n.delete(c.key); else n.add(c.key); return n; })} />
                    {c.header}
                  </label>
                ))}
              </div>
            )}
          </div>
          <button onClick={exportCsv} disabled={!filtered.length} className="h-8 px-2.5 text-xs rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"><Download size={13} /> Export</button>
        </div>
      </div>

      {error && <div className="px-4 py-2 text-xs text-red-700 bg-red-50 border-b border-red-100">{error}</div>}

      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
            <tr className="border-b border-gray-200">
              {visible.map(c => {
                const on = sort && sort.key === c.key;
                const I = !on ? ChevronsUpDown : sort.dir === 'asc' ? ChevronUp : ChevronDown;
                return (
                  <th key={c.key} style={c.width ? { width: c.width } : undefined} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={cellBase + ' whitespace-nowrap ' + (alignCls[c.align] || 'text-left')}>
                    {c.header && (c.sortable === false
                      ? <span>{c.header}</span>
                      : <button type="button" onClick={() => toggleSort(c)} className={'inline-flex items-center gap-1 uppercase tracking-wider cursor-pointer hover:text-gray-900 ' + (on ? 'text-gray-900' : '')}>{c.header}<I size={12} className={on ? 'text-gray-700' : 'text-gray-300'} /></button>)}
                  </th>
                );
              })}
            </tr>
            {(showFilters || activeFilters.length > 0) && hasFilterCols && (
              <tr className="border-b border-gray-200 bg-white normal-case tracking-normal font-normal">
                {visible.map(c => (
                  <th key={c.key} className="px-3 py-1.5">
                    {c.filter === 'select' ? (
                      <select value={filters[c.key] || ''} onChange={e => setFilters(f => ({ ...f, [c.key]: e.target.value }))} className="w-full h-7 text-xs border border-gray-200 rounded bg-white px-1 outline-none focus:border-blue-500">
                        <option value="">All</option>
                        {(options[c.key] || []).map(o => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : c.filter === 'text' ? (
                      <input value={filters[c.key] || ''} onChange={e => setFilters(f => ({ ...f, [c.key]: e.target.value }))} placeholder="Filter" className="w-full h-7 text-xs border border-gray-200 rounded px-1.5 outline-none focus:border-blue-500" />
                    ) : null}
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-gray-100">
            {loading && <tr><td colSpan={visible.length} className="py-14 text-center text-gray-400"><Loader2 size={18} className="animate-spin inline" /></td></tr>}
            {!loading && shown.length === 0 && (
              <tr><td colSpan={visible.length} className="py-12 text-center text-sm text-gray-500">
                <EmptyIcon size={26} className="mx-auto mb-2 text-gray-300" />
                {anyFilter ? <>Nothing matches your filters. <button onClick={clearAll} className="underline cursor-pointer">Clear filters</button></> : emptyText}
              </td></tr>
            )}
            {!loading && shown.map(r => (
              <tr key={typeof rowKey === 'function' ? rowKey(r) : r[rowKey]} onClick={onRowClick ? () => onRowClick(r) : undefined} className={'transition-colors ' + (onRowClick ? 'cursor-pointer hover:/40 ' : 'hover:bg-gray-50 ') + (rowClass ? rowClass(r) : '')}>
                {visible.map(c => (
                  <td key={c.key} className={cellBase + ' ' + (alignCls[c.align] || 'text-left') + (c.nowrap ? ' whitespace-nowrap' : '') + (c.align === 'right' ? ' tabular-nums' : '')}>{c.render ? c.render(r) : toText(valueOf(c, r)) || '—'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 border-t border-gray-200 bg-gray-50 text-xs text-gray-600">
        <div className="flex items-center gap-2">
          <span>Rows per page</span>
          <select value={pageSize} onChange={e => setPageSize(Number(e.target.value))} className="h-7 px-1.5 border border-gray-300 rounded bg-white text-xs">{pageSizes.map(n => <option key={n} value={n}>{n}</option>)}</select>
          <span className="ml-2">{from}–{to} of {filtered.length}{filtered.length !== rows.length ? ` (filtered from ${rows.length})` : ''}</span>
          {footerNote}
        </div>
        <div className="flex items-center gap-1">
          <button onClick={() => setPage(1)} disabled={cur <= 1} className="h-7 px-2 border border-gray-300 rounded bg-white disabled:opacity-40 cursor-pointer disabled:cursor-default">First</button>
          <button onClick={() => setPage(cur - 1)} disabled={cur <= 1} aria-label="Previous page" className="h-7 w-7 inline-flex items-center justify-center border border-gray-300 rounded bg-white disabled:opacity-40 cursor-pointer disabled:cursor-default"><ChevronLeft size={14} /></button>
          <span className="px-2">Page {cur} of {pages}</span>
          <button onClick={() => setPage(cur + 1)} disabled={cur >= pages} aria-label="Next page" className="h-7 w-7 inline-flex items-center justify-center border border-gray-300 rounded bg-white disabled:opacity-40 cursor-pointer disabled:cursor-default"><ChevronRight size={14} /></button>
          <button onClick={() => setPage(pages)} disabled={cur >= pages} className="h-7 px-2 border border-gray-300 rounded bg-white disabled:opacity-40 cursor-pointer disabled:cursor-default">Last</button>
        </div>
      </div>
    </div>
  );
}
