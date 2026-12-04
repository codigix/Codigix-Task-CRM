import React, { useState, useEffect, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import {
  ChevronDown, ChevronRight, Plus, MoreHorizontal, Calendar,
  CheckSquare, ArrowUp, ArrowDown, Inbox, Search, Check, Trash2, RefreshCw, X, ChevronLeft, History
} from 'lucide-react';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { DEPARTMENT_KANBAN_CONFIG } from '../../config/departmentKanbanConfig';
import { useAuth } from '../../hooks/useAuth';
import { canDeleteTickets, ticketDeleteHeaders, TICKET_DELETE_DENIED_MESSAGE, isManagerUser } from '../../utils/access';
import { API_BASE_URL } from '../../config/environment';
import BoardTabs from './BoardTabs';
import StartSprintModal from './StartSprintModal';
import CreateSprintModal from './CreateSprintModal';
import CompleteSprintModal, { ALL_SPRINTS, completeAllSummary, isSprintEnded } from './CompleteSprintModal';
import RenewSprintModal from './RenewSprintModal';
import ImportCalendarModal from './ImportCalendarModal';
import SheetSyncBar from './SheetSyncBar';
import ITIssueDetailsPanel from '../it/ITIssueDetailsPanel';
import Swal from 'sweetalert2';
import { showSuccessToast, showErrorToast } from '../../utils/toast';
import useLiveRefresh from '../../hooks/useLiveRefresh';

const PRIORITY_ICONS = {
  Critical: <ArrowUp size={13} className="text-red-600" />,
  High: <ArrowUp size={13} className="text-red-500" />,
  Medium: <ArrowUp size={13} className="text-orange-500" />,
  Low: <ArrowDown size={13} className="text-blue-500" />
};

// The board's columns, so a status set here lands the item in the right column there.
const STATUS_OPTIONS = ['LAST MONTH PENDING', 'TO DO', 'IN PROGRESS', 'ON HOLD', 'IN REVIEW', 'TESTING', 'DONE'];

const STATUS_STYLES = {
  'LAST MONTH PENDING': 'bg-orange-50 text-orange-700 border-orange-200 hover:bg-orange-100',
  'TO DO': 'bg-gray-100 text-gray-700 border-gray-200 hover:bg-gray-200',
  'IN PROGRESS': ' text-blue-700 border-blue-200 hover:bg-blue-100',
  'IN REVIEW': 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100',
  'ON HOLD': 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200',
  'TESTING': 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100',
  'DONE': ' text-emerald-700 border-emerald-200 hover:bg-emerald-100'
};

const statusStyle = (s) => STATUS_STYLES[String(s || '').toUpperCase()] || STATUS_STYLES['TO DO'];

// Matches the server's definition of finished work.
const DONE_STATUSES = ['DONE', 'COMPLETED', 'CLOSED'];
const isDoneStatus = (s) => DONE_STATUSES.includes(String(s || '').toUpperCase().trim());

// "IN PROGRESS" reads as "In Progress" in the chip, matching Jira.
const titleCase = (s) => String(s || '')
  .toLowerCase()
  .replace(/\b\w/g, (c) => c.toUpperCase());

const AVATAR_COLORS = [
  'bg-red-600', 'bg-emerald-600', 'bg-purple-600',
  'bg-orange-500', 'bg-pink-600', 'bg-teal-600', 'bg-red-600'
];

const avatarColor = (name) => {
  const n = String(name || '');
  let hash = 0;
  for (let i = 0; i < n.length; i++) hash = (hash + n.charCodeAt(i)) % AVATAR_COLORS.length;
  return AVATAR_COLORS[hash];
};

const initials = (name) => String(name || '')
  .trim().split(/\s+/).slice(0, 2)
  .map(p => p.charAt(0).toUpperCase()).join('') || '?';

const formatDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};

// Sprint dates carry the year: sprints run month to month, so "Nov" alone is ambiguous.
const formatSprintDay = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
// "Oct 2026", or "Oct – Nov 2026" when a sprint spans two months: tells a completed sprint
// apart from this period's sprint of the same name.
const sprintMonthLabel = (sprint) => {
  const s = sprint.start_date ? new Date(sprint.start_date) : null;
  const e = sprint.end_date ? new Date(sprint.end_date) : null;
  const ok = (d) => d && !isNaN(d.getTime());
  const a = ok(s) ? s : (ok(e) ? e : null);
  const b = ok(e) ? e : a;
  if (!a) return null;
  const m = (d) => d.toLocaleDateString('en-GB', { month: 'short' });
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) return `${m(a)} ${a.getFullYear()}`;
  return a.getFullYear() === b.getFullYear() ? `${m(a)} – ${m(b)} ${b.getFullYear()}` : `${m(a)} ${a.getFullYear()} – ${m(b)} ${b.getFullYear()}`;
};

// The month a completed sprint belongs to ("2026-10"): its end date, else when it was completed.
const sprintMonthKey = (sprint) => {
  for (const v of [sprint.end_date, sprint.completed_at, sprint.start_date]) {
    const d = v ? new Date(v) : null;
    if (d && !isNaN(d.getTime())) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  return null;
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthKeyLabel = (key) => { const [y, m] = String(key).split('-'); return `${MONTHS[Number(m) - 1]} ${y}`; };

/**
 * "Past sprints": a month calendar. Months that have completed sprints show how many; picking
 * one shows that month's completed sprints (done work only) instead of the current ones.
 */
const PastSprintsPicker = ({ counts, value, onChange }) => {
  const [open, setOpen] = useState(false);
  const latest = Object.keys(counts).sort().pop();
  const [year, setYear] = useState(() => Number((value || latest || `${new Date().getFullYear()}`).slice(0, 4)));
  const ref = React.useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const total = Object.values(counts).reduce((a, n) => a + n, 0);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className={`h-9 px-3 flex items-center gap-2 text-sm rounded border transition cursor-pointer ${value ? 'bg-purple-50 border-purple-300 text-purple-800' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}
        title="Pick a month to see its completed sprints"
      >
        <History size={15} />
        {value ? `Past sprints: ${monthKeyLabel(value)}` : `Past sprints${total ? ` (${total})` : ''}`}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="absolute z-30 mt-1 w-72 bg-white border border-gray-200 rounded shadow-xl p-3">
          <div className="flex items-center justify-between mb-2">
            <button type="button" onClick={() => setYear(y => y - 1)} className="p-1 rounded hover:bg-gray-100 cursor-pointer" aria-label="Previous year"><ChevronLeft size={16} /></button>
            <span className="text-sm font-medium text-gray-900">{year}</span>
            <button type="button" onClick={() => setYear(y => y + 1)} className="p-1 rounded hover:bg-gray-100 cursor-pointer" aria-label="Next year"><ChevronRight size={16} /></button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS.map((m, i) => {
              const key = `${year}-${String(i + 1).padStart(2, '0')}`;
              const n = counts[key] || 0;
              const selected = key === value;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={!n}
                  onClick={() => { onChange(key); setOpen(false); }}
                  className={`h-12 rounded border text-xs flex flex-col items-center justify-center transition ${selected
                    ? 'bg-purple-600 border-purple-600 text-white'
                    : n ? 'bg-white border-gray-200 text-gray-800 hover:border-purple-400 hover:bg-purple-50 cursor-pointer'
                      : 'bg-gray-50 border-gray-100 text-gray-300 cursor-default'}`}
                >
                  <span className="font-medium">{m}</span>
                  {n > 0 && <span className={`text-[10px] ${selected ? 'text-purple-100' : 'text-gray-500'}`}>{n} sprint{n === 1 ? '' : 's'}</span>}
                </button>
              );
            })}
          </div>
          {!total && <p className="text-[11px] text-gray-500 mt-2">No sprint has been completed yet.</p>}
          {value && (
            <button type="button" onClick={() => { onChange(null); setOpen(false); }} className="mt-2 w-full h-8 text-xs rounded border border-gray-200 text-gray-700 hover:bg-gray-50 cursor-pointer">
              Back to current sprints
            </button>
          )}
        </div>
      )}
    </div>
  );
};

// Whole days from today to a sprint's end date (negative once it has passed); null if no end date.
const sprintDaysLeft = (v) => {
  if (!v) return null;
  const end = new Date(v);
  if (isNaN(end.getTime())) return null;
  const today = new Date();
  const a = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  const b = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((a - b) / 86400000);
};

// Compared as calendar days in local time: a DATE column comes back as e.g.
// 2026-08-04T18:30:00Z, which is 5 Aug in IST, so a UTC comparison would call it a day early.
const isPastDate = (v) => {
  if (!v) return false;
  const d = new Date(v);
  if (isNaN(d.getTime())) return false;
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const now = new Date();
  return day < new Date(now.getFullYear(), now.getMonth(), now.getDate());
};

/**
 * Dropdown anchored to a trigger button using fixed positioning.
 * The sprint/backlog cards use `overflow-hidden` for their rounded corners, which clips a
 * normally-positioned absolute menu — fixed positioning escapes any ancestor clipping.
 */
const AnchoredMenu = ({ open, anchorRect, onClose, width = 208, children }) => {
  if (!open || !anchorRect) return null;

  // Flip above the trigger when there isn't room below.
  const estimatedHeight = 190;
  const spaceBelow = window.innerHeight - anchorRect.bottom;
  const top = spaceBelow < estimatedHeight
    ? Math.max(8, anchorRect.top - estimatedHeight)
    : anchorRect.bottom + 4;
  const left = Math.max(8, Math.min(anchorRect.right - width, window.innerWidth - width - 8));

  // The menu is a DOM descendant of a clickable row, so swallow clicks here — otherwise
  // choosing a status or an assignee would also open the work item.
  const swallow = (e) => e.stopPropagation();

  return (
    <>
      <div className="fixed inset-0 z-[60]" onClick={(e) => { swallow(e); onClose(); }} />
      <div
        onClick={swallow}
        className="fixed bg-white border border-gray-200 rounded shadow-lg py-1 z-[61] text-[13px]"
        style={{ top, left, width }}
      >
        {children}
      </div>
    </>
  );
};

/**
 * Inline status chip. Jira lets you transition a work item straight from the backlog row
 * without opening it, so this writes the new status through the same endpoint the board uses.
 */
const StatusPicker = ({ status, onChange }) => {
  const [open, setOpen] = useState(false);
  const [anchorRect, setAnchorRect] = useState(null);
  const current = String(status || 'TO DO').toUpperCase();

  return (
    <div className="shrink-0">
      <button
        onClick={(e) => {
          e.stopPropagation();
          setAnchorRect(e.currentTarget.getBoundingClientRect());
          setOpen(!open);
        }}
        className={`flex items-center gap-1 text-xs font-medium px-2 py-1 rounded border transition ${statusStyle(current)}`}
      >
        {titleCase(current)} <ChevronDown size={11} />
      </button>
      <AnchoredMenu open={open} anchorRect={anchorRect} width={170} onClose={() => setOpen(false)}>
        {/* Last month pending is set only by a completed sprint, never picked by hand; it is listed just while a task is in it. */}
        {STATUS_OPTIONS.filter(s => s !== 'LAST MONTH PENDING' || current === 'LAST MONTH PENDING').map(s => (
          <div
            key={s}
            onClick={() => { setOpen(false); if (s !== current) onChange(s); }}
            className="px-2.5 py-1.5 hover:bg-gray-50 cursor-pointer flex items-center justify-between gap-2"
          >
            <span className={`text-xs font-medium px-2 py-0.5 rounded border ${statusStyle(s)}`}>
              {titleCase(s)}
            </span>
            {s === current && <Check size={13} className="text-blue-600" />}
          </div>
        ))}
      </AnchoredMenu>
    </div>
  );
};

/**
 * Assignee avatar with a searchable picker, including Jira's "Unassigned" and
 * "Assign to me" entries.
 */
const AssigneePicker = ({ assignee, users, currentUserName, onChange }) => {
  const [open, setOpen] = useState(false);
  const [anchorRect, setAnchorRect] = useState(null);
  const [query, setQuery] = useState('');

  const name = assignee && assignee !== 'Unassigned' ? assignee : '';
  const q = query.trim().toLowerCase();
  const matches = users.filter(u => !q || u.name.toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q));

  const pick = (value) => { setOpen(false); setQuery(''); if (value !== assignee) onChange(value); };

  return (
    <div className="shrink-0">
      <button
        onClick={(e) => {
          e.stopPropagation();
          setAnchorRect(e.currentTarget.getBoundingClientRect());
          setOpen(!open);
          setQuery('');
        }}
        title={name || 'Unassigned'}
        className={`w-6 h-6 rounded-full flex items-center justify-center text-[9px]  ring-1 ring-white hover:ring-blue-400 transition ${name ? `${avatarColor(name)} text-white` : 'bg-gray-200 text-gray-500'
          }`}
      >
        {name ? initials(name) : '?'}
      </button>

      <AnchoredMenu open={open} anchorRect={anchorRect} width={260} onClose={() => setOpen(false)}>
        <div className="px-2 pb-1.5 pt-1">
          <div className="flex items-center gap-1.5 border border-gray-300 rounded px-2 py-1 focus-within:border-blue-500">
            <Search size={12} className="text-gray-400 shrink-0" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search assignee"
              className="text-[12px] w-full outline-none"
            />
          </div>
        </div>
        <div className="max-h-64 overflow-y-auto">
          <div
            onClick={() => pick('Unassigned')}
            className="px-2.5 py-1.5 hover:bg-gray-50 cursor-pointer flex items-center gap-2"
          >
            <span className="w-6 h-6 rounded bg-gray-200 text-gray-500 flex items-center justify-center text-[9px] ">?</span>
            <span className="text-gray-700">Unassigned</span>
            {(!assignee || assignee === 'Unassigned') && <Check size={13} className="text-blue-600 ml-auto" />}
          </div>

          {currentUserName && (
            <div
              onClick={() => pick(currentUserName)}
              className="px-2.5 py-1.5 hover:bg-gray-50 cursor-pointer flex items-center gap-2"
            >
              <span className={`w-6 h-6 rounded text-white flex items-center justify-center text-[9px]  ${avatarColor(currentUserName)}`}>
                {initials(currentUserName)}
              </span>
              <span className="text-gray-700 truncate">
                {currentUserName} <span className="text-gray-400">(Assign to me)</span>
              </span>
            </div>
          )}

          {matches.filter(u => u.name !== currentUserName).map(u => (
            <div
              key={u.id || u.name}
              onClick={() => pick(u.name)}
              className="px-2.5 py-1.5 hover:bg-gray-50 cursor-pointer flex items-center gap-2"
            >
              <span className={`w-6 h-6 rounded text-white flex items-center justify-center text-[9px]  shrink-0 ${avatarColor(u.name)}`}>
                {initials(u.name)}
              </span>
              <div className="min-w-0">
                <div className="text-gray-700 truncate">{u.name}</div>
                {u.email && <div className="text-[10px] text-gray-400 truncate">{u.email}</div>}
              </div>
              {assignee === u.name && <Check size={13} className="text-blue-600 ml-auto shrink-0" />}
            </div>
          ))}

          {matches.length === 0 && (
            <div className="px-2.5 py-3 text-center text-[12px] text-gray-400">No matching people</div>
          )}
        </div>
      </AnchoredMenu>
    </div>
  );
};

/**
 * Jira's "+ Create" row at the foot of every sprint and the backlog.
 * Typing a summary and pressing Enter creates the item in that section and keeps the field
 * open, so several items can be added in a row without reaching for the mouse.
 */
const InlineCreateRow = ({ sprintId, onCreate }) => {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const submit = async () => {
    const value = title.trim();
    if (!value || isSaving) return;
    setIsSaving(true);
    try {
      await onCreate(value, sprintId);
      setTitle(''); // Stay open for the next one, as Jira does.
    } catch (err) {
      showErrorToast(err.message || 'Could not create the work item');
    } finally {
      setIsSaving(false);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="w-full flex items-center gap-1.5 px-3 py-2 text-[13px] text-gray-500 hover:bg-gray-50 hover:text-gray-800 transition"
      >
        <Plus size={14} /> Create
      </button>
    );
  }

  return (
    <div className="flex items-center gap-2 px-3 py-2 /40 border-t border-gray-100">
      <CheckSquare size={13} className="text-blue-500 shrink-0" />
      <input
        autoFocus
        value={title}
        disabled={isSaving}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); submit(); }
          if (e.key === 'Escape') { setOpen(false); setTitle(''); }
        }}
        // Closing on blur would swallow the text, so only close an empty field.
        onBlur={() => { if (!title.trim()) setOpen(false); }}
        placeholder="What needs to be done?"
        className="flex-1 text-[13px] bg-white border border-blue-400 rounded px-2 py-1 outline-none focus:ring-1 focus:ring-blue-400 disabled:opacity-60"
      />
      <button
        onMouseDown={(e) => e.preventDefault()} /* keep focus so onBlur doesn't fire first */
        onClick={submit}
        disabled={!title.trim() || isSaving}
        className="px-3 py-1 text-xs font-medium rounded bg-red-600 text-white hover:bg-blue-700 transition disabled:opacity-50"
      >
        {isSaving ? 'Creating…' : 'Create'}
      </button>
      <button
        onClick={() => { setOpen(false); setTitle(''); }}
        className="px-2 py-1 text-xs text-gray-600 hover:bg-gray-200 rounded transition"
      >
        Cancel
      </button>
    </div>
  );
};

// A single work item row, shared by sprint sections and the backlog.
const WorkItemRow = ({ item, index, sprints, currentSprintId, users, currentUserName, isSelected, onMove, onOpen, onUpdate, onDelete, onCopy, dragDisabled = false }) => {
  const canMove = typeof onMove === 'function';
  const [menuOpen, setMenuOpen] = useState(false);
  const [anchorRect, setAnchorRect] = useState(null);

  const destinations = !canMove ? [] : [
    ...sprints.filter(s => s.id !== currentSprintId && s.status !== 'Completed')
      .map(s => ({ id: s.id, label: s.name })),
    ...(currentSprintId ? [{ id: null, label: 'Backlog' }] : [])
  ];

  return (
    <Draggable draggableId={item.issue_key} index={index} isDragDisabled={!canMove || dragDisabled}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.draggableProps}
          {...provided.dragHandleProps}
          onClick={() => onOpen(item.issue_key)}
          className={`flex items-center gap-3 px-3 py-2 border-b border-gray-100 last:border-0 cursor-pointer group transition ${snapshot.isDragging ? 'bg-white shadow-lg ring-1 ring-blue-300' :
            isSelected ? ' ring-1 ring-inset ring-blue-300' : 'bg-white hover:/40'
            }`}
          style={provided.draggableProps.style}
        >
          <CheckSquare size={13} className="text-blue-500 shrink-0" />
          {/* Jira strikes through the key of a finished item — the key only, not the title. */}
          <span className={`text-xs text-blue-600 font-medium shrink-0 w-20 group-hover:underline ${isDoneStatus(item.status) ? 'line-through' : ''
            }`}>
            {item.issue_key}
          </span>
          {item.department && (
            <span className={`shrink-0 text-[10px]  px-1.5 py-0.5 rounded uppercase tracking-wider ${item.department.toLowerCase() === 'marketing'
              ? 'bg-orange-50 text-orange-700 border border-orange-200'
              : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
              }`}>
              {item.department}
            </span>
          )}
          <span className="text-xs text-gray-800 flex-1 truncate group-hover:underline">{item.title}</span>

          {/* Due date, or the start date when only that is set. Overdue work is called out,
          but only while it is still unfinished — a late-finished item is just done. */}
          {(() => {
            const value = item.due_date || item.start_date;
            const text = formatDate(value);
            if (!text) return null;
            const isDue = !!item.due_date;
            const overdue = isDue && !isDoneStatus(item.status) && isPastDate(value);
            return (
              <span
                title={`${isDue ? 'Due' : 'Starts'} ${text}${overdue ? ' — overdue' : ''}`}
                className={`shrink-0 flex items-center gap-1 text-xs px-1.5 py-0.5 rounded border ${overdue
                  ? 'bg-red-50 text-red-700 border-red-200 font-medium'
                  : 'bg-gray-50 text-gray-600 border-gray-200'
                  }`}
              >
                <Calendar size={10} /> {text}
              </span>
            );
          })()}

          <StatusPicker status={item.status} onChange={(s) => onUpdate(item.issue_key, { status: s })} />

          <span className="shrink-0" title={item.priority}>{PRIORITY_ICONS[item.priority] || PRIORITY_ICONS.Medium}</span>

          <AssigneePicker
            assignee={item.assignee}
            users={users}
            currentUserName={currentUserName}
            onChange={(a) => onUpdate(item.issue_key, { assignee: a })}
          />

          <div className="shrink-0 flex items-center gap-1">
            {onDelete && <button
              onClick={(e) => {
                e.stopPropagation();
                Swal.fire({
                  title: 'Delete work item?',
                  text: `Are you sure you want to delete ${item.issue_key}?`,
                  icon: 'warning',
                  showCancelButton: true,
                  confirmButtonColor: '#ef4444',
                  cancelButtonColor: '#6b7280',
                  confirmButtonText: 'Delete'
                }).then((result) => {
                  if (result.isConfirmed) {
                    onDelete(item);
                  }
                });
              }}
              className="p-1 text-gray-400 hover:text-red-600 transition rounded hover:bg-red-50 cursor-pointer"
              title="Delete task"
            >
              <Trash2 size={14} />
            </button>}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setAnchorRect(e.currentTarget.getBoundingClientRect());
                setMenuOpen(!menuOpen);
              }}
              className="p-1 text-gray-400 hover:text-gray-700 transition rounded hover:bg-gray-100 cursor-pointer"
              title="More actions"
            >
              <MoreHorizontal size={14} />
            </button>
            <AnchoredMenu open={menuOpen} anchorRect={anchorRect} width={230} onClose={() => setMenuOpen(false)}>
              {canMove && <div className="px-3 py-1 text-[10px] text-gray-400 uppercase tracking-wide">Move to</div>}
              {canMove && destinations.length === 0 && (
                <div className="px-3 py-1.5 text-gray-400 text-xs">No other sprint yet</div>
              )}
              {destinations.map(d => (
                <div
                  key={String(d.id)}
                  onClick={() => { onMove(item.issue_key, d.id); setMenuOpen(false); }}
                  className="px-3 py-1.5 hover:bg-gray-50 cursor-pointer text-gray-700"
                >
                  {d.label}
                </div>
              ))}

              <div className="border-t border-gray-100 my-1" />
              <div
                onClick={() => { setMenuOpen(false); onCopy('link', item.issue_key); }}
                className="px-3 py-1.5 hover:bg-gray-50 cursor-pointer text-gray-700"
              >
                Copy link
              </div>
              <div
                onClick={() => { setMenuOpen(false); onCopy('key', item.issue_key); }}
                className="px-3 py-1.5 hover:bg-gray-50 cursor-pointer text-gray-700"
              >
                Copy key
              </div>

              {onDelete && (
                <>
                  <div className="border-t border-gray-100 my-1" />
                  <div
                    onClick={() => { setMenuOpen(false); onDelete(item); }}
                    className="px-3 py-1.5 hover:bg-red-50 cursor-pointer text-red-600 flex items-center gap-2"
                  >
                    <Trash2 size={12} /> Delete
                  </div>
                </>
              )}
            </AnchoredMenu>
          </div>
        </div>
      )}
    </Draggable>
  );
};

const BacklogPage = ({ department }) => {
  const { user } = useAuth();
  // Everyone can edit tickets; only managers can delete them.
  const canDelete = canDeleteTickets(user);
  const { designation, username } = useParams();
  // Everyone sees the Backlog. Sprint planning (create/start/complete/delete sprints, move or
  // re-rank work between them, import calendars) is for managers, and the server enforces it.
  const canPlanSprints = isManagerUser(user);

  const isManager = Boolean(
    canPlanSprints ||
    (designation && (
      designation.toLowerCase().includes('manager') ||
      designation.toLowerCase().includes('admin') ||
      designation.toLowerCase().includes('lead') ||
      designation.toLowerCase().includes('head') ||
      designation.toLowerCase().includes('director')
    )) ||
    (user?.role && (
      user.role.toLowerCase().includes('manager') ||
      user.role.toLowerCase().includes('admin') ||
      user.role.toLowerCase().includes('lead') ||
      user.role.toLowerCase().includes('head') ||
      user.role.toLowerCase().includes('director')
    )) ||
    (user?.designation && (
      user.designation.toLowerCase().includes('manager') ||
      user.designation.toLowerCase().includes('admin') ||
      user.designation.toLowerCase().includes('lead') ||
      user.designation.toLowerCase().includes('head') ||
      user.designation.toLowerCase().includes('director')
    ))
  );

  const currentDept = department
    || (user?.department || '').replace(/\s*department\s*$/i, '').trim()
    || 'IT';

  const currentUserName = user
    ? (`${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username)
    : (username || '');

  const [sprints, setSprints] = useState([]);
  const [backlog, setBacklog] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [collapsed, setCollapsed] = useState({});
  const [isLoading, setIsLoading] = useState(true);
  const [sprintToStart, setSprintToStart] = useState(null);
  const [sprintToEdit, setSprintToEdit] = useState(null);
  const [sprintToComplete, setSprintToComplete] = useState(null);
  const [sprintToRenew, setSprintToRenew] = useState(null);
  // Running sprints (every department a manager sees) and those whose end date has passed.
  const runningSprints = sprints.filter(s => s.status === 'Active');
  const endedSprintCount = runningSprints.filter(s => isSprintEnded(s)).length;
  const [isCreatingSprint, setIsCreatingSprint] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  // Which sprint the import lands in; null means the Backlog.
  const [importSprintId, setImportSprintId] = useState(null);
  const [projects, setProjects] = useState([]);
  const [selectedKey, setSelectedKey] = useState(null);
  // Moving an item to In Review / Done needs proof: open that item with a proof box in it.
  const [proofRequest, setProofRequest] = useState(null);
  useEffect(() => {
    const onNeeded = (e) => {
      const d = e.detail || {};
      if (!d.issueKey) return;
      d.handled = true;
      setSelectedKey(d.issueKey);
      setProofRequest(d);
    };
    window.addEventListener('crm-proof-needed', onNeeded);
    return () => window.removeEventListener('crm-proof-needed', onNeeded);
  }, []);
  const [selectedDepartmentFilter, setSelectedDepartmentFilter] = useState('ALL');
  // A month ("2026-10") whose completed sprints are shown instead of the current ones.
  const [pastMonth, setPastMonth] = useState(null);
  // Search across sprints (name, project, goal, status) and work items (key, title, assignee, status, priority).
  const [searchText, setSearchText] = useState('');

  const load = useCallback(async () => {
    try {
      const deptParam = isManager ? 'ALL' : currentDept;
      const roleParam = encodeURIComponent(user?.role || designation || '');
      const res = await fetch(`${API_BASE_URL}/sprints?includeCompleted=true&department=${encodeURIComponent(deptParam)}&role=${roleParam}&_t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Failed to load backlog');
      const data = await res.json();
      setSprints(data.sprints || []);
      setBacklog(data.backlog || []);
    } catch (err) {
      console.error('Failed to load backlog:', err);
    } finally {
      setIsLoading(false);
    }
  }, [currentDept, isManager, user?.role, designation]);

  useEffect(() => { load(); }, [load]);
  useLiveRefresh(['work'], () => load());
  // Proof of work / sign-off comments are saved by the server; reload so they show up.
  useEffect(() => {
    window.addEventListener('crm-issue-proof-saved', load);
    return () => window.removeEventListener('crm-issue-proof-saved', load);
  }, [load]);

  // Projects a sprint can belong to, scoped to all accessible projects for managers.
  useEffect(() => {
    const roleParam = encodeURIComponent(user?.role || designation || '');
    const userParam = user?.id || '';
    const deptParam = isManager ? '' : `&department=${encodeURIComponent(currentDept)}`;
    fetch(`${API_BASE_URL}/projects?user_id=${userParam}&role=${roleParam}&limit=1000${deptParam}`)
      .then(res => res.json())
      .then(data => {
        const list = Array.isArray(data?.data) ? data.data : (Array.isArray(data) ? data : []);
        setProjects(list);
      })
      .catch(err => console.error('Failed to load projects for sprint creation:', err));
  }, [currentDept, isManager, user?.id, user?.role, designation]);

  // People who can be assigned work on this board
  useEffect(() => {
    fetch(`${API_BASE_URL}/users`)
      .then(res => res.json())
      .then(data => {
        const list = Array.isArray(data?.value) ? data.value : (Array.isArray(data) ? data : []);
        setUsersList(list);
      })
      .catch(err => console.error('Failed to load users for assignee picker:', err));
  }, []);

  const assignableUsers = React.useMemo(() => {
    const SYSTEM_ACCOUNTS = ['admin', 'leads', 'deals', 'sales', 'marketing', 'it', 'accounting'];
    const target = currentDept.toLowerCase();

    const normalizeDept = (d) => String(d || '').toLowerCase().replace(/\s*department\s*$/, '').trim();

    return usersList
      .filter(u => {
        if (SYSTEM_ACCOUNTS.includes(String(u.username || '').toLowerCase())) return false;
        if (isManager) return true;
        const dept = normalizeDept(u.department);
        if (dept) return dept === target;

        const role = String(u.role_name || u.role || '').toLowerCase();
        return target === 'marketing'
          ? /marketing|designer|video|seo|ppc/.test(role)
          : /\bit\b|developer|tester|devops/.test(role);
      })
      .map(u => ({
        id: u.id,
        name: `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username,
        email: u.email
      }))
      .filter(u => u.name)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [usersList, currentDept, isManager]);

  const searchQ = searchText.trim().toLowerCase();
  const itemMatches = React.useCallback((it) => !searchQ
    || [it.issue_key, it.title, it.assignee, it.status, it.priority].some(v => String(v || '').toLowerCase().includes(searchQ)), [searchQ]);
  const sprintMatches = React.useCallback((sp) =>
    [sp.name, sp.project_name, sp.goal, sp.status, sp.department].some(v => String(v || '').toLowerCase().includes(searchQ)), [searchQ]);

  // A sprint whose name / project / goal matches shows all its work; otherwise only the matching
  // work items are shown, and a sprint with none is hidden.
  const deptSprints = React.useMemo(() => (!isManager || selectedDepartmentFilter === 'ALL'
    ? sprints
    : sprints.filter(s => (s.department || 'IT').toLowerCase() === selectedDepartmentFilter.toLowerCase())),
    [sprints, isManager, selectedDepartmentFilter]);
  // Completed sprints per month, for the Past sprints calendar.
  const completedByMonth = React.useMemo(() => deptSprints.reduce((acc, s) => {
    const key = s.status === 'Completed' ? sprintMonthKey(s) : null;
    if (key) acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}), [deptSprints]);

  // What the department tabs count: the sprints in view (current, or the picked month's).
  const shownSprints = sprints.filter(s => (pastMonth ? s.status === 'Completed' && sprintMonthKey(s) === pastMonth : s.status !== 'Completed'));

  const displayedSprints = React.useMemo(() => {
    // Current sprints by default; completed ones only when their month is picked.
    const byDept = deptSprints.filter(s => (pastMonth
      ? s.status === 'Completed' && sprintMonthKey(s) === pastMonth
      : s.status !== 'Completed'));
    if (!searchQ) return byDept;
    return byDept
      .map(sp => (sprintMatches(sp) ? { ...sp, searchHit: 'sprint' } : { ...sp, issues: (sp.issues || []).filter(itemMatches), searchHit: 'items' }))
      .filter(sp => sp.searchHit === 'sprint' || sp.issues.length > 0);
  }, [deptSprints, pastMonth, searchQ, sprintMatches, itemMatches]);

  const displayedBacklog = React.useMemo(() => {
    const byDept = !isManager || selectedDepartmentFilter === 'ALL'
      ? backlog
      : backlog.filter(b => (b.department || 'IT').toLowerCase() === selectedDepartmentFilter.toLowerCase());
    return searchQ ? byDept.filter(itemMatches) : byDept;
  }, [backlog, isManager, selectedDepartmentFilter, searchQ, itemMatches]);
  const matchedItemCount = searchQ ? displayedBacklog.length + displayedSprints.reduce((n, sp) => n + (sp.issues || []).length, 0) : 0;

  // Clicking a row opens the same details panel the board uses, right here in the backlog.
  const openIssue = (key) => setSelectedKey(key);

  const allItems = React.useMemo(
    () => [...sprints.flatMap(s => s.issues || []), ...backlog],
    [sprints, backlog]
  );

  const selectedIssue = React.useMemo(
    () => allItems.find(i => i.issue_key === selectedKey) || null,
    [allItems, selectedKey]
  );

  // Recomputed after an inline status change so the sprint's To Do / In Progress / Done
  // badges stay truthful without waiting for a refetch.
  const recount = (issues) => issues.reduce((acc, i) => {
    const st = String(i.status || '').toUpperCase();
    if (isDoneStatus(st)) acc.done++;
    else if (st === 'IN PROGRESS') acc.inProgress++;
    else acc.todo++;
    return acc;
  }, { todo: 0, inProgress: 0, done: 0 });

  // Writes through the same endpoint the board uses, so history is attributed identically.
  const updateItem = async (issueKey, updates) => {
    const wasPending = updates.status !== undefined && [...sprints.flatMap(sp => sp.issues || []), ...backlog]
      .some(i => i.issue_key === issueKey && String(i.status || '').toUpperCase() === 'LAST MONTH PENDING');
    const patch = (list) => list.map(i => (i.issue_key === issueKey ? { ...i, ...updates } : i));
    setSprints(prev => prev.map(s => {
      const issues = patch(s.issues || []);
      return { ...s, issues, counts: recount(issues) };
    }));
    setBacklog(prev => patch(prev));

    try {
      const res = await fetch(`${API_BASE_URL}/it-kanban/issues/${issueKey}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-user-name': currentUserName || 'System'
        },
        body: JSON.stringify(updates)
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const err = new Error(data.error || 'Update rejected by the server');
        err.openSubtasks = data.openSubtasks;
        err.code = data.code;
        throw err;
      }
      // Taking a task out of Last month pending moves it into its client's current sprint: reload to show it there.
      if (wasPending && String(updates.status).toUpperCase() !== 'LAST MONTH PENDING') load();
      if (updates.assignee !== undefined) {
        showSuccessToast(updates.assignee === 'Unassigned' || !updates.assignee ? 'Task unassigned successfully' : `Assigned to ${updates.assignee}`);
      }
    } catch (err) {
      console.error('Failed to update work item:', err);
      // Blocked by the subtask rule? Name the subtasks so it is obvious what to finish.
      if (err.openSubtasks && err.openSubtasks.length) {
        Swal.fire({
          icon: 'warning',
          title: 'Finish the subtasks first',
          html: `<div style="text-align:left;font-size:13px">
                   <p style="margin-bottom:8px">${err.message}</p>
                   <ul style="margin:0;padding-left:18px">
                     ${err.openSubtasks.map(t => `<li>${t}</li>`).join('')}
                   </ul>
                 </div>`
        });
      } else if (err.code !== 'PROOF_PENDING' && err.code !== 'PROOF_CANCELLED') {
        showErrorToast(err.message || 'Could not save the change');
      }
      load(); // Roll the optimistic edit back to what the server actually has.
    }
  };

  const deleteItem = async (issueKey) => {
    if (!canDelete) {
      showErrorToast(TICKET_DELETE_DENIED_MESSAGE);
      return;
    }
    try {
      const res = await fetch(`${API_BASE_URL}/it-kanban/issues/${issueKey}`, { method: 'DELETE', headers: ticketDeleteHeaders(user) });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to delete work item');
      }
      setSelectedKey(null);
      load();
      showSuccessToast(`Task ${issueKey} deleted successfully`);
    } catch (err) {
      console.error('Failed to delete work item:', err);
      showErrorToast(err.message || 'Failed to delete work item');
    }
  };

  // Jira's Copy link / Copy key. The link is the deep link the board already understands.
  const copyToClipboard = async (what, issueKey) => {
    const base = `${window.location.origin}/${currentDept.toLowerCase() === 'marketing' ? 'marketing' : 'it'}/${designation}/${username}`;
    const text = what === 'key' ? issueKey : `${base}/kanban?ticketKey=${encodeURIComponent(issueKey)}`;
    try {
      showSuccessToast(what === 'key' ? 'Key copied' : 'Link copied');
    } catch (err) {
      showErrorToast('Could not copy to clipboard');
    }
  };

  // Creates a work item straight into a sprint section or the backlog, the way Jira's
  // inline "+ Create" does. New items land unranked, so they sort to the bottom of their
  // section until someone drags them.
  const createWorkItem = async (title, sprintId) => {
    let targetDept = currentDept;
    if (sprintId) {
      const sp = sprints.find(s => Number(s.id) === Number(sprintId));
      if (sp?.department) targetDept = sp.department;
    } else if (selectedDepartmentFilter && selectedDepartmentFilter !== 'ALL') {
      targetDept = selectedDepartmentFilter;
    }

    const res = await fetch(`${API_BASE_URL}/it-kanban/issues`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-name': currentUserName || 'System'
      },
      body: JSON.stringify({
        title,
        type: 'Task',
        status: 'TO DO',
        priority: 'Medium',
        department: targetDept,
        keyPrefix: DEPARTMENT_KANBAN_CONFIG[targetDept]?.defaultPrefix || (targetDept.toLowerCase() === 'marketing' ? 'MKT' : 'IT'),
        reporter: currentUserName || 'Unassigned',
        assignee: 'Unassigned',
        sprint_id: sprintId ?? null
      })
    });
    if (!res.ok) throw new Error((await res.json()).error || 'Failed to create the work item');
    await load();
  };

  const createSprint = async (values) => {
    const res = await fetch(`${API_BASE_URL}/sprints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...values,
        department: values.department || (selectedDepartmentFilter !== 'ALL' ? selectedDepartmentFilter : currentDept)
      })
    });
    if (!res.ok) throw new Error((await res.json()).error || 'Failed to create sprint');
    setIsCreatingSprint(false);
    load();
  };

  const moveItem = async (issueKey, sprintId) => {
    try {
      const res = await fetch(`${API_BASE_URL}/sprints/move-issues`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ issueKeys: [issueKey], sprintId })
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Failed');
      load();
      showSuccessToast('Work item moved successfully');
    } catch (err) {
      showErrorToast(err.message || 'Could not move work item');
    }
  };

  // Opens the Jira-style Start Sprint dialog; the modal handles validation and reports
  // errors inline, so a failed start keeps the user's input rather than closing.
  const handleStartSprint = async (values) => {
    const res = await fetch(`${API_BASE_URL}/sprints/${sprintToStart.id}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to start sprint');

    // The name may have been edited in the dialog.
    if (values.name && values.name !== sprintToStart.name) {
      await fetch(`${API_BASE_URL}/sprints/${sprintToStart.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: values.name })
      });
    }

    setSprintToStart(null);
    load();
    showSuccessToast(`Sprint started · ${data.itemCount} work item(s) are now on the board.`);
  };

  // Screenshots of a month's completed sprints (for sprints completed before the automatic
  // clean-up): preview what is on the server, confirm, delete. Files go first; a ticket only
  // changes for images that were really deleted.
  const deleteMonthScreenshots = async (month) => {
    const label = monthKeyLabel(month);
    let preview;
    try {
      const res = await fetch(`${API_BASE_URL}/sprints/screenshots/preview?month=${encodeURIComponent(month)}`);
      preview = await res.json();
      if (!res.ok) throw new Error(preview.error || 'Could not check the screenshots');
    } catch (e) {
      Swal.fire('Could not check the screenshots', e.message, 'error');
      return;
    }
    if (!preview.screenshots) {
      Swal.fire({
        icon: 'info', title: 'Nothing to delete',
        text: `No screenshots of ${label}'s finished work are in this server's uploads folder.`
          + (preview.notFound ? ` ${preview.notFound} referenced image${preview.notFound === 1 ? ' is' : 's are'} not on this server, so they were left alone.` : '')
      });
      return;
    }
    const ok = await Swal.fire({
      icon: 'warning',
      title: `Delete ${preview.screenshots} screenshot${preview.screenshots === 1 ? '' : 's'}?`,
      html: `<div style="text-align:left;font-size:13px">
        From ${preview.tickets} done work item${preview.tickets === 1 ? '' : 's'} in ${label}'s ${preview.sprints} completed sprint${preview.sprints === 1 ? '' : 's'}.
        The image files are <strong>permanently deleted from the uploads folder</strong> and removed from the tickets. PDFs and other documents are kept.
        ${preview.keptShared ? `<br/><br/>${preview.keptShared} image${preview.keptShared === 1 ? ' is' : 's are'} also used by other tickets and will be kept.` : ''}
        ${preview.notFound ? `<br/>${preview.notFound} image${preview.notFound === 1 ? ' is' : 's are'} not on this server and will be left alone.` : ''}
      </div>`,
      showCancelButton: true, confirmButtonText: 'Delete permanently', confirmButtonColor: '#dc2626'
    });
    if (!ok.isConfirmed) return;
    try {
      const res = await fetch(`${API_BASE_URL}/sprints/screenshots/cleanup`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-user-name': currentUserName }, body: JSON.stringify({ month })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not delete the screenshots');
      load();
      showSuccessToast(`${data.screenshots} screenshot${data.screenshots === 1 ? '' : 's'} deleted from ${label}'s sprints`
        + (data.failed ? ` · ${data.failed} could not be deleted` : ''));
    } catch (e) {
      Swal.fire('Could not delete the screenshots', e.message, 'error');
    }
  };

  // Every running sprint of this department at once (month end).
  const handleCompleteAllSprints = async (list, moveTo, dates = {}) => {
    const res = await fetch(`${API_BASE_URL}/sprints/complete-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: list.map(s => s.id), moveTo, ...dates })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to complete the sprints');

    setSprintToComplete(null);
    load();
    showSuccessToast(completeAllSummary(data));
  };

  // Errors surface inside the dialog, so a rejected completion keeps the user's choices.
  const handleCompleteSprint = async (sprint, moveTo) => {
    const res = await fetch(`${API_BASE_URL}/sprints/${sprint.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ moveTo })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to complete sprint');

    setSprintToComplete(null);
    load();
    showSuccessToast(data.movedCount > 0
      ? `Sprint completed · ${data.completedCount} done, ${data.movedCount} moved to ${data.movedTo}`
      : `Sprint completed · ${data.completedCount} work item(s) done.`
    );
  };

  const handleRenewSprint = async (sprint, values) => {
    const res = await fetch(`${API_BASE_URL}/sprints/${sprint.id}/renew`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to renew sprint');

    setSprintToRenew(null);
    load();
    showSuccessToast(`Sprint "${data.sprint?.name || sprint.name}" renewed successfully · ${data.itemCount || 0} work item(s) active on board.`);
  };

  const deleteSprint = async (sprint) => {
    Swal.fire({
      title: 'Delete sprint?',
      text: `Are you sure you want to delete "${sprint.name}"? Its work items will return to the Backlog.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#ef4444',
      cancelButtonColor: '#6b7280',
      confirmButtonText: 'Delete'
    }).then(async (result) => {
      if (result.isConfirmed) {
        try {
          const res = await fetch(`${API_BASE_URL}/sprints/${sprint.id}`, { method: 'DELETE' });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Failed');
          load();
          showSuccessToast(`Sprint "${sprint.name}" deleted. ${data.movedToBacklog || 0} work item(s) moved to Backlog.`);
        } catch (err) {
          showErrorToast(err.message || 'Could not delete sprint');
        }
      }
    });
  };

  const reorderSprint = async (sprint, direction) => {
    try {
      const res = await fetch(`${API_BASE_URL}/sprints/${sprint.id}/reorder`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direction })
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Failed');
      load();
    } catch (err) {
      Swal.fire('Could not reorder sprint', err.message, 'error');
    }
  };

  const saveSprintEdits = async (values) => {
    const res = await fetch(`${API_BASE_URL}/sprints/${sprintToEdit.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: values.name, goal: values.goal,
        start_date: values.start_date, end_date: values.end_date
      })
    });
    if (!res.ok) throw new Error((await res.json()).error || 'Failed to save sprint');
    setSprintToEdit(null);
    load();
  };

  // Dragging a work item is Jira's ranking gesture: it sets priority order and, when dropped
  // into a different section, sprint membership too. The whole board order is sent so ranks
  // stay globally comparable — that is what lets the List view sort by the same field.
  const onDragEnd = async (result) => {
    const { source, destination, draggableId } = result;
    if (!destination) return;
    if (!canPlanSprints) return;
    if (source.droppableId === destination.droppableId && source.index === destination.index) return;

    const idOf = (droppableId) => (droppableId === 'backlog' ? null : Number(droppableId.replace('sprint-', '')));
    const destSprintId = idOf(destination.droppableId);

    // Refuse drops into a completed sprint, matching the server's rule.
    const destSprint = sprints.find(s => Number(s.id) === Number(destSprintId));
    if (destSprint && destSprint.status === 'Completed') {
      Swal.fire('Cannot move work into a completed sprint', '', 'warning');
      return;
    }

    // Build the new lists locally so the row lands where it was dropped without a refetch.
    const listFor = (droppableId) => (droppableId === 'backlog'
      ? [...backlog]
      : [...(sprints.find(s => `sprint-${s.id}` === droppableId)?.issues || [])]);

    const from = listFor(source.droppableId);
    const [moved] = from.splice(source.index, 1);
    if (!moved) return;

    const to = source.droppableId === destination.droppableId ? from : listFor(destination.droppableId);
    to.splice(destination.index, 0, { ...moved, sprint_id: destSprintId });

    const nextSprints = sprints.map(s => {
      if (`sprint-${s.id}` === source.droppableId && source.droppableId !== destination.droppableId) {
        return { ...s, issues: from, counts: recount(from) };
      }
      if (`sprint-${s.id}` === destination.droppableId) {
        return { ...s, issues: to, counts: recount(to) };
      }
      return s;
    });
    const nextBacklog = destination.droppableId === 'backlog'
      ? to
      : (source.droppableId === 'backlog' ? from : backlog);

    setSprints(nextSprints);
    setBacklog(nextBacklog);

    // Top-to-bottom order of everything on screen, which is the order we persist.
    const order = [
      ...nextSprints.flatMap(s => (s.issues || []).map(i => ({ issue_key: i.issue_key, sprint_id: s.id }))),
      ...nextBacklog.map(i => ({ issue_key: i.issue_key, sprint_id: null }))
    ];

    try {
      const res = await fetch(`${API_BASE_URL}/sprints/rank`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order })
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Failed to save the new order');
    } catch (err) {
      Swal.fire('Could not save the new order', err.message, 'error');
      load(); // Put the board back to what the server actually has.
    }
  };

  const toggle = (key, defaultCollapsed = false) => {
    setCollapsed(prev => {
      const current = prev[key] === undefined ? defaultCollapsed : Boolean(prev[key]);
      return { ...prev, [key]: !current };
    });
  };

  // Jira's per-sprint "..." menu.
  const SprintMenu = ({ sprint, index, total }) => {
    const [open, setOpen] = useState(false);
    const [anchorRect, setAnchorRect] = useState(null);
    const actions = [
      { label: 'Move sprint up', hidden: index === 0, run: () => reorderSprint(sprint, 'up') },
      { label: 'Move sprint down', hidden: index === total - 1, run: () => reorderSprint(sprint, 'down') },
      { label: 'Move sprint to top', hidden: index === 0, run: () => reorderSprint(sprint, 'top') },
      { label: 'Move sprint to bottom', hidden: index === total - 1, run: () => reorderSprint(sprint, 'bottom') },
      { label: 'Renew sprint', hidden: sprint.status !== 'Completed', run: () => setSprintToRenew(sprint) },
      { label: 'Edit sprint', run: () => setSprintToEdit(sprint) },
      // Imports straight into this sprint rather than the backlog.
      { label: 'Import calendar', run: () => { setImportSprintId(sprint.id); setIsImporting(true); } },
      // Always offered, running or not: deleting only removes the sprint, never the work.
      { label: 'Delete sprint', danger: true, run: () => deleteSprint(sprint) }
    ].filter(a => !a.hidden);

    return (
      <div>
        <button
          onClick={(e) => {
            setAnchorRect(e.currentTarget.getBoundingClientRect());
            setOpen(!open);
          }}
          className="p-1.5 text-gray-500 hover:text-gray-900 hover:bg-gray-200 rounded transition"
          title="Sprint actions"
        >
          <MoreHorizontal size={15} />
        </button>
        <AnchoredMenu open={open} anchorRect={anchorRect} width={210} onClose={() => setOpen(false)}>
          {actions.map(a => (
            <div
              key={a.label}
              onClick={() => { setOpen(false); a.run(); }}
              className={`px-3 py-2 hover:bg-gray-50 cursor-pointer ${a.danger ? 'text-red-600' : 'text-gray-700'}`}
            >
              {a.label}
            </div>
          ))}
        </AnchoredMenu>
      </div>
    );
  };

  const CountBadges = ({ counts }) => (
    <div className="flex items-center gap-1">
      <span className="min-w-[22px] text-center text-[10px]  px-1.5 py-0.5 rounded bg-gray-200 text-gray-700" title="To Do">{counts.todo}</span>
      <span className="min-w-[22px] text-center text-[10px]  px-1.5 py-0.5 rounded bg-blue-100 text-blue-700" title="In Progress">{counts.inProgress}</span>
      <span className="min-w-[22px] text-center text-[10px]  px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700" title="Done">{counts.done}</span>
    </div>
  );

  if (isLoading) {
    return <div className="p-8 text-center text-sm text-gray-400">Loading backlog…</div>;
  }

  return (
    <div className="bg-[#f8fafc] min-h-screen font-sans">
      <BoardTabs department={currentDept} spaceName={`${currentDept} Workspace`} />

      <StartSprintModal
        isOpen={!!sprintToStart}
        sprint={sprintToStart}
        itemCount={sprintToStart ? sprintToStart.issues.length : 0}
        onCancel={() => setSprintToStart(null)}
        onStart={handleStartSprint}
      />

      <StartSprintModal
        mode="edit"
        isOpen={!!sprintToEdit}
        sprint={sprintToEdit}
        itemCount={sprintToEdit ? sprintToEdit.issues.length : 0}
        onCancel={() => setSprintToEdit(null)}
        onStart={saveSprintEdits}
      />

      <CreateSprintModal
        isOpen={isCreatingSprint}
        defaultName={`${selectedDepartmentFilter !== 'ALL' ? selectedDepartmentFilter : currentDept} Sprint ${sprints.length + 1}`}
        defaultDepartment={selectedDepartmentFilter !== 'ALL' ? selectedDepartmentFilter : currentDept}
        isManager={isManager}
        projects={projects}
        onCancel={() => setIsCreatingSprint(false)}
        onCreate={createSprint}
      />

      <ImportCalendarModal
        isOpen={isImporting}
        department={currentDept}
        sprints={sprints}
        defaultSprintId={importSprintId}
        currentUserName={currentUserName}
        onCancel={() => setIsImporting(false)}
        onImported={(count, skipped = 0) => {
          setIsImporting(false);
          load();
          Swal.fire({
            icon: 'success', title: 'Calendar imported',
            text: `${count} work item${count === 1 ? '' : 's'} created.${skipped ? ` ${skipped} already in the system ${skipped === 1 ? 'was' : 'were'} skipped.` : ''}`,
            timer: 2600, showConfirmButton: false
          });
        }}
      />

      <CompleteSprintModal
        isOpen={!!sprintToComplete}
        sprints={sprints}
        initialSprintId={sprintToComplete?.id}
        onCancel={() => setSprintToComplete(null)}
        onComplete={handleCompleteSprint}
        onCompleteAll={handleCompleteAllSprints}
      />

      <RenewSprintModal
        isOpen={!!sprintToRenew}
        sprint={sprintToRenew}
        onCancel={() => setSprintToRenew(null)}
        onRenew={handleRenewSprint}
      />

      <DragDropContext onDragEnd={onDragEnd}>
        <div className="p-6">
          <SheetSyncBar department={currentDept} onSynced={load} />

          {/* Search sprints and work items */}
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <div className="relative w-full sm:w-96">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
              <input
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') setSearchText(''); }}
                placeholder="Search sprints, projects and work items…"
                aria-label="Search sprints and work items"
                className="w-full h-9 pl-9 pr-8 text-sm border border-gray-300 rounded bg-white outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
              {searchText && (
                <button type="button" onClick={() => setSearchText('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-gray-400 hover:text-gray-700 cursor-pointer" aria-label="Clear search">
                  <X size={14} />
                </button>
              )}
            </div>
            <PastSprintsPicker counts={completedByMonth} value={pastMonth} onChange={setPastMonth} />
            {searchQ && (
              <span className="text-xs text-gray-500">
                {displayedSprints.length} sprint{displayedSprints.length === 1 ? '' : 's'} · {matchedItemCount} work item{matchedItemCount === 1 ? '' : 's'} match “{searchText.trim()}”
                <span className="text-gray-400"> · dragging is paused while searching</span>
              </span>
            )}
          </div>

          {/* Department Filter Toolbar for Managers */}
          {isManager && (
            <div className="flex flex-wrap items-center justify-between gap-4 mb-5 pb-3 border-b border-gray-200">
              <div className="flex items-center gap-2">
                <span className="text-xs  text-gray-500 uppercase tracking-wider mr-1">Department:</span>
                {[
                  { key: 'ALL', label: 'All Sprints', count: shownSprints.length },
                  { key: 'IT', label: 'IT', count: shownSprints.filter(s => (s.department || 'IT').toLowerCase() === 'it').length },
                  { key: 'Marketing', label: 'Marketing', count: shownSprints.filter(s => (s.department || '').toLowerCase() === 'marketing').length }
                ].map(tab => (
                  <button
                    key={tab.key}
                    onClick={() => setSelectedDepartmentFilter(tab.key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition flex items-center gap-1.5 ${selectedDepartmentFilter === tab.key
                      ? 'bg-red-700 text-white shadow-sm '
                      : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
                      }`}
                  >
                    <span>{tab.label}</span>
                    <span className={`text-[10px] px-1.5 py-0.2 rounded ${selectedDepartmentFilter === tab.key ? 'bg-blue-700 text-blue-100' : 'bg-gray-100 text-gray-600'
                      }`}>
                      {tab.count}
                    </span>
                  </button>
                ))}
              </div>
              <div className="text-xs text-gray-500">
                Showing <span className=" text-gray-800">{displayedSprints.length}</span> sprint{displayedSprints.length === 1 ? '' : 's'} across {selectedDepartmentFilter === 'ALL' ? 'IT & Marketing' : selectedDepartmentFilter}
              </div>
            </div>
          )}

          {pastMonth && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded border border-purple-200 bg-purple-50">
              <div className="text-sm text-purple-900">
                <strong>{monthKeyLabel(pastMonth)}</strong> · {displayedSprints.length} completed sprint{displayedSprints.length === 1 ? '' : 's'} · done work only
                <span className="block text-xs text-purple-800/80">Unfinished work moved on to the next sprint's Last month pending column.</span>
              </div>
              <div className="flex items-center gap-2">
                {canPlanSprints && (
                  <button type="button" onClick={() => deleteMonthScreenshots(pastMonth)} className="h-8 px-3 text-xs font-medium rounded bg-white border border-red-300 text-red-700 hover:bg-red-50 cursor-pointer flex items-center gap-1.5"
                    title="Permanently delete the screenshots of this month's finished work from the server">
                    <Trash2 size={13} /> Delete screenshots
                  </button>
                )}
                <button type="button" onClick={() => setPastMonth(null)} className="h-8 px-3 text-xs font-medium rounded bg-white border border-purple-300 text-purple-800 hover:bg-purple-100 cursor-pointer">
                  Back to current sprints
                </button>
              </div>
            </div>
          )}

          {/* Backlog section (current work; hidden while looking at a past month) */}
          {!pastMonth && (
            <div className="mb-4 border border-gray-200 rounded bg-white overflow-hidden">
              <div className="flex items-center gap-3 px-3 py-2.5 bg-gray-50 border-b border-gray-200">
                <button onClick={() => toggle('backlog')} className="text-gray-500 hover:text-gray-800">
                  {collapsed.backlog ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                </button>
                <Inbox size={14} className="text-gray-500" />
                <span className=" text-sm text-gray-900">Backlog</span>
                <span className="text-xs text-gray-500">
                  ({displayedBacklog.length} work item{displayedBacklog.length === 1 ? '' : 's'})
                </span>
                {canPlanSprints && (
                  <div className="ml-auto flex items-center gap-2">
                    {runningSprints.length > 0 && (
                      <button
                        onClick={(e) => { e.stopPropagation(); setSprintToComplete({ id: ALL_SPRINTS }); }}
                        className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded bg-red-600 text-white hover:bg-red-700 transition"
                        title="Pick running sprints from every department (ended ones are ticked) and complete them together"
                      >
                        Complete sprints{endedSprintCount > 0 ? ` (${endedSprintCount} ended)` : ''}
                      </button>
                    )}
                    <button
                      onClick={() => setIsCreatingSprint(true)}
                      className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded border border-gray-300 bg-white text-gray-700 hover:bg-gray-100 transition"
                    >
                      <Plus size={13} /> Create sprint
                    </button>
                  </div>
                )}
              </div>

              {!collapsed.backlog && (
                <Droppable droppableId="backlog">
                  {(provided, snapshot) => (
                    <div
                      ref={provided.innerRef}
                      {...provided.droppableProps}
                      className={snapshot.isDraggingOver ? '/60' : ''}
                    >
                      <InlineCreateRow sprintId={null} onCreate={createWorkItem} />
                      {displayedBacklog.map((item, i) => (
                        <WorkItemRow key={item.issue_key} item={item} index={i} sprints={sprints} dragDisabled={Boolean(searchQ)}
                          currentSprintId={null} users={assignableUsers}
                          currentUserName={currentUserName} isSelected={selectedKey === item.issue_key}
                          onMove={canPlanSprints ? moveItem : undefined} onOpen={openIssue} onUpdate={updateItem}
                          onDelete={canDelete ? (item) => deleteItem(item.issue_key) : undefined} onCopy={copyToClipboard} />
                      ))}
                      {displayedBacklog.length === 0 && (
                        <div className="px-4 py-8 text-center text-xs text-gray-400">{searchQ ? 'No backlog work items match your search.' : 'Your backlog is empty.'}</div>
                      )}
                      {provided.placeholder}
                    </div>
                  )}
                </Droppable>
              )}
            </div>
          )}

          {/* Sprint sections */}
          {displayedSprints.map((sprint, idx) => {
            const isCollapsed = searchQ && sprint.searchHit === 'items' && collapsed[`s${sprint.id}`] !== true
              ? false
              : (collapsed[`s${sprint.id}`] === undefined ? true : Boolean(collapsed[`s${sprint.id}`]));
            // Start and end are shown on their own, so a sprint with only one of them still shows it.
            const startText = formatSprintDay(sprint.start_date);
            const endText = formatSprintDay(sprint.end_date);
            const dates = startText || endText ? (
              <>
                <span>Start <strong className="font-medium text-gray-700">{startText || 'not set'}</strong></span>
                <span className="text-gray-300">·</span>
                <span>End <strong className="font-medium text-gray-700">{endText || 'not set'}</strong></span>
                {sprint.status === 'Active' && sprintDaysLeft(sprint.end_date) !== null && (
                  <span className={sprintDaysLeft(sprint.end_date) < 0 ? 'text-red-600' : 'text-gray-500'}>
                    ({sprintDaysLeft(sprint.end_date) < 0 ? `ended ${-sprintDaysLeft(sprint.end_date)}d ago`
                      : sprintDaysLeft(sprint.end_date) === 0 ? 'ends today' : `${sprintDaysLeft(sprint.end_date)}d left`})
                  </span>
                )}
              </>
            ) : null;

            return (
              <div key={sprint.id} className="mb-4 border border-gray-200 rounded bg-white overflow-hidden shadow-sm">
                <div
                  onClick={() => toggle(`s${sprint.id}`, true)}
                  className={`flex items-center gap-3 px-3 py-2.5 bg-gray-50 cursor-pointer select-none hover:bg-gray-100/70 transition-colors ${!isCollapsed ? 'border-b border-gray-200' : ''}`}
                >
                  <button
                    onClick={(e) => { e.stopPropagation(); toggle(`s${sprint.id}`, true); }}
                    className="text-gray-500 hover:text-gray-800"
                    title={isCollapsed ? 'Click to open sprint' : 'Click to close sprint'}
                  >
                    {isCollapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                  </button>
                  <span className=" text-sm text-gray-900">{sprint.name}</span>
                  {sprint.status === 'Completed' && sprintMonthLabel(sprint) && (
                    <span className="text-xs text-gray-500">· {sprintMonthLabel(sprint)}</span>
                  )}

                  {sprint.department && (
                    <span className={`text-[10px]  px-2 py-0.5 rounded tracking-wide ${sprint.department.toLowerCase() === 'marketing'
                      ? 'bg-orange-100 text-orange-700 border border-orange-200'
                      : 'bg-indigo-100 text-indigo-700 border border-indigo-200'
                      }`}>
                      {sprint.department}
                    </span>
                  )}

                  {sprint.status === 'Active' && (
                    <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200">ACTIVE</span>
                  )}
                  {sprint.status === 'Completed' && (
                    <span className="text-[10px] px-2 py-0.5 rounded bg-purple-100 text-purple-700 border border-purple-200">COMPLETED</span>
                  )}
                  {!canPlanSprints ? (
                    dates && <span className="flex items-center gap-1.5 text-xs text-gray-500"><Calendar size={11} /> {dates}</span>
                  ) : dates ? (
                    <button
                      onClick={(e) => { e.stopPropagation(); setSprintToEdit(sprint); }}
                      className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-blue-600"
                      title="Edit sprint dates"
                    >
                      <Calendar size={11} /> {dates}
                    </button>
                  ) : (
                    <button
                      onClick={(e) => { e.stopPropagation(); setSprintToEdit(sprint); }}
                      className="flex items-center gap-1 text-xs text-blue-600 hover:underline font-medium"
                    >
                      <Calendar size={11} /> Add dates
                    </button>
                  )}
                  <span className="text-xs text-gray-500">
                    ({sprint.issues.length} work item{sprint.issues.length === 1 ? '' : 's'})
                  </span>
                  {(sprint.project_name || sprint.project_id != null) && (
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded  text-blue-700 border border-blue-200">
                      {sprint.project_name || projects.find(p => Number(p.id) === Number(sprint.project_id))?.name || `Project #${sprint.project_id}`}
                    </span>
                  )}
                  {sprint.goal && <span className="text-xs text-gray-400 italic truncate max-w-[220px]">{sprint.goal}</span>}

                  <div className="ml-auto flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
                    <CountBadges counts={sprint.counts} />
                    {!canPlanSprints ? null : sprint.status === 'Active' ? (
                      <button
                        onClick={() => setSprintToComplete(sprint)}
                        className="px-3 py-1 text-xs font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700 transition"
                      >
                        Complete sprint
                      </button>
                    ) : sprint.status === 'Completed' ? (
                      <button
                        onClick={() => setSprintToRenew(sprint)}
                        className="px-3 py-1 text-xs font-medium rounded bg-purple-600 text-white hover:bg-purple-700 transition flex items-center gap-1.5 shadow-sm"
                      >
                        <RefreshCw size={12} />
                        Renew sprint
                      </button>
                    ) : (
                      <button
                        onClick={() => setSprintToStart(sprint)}
                        className="px-3 py-1 text-xs font-medium rounded bg-red-600 text-white hover:bg-blue-700 transition"
                      >
                        Start sprint
                      </button>
                    )}
                    {canPlanSprints && <SprintMenu sprint={sprint} index={idx} total={displayedSprints.length} />}
                  </div>
                </div>

                {!isCollapsed && (
                  <Droppable droppableId={`sprint-${sprint.id}`}>
                    {(provided, snapshot) => (
                      <div
                        ref={provided.innerRef}
                        {...provided.droppableProps}
                        className={snapshot.isDraggingOver ? '/60' : ''}
                      >
                        {canPlanSprints && sprint.status !== 'Completed' && <InlineCreateRow sprintId={sprint.id} onCreate={createWorkItem} />}
                        {sprint.issues.map((item, i) => (
                          <WorkItemRow key={item.issue_key} item={item} index={i} sprints={sprints} dragDisabled={Boolean(searchQ)}
                            currentSprintId={sprint.id} users={assignableUsers}
                            currentUserName={currentUserName} isSelected={selectedKey === item.issue_key}
                            onMove={canPlanSprints ? moveItem : undefined} onOpen={openIssue} onUpdate={updateItem}
                            onDelete={canDelete ? (item) => deleteItem(item.issue_key) : undefined} onCopy={copyToClipboard} />
                        ))}
                        {sprint.issues.length === 0 && (
                          <div className="px-4 py-6 text-center text-xs text-gray-400">
                            {sprint.status === 'Completed'
                              ? 'No work was finished in this sprint.'
                              : 'Plan this sprint by dragging work items in from the backlog below, or create them here.'}
                          </div>
                        )}
                        {provided.placeholder}
                      </div>
                    )}
                  </Droppable>
                )}
              </div>
            );
          })}
          {pastMonth && displayedSprints.length === 0 && (
            <div className="px-4 py-8 text-center text-sm text-gray-500 border border-dashed border-gray-300 rounded bg-white">
              No completed sprints in {monthKeyLabel(pastMonth)}{searchQ ? ' match your search' : ''}.
            </div>
          )}

        </div>
      </DragDropContext>

      {/* The board's work item panel, opened straight from a backlog row. */}
      <ITIssueDetailsPanel
        issue={selectedIssue}
        updateIssue={updateItem}
        deleteIssue={canDelete ? deleteItem : undefined}
        onClose={() => { setSelectedKey(null); setProofRequest(null); }}
        onIssueCreated={load}
        proofRequest={proofRequest && proofRequest.issueKey === selectedKey ? proofRequest : null}
        onProofClose={() => setProofRequest(null)}
      />
    </div>
  );
};

export default BacklogPage;
