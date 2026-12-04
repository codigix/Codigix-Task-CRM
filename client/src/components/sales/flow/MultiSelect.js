import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, Check, X } from 'lucide-react';

/**
 * Searchable multi-select. options: [{ value, label, group? }]; value: array of values.
 * The menu stays open while picking so several items can be ticked in one go.
 */
export default function MultiSelect({ options, value, onChange, placeholder = 'Select…', className = '' }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const menu = useRef(null);
  const chosen = new Set((value || []).map(String));

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? options.filter(o => o.label.toLowerCase().includes(t) || String(o.group || '').toLowerCase().includes(t)) : options;
  }, [options, q]);

  const openMenu = () => {
    const r = btn.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const up = below < 300 && r.top > below;
    setPos({ left: r.left, width: r.width, ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }), maxH: Math.max(180, Math.min(360, (up ? r.top : below) - 12)) });
    setQ(''); setOpen(true);
  };
  const toggle = (v) => { const s = String(v); onChange(chosen.has(s) ? [...chosen].filter(x => x !== s) : [...chosen, s]); };

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!menu.current?.contains(e.target) && !btn.current?.contains(e.target)) setOpen(false); };
    const scroll = (e) => { if (!menu.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', away);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('scroll', scroll, true); window.removeEventListener('keydown', esc, true); };
  }, [open]);

  let lastGroup = null;
  return (
    <>
      <button type="button" ref={btn} onClick={() => (open ? setOpen(false) : openMenu())} aria-haspopup="listbox" aria-expanded={open}
        className={`${className} flex items-center justify-between gap-2 text-left cursor-pointer`}>
        <span className={`truncate ${chosen.size ? '' : 'text-gray-400'}`}>{chosen.size ? `${chosen.size} service${chosen.size === 1 ? '' : 's'} selected` : placeholder}</span>
        <span className="flex items-center gap-1 shrink-0">
          {chosen.size > 0 && <span role="button" aria-label="Clear all" onClick={(e) => { e.stopPropagation(); onChange([]); }} className="p-0.5 rounded hover:bg-gray-100 text-gray-400"><X size={13} /></span>}
          <ChevronDown size={14} className="text-gray-400" />
        </span>
      </button>
      {open && pos && createPortal(
        <div ref={menu} style={{ position: 'fixed', left: pos.left, width: Math.max(pos.width, 260), top: pos.top, bottom: pos.bottom, zIndex: 1500 }}
          className="bg-white border border-gray-200 rounded-lg shadow-xl overflow-hidden">
          <div className="flex items-center gap-2 px-2.5 py-2 border-b border-gray-100">
            <Search size={13} className="text-gray-400" />
            <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search services…" className="w-full text-[13px] outline-none bg-transparent" />
          </div>
          <div role="listbox" aria-multiselectable="true" style={{ maxHeight: pos.maxH - 40 }} className="overflow-y-auto py-1">
            {shown.length === 0 && <div className="px-3 py-2 text-[12.5px] text-gray-500">No match</div>}
            {shown.map((o) => {
              const head = o.group && o.group !== lastGroup ? <div key={`g-${o.group}`} className="px-3 pt-2 pb-1 text-[11px] font-semibold text-gray-400">{o.group}</div> : null;
              lastGroup = o.group;
              const on = chosen.has(String(o.value));
              return (
                <React.Fragment key={o.value}>
                  {head}
                  <div role="option" aria-selected={on} onMouseDown={(e) => { e.preventDefault(); toggle(o.value); }}
                    className="px-3 py-1.5 text-[13px] flex items-center gap-2 cursor-pointer hover:bg-gray-100">
                    <span className={`w-4 h-4 shrink-0 rounded border flex items-center justify-center ${on ? 'bg-gray-900 border-gray-900 text-white' : 'border-gray-300'}`}>{on && <Check size={11} />}</span>
                    <span className="truncate">{o.label}</span>
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        </div>, document.body)}
    </>
  );
}
