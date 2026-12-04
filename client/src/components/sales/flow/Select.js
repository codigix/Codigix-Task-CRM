import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, Check } from 'lucide-react';

/**
 * Drop-in replacement for <select> with a search box. Same props and <option>/<optgroup> children,
 * and onChange receives { target: { value, name } } like the native event, so a page only changes the tag name.
 */
const text = (n) => React.Children.toArray(n).map(c => (typeof c === 'object' ? text(c.props?.children) : String(c))).join('');

const collect = (children, group, out) => {
  React.Children.forEach(children, (c) => {
    if (!React.isValidElement(c)) return;
    if (c.type === React.Fragment) return collect(c.props.children, group, out);
    if (c.type === 'optgroup') return collect(c.props.children, c.props.label, out);
    if (c.type === 'option') {
      const label = text(c.props.children);
      out.push({ value: c.props.value !== undefined ? String(c.props.value) : label, label, disabled: !!c.props.disabled, group });
    }
  });
  return out;
};

export default function Select({ value, onChange, children, className = '', disabled, name, id, placeholder, 'aria-label': ariaLabel }) {
  const options = useMemo(() => collect(children, null, []), [children]);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState(null);
  const [active, setActive] = useState(0);
  const btn = useRef(null);
  const menu = useRef(null);
  const cur = options.find(o => o.value === String(value ?? ''));

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? options.filter(o => o.label.toLowerCase().includes(t)) : options;
  }, [options, q]);

  const openMenu = () => {
    if (disabled) return;
    const r = btn.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const h = 280;
    setPos({ left: r.left, width: r.width, ...(below < h && r.top > below ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }), maxH: Math.max(160, Math.min(h, (below < h && r.top > below ? r.top : below) - 12)) });
    setQ(''); setActive(Math.max(0, options.findIndex(o => o.value === String(value ?? ''))));
    setOpen(true);
  };
  const pick = (o) => {
    if (!o || o.disabled) return;
    setOpen(false);
    onChange && onChange({ target: { value: o.value, name } });
    btn.current && btn.current.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!menu.current?.contains(e.target) && !btn.current?.contains(e.target)) setOpen(false); };
    const scroll = (e) => { if (!menu.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', away);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', () => setOpen(false));
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('scroll', scroll, true); };
  }, [open]);

  const key = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(shown.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(shown[active]); }
    else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
  };

  let lastGroup = null;
  return (
    <>
      <button type="button" id={id} ref={btn} disabled={disabled} aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(e) => { if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openMenu(); } }}
        className={`${className} flex items-center justify-between gap-2 text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-60`}>
        <span className={`truncate ${cur ? '' : 'text-gray-400'}`}>{cur ? cur.label : (placeholder || 'Select…')}</span>
        <ChevronDown size={14} className="shrink-0 text-gray-400" />
      </button>
      {open && pos && createPortal(
        <div ref={menu} style={{ position: 'fixed', left: pos.left, width: Math.max(pos.width, 180), top: pos.top, bottom: pos.bottom, zIndex: 1500 }}
          className="bg-white border border-gray-200 rounded-lg shadow-xl overflow-hidden">
          <div className="flex items-center gap-2 px-2.5 py-2 border-b border-gray-100">
            <Search size={13} className="text-gray-400" />
            <input autoFocus value={q} onChange={e => { setQ(e.target.value); setActive(0); }} onKeyDown={key} placeholder="Search…" className="w-full text-[13px] outline-none bg-transparent" />
          </div>
          <div role="listbox" style={{ maxHeight: pos.maxH - 40 }} className="overflow-y-auto py-1">
            {shown.length === 0 && <div className="px-3 py-2 text-[12.5px] text-gray-500">No match</div>}
            {shown.map((o, i) => {
              const head = o.group && o.group !== lastGroup ? <div key={`g${o.group}`} className="px-3 pt-2 pb-1 text-[11px] font-semibold text-gray-400">{o.group}</div> : null;
              lastGroup = o.group;
              return (
                <React.Fragment key={`${o.value}-${i}`}>
                  {head}
                  <div role="option" aria-selected={o.value === String(value ?? '')} onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(o); }}
                    className={`px-3 py-1.5 text-[13px] flex items-center justify-between gap-2 ${o.disabled ? 'text-gray-300 cursor-not-allowed' : 'cursor-pointer'} ${i === active ? 'bg-gray-100' : ''}`}>
                    <span className="truncate">{o.label || '—'}</span>
                    {o.value === String(value ?? '') && <Check size={13} className="shrink-0 text-gray-700" />}
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        </div>, document.body)}
    </>
  );
}
