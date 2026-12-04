import React, { useState, useEffect, useRef } from 'react';
import { loadIssuesProgressively } from '../../utils/progressiveIssues';
import { createPortal } from 'react-dom';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  Search, Bell, HelpCircle, Settings, ChevronDown, ChevronRight,
  Share2, Download, MoreHorizontal, LayoutList, Plus, AlertCircle, ArrowUp, ArrowDown, CheckSquare,
  Trash2, User, Check, Megaphone, Palette, Video, FileText, Globe, Users, IterationCw, Calendar,
  Folder, Maximize2, X, ChevronsUp, Zap, Tag, PauseCircle, FlaskConical
} from 'lucide-react';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import ITCreateIssueDrawer from './ITCreateIssueDrawer';
import BulkAssignBar from './BulkAssignBar';
import ITIssueDetailsPanel from './ITIssueDetailsPanel';
import MarketingCreateIssueDrawer from '../marketing/MarketingCreateIssueDrawer';
import { DEPARTMENT_KANBAN_CONFIG } from '../../config/departmentKanbanConfig';
import BoardTabs from '../common/BoardTabs';
import CompleteSprintModal, { ALL_SPRINTS, completeAllSummary, isSprintEnded } from '../common/CompleteSprintModal';
import SearchableSelect from '../common/SearchableSelect';
import TimeTrackingModal from '../common/TimeTrackingModal';
import TesterPickerModal from '../common/TesterPickerModal';
import Swal from 'sweetalert2';
import { showSuccessToast, showErrorToast } from '../../utils/toast';
import { canDeleteTickets, ticketDeleteHeaders, TICKET_DELETE_DENIED_MESSAGE, isManagerUser, isUserTaskReporter } from '../../utils/access';
import useLiveRefresh from '../../hooks/useLiveRefresh';

const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000/api';


function BookmarkIcon(props) {
  return <svg viewBox="0 0 24 24" fill="currentColor" stroke="none" {...props}><path d="M5 3v18l7-4.5 7 4.5V3z" /></svg>;
}
function TestTubeIcon(props) {
  return <svg viewBox="0 0 24 24" fill="currentColor" stroke="none" {...props}><rect x="9" y="3" width="6" height="3" rx="1" /><path d="M10 6v11a2 2 0 004 0V6" /></svg>;
}

// Card popovers render on <body>: a card inside the draggable/scrolling column would
// otherwise clip a position:fixed menu or offset it from where it was opened.
const BodyPortal = ({ children }) => createPortal(children, document.body);

const PRIORITY_ICONS = {
  Critical: <ChevronsUp size={14} className="text-red-600" />,
  High: <ArrowUp size={14} className="text-red-500" />,
  Medium: <ArrowUp size={14} className="text-orange-500" />,
  Low: <ArrowDown size={14} className="text-blue-500" />
};

const TYPE_ICONS = {
  // IT deliverables
  Task: <CheckSquare size={14} className="text-blue-500 fill-blue-100" />,
  Story: <BookmarkIcon size={14} className="text-green-500 fill-green-100" />,
  Bug: <AlertCircle size={14} className="text-red-500 fill-red-100" />,
  Test: <TestTubeIcon size={14} className="text-purple-500 fill-purple-100" />,
  // Marketing deliverables
  Campaign: <Megaphone size={14} className="text-orange-500" />,
  Design: <Palette size={14} className="text-purple-500" />,
  Video: <Video size={14} className="text-red-500" />,
  Content: <FileText size={14} className="text-green-600" />,
  Search: <Globe size={14} className="text-indigo-500" />,
  Social: <Users size={14} className="text-pink-500" />
};

// Work-type chips shown on a card (e.g. "GMB Graphics", "Content Writing").
// 'content-calendar' only marks where the task came from, so it is not shown.
const HIDDEN_CARD_LABELS = new Set(['content-calendar', 'not-in-performance']);
// chip: the badge itself; accent: the card's left edge, keyed off its first label.
const LABEL_STYLES = {
  'GMB': { chip: ' text-blue-700 ring-blue-200', accent: 'border-l-blue-500' },
  'GMB Graphics': { chip: 'bg-purple-50 text-purple-700 ring-purple-200', accent: 'border-l-purple-500' },
  'Content Writing': { chip: 'bg-green-50 text-green-700 ring-green-200', accent: 'border-l-green-500' },
  'Blogs': { chip: 'bg-amber-50 text-amber-700 ring-amber-200', accent: 'border-l-amber-500' },
  'Blogs Graphics': { chip: 'bg-pink-50 text-pink-700 ring-pink-200', accent: 'border-l-pink-500' },
  'SEO': { chip: 'bg-indigo-50 text-indigo-700 ring-indigo-200', accent: 'border-l-indigo-500' }
};
const DEFAULT_LABEL_STYLE = { chip: 'bg-gray-100 text-gray-700 ring-gray-200', accent: 'border-l-gray-300' };
const getLabelStyle = (label) => LABEL_STYLES[label] || DEFAULT_LABEL_STYLE;

// Content-calendar titles read "<Client> - <Task>"; show the client as a subtitle
// rather than repeating it at the start of every card's title.
const splitCardTitle = (card) => {
  const title = card.title || '';
  let raw = card.labels;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch (e) { raw = []; }
  }
  const fromCalendar = Array.isArray(raw) && raw.some(l => String(l).toLowerCase() === 'content-calendar');
  const idx = title.indexOf(' - ');
  if (!fromCalendar || idx <= 0 || idx > 60) return { client: null, text: title };
  return { client: title.slice(0, idx).trim(), text: title.slice(idx + 3).trim() };
};

const getCardLabels = (card) => {
  let labels = card.labels;
  if (typeof labels === 'string') {
    try { labels = JSON.parse(labels); } catch (e) { labels = []; }
  }
  if (!Array.isArray(labels)) return [];
  return labels
    .map(l => String(l || '').trim())
    .filter(l => l && !HIDDEN_CARD_LABELS.has(l.toLowerCase()));
};

// Small icon used inside the inline "create issue" type picker (12px variant).
const TYPE_ICONS_SM = {
  Task: <CheckSquare size={12} className="text-blue-500 fill-blue-100" />,
  Story: <BookmarkIcon size={12} className="text-green-500 fill-green-100" />,
  Bug: <AlertCircle size={12} className="text-red-500 fill-red-100" />,
  Test: <TestTubeIcon size={12} className="text-purple-500 fill-purple-100" />,
  Campaign: <Megaphone size={12} className="text-orange-500" />,
  Design: <Palette size={12} className="text-purple-500" />,
  Video: <Video size={12} className="text-red-500" />,
  Content: <FileText size={12} className="text-green-600" />,
  Search: <Globe size={12} className="text-indigo-500" />,
  Social: <Users size={12} className="text-pink-500" />
};

const COLUMN_COLORS = {
  'LAST MONTH PENDING': 'bg-amber-50',
  'TO DO': 'bg-gray-100',
  'IN PROGRESS': '',
  'IN REVIEW': 'bg-purple-50',
  'ON HOLD': 'bg-slate-100',
  'TESTING': 'bg-orange-50',
  'DONE': 'bg-green-50',
};

const CheckCircleIcon = ({ size = 16, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>
);

// A DATE column comes back as e.g. 2026-08-31T18:30:00Z, which is 1 Sep in IST. Comparing
// or printing that as UTC lands a day early, so both helpers work off local date parts.
const localMidnight = (value) => {
  // Guard falsy input explicitly: new Date(null) is the epoch, not an invalid date, so a
  // sprint with no dates would otherwise read "Jan 1, 1970".
  if (!value) return null;
  const d = new Date(value);
  if (isNaN(d.getTime())) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};

const formatDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};

const isPastDate = (v) => {
  if (!v) return false;
  const d = new Date(v);
  if (isNaN(d.getTime())) return false;
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const now = new Date();
  return day < new Date(now.getFullYear(), now.getMonth(), now.getDate());
};

const getIssueDateParts = (dateVal) => {
  if (!dateVal) return null;
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return null;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getIssueEffectiveDateStr = (issue) => {
  if (!issue) return '';
  if (issue.start_date) {
    const s = getIssueDateParts(issue.start_date);
    if (s) return s;
  }
  if (issue.created_at || issue.createdAt) {
    const s = getIssueDateParts(issue.created_at || issue.createdAt);
    if (s) return s;
  }
  if (issue.due_date || issue.dueDate) {
    const s = getIssueDateParts(issue.due_date || issue.dueDate);
    if (s) return s;
  }
  return '';
};

const getTodayStr = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getTomorrowStr = () => {
  const tmrw = new Date();
  tmrw.setDate(tmrw.getDate() + 1);
  const year = tmrw.getFullYear();
  const month = String(tmrw.getMonth() + 1).padStart(2, '0');
  const day = String(tmrw.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getThisWeekRange = () => {
  const now = new Date();
  const currentDay = now.getDay();
  const distToMonday = currentDay === 0 ? -6 : 1 - currentDay;
  const monday = new Date(now);
  monday.setDate(now.getDate() + distToMonday);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const toStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { start: toStr(monday), end: toStr(sunday) };
};

const getThisMonthRange = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const toStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { start: toStr(firstDay), end: toStr(lastDay) };
};

const formatSprintDate = (value) => {
  const d = localMidnight(value);
  if (!d) return 'Not set';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

// Jira counts whole days between today and the end date: 18 Aug → 1 Sep reads "14 days left".
const sprintTimeLeft = (endDate) => {
  const end = localMidnight(endDate);
  if (!end) return 'No end date set';
  const days = Math.round((end - localMidnight(new Date())) / 86400000);
  if (days > 1) return `${days} days left`;
  if (days === 1) return '1 day left';
  if (days === 0) return 'Ends today';
  return `Overdue by ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'}`;
};

// Matches the server's definition of finished work.
const isDoneStatus = (s) => ['DONE', 'COMPLETED', 'CLOSED'].includes(String(s || '').toUpperCase().trim());

// People are stored as display names ("karan gusinge"). Normalising both sides lets the
// employee board compare identities exactly instead of by substring.
const normalizePerson = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();

const getInitials = (name) => {
  if (!name || name === 'Unassigned') return 'U';
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map(word => word[0].toUpperCase())
    .slice(0, 2)
    .join('');
};
const AlertTriangleIcon = ({ size = 16, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" className={className} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
);

const DEPARTMENT_KANBAN_COLUMNS = {
  'IT': ['LAST MONTH PENDING', 'TO DO', 'IN PROGRESS', 'ON HOLD', 'IN REVIEW', 'TESTING', 'DONE'],
  'Marketing': ['LAST MONTH PENDING', 'TO DO', 'IN PROGRESS', 'ON HOLD', 'IN REVIEW', 'TESTING', 'DONE'],
  'Sales': ['LAST MONTH PENDING', 'TO DO', 'IN PROGRESS', 'ON HOLD', 'IN REVIEW', 'TESTING', 'DONE']
};

// "Under discussion / on hold": work is paused, so the card shows no progress and the
// timer stops. Any column whose name mentions hold or discussion counts.
const isHoldStatus = (s) => /HOLD|DISCUSS/.test(String(s || '').toUpperCase());
// Same list as the server: anything else means work has started.
const hasStartedStatus = (s) => !['', 'TO DO', 'TODO', 'BACKLOG', 'OPEN', 'NEW'].includes(String(s || '').trim().toUpperCase());
const hasOwner = (n) => Boolean(n) && !['unassigned', 'none', 'system', 'automatic'].includes(String(typeof n === 'object' ? n.name || '' : n).trim().toLowerCase());
const HOLD_COLUMN = 'ON HOLD';
const withHoldColumn = (cols) => {
  if (cols.some(isHoldStatus)) return cols;
  const next = [...cols];
  const at = next.indexOf('IN PROGRESS');
  next.splice(at === -1 ? Math.max(next.length - 1, 0) : at + 1, 0, HOLD_COLUMN);
  return next;
};
// Unfinished work carried out of a completed sprint (set by the server when a sprint ends).
// It comes first, so last month's leftovers are picked up before new work.
const PENDING_COLUMN = 'LAST MONTH PENDING';
// Last month's pending work stays in the sprint that ended, but still shows on the board.
const isPendingInEndedSprint = (issue) => Boolean(issue.sprint_id)
  && issue.sprint_status === 'Completed'
  && String(issue.status || '').trim().toUpperCase() === PENDING_COLUMN;
const withStandardColumns = (cols) => {
  const next = withHoldColumn(cols);
  return next.includes(PENDING_COLUMN) ? next : [PENDING_COLUMN, ...next];
};
// The testers' queue state of a ticket in Testing (set by the server): To test → Testing → Passed / Failed.
const isTestingStatus = (s) => /TESTING/.test(String(s || '').toUpperCase());
// A tester's own board shows the tickets they test as their work, while the ticket itself
// stays in Testing: waiting (or paused) → To Do, clock running → In Progress, Passed / Failed → Done.
const testerColumnOf = (issue) => {
  const state = String(issue.testing_state || '').toUpperCase();
  if (state === 'PASSED' || state === 'FAILED') return 'DONE';
  return issue.test_timer_start ? 'IN PROGRESS' : 'TO DO';
};
const colId = (c) => String(c || '').toUpperCase().replace(/[^A-Z]/g, '');
// While a ticket is in Testing its tester owns it (the assignee stays the developer).
const testerOf = (card) => (card && !card.isSubtask && isTestingStatus(card.status) && hasOwner(card.tester) ? card.tester : null);
const TESTING_BADGE = {
  'TO TEST': { text: 'To test', cls: 'bg-slate-100 text-slate-700 ring-slate-300' },
  TESTING: { text: 'Testing', cls: ' text-blue-700 ring-blue-200' },
  PASSED: { text: 'Passed testing', cls: ' text-emerald-700 ring-emerald-200' },
  FAILED: { text: 'Failed testing', cls: 'bg-red-50 text-red-700 ring-red-200' }
};
/** The testing badge a card shows: any state while in Testing, and a failure after it went back. */
const testingBadgeOf = (card) => {
  if (card.isSubtask) return null;
  const state = card.testing_state || (isTestingStatus(card.status) ? 'TO TEST' : null);
  if (!state || (!isTestingStatus(card.status) && state !== 'FAILED')) return null;
  return TESTING_BADGE[state] || null;
};
const columnTitle = (col) => (isHoldStatus(col) && col === HOLD_COLUMN ? 'UNDER DISCUSSION / HOLD' : col);

const ITKanbanPage = ({ department }) => {
  const { user } = useAuth();
  const { designation, username } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const path = window.location.pathname.toLowerCase();
  const currentDept = department || (
    path.includes('/marketing') ? 'Marketing' :
      path.includes('/sales/') ? 'Sales' :
        path.includes('/seo-gmb') ? 'Marketing' :
          'IT'
  );

  // The active sprint, if any. Drives the Scrum behaviour below: with a sprint running the
  // board shows only its work items; with none, the board points you at the Backlog.
  // A board can run several sprints in parallel, so the board shows the union of their work.
  const [activeSprints, setActiveSprints] = useState([]);
  const [allSprints, setAllSprints] = useState([]);
  const [isCompletingSprint, setIsCompletingSprint] = useState(false);
  const [completeAll, setCompleteAll] = useState(false); // the dialog opened from "Complete all"
  const [showSprintDetails, setShowSprintDetails] = useState(false);
  const workspaceBase = `/${['marketing', 'sales'].includes(currentDept.toLowerCase()) ? currentDept.toLowerCase() : 'it'}/${designation}/${username}`;

  // Board vocabulary (issue types, prefix, spaces) comes from the department config so the
  // Marketing board shows Campaign/Design/Video/Content instead of IT's Story/Bug/Test.
  const deptConfig = DEPARTMENT_KANBAN_CONFIG[currentDept] || DEPARTMENT_KANBAN_CONFIG['IT'];
  const deptIssueTypes = deptConfig.issueTypes.map(t => t.name);

  // Everyone can edit tickets; only managers can delete them.
  const canDelete = canDeleteTickets(user);

  const isManager = Boolean(
    isManagerUser(user) ||
    String(user?.department_role || '').toLowerCase() === 'manager' ||
    (user?.email && user.email.toLowerCase() === 'sonalicodigix@gmail.com') ||
    (designation && (
      designation.toLowerCase().includes('manager') ||
      designation.toLowerCase().includes('admin') ||
      designation.toLowerCase().includes('lead') ||
      designation.toLowerCase().includes('management') ||
      designation.toLowerCase().includes('director') ||
      designation.toLowerCase().includes('head')
    )) ||
    (user?.role && (
      user.role.toLowerCase().includes('manager') ||
      user.role.toLowerCase().includes('admin') ||
      user.role.toLowerCase().includes('lead') ||
      user.role.toLowerCase().includes('management') ||
      user.role.toLowerCase().includes('hr') ||
      user.role.toLowerCase().includes('director') ||
      user.role.toLowerCase().includes('head')
    )) ||
    (user?.role_name && (
      user.role_name.toLowerCase().includes('manager') ||
      user.role_name.toLowerCase().includes('admin') ||
      user.role_name.toLowerCase().includes('lead') ||
      user.role_name.toLowerCase().includes('management') ||
      user.role_name.toLowerCase().includes('hr') ||
      user.role_name.toLowerCase().includes('director') ||
      user.role_name.toLowerCase().includes('head')
    )) ||
    (user?.designation && (
      user.designation.toLowerCase().includes('manager') ||
      user.designation.toLowerCase().includes('admin') ||
      user.designation.toLowerCase().includes('lead') ||
      user.designation.toLowerCase().includes('management') ||
      user.designation.toLowerCase().includes('head')
    )) ||
    (user?.job_title && (
      user.job_title.toLowerCase().includes('manager') ||
      user.job_title.toLowerCase().includes('admin') ||
      user.job_title.toLowerCase().includes('lead')
    ))
  );

  const [usersList, setUsersList] = useState([]);
  // Picking several tickets on the board to assign them in one go (managers).
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkKeys, setBulkKeys] = useState([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  // While a bulk move runs, proof requests use the one-at-a-time dialog, not the ticket panel.
  const bulkMovingRef = useRef(false);
  const [allRawIssues, setAllRawIssues] = useState([]);
  const [projectsList, setProjectsList] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState('ALL');
  const [selectedType, setSelectedType] = useState('ALL');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [selectedPriority, setSelectedPriority] = useState('ALL');
  // Labels filter (multi-select): a card shows if it has any of the chosen labels.
  const [selectedLabels, setSelectedLabels] = useState([]);
  const [labelSearch, setLabelSearch] = useState('');
  const labelsOf = (issue) => {
    let l = issue && issue.labels;
    if (typeof l === 'string') { try { l = JSON.parse(l); } catch (e) { l = []; } }
    return (Array.isArray(l) ? l : []).map(x => String(x || '').trim()).filter(Boolean);
  };
  const issueHasSelectedLabel = (issue) => {
    const wanted = selectedLabels.map(x => x.toLowerCase());
    return labelsOf(issue).some(x => wanted.includes(x.toLowerCase()));
  };
  const [selectedAssignees, setSelectedAssignees] = useState([]);
  const [onlyMyIssues, setOnlyMyIssues] = useState(true);
  // Testers work from the board itself (their tickets in Testing show as To Do / In Progress /
  // Done). The Testing queue lives on the tester dashboard only.
  const isTester = String(user?.role || user?.role_name || '') === 'Tester';
  const [dateFilter, setDateFilter] = useState('ALL'); // 'ALL' | 'TODAY' | 'TOMORROW' | 'THIS_WEEK' | 'THIS_MONTH' | 'OVERDUE' | 'EXACT' | 'RANGE' | 'NO_DATE'
  const [exactDate, setExactDate] = useState('');
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');

  const userSearchTerms = React.useMemo(() => {
    const terms = new Set();
    if (username) {
      terms.add(username.toLowerCase());
      username.toLowerCase().split(/[-_\s]+/).forEach(t => { if (t.length > 2) terms.add(t); });
      const alphaOnly = username.toLowerCase().replace(/[0-9]/g, '');
      if (alphaOnly && alphaOnly.length > 2) terms.add(alphaOnly);
    }
    if (user) {
      if (user.username) terms.add(user.username.toLowerCase());
      if (user.first_name) terms.add(user.first_name.toLowerCase());
      if (user.last_name) terms.add(user.last_name.toLowerCase());
      if (user.name) user.name.toLowerCase().split(/\s+/).forEach(t => { if (t.length > 2) terms.add(t); });
    }
    if (usersList && usersList.length > 0) {
      const match = usersList.find(u =>
        (u.username && (u.username.toLowerCase() === username?.toLowerCase() || u.username.toLowerCase() === user?.username?.toLowerCase())) ||
        (u.email && (u.email.toLowerCase() === username?.toLowerCase() || u.email.toLowerCase() === user?.email?.toLowerCase())) ||
        (u.id && user?.id && String(u.id) === String(user.id))
      );
      if (match) {
        if (match.name) match.name.toLowerCase().split(/\s+/).forEach(t => { if (t.length > 2) terms.add(t); });
        if (match.first_name) terms.add(match.first_name.toLowerCase());
        if (match.last_name) terms.add(match.last_name.toLowerCase());
        if (match.username) terms.add(match.username.toLowerCase());
      }
    }
    return Array.from(terms);
  }, [username, user, usersList]);

  // Every spelling that means "this is me", compared exactly by the employee board.
  const myIdentities = React.useMemo(() => {
    const ids = new Set();
    const add = (v) => { const n = normalizePerson(v); if (n) ids.add(n); };
    if (username) add(username);
    if (user) {
      add(user.username);
      add(user.name);
      add(`${user.first_name || ''} ${user.last_name || ''}`);
      if (user.first_name) add(user.first_name);
      if (user.email) add(user.email);
    }
    if (usersList && usersList.length > 0) {
      const match = usersList.find(u =>
        (u.username && (u.username.toLowerCase() === username?.toLowerCase() || u.username.toLowerCase() === user?.username?.toLowerCase())) ||
        (u.email && (u.email.toLowerCase() === username?.toLowerCase() || u.email.toLowerCase() === user?.email?.toLowerCase())) ||
        (u.id && user?.id && String(u.id) === String(user.id))
      );
      if (match) {
        if (match.name) add(match.name);
        if (match.username) add(match.username);
        add(`${match.first_name || ''} ${match.last_name || ''}`);
        if (match.first_name) add(match.first_name);
        if (match.email) add(match.email);
      }
    }
    return Array.from(ids).filter(Boolean);
  }, [username, user, usersList]);

  const defaultDeptColumns = DEPARTMENT_KANBAN_COLUMNS[currentDept] || DEPARTMENT_KANBAN_COLUMNS['IT'];
  const [boardData, setBoardData] = useState(() => {
    const init = {};
    defaultDeptColumns.forEach(c => { init[c] = []; });
    return init;
  });
  const [columnOrder, setColumnOrder] = useState(() => {
    const saved = localStorage.getItem(`${currentDept}_kanbanColumnOrder`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          if (!parsed.includes('TESTING') && defaultDeptColumns.includes('TESTING')) {
            const doneIdx = parsed.indexOf('DONE');
            if (doneIdx !== -1) {
              parsed.splice(doneIdx, 0, 'TESTING');
            } else {
              parsed.push('TESTING');
            }
          }
          return withStandardColumns(parsed);
        }
      } catch (e) { }
    }
    return defaultDeptColumns;
  });

  useEffect(() => {
    const saved = localStorage.getItem(`${currentDept}_kanbanColumnOrder`);
    let cols = defaultDeptColumns;
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          if (!parsed.includes('TESTING') && defaultDeptColumns.includes('TESTING')) {
            const doneIdx = parsed.indexOf('DONE');
            if (doneIdx !== -1) {
              parsed.splice(doneIdx, 0, 'TESTING');
            } else {
              parsed.push('TESTING');
            }
          }
          cols = withStandardColumns(parsed);
        }
      } catch (e) { }
    }
    setColumnOrder(cols);
  }, [currentDept]);

  const getDateFilterLabel = () => {
    switch (dateFilter) {
      case 'TODAY':
        return 'Date: Today';
      case 'TOMORROW':
        return 'Date: Tomorrow';
      case 'THIS_WEEK':
        return 'Date: This Week';
      case 'THIS_MONTH':
        return 'Date: This Month';
      case 'OVERDUE':
        return 'Date: Overdue';
      case 'NO_DATE':
        return 'Date: No Date';
      case 'EXACT':
        return exactDate ? `Date: ${formatDate(exactDate) || exactDate}` : 'Date: Specific';
      case 'RANGE':
        if (rangeStart && rangeEnd) {
          return `Date: ${formatDate(rangeStart)} - ${formatDate(rangeEnd)}`;
        }
        if (rangeStart) return `Date: from ${formatDate(rangeStart)}`;
        if (rangeEnd) return `Date: until ${formatDate(rangeEnd)}`;
        return 'Date: Range';
      default:
        return 'Date: All';
    }
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilterDropdown, setActiveFilterDropdown] = useState(null);

  const [openCardAssigneeDropdown, setOpenCardAssigneeDropdown] = useState(null);
  const [assigneeSearchQuery, setAssigneeSearchQuery] = useState('');
  const [cardAssigneePos, setCardAssigneePos] = useState({ top: 0, left: 0 });
  const [openCardPriorityDropdown, setOpenCardPriorityDropdown] = useState(null);
  // Drawing hundreds of draggable cards at once freezes the browser, so each column shows
  // a page of cards and "Show more" adds the next page.
  const CARD_PAGE = 50;
  const [columnLimits, setColumnLimits] = useState({});
  const limitFor = (col) => columnLimits[col] || CARD_PAGE;
  const [cardPriorityPos, setCardPriorityPos] = useState({ top: 0, left: 0 });
  // Reschedule: clicking a card's date opens a small calendar to move the task to another day.
  const [openCardDateDropdown, setOpenCardDateDropdown] = useState(null);
  const [cardDatePos, setCardDatePos] = useState({ top: 0, left: 0 });

  const [openSubtasksPopover, setOpenSubtasksPopover] = useState(null);
  const [subtaskPos, setSubtaskPos] = useState({ top: 0, left: 0 });
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [expandedSubtaskCardKeys, setExpandedSubtaskCardKeys] = useState([]);

  const handleOpenSubtasksPopover = (e, cardKey) => {
    e.stopPropagation();
    if (openSubtasksPopover === cardKey) {
      setOpenSubtasksPopover(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const popupWidth = 280;
    const popupHeight = 280;
    let leftPos = rect.right + 10;
    if (leftPos + popupWidth > window.innerWidth) {
      leftPos = Math.max(10, rect.left - popupWidth - 10);
    }
    let topPos = rect.top - 10;
    if (topPos + popupHeight > window.innerHeight) {
      topPos = Math.max(10, window.innerHeight - popupHeight - 10);
    }
    setSubtaskPos({ top: topPos, left: leftPos });
    setOpenSubtasksPopover(cardKey);
    setNewSubtaskTitle('');
  };

  const handleToggleCardSubtask = async (cardKey, subtaskId) => {
    setAllRawIssues(prev => prev.map(issue => {
      if (issue.issue_key === cardKey || issue.key === cardKey) {
        let rawSt = issue.subtasks;
        if (typeof rawSt === 'string') {
          try { rawSt = JSON.parse(rawSt); } catch (e) { rawSt = []; }
        }
        if (!Array.isArray(rawSt)) rawSt = [];
        const updatedSt = rawSt.map(st => st.id === subtaskId ? { ...st, completed: !st.completed } : st);
        fetch(`${API_BASE_URL}/it-kanban/issues/${cardKey}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subtasks: JSON.stringify(updatedSt) })
        }).catch(err => console.error('Failed to update subtask:', err));

        return { ...issue, subtasks: updatedSt };
      }
      return issue;
    }));
  };

  const handleAddCardSubtask = async (cardKey) => {
    if (!newSubtaskTitle.trim()) return;
    const newTitle = newSubtaskTitle.trim();
    setNewSubtaskTitle('');

    setAllRawIssues(prev => prev.map(issue => {
      if (issue.issue_key === cardKey || issue.key === cardKey) {
        let rawSt = issue.subtasks;
        if (typeof rawSt === 'string') {
          try { rawSt = JSON.parse(rawSt); } catch (e) { rawSt = []; }
        }
        if (!Array.isArray(rawSt)) rawSt = [];
        const updatedSt = [...rawSt, { id: Date.now(), title: newTitle, completed: false }];
        fetch(`${API_BASE_URL}/it-kanban/issues/${cardKey}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subtasks: JSON.stringify(updatedSt) })
        }).catch(err => console.error('Failed to add subtask:', err));

        return { ...issue, subtasks: updatedSt };
      }
      return issue;
    }));
  };

  const handleOpenCardPriority = (e, cardKey) => {
    e.stopPropagation();
    if (openCardPriorityDropdown === cardKey) {
      setOpenCardPriorityDropdown(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const popupWidth = 160;
    const popupHeight = 130;
    let leftPos = rect.left;
    if (leftPos + popupWidth > window.innerWidth) {
      leftPos = Math.max(10, window.innerWidth - popupWidth - 10);
    }
    let topPos = rect.bottom + 6;
    if (topPos + popupHeight > window.innerHeight) {
      topPos = Math.max(10, rect.top - popupHeight - 6);
    }
    setCardPriorityPos({ top: topPos, left: leftPos });
    setOpenCardAssigneeDropdown(null);
    setOpenCardPriorityDropdown(cardKey);
  };

  const handleOpenCardDate = (e, cardKey) => {
    e.stopPropagation();
    if (openCardDateDropdown === cardKey) {
      setOpenCardDateDropdown(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const popupWidth = 250;
    const popupHeight = 250;
    let leftPos = rect.right - popupWidth;
    if (leftPos < 10) leftPos = 10;
    if (leftPos + popupWidth > window.innerWidth) leftPos = Math.max(10, window.innerWidth - popupWidth - 10);
    let topPos = rect.bottom + 6;
    if (topPos + popupHeight > window.innerHeight) topPos = Math.max(10, rect.top - popupHeight - 6);
    setCardDatePos({ top: topPos, left: leftPos });
    setOpenCardAssigneeDropdown(null);
    setOpenCardPriorityDropdown(null);
    setOpenCardDateDropdown(cardKey);
  };

  // Moves a task to another day. The change is recorded in the ticket's History, and the
  // on-time check uses the new date from then on.
  const handleRescheduleCard = (card, newDate) => {
    setOpenCardDateDropdown(null);
    if (!newDate) return;
    const current = getIssueDateParts(card.due_date || card.start_date);
    if (current === newDate) return;
    const label = new Date(`${newDate}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });

    if (card.isSubtask) {
      const parent = allRawIssues.find(i => (i.issue_key === card.parentKey || i.key === card.parentKey));
      if (!parent) return;
      let curSt = parent.subtasks;
      if (typeof curSt === 'string') {
        try { curSt = JSON.parse(curSt); } catch (err) { curSt = []; }
      }
      const updated = (Array.isArray(curSt) ? curSt : []).map(st => String(st.id) === String(card.subtaskId) ? { ...st, due_date: newDate } : st);
      updateIssue(card.parentKey, { subtasks: updated });
      showSuccessToast(`${card.key} moved to ${label}`);
      return;
    }

    const updates = { due_date: newDate };
    // A start date after the new due date would be invalid, so it moves with it.
    const start = getIssueDateParts(card.start_date);
    if (start && start > newDate) updates.start_date = newDate;
    updateIssue(card.key, updates);
    showSuccessToast(`${card.key} moved to ${label}`);
  };

  const handleUpdateCardPriority = (card, priority) => {
    setOpenCardPriorityDropdown(null);
    if (card.priority === priority) return;

    // A subtask card's priority lives in its parent's subtasks list, not in its own row.
    if (card.isSubtask) {
      const parent = allRawIssues.find(i => (i.issue_key === card.parentKey || i.key === card.parentKey));
      if (!parent) return;
      let curSt = parent.subtasks;
      if (typeof curSt === 'string') {
        try { curSt = JSON.parse(curSt); } catch (err) { curSt = []; }
      }
      const updated = (Array.isArray(curSt) ? curSt : []).map(s => String(s.id) === String(card.subtaskId) ? { ...s, priority } : s);
      updateIssue(card.parentKey, { subtasks: updated });
      return;
    }

    updateIssue(card.key, { priority });
  };

  const handleOpenCardAssignee = (e, cardKey) => {
    e.stopPropagation();
    if (openCardAssigneeDropdown === cardKey) {
      setOpenCardAssigneeDropdown(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const popupWidth = 260;
    const popupHeight = 320;
    let leftPos = rect.right + 10;
    if (leftPos + popupWidth > window.innerWidth) {
      leftPos = Math.max(10, rect.left - popupWidth - 10);
    }
    let topPos = rect.top - 10;
    if (topPos + popupHeight > window.innerHeight) {
      topPos = Math.max(10, window.innerHeight - popupHeight - 10);
    }
    setCardAssigneePos({ top: topPos, left: leftPos });
    setOpenCardAssigneeDropdown(cardKey);
    setAssigneeSearchQuery('');
  };

  const handleUpdateCardAssignee = async (issueKey, newAssignee, card = null) => {
    const normAssignee = (!newAssignee || newAssignee === 'Unassigned' || newAssignee === 'Automatic') ? 'Unassigned' : newAssignee;

    if (card && card.isSubtask) {
      setOpenCardAssigneeDropdown(null);
      const parent = allRawIssues.find(i => (i.issue_key === card.parentKey || i.key === card.parentKey));
      if (parent) {
        let curSt = parent.subtasks;
        if (typeof curSt === 'string') {
          try { curSt = JSON.parse(curSt); } catch (e) { curSt = []; }
        }
        const updated = (Array.isArray(curSt) ? curSt : []).map(s =>
          String(s.id) === String(card.subtaskId) ? { ...s, assignee: normAssignee } : s
        );
        updateIssue(card.parentKey, { subtasks: updated });
        showSuccessToast(normAssignee === 'Unassigned' ? 'Subtask unassigned' : `Assigned subtask to ${normAssignee}`);
      }
      return;
    }

    // 1. Optimistically update both allRawIssues and boardData immediately
    setAllRawIssues(prev => prev.map(t => (t.issue_key === issueKey || t.key === issueKey) ? { ...t, assignee: normAssignee } : t));
    setBoardData(prev => {
      const next = { ...prev };
      for (const col of Object.keys(next)) {
        next[col] = next[col].map(c => (c.key === issueKey || c.issue_key === issueKey) ? { ...c, assignee: normAssignee } : c);
      }
      return next;
    });
    setOpenCardAssigneeDropdown(null);

    try {
      const res = await fetch(`${API_BASE_URL}/it-kanban/issues/${issueKey}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-user-name': user ? (`${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username) : (username || 'System')
        },
        body: JSON.stringify({ assignee: normAssignee })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        fetchKanbanData(); // Revert optimistic change if server rejected
        showErrorToast(data.error || 'Update rejected by the server');
      } else {
        showSuccessToast(normAssignee === 'Unassigned' ? 'Task unassigned successfully' : `Assigned to ${normAssignee}`);
        fetchKanbanData();
      }
    } catch (err) {
      console.error('Failed to update assignee', err);
      fetchKanbanData();
      showErrorToast('Failed to update assignee');
    }
  };

  useLiveRefresh(['work'], () => fetchKanbanData());

  const issuesGate = useRef({ loaded: false });
  const fetchKanbanData = () => {
    const bust = Date.now();
    const deptParam = 'ALL';
    const roleParam = encodeURIComponent(user?.role || designation || '');
    // Which sprints are running determines what the board is allowed to show.
    fetch(`${API_BASE_URL}/sprints?lite=true&department=${encodeURIComponent(deptParam)}&role=${roleParam}&_t=${bust}`, { cache: 'no-store' })
      .then(res => res.json())
      .then(data => {
        const running = data.activeSprints || (data.activeSprint ? [data.activeSprint] : []);
        setActiveSprints(running);
        setAllSprints(data.sprints || []);
      })
      .catch(err => console.error('Error fetching active sprints:', err));

    // Cards appear as each page of tickets arrives instead of after the whole list.
    loadIssuesProgressively(API_BASE_URL, (rows) => setAllRawIssues(rows), { gate: issuesGate.current })
      .catch(err => console.error('Error fetching kanban data:', err));
  };

  useEffect(() => {
    fetchKanbanData();

    // Fetch projects list for filter dropdown across all projects
    fetch(`${API_BASE_URL}/projects`)
      .then(res => res.json())
      .then(data => {
        const list = Array.isArray(data?.data) ? data.data : (Array.isArray(data) ? data : []);
        setProjectsList(list);
      })
      .catch(err => console.error('Error fetching projects for kanban filter:', err));

    // Fetch users list for assignee filter
    fetch(API_BASE_URL + '/users' + (currentDept === 'Sales' ? '?limit=1000' : ''))
      .then(res => res.json())
      .then(data => {
        const list = Array.isArray(data?.value) ? data.value : (Array.isArray(data) ? data : []);
        // The Sales board lists only the Sales team, never people from other departments.
        if (currentDept !== 'Sales') { setUsersList(list); return; }
        // Sales board: people in the Sales department plus everyone on a Sales team created in Admin.
        const inSalesDept = (u) => /sales/i.test(String(u.department || ''));
        setUsersList(list.filter(inSalesDept));
        fetch(API_BASE_URL + '/teams')
          .then(r => r.json())
          .then(async (teams) => {
            const salesTeams = (Array.isArray(teams) ? teams : []).filter(t => /sales/i.test(String(t.name || '')) || /sales/i.test(String(t.department_name || '')));
            const ids = new Set();
            salesTeams.forEach(t => { if (t.manager_id) ids.add(Number(t.manager_id)); });
            await Promise.all(salesTeams.map(t => fetch(API_BASE_URL + '/teams/' + t.id + '/members').then(r => r.json()).then(m => (Array.isArray(m) ? m : []).forEach(x => ids.add(Number(x.user_id)))).catch(() => { })));
            if (ids.size) setUsersList(list.filter(u => inSalesDept(u) || ids.has(Number(u.id))));
          })
          .catch(() => { });
      })
      .catch(err => console.error('Error fetching users for kanban filter:', err));
  }, [currentDept, isManager, user?.role, designation]);

  // Proof of work / sign-off comments are saved by the server; reload so they show up.
  useEffect(() => {
    const onProof = () => fetchKanbanData();
    window.addEventListener('crm-issue-proof-saved', onProof);
    return () => window.removeEventListener('crm-issue-proof-saved', onProof);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const projectNameById = React.useMemo(
    () => new Map(projectsList.map(p => [Number(p.id), p.name || p.title || ''])),
    [projectsList]
  );

  const sprintById = React.useMemo(
    () => new Map([...allSprints, ...activeSprints].map(sp => [Number(sp.id), sp])),
    [allSprints, activeSprints]
  );

  const itUsersList = React.useMemo(() => {
    const SYSTEM_DUMMY_USERNAMES = ['admin', 'leads', 'deals', 'sales', 'marketing', 'it', 'accounting'];
    return usersList.filter(u => {
      const un = (u.username || '').toLowerCase();
      if (SYSTEM_DUMMY_USERNAMES.includes(un)) return false;
      return true;
    });
  }, [usersList, currentDept]);

  // Re-build board data whenever issues or filters change
  useEffect(() => {
    const newBoard = {};
    columnOrder.forEach(col => {
      newBoard[col] = [];
    });

    // Full transparency: show all tasks without department partition
    let filtered = [...allRawIssues];

    // Board shows ONLY tasks in running sprint(s); backlog tasks remain in Backlog view
    const deptActiveSprints = activeSprints;

    if (deptActiveSprints.length > 0) {
      const runningIds = new Set(deptActiveSprints.map(s => Number(s.id)));
      // Meetings show on the board even when they aren't in a running sprint (no project/sprint
      // chosen, or a planned one). Once done, they stay for 14 days so DONE doesn't fill up forever.
      const recentDone = Date.now() - 14 * 86400000;
      const isBoardMeeting = (issue) => String(issue.type || '').toLowerCase() === 'meeting'
        && (!isDoneStatus(issue.status) || new Date(issue.updated_at || issue.created_at || 0).getTime() >= recentDone);
      filtered = filtered.filter(issue =>
        (Boolean(issue.sprint_id) && (
          runningIds.has(Number(issue.sprint_id)) ||
          issue.sprint_status === 'Active'
        )) || isPendingInEndedSprint(issue) || isBoardMeeting(issue)
      );
    }

    if (selectedProjectId !== 'ALL') {
      filtered = filtered.filter(issue => Number(issue.project_id) === Number(selectedProjectId));
    }
    if (selectedType !== 'ALL') {
      filtered = filtered.filter(issue => issue.type === selectedType);
    }
    if (selectedStatus !== 'ALL') {
      filtered = filtered.filter(issue => (issue.status || 'TO DO').toUpperCase() === selectedStatus.toUpperCase());
    }
    if (selectedPriority !== 'ALL') {
      filtered = filtered.filter(issue => issue.priority === selectedPriority);
    }
    if (selectedLabels.length > 0) {
      filtered = filtered.filter(issueHasSelectedLabel);
    }
    if (dateFilter !== 'ALL') {
      const todayStr = getTodayStr();
      const tomorrowStr = getTomorrowStr();
      const { start: weekStart, end: weekEnd } = getThisWeekRange();
      const { start: monthStart, end: monthEnd } = getThisMonthRange();

      filtered = filtered.filter(issue => {
        const startStr = getIssueDateParts(issue.start_date);
        const dueStr = getIssueDateParts(issue.due_date);
        const hasAnyDate = Boolean(startStr || dueStr);

        if (dateFilter === 'NO_DATE') {
          return !hasAnyDate;
        }

        if (dateFilter === 'OVERDUE') {
          if (isDoneStatus(issue.status)) return false;
          return issue.due_date && isPastDate(issue.due_date);
        }

        if (!hasAnyDate) return false;

        const minDate = startStr && dueStr ? (startStr <= dueStr ? startStr : dueStr) : (startStr || dueStr);
        const maxDate = startStr && dueStr ? (startStr <= dueStr ? dueStr : startStr) : (dueStr || startStr);

        if (dateFilter === 'TODAY') {
          return minDate <= todayStr && todayStr <= maxDate;
        }
        if (dateFilter === 'TOMORROW') {
          return minDate <= tomorrowStr && tomorrowStr <= maxDate;
        }
        if (dateFilter === 'THIS_WEEK') {
          return minDate <= weekEnd && maxDate >= weekStart;
        }
        if (dateFilter === 'THIS_MONTH') {
          return minDate <= monthEnd && maxDate >= monthStart;
        }
        if (dateFilter === 'EXACT') {
          if (!exactDate) return true;
          return minDate <= exactDate && exactDate <= maxDate;
        }
        if (dateFilter === 'RANGE') {
          if (!rangeStart && !rangeEnd) return true;
          const rStart = rangeStart || '1970-01-01';
          const rEnd = rangeEnd || '2999-12-31';
          return minDate <= rEnd && maxDate >= rStart;
        }

        return true;
      });
    }
    // Whether a stored person name is one of the people picked in the Assignee filter.
    const isPicked = (name) => {
      const n = normalizePerson(name);
      if (!hasOwner(n)) return false;
      return selectedAssignees.some(a => {
        if (a === 'UNASSIGNED') return false;
        const aLower = normalizePerson(a);
        return n === aLower || (aLower.includes(' ') && n.includes(aLower));
      });
    };
    if (selectedAssignees.length > 0) {
      filtered = filtered.filter(issue => {
        const isUnassigned = !issue.assignee || issue.assignee === 'Unassigned' || issue.assignee === 'Automatic';
        if (selectedAssignees.includes('UNASSIGNED') && isUnassigned) return true;
        // In Testing the ticket is on both boards: the developer's (in Testing) and the tester's.
        return isPicked(issue.assignee) || isPicked(issue.reporter) || isPicked(testerOf(issue));
      });
    }

    const isPersonMatch = (personString) => {
      if (!personString) return false;
      const pNorm = normalizePerson(personString);
      if (!pNorm || pNorm === 'unassigned' || pNorm === 'automatic' || pNorm === 'none') return false;

      // 1. Exact match against myIdentities
      if (myIdentities.includes(pNorm)) return true;

      // 2. Multi-word or full-term substring match (e.g. "Purvesh Patil (Tester)" contains "purvesh patil")
      // NEVER match an isolated surname like "patil", which collides with other colleagues!
      for (const term of myIdentities) {
        if (term.includes(' ') || term === username?.toLowerCase() || (user?.email && term === user.email.toLowerCase())) {
          if (pNorm.includes(term)) return true;
        }
      }

      return false;
    };

    const isAssignedToMe = (issue) => {
      // A ticket is the tester's only while it is in Testing (and once closed, as tested work);
      // a failed ticket back in progress is the developer's again. Testers also see tickets
      // in Testing that nobody has been picked to test yet.
      const testing = isTestingStatus(issue.status);
      return isPersonMatch(issue.assignee) || isPersonMatch(issue.reporter)
        || (isPersonMatch(issue.tester) && (testing || isDoneStatus(issue.status)))
        || (isTester && testing && !hasOwner(issue.tester));
    };

    // Everyone sees all tasks, unassigned included, so anyone can pick up work or hand it
    // to a colleague. "Only My Tasks" narrows the board to their own.
    const shouldFilterOnlyMy = onlyMyIssues && selectedAssignees.length === 0;
    if (shouldFilterOnlyMy) {
      filtered = filtered.filter(issue => isAssignedToMe(issue));
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(issue =>
        (issue.title && issue.title.toLowerCase().includes(q)) ||
        (issue.issue_key && issue.issue_key.toLowerCase().includes(q)) ||
        (issue.assignee && issue.assignee.toLowerCase().includes(q)) ||
        (issue.reporter && issue.reporter.toLowerCase().includes(q))
      );
    }

    filtered.forEach(issue => {
      // A ticket in Testing is the tester's work on the tester's board (To Do / In Progress /
      // Done there) and stays in Testing on the developer's. The board is someone's when the
      // Assignee filter picks them, or it is your own with "Only My Tasks" (testers always).
      const inTesting = isTestingStatus(issue.status);
      let testView = false;
      if (inTesting && selectedAssignees.length > 0) {
        testView = isPicked(testerOf(issue)) && !isPicked(issue.assignee);
      } else if (inTesting && isTester) {
        if (hasOwner(issue.tester) && !isPersonMatch(issue.tester)) return; // another tester's
        testView = true;
      } else if (inTesting && shouldFilterOnlyMy) {
        testView = isPersonMatch(testerOf(issue)) && !isPersonMatch(issue.assignee);
      }
      const want = testView ? testerColumnOf(issue) : (issue.status || 'TO DO').toUpperCase();
      const col = testView ? (Object.keys(newBoard).find(c => colId(c) === colId(want)) || want) : want;
      const targetCol = newBoard[col] ? col : 'TO DO';
      newBoard[targetCol].push({
        ...issue,
        testView,
        key: issue.issue_key,
        title: issue.title,
        type: issue.type,
        priority: issue.priority,
        status: issue.status,
        assignee: issue.assignee,
        reporter: issue.reporter,
        team: issue.team,
        team_id: issue.team_id,
        sprint: issue.sprint,
        due_date: issue.due_date,
        start_date: issue.start_date,
        created_at: issue.created_at,
        description: issue.description,
        subtasks: issue.subtasks,
        linked_issues: issue.linked_issues,
        comments: issue.comments,
        project_id: issue.project_id
      });
    });

    // Also populate subtasks as individual cards on the Kanban board, belonging to their parent task
    const todayStr = getTodayStr();
    const tomorrowStr = getTomorrowStr();
    const { start: weekStart, end: weekEnd } = getThisWeekRange();
    const { start: monthStart, end: monthEnd } = getThisMonthRange();

    allRawIssues.forEach(issue => {
      // Check sprint membership if active sprints exist - only subtasks belonging to active sprint tasks
      if (deptActiveSprints.length > 0) {
        const runningIds = new Set(deptActiveSprints.map(s => Number(s.id)));
        const inActiveSprint = (Boolean(issue.sprint_id) && (
          runningIds.has(Number(issue.sprint_id)) ||
          issue.sprint_status === 'Active'
        )) || isPendingInEndedSprint(issue);
        if (!inActiveSprint) return;
      }
      if (selectedProjectId !== 'ALL' && Number(issue.project_id) !== Number(selectedProjectId)) {
        return;
      }
      if (selectedType !== 'ALL' && selectedType !== 'Task') {
        return;
      }

      let rawSt = issue.subtasks;
      if (typeof rawSt === 'string') {
        try { rawSt = JSON.parse(rawSt); } catch (e) { rawSt = []; }
      }
      if (!Array.isArray(rawSt) || rawSt.length === 0) return;

      // Subtasks follow their parent ticket's labels.
      if (selectedLabels.length > 0 && !issueHasSelectedLabel(issue)) return;

      rawSt.forEach((st, idx) => {
        const stStatus = (st.completed ? 'DONE' : (st.status || 'TO DO')).toUpperCase();
        if (selectedStatus !== 'ALL' && stStatus !== selectedStatus.toUpperCase()) {
          return;
        }
        if (selectedPriority !== 'ALL' && (st.priority || 'Medium') !== selectedPriority) {
          return;
        }

        const stAssignee = st.assignee || 'Unassigned';
        if (selectedAssignees.length > 0) {
          const isUnass = !stAssignee || stAssignee === 'Unassigned' || stAssignee === 'Automatic';
          if (!selectedAssignees.includes('UNASSIGNED') && isUnass) return;
          const matches = (selectedAssignees.includes('UNASSIGNED') && isUnass) ||
            selectedAssignees.some(a => {
              if (a === 'UNASSIGNED') return false;
              const aLower = normalizePerson(a);
              const assLower = normalizePerson(stAssignee);
              const repLower = normalizePerson(issue.reporter);
              const matchAss = assLower === aLower || (aLower.includes(' ') && assLower.includes(aLower));
              const matchRep = repLower === aLower || (aLower.includes(' ') && repLower.includes(aLower));
              return matchAss || matchRep;
            });
          if (!matches) return;
        }

        const isStAssignedToMe = (stAss) => {
          return isPersonMatch(stAss) || isPersonMatch(issue.reporter);
        };

        const shouldFilterOnlyMy = onlyMyIssues && selectedAssignees.length === 0;
        if (shouldFilterOnlyMy && !isStAssignedToMe(stAssignee)) return;

        const stKey = st.subtaskKey || `${issue.issue_key || issue.key}-${idx + 1}`;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matches =
            (st.title && st.title.toLowerCase().includes(q)) ||
            stKey.toLowerCase().includes(q) ||
            (stAssignee && stAssignee.toLowerCase().includes(q)) ||
            (issue.reporter && issue.reporter.toLowerCase().includes(q)) ||
            (issue.issue_key && issue.issue_key.toLowerCase().includes(q)) ||
            (issue.title && issue.title.toLowerCase().includes(q));
          if (!matches) return;
        }

        const stStart = st.start_date || issue.start_date;
        const stDue = st.due_date || issue.due_date;
        if (dateFilter !== 'ALL') {
          const startStr = getIssueDateParts(stStart);
          const dueStr = getIssueDateParts(stDue);
          const hasAnyDate = Boolean(startStr || dueStr);

          if (dateFilter === 'NO_DATE' && hasAnyDate) return;
          if (dateFilter === 'OVERDUE') {
            if (isDoneStatus(stStatus)) return;
            if (!stDue || !isPastDate(stDue)) return;
          }
          if (dateFilter !== 'NO_DATE' && dateFilter !== 'OVERDUE') {
            if (!hasAnyDate) return;
            const minDate = startStr && dueStr ? (startStr <= dueStr ? startStr : dueStr) : (startStr || dueStr);
            const maxDate = startStr && dueStr ? (startStr <= dueStr ? dueStr : startStr) : (dueStr || startStr);
            if (dateFilter === 'TODAY' && !(minDate <= todayStr && todayStr <= maxDate)) return;
            if (dateFilter === 'TOMORROW' && !(minDate <= tomorrowStr && tomorrowStr <= maxDate)) return;
            if (dateFilter === 'THIS_WEEK' && !(minDate <= weekEnd && maxDate >= weekStart)) return;
            if (dateFilter === 'THIS_MONTH' && !(minDate <= monthEnd && maxDate >= monthStart)) return;
            if (dateFilter === 'EXACT' && exactDate && !(minDate <= exactDate && exactDate <= maxDate)) return;
            if (dateFilter === 'RANGE' && (rangeStart || rangeEnd)) {
              const rStart = rangeStart || '1970-01-01';
              const rEnd = rangeEnd || '2999-12-31';
              if (!(minDate <= rEnd && maxDate >= rStart)) return;
            }
          }
        }

        const targetCol = newBoard[stStatus] ? stStatus : (newBoard['TO DO'] ? 'TO DO' : (columnOrder[0] || 'TO DO'));
        newBoard[targetCol].push({
          ...issue,
          id: `subtask-${st.id || idx}`,
          key: stKey,
          issue_key: stKey,
          subtaskId: st.id,
          isSubtask: true,
          parentKey: issue.issue_key || issue.key,
          parentTitle: issue.title,
          // A subtask card shows the subtask's own clock, not the main task's it was copied from.
          is_timer_running: false,
          timer_start_time: null,
          timer_owner: null,
          title: st.title,
          type: 'Task',
          priority: st.priority || 'Medium',
          status: stStatus,
          assignee: stAssignee,
          reporter: issue.reporter,
          subtasks: [],
          description: st.description || '',
          created_at: st.created_at || issue.created_at,
          due_date: stDue,
          start_date: stStart
        });
      });
    });

    // Sort cards in each column by the date shown on the card, earliest first (1st → 30th),
    // so the board reads in calendar order. Undated cards go last.
    const cardSortDate = (c) =>
      getIssueDateParts(c.due_date || c.dueDate) || getIssueDateParts(c.start_date) || getIssueEffectiveDateStr(c);
    Object.keys(newBoard).forEach(col => {
      newBoard[col].sort((a, b) => {
        const dateA = cardSortDate(a);
        const dateB = cardSortDate(b);
        if (dateA && dateB && dateA !== dateB) {
          return dateA.localeCompare(dateB);
        }
        if (dateA && !dateB) return -1;
        if (!dateA && dateB) return 1;

        const timeA = a.created_at ? new Date(a.created_at).getTime() : (Number(a.id) || 0);
        const timeB = b.created_at ? new Date(b.created_at).getTime() : (Number(b.id) || 0);
        if (timeA && timeB && timeA !== timeB) {
          return timeA - timeB;
        }

        return (Number(a.id) || 0) - (Number(b.id) || 0);
      });
    });

    setBoardData(newBoard);
  }, [allRawIssues, activeSprints, columnOrder, selectedProjectId, selectedType, selectedStatus, selectedPriority, selectedLabels, selectedAssignees, onlyMyIssues, isManager, isTester, userSearchTerms, myIdentities, searchQuery, username, dateFilter, exactDate, rangeStart, rangeEnd]);

  // Opens a ticket straight from a URL like ...&/kanban?ticketKey=MKT-104, which is how
  // notifications deep-link. Depends on location.search so clicking a notification while
  // already on this board still opens the ticket.
  // The link is used once: after opening, ticketKey is taken off the address, so later board
  // updates (any click, filter, live refresh) and a page refresh don't keep reopening it.
  useEffect(() => {
    const params = new URLSearchParams(location.search || window.location.search);
    const ticketKey = params.get('ticketKey');
    if (!ticketKey) return;
    const allIssues = Object.values(boardData).flat();
    if (allIssues.length === 0) return; // wait until the board has loaded
    if (allIssues.some(t => t.key === ticketKey || t.issue_key === ticketKey)) {
      setSelectedIssue(ticketKey);
    }
    params.delete('ticketKey');
    const qs = params.toString();
    navigate(`${location.pathname}${qs ? `?${qs}` : ''}`, { replace: true });
  }, [boardData, location.search, location.pathname, navigate]);





  useEffect(() => {
    localStorage.setItem(`${currentDept}_kanbanColumnOrder`, JSON.stringify(columnOrder));
  }, [columnOrder, currentDept]);
  const [selectedIssue, setSelectedIssue] = useState(null);
  const [selectedSubtaskKey, setSelectedSubtaskKey] = useState(null);
  // Moving a card to In Review / Done needs proof: open that ticket with a proof box in it.
  const [proofRequest, setProofRequest] = useState(null);
  useEffect(() => {
    const onNeeded = (e) => {
      const d = e.detail || {};
      if (!d.issueKey || bulkMovingRef.current) return;
      d.handled = true;
      setSelectedSubtaskKey(null);
      setSelectedIssue(d.issueKey);
      setProofRequest(d);
    };
    window.addEventListener('crm-proof-needed', onNeeded);
    return () => window.removeEventListener('crm-proof-needed', onNeeded);
  }, []);
  const [isCreateDrawerOpen, setIsCreateDrawerOpen] = useState(false);
  const [isKanbanConfigOpen, setIsKanbanConfigOpen] = useState(false);

  // Time Tracking Modal State
  const [isTimeTrackingModalOpen, setIsTimeTrackingModalOpen] = useState(false);
  const [timeTrackingTask, setTimeTrackingTask] = useState(null);
  // "Who will test this?": { issueKey, title, assignee, tester, moving, status }
  const [testerPick, setTesterPick] = useState(null);
  const handleTesterPicked = (name) => {
    const pick = testerPick;
    setTesterPick(null);
    if (!pick || !name) return;
    updateIssue(pick.issueKey, pick.moving ? { status: pick.status, tester: name } : { tester: name });
  };
  const [pendingDragResult, setPendingDragResult] = useState(null);
  const [createDrawerInitialStatus, setCreateDrawerInitialStatus] = useState(null);
  const [createDrawerInitialSummary, setCreateDrawerInitialSummary] = useState('');

  // Inline creation states
  const [activeCreateColumn, setActiveCreateColumn] = useState(null);
  const [newIssueTitle, setNewIssueTitle] = useState('');
  const [newIssueType, setNewIssueType] = useState('Task');
  const [newIssueAssignee, setNewIssueAssignee] = useState('Unassigned');
  const [newIssueDueDate, setNewIssueDueDate] = useState('');
  const [newIssueProjectId, setNewIssueProjectId] = useState('');
  const [inlineAssigneeSearch, setInlineAssigneeSearch] = useState('');
  const [openInlineDropdown, setOpenInlineDropdown] = useState(null);
  const [newIssueSprintId, setNewIssueSprintId] = useState('');
  const [newIssueLabels, setNewIssueLabels] = useState([]);
  const [inlineProjectSearch, setInlineProjectSearch] = useState('');
  const [inlineLabelSearch, setInlineLabelSearch] = useState('');
  const [labelOptions, setLabelOptions] = useState([]);

  // A sprint that belongs to a project decides the ticket's project on the server, so the
  // two pickers stay in step: choosing one moves the other to a matching value.
  const sprintFitsProject = (s, projectId) => !s || s.project_id == null || !projectId || Number(s.project_id) === Number(projectId);

  const chooseInlineSprint = (sprintId) => {
    setNewIssueSprintId(sprintId);
    const s = activeSprints.find(sp => Number(sp.id) === Number(sprintId));
    if (s && s.project_id != null) setNewIssueProjectId(s.project_id);
  };

  const chooseInlineProject = (projectId) => {
    setNewIssueProjectId(projectId);
    const current = activeSprints.find(sp => Number(sp.id) === Number(newIssueSprintId));
    if (current && sprintFitsProject(current, projectId)) return;
    const match = activeSprints.find(sp => projectId && Number(sp.project_id) === Number(projectId))
      || activeSprints.find(sp => sp.project_id == null);
    setNewIssueSprintId(match ? match.id : '');
  };

  const handleOpenInlineCreate = (col) => {
    setActiveCreateColumn(col);
    setNewIssueTitle('');
    setNewIssueType('Task');
    setNewIssueAssignee('Unassigned');
    setNewIssueDueDate('');
    setInlineAssigneeSearch('');
    setInlineProjectSearch('');
    setInlineLabelSearch('');
    setNewIssueLabels([]);
    setOpenInlineDropdown(null);
    const projectId = selectedProjectId !== 'ALL' ? selectedProjectId : '';
    const sprint = (projectId && activeSprints.find(sp => Number(sp.project_id) === Number(projectId)))
      || activeSprints.find(sp => sprintFitsProject(sp, projectId))
      || null;
    setNewIssueSprintId(sprint ? sprint.id : '');
    setNewIssueProjectId(projectId || (sprint && sprint.project_id != null ? sprint.project_id : ''));
    if (labelOptions.length === 0) {
      fetch(`${API_BASE_URL}/it-kanban/labels?department=${encodeURIComponent(currentDept)}`)
        .then(res => res.json())
        .then(data => setLabelOptions(Array.isArray(data) ? data.map(l => l.label).filter(l => l && !HIDDEN_CARD_LABELS.has(l.toLowerCase())) : []))
        .catch(() => { });
    }
  };

  const handleExpandToDrawer = (col) => {
    setCreateDrawerInitialStatus(col);
    setCreateDrawerInitialSummary(newIssueTitle);
    setActiveCreateColumn(null);
    setOpenInlineDropdown(null);
    setIsCreateDrawerOpen(true);
  };

  // Close creation widget on clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (activeCreateColumn && !e.target.closest('.inline-create-box') && !e.target.closest('.create-trigger-btn')) {
        setActiveCreateColumn(null);
        setOpenInlineDropdown(null);
      }
      // Close the open filter on any click outside it. (Matching any ".relative" ancestor
      // kept it open almost everywhere, since most of the page sits inside one.)
      if (activeFilterDropdown && !e.target.closest(`[data-filter-dropdown="${activeFilterDropdown}"]`)) {
        setActiveFilterDropdown(null);
      }
      if (openCardAssigneeDropdown && !e.target.closest('.card-assignee-dropdown')) {
        setOpenCardAssigneeDropdown(null);
      }
      if (openCardPriorityDropdown && !e.target.closest('.card-priority-dropdown')) {
        setOpenCardPriorityDropdown(null);
      }
      if (openCardDateDropdown && !e.target.closest('.card-date-dropdown')) {
        setOpenCardDateDropdown(null);
      }
      if (openSubtasksPopover && !e.target.closest('.card-subtask-popover')) {
        setOpenSubtasksPopover(null);
      }
      if (showSprintDetails && !e.target.closest('.sprint-details-popover')) {
        setShowSprintDetails(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [activeCreateColumn, activeFilterDropdown, openCardAssigneeDropdown, openCardPriorityDropdown, openCardDateDropdown, openSubtasksPopover, showSprintDetails]);


  const handleCreateInlineIssue = async (col) => {
    if (!newIssueTitle.trim()) return;

    const currentUserName = user ? (`${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username || user.name) : (username || 'Unassigned');
    // The server makes the creator the reporter when the work is assigned to someone else; otherwise none.
    const reporterVal = 'Unassigned';

    let assigneeVal = newIssueAssignee;
    if (!assigneeVal || assigneeVal === 'Automatic') {
      assigneeVal = currentUserName;
    }

    const targetProjectId = newIssueProjectId ? Number(newIssueProjectId) : null;
    const targetSprint = activeSprints.find(sp => Number(sp.id) === Number(newIssueSprintId)) || null;

    let cleanDueDate = null;
    if (newIssueDueDate && String(newIssueDueDate).trim()) {
      const s = String(newIssueDueDate).trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
        cleanDueDate = s.slice(0, 10);
      } else {
        const d = new Date(s);
        if (!isNaN(d.getTime())) {
          const year = d.getFullYear();
          const month = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          cleanDueDate = `${year}-${month}-${day}`;
        }
      }
    }

    try {
      const prefix = deptConfig.defaultPrefix;
      const res = await fetch(API_BASE_URL + '/it-kanban/issues', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-name': currentUserName,
          'x-user-id': user?.id || ''
        },
        body: JSON.stringify({
          title: newIssueTitle.trim(),
          type: newIssueType,
          status: col,
          assignee: assigneeVal,
          reporter: reporterVal,
          priority: 'Medium',
          department: currentDept,
          keyPrefix: prefix,
          project_id: targetProjectId,
          due_date: cleanDueDate,
          labels: newIssueLabels,
          sprint_id: targetSprint ? Number(targetSprint.id) : null
        })
      });
      const data = await res.json();
      if (!res.ok) {
        showErrorToast(data.error || 'Failed to create task');
        return;
      }

      showSuccessToast(`Task ${data.issue_key || 'created'} added to ${col}`);

      const rawItem = data.issue || {
        id: data.id,
        issue_key: data.issue_key,
        title: newIssueTitle.trim(),
        type: newIssueType,
        status: col,
        assignee: assigneeVal,
        reporter: reporterVal,
        priority: 'Medium',
        department: currentDept,
        project_id: targetProjectId,
        due_date: cleanDueDate,
        labels: newIssueLabels.length > 0 ? newIssueLabels : [currentDept],
        sprint: targetSprint ? targetSprint.name : null,
        sprint_id: targetSprint ? Number(targetSprint.id) : null,
        sprint_status: targetSprint ? 'Active' : null,
        subtasks: [],
        linked_issues: [],
        comments: [],
        created_at: new Date().toISOString()
      };

      const newCard = {
        ...rawItem,
        key: rawItem.issue_key || data.issue_key,
        issue_key: rawItem.issue_key || data.issue_key
      };

      // 1. Add to allRawIssues so that filters, drag-and-drop, and useEffect retain this card
      setAllRawIssues(prev => [newCard, ...prev.filter(i => (i.issue_key !== newCard.issue_key && i.key !== newCard.key))]);

      // 2. Optimistically add to boardData column
      setBoardData(prev => ({
        ...prev,
        [col]: [...(prev[col] || []).filter(c => (c.key !== newCard.key && c.issue_key !== newCard.issue_key)), newCard]
      }));

      // 3. Reset form states
      setNewIssueTitle('');
      setNewIssueType('Task');
      setNewIssueAssignee('Unassigned');
      setNewIssueDueDate('');
      setNewIssueLabels([]);
      setInlineAssigneeSearch('');
      setActiveCreateColumn(null);
      setOpenInlineDropdown(null);

      // 4. Fresh re-sync from database
      fetchKanbanData();

      window.dispatchEvent(new Event('crm-refresh-notifications'));
    } catch (err) {
      console.error('Failed to save inline task', err);
      showErrorToast('Failed to save inline task');
    }
  };


  const [isAddingColumn, setIsAddingColumn] = useState(false);
  const [newColumnName, setNewColumnName] = useState('');

  let selectedIssueData = null;
  if (selectedIssue) {
    const rawMatch = allRawIssues.find(i => !i.isSubtask && (i.issue_key === selectedIssue || i.key === selectedIssue));
    let cardMatch = null;
    Object.values(boardData).forEach(col => {
      const found = col.find(c => !c.isSubtask && (c.key === selectedIssue || c.issue_key === selectedIssue));
      if (found) cardMatch = found;
    });

    if (rawMatch || cardMatch) {
      const merged = { ...(rawMatch || {}), ...(cardMatch || {}) };
      // Always guarantee that the main issue's full subtasks array is preserved
      if (rawMatch && Array.isArray(rawMatch.subtasks) && rawMatch.subtasks.length > 0) {
        merged.subtasks = rawMatch.subtasks;
      }
      selectedIssueData = merged;
    }
  }


  const updateIssue = async (key, updates) => {
    // Only the reporter of a task may move it to DONE
    if (updates.status && String(updates.status).toUpperCase() === 'DONE') {
      const targetIssue = allRawIssues.find(i => i.issue_key === key || i.key === key);
      const rep = targetIssue?.reporter;
      if (!isUserTaskReporter(rep, user, myIdentities)) {
        Swal.fire({
          icon: 'warning',
          title: 'Only Reporter Can Mark Done',
          text: `Only the reporter of this task (${rep || 'Reporter'}) can move it to Done.`
        });
        return;
      }
    }

    // Optimistic update locally
    setBoardData(prev => {
      const next = { ...prev };
      let foundCol = null;
      let foundIdx = -1;

      // Find issue (must not be a subtask card)
      for (const col of Object.keys(next)) {
        const idx = next[col].findIndex(c => !c.isSubtask && (c.key === key || c.issue_key === key));
        if (idx !== -1) {
          foundCol = col;
          foundIdx = idx;
          break;
        }
      }

      if (foundCol && foundIdx !== -1) {
        const issue = next[foundCol][foundIdx];
        const updatedIssue = { ...issue, ...updates };

        // If status changed, move to new column
        if (updates.status && updates.status !== foundCol) {
          next[foundCol].splice(foundIdx, 1);
          if (!next[updates.status]) next[updates.status] = [];
          next[updates.status].push(updatedIssue);
        } else {
          next[foundCol][foundIdx] = updatedIssue;
        }

        // Update selectedIssueData reference if it's currently open
        if (selectedIssue === key) {
          // React will re-render and selectedIssueData will be computed correctly from boardData
        }
      }
      return next;
    });

    // Also keep allRawIssues synchronized with updates
    setAllRawIssues(prev => prev.map(t => (t.issue_key === key || t.key === key) ? { ...t, ...updates } : t));

    try {
      const res = await fetch(`${API_BASE_URL}/it-kanban/issues/${key}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          // Lets the server attribute this change to a person in the History tab.
          'x-user-name': user ? (`${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username) : (username || 'System')
        },
        body: JSON.stringify(updates)
      });

      if (res.ok) {
        window.dispatchEvent(new Event('crm-refresh-notifications'));
        const okData = await res.clone().json().catch(() => ({}));
        if (okData.pendingEstimate) {
          // The plan was above the limit: it is waiting for a manager, the ticket is unchanged.
          Swal.fire({ icon: 'info', title: 'Sent for approval', text: `${okData.pendingEstimate.requested} is more than 1.5× the standard for ${okData.pendingEstimate.workType} (${okData.pendingEstimate.standardHours} h). Your manager has been asked to approve it.` });
          fetchKanbanData();
        }
        // A subtask clock started or stopped: starting one can move the main task to In Progress
        // and pause the person's other clock, so reload the board and say what happened.
        if (okData.parentStarted || okData.subtaskTimers) {
          fetchKanbanData();
          window.dispatchEvent(new CustomEvent('crm-subtask-time', { detail: key }));
          if (okData.parentStarted) showSuccessToast('Subtask started: the main task is now In Progress');
          if (okData.subtaskTimers?.paused?.length) showSuccessToast(`Paused your other clock: ${okData.subtaskTimers.paused.join(', ')}`);
        }
      } else {
        const data = await res.json().catch(() => ({}));
        // The optimistic move already happened, so refetch to put the card back where the
        // server says it belongs rather than leaving the board showing a change that failed.
        fetchKanbanData();

        // The proof dialog was closed without adding anything: the card just goes back.
        if (data.code === 'PROOF_CANCELLED' || data.code === 'PROOF_PENDING') return;
        if (data.code === 'SUBTASKS_INCOMPLETE') {
          Swal.fire({
            icon: 'warning',
            title: 'Finish the subtasks first',
            html: `<div style="text-align:left;font-size:13px">
                     <p style="margin-bottom:8px">${data.error}</p>
                     <ul style="margin:0;padding-left:18px">
                       ${(data.openSubtasks || []).map(t => `<li>${t}</li>`).join('')}
                     </ul>
                   </div>`
          });
        } else if (data.code === 'HOLD_LOCKED') {
          Swal.fire({ icon: 'warning', title: 'On hold', text: data.error });
        } else if (data.code === 'REPORTER_ONLY') {
          Swal.fire({
            icon: 'warning',
            title: 'Only Reporter Can Mark Done',
            text: data.error || 'Only the reporter of this task can move it to Done.'
          });
        } else {
          Swal.fire('Could not save the change', data.error || 'Update rejected by the server', 'error');
        }
      }
    } catch (err) {
      console.error('Failed to update issue in DB', err);
      fetchKanbanData();
    }
  };

  const exitBulk = () => { setBulkMode(false); setBulkKeys([]); };
  const toggleBulkKey = (key) => setBulkKeys(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));
  useEffect(() => {
    if (!bulkMode) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !bulkBusy) { setBulkMode(false); setBulkKeys([]); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bulkMode, bulkBusy]);

  // Same save as changing the assignee in a ticket, once per picked ticket (a few at a time),
  // then one reload of the board.
  const bulkAssign = async (name) => {
    const keys = [...bulkKeys];
    if (!keys.length) return;
    const who = name === 'Unassigned' ? 'nobody (Unassigned)' : name;
    const ok = await Swal.fire({
      icon: 'question',
      title: `Assign ${keys.length} ticket${keys.length === 1 ? '' : 's'}?`,
      text: `They will be assigned to ${who}.`,
      showCancelButton: true,
      confirmButtonText: 'Assign',
      confirmButtonColor: '#2563eb'
    });
    if (!ok.isConfirmed) return;
    setBulkBusy(true);
    const actor = user ? (`${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username) : (username || 'System');
    const failed = [];
    for (let i = 0; i < keys.length; i += 5) {
      await Promise.all(keys.slice(i, i + 5).map(async (key) => {
        try {
          const res = await fetch(`${API_BASE_URL}/it-kanban/issues/${key}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'x-user-name': actor },
            body: JSON.stringify({ assignee: name })
          });
          if (!res.ok) {
            const d = await res.json().catch(() => ({}));
            failed.push({ key, why: d.error || `error ${res.status}` });
          }
        } catch (e) { failed.push({ key, why: e.message }); }
      }));
    }
    setBulkBusy(false);
    fetchKanbanData();
    window.dispatchEvent(new Event('crm-refresh-notifications'));
    const done = keys.length - failed.length;
    if (failed.length) {
      Swal.fire({ icon: 'warning', title: `${done} of ${keys.length} assigned`, html: `<div style="text-align:left;font-size:13px">Not changed:<ul style="margin:6px 0 0;padding-left:18px">${failed.map(f => `<li>${f.key}: ${f.why}</li>`).join('')}</ul></div>` });
      setBulkKeys(failed.map(f => f.key));
    } else {
      showSuccessToast(`${done} ticket${done === 1 ? '' : 's'} assigned to ${name}`);
      exitBulk();
    }
  };

  // Moves every picked ticket to one column with the same save as dragging a card there (so
  // the same rules apply: reporter for Done, subtasks, planned time, proof of work). Tickets
  // that need proof ask for it one at a time; whatever can't move is listed afterwards.
  const bulkMove = async (status) => {
    const keys = [...bulkKeys];
    if (!keys.length) return;
    const label = String(status).toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
    const ok = await Swal.fire({
      icon: 'question',
      title: `Move ${keys.length} ticket${keys.length === 1 ? '' : 's'} to ${label}?`,
      text: /DONE|REVIEW/i.test(status) ? 'Tickets that need proof of work will ask for it one by one.' : undefined,
      showCancelButton: true,
      confirmButtonText: 'Move',
      confirmButtonColor: '#059669'
    });
    if (!ok.isConfirmed) return;
    setBulkBusy(true);
    bulkMovingRef.current = true;
    const actor = user ? (`${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username) : (username || 'System');
    const needsProof = /DONE|REVIEW|TESTING/i.test(status);
    const failed = [];
    const moveOne = async (key) => {
      try {
        const res = await fetch(`${API_BASE_URL}/it-kanban/issues/${key}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'x-user-name': actor },
          body: JSON.stringify({ status })
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          failed.push({ key, why: d.error || `error ${res.status}` });
        }
      } catch (e) { failed.push({ key, why: e.message }); }
    };
    try {
      if (needsProof) { for (const key of keys) await moveOne(key); }
      else {
        for (let i = 0; i < keys.length; i += 5) await Promise.all(keys.slice(i, i + 5).map(moveOne));
      }
    } finally {
      bulkMovingRef.current = false;
      setBulkBusy(false);
    }
    fetchKanbanData();
    const done = keys.length - failed.length;
    if (failed.length) {
      Swal.fire({ icon: 'warning', title: `${done} of ${keys.length} moved to ${label}`, html: `<div style="text-align:left;font-size:13px">Not moved:<ul style="margin:6px 0 0;padding-left:18px">${failed.map(f => `<li>${f.key}: ${f.why}</li>`).join('')}</ul></div>` });
      setBulkKeys(failed.map(f => f.key));
    } else {
      showSuccessToast(`${done} ticket${done === 1 ? '' : 's'} moved to ${label}`);
      exitBulk();
    }
  };

  // Completing from the board reloads the issues too: the finished sprint's work leaves the
  // board and anything rolled into a still-running sprint stays visible.
  const handleCompleteSprint = async (sprint, moveTo) => {
    const res = await fetch(`${API_BASE_URL}/sprints/${sprint.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ moveTo })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to complete sprint');

    setIsCompletingSprint(false);
    fetchKanbanData();
    return data;
  };

  // Running sprints whose end date has passed, in every department (the board loads them all).
  const endedSprintCount = activeSprints.filter(s => isSprintEnded(s)).length;

  // The sprints ticked in the dialog, any department, at once (month end).
  const handleCompleteAllSprints = async (list, moveTo, dates = {}) => {
    const res = await fetch(`${API_BASE_URL}/sprints/complete-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: list.map(s => s.id), moveTo, ...dates })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to complete the sprints');

    setIsCompletingSprint(false);
    fetchKanbanData();
    showSuccessToast(completeAllSummary(data));
    return data;
  };

  const deleteIssue = async (key) => {
    if (!canDelete) {
      showErrorToast(TICKET_DELETE_DENIED_MESSAGE);
      return;
    }
    try {
      const res = await fetch(`${API_BASE_URL}/it-kanban/issues/${key}`, { method: 'DELETE', headers: ticketDeleteHeaders(user) });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        showErrorToast(data.error || 'Failed to delete ticket');
        return;
      }

      setAllRawIssues(prev => prev.filter(c => c.key !== key && c.issue_key !== key));
      setBoardData(prev => {
        const next = { ...prev };
        for (const col of Object.keys(next)) {
          next[col] = next[col].filter(c => c.key !== key && c.issue_key !== key);
        }
        return next;
      });
      setSelectedIssue(null);
    } catch (err) {
      console.error('Failed to delete issue', err);
    }
  };

  const visibleColumns = isTester ? columnOrder.filter(c => !isTestingStatus(c)) : columnOrder;

  // A tester moving one of their testing cards runs the testing step; the ticket stays in
  // Testing. To Do → In Progress starts testing (their clock), back to To Do pauses it, and
  // → Done records Passed or Failed.
  const moveTestCard = async (card, from, to) => {
    const key = card.key || card.issue_key;
    const [f, t] = [colId(from), colId(to)];
    // Only the tester runs their own testing (anyone else would become the tester).
    const mine = hasOwner(card.tester) ? isUserTaskReporter(card.tester, user, myIdentities) : isTester;
    if (!mine) {
      Swal.fire({ icon: 'info', title: `${card.tester}'s testing`, text: `${card.tester} moves this on their own board. To give it to someone else, click the tester avatar on the card.` });
      return;
    }
    if (f === 'DONE') {
      Swal.fire({ icon: 'info', title: 'Already tested', text: 'This ticket has a test result. Its reporter closes it, or moves it back to Testing for a retest.' });
      return;
    }
    let action = null;
    let note = '';
    if (t === 'INPROGRESS') action = 'start';
    else if (t === 'TODO') action = card.test_timer_start ? 'pause' : null;
    else if (t === 'DONE') {
      const r = await Swal.fire({
        title: `Test result for ${key}`, text: card.title || '', icon: 'question',
        input: 'textarea', inputPlaceholder: 'What did you check? If it failed, what failed?',
        showDenyButton: true, showCancelButton: true, returnInputValueOnDeny: true,
        confirmButtonText: 'Passed', denyButtonText: 'Failed', confirmButtonColor: '#059669', denyButtonColor: '#dc2626',
        preDeny: (v) => {
          if (!String(v || '').trim()) { Swal.showValidationMessage('Say what failed, so the developer knows what to fix.'); return false; }
          return v;
        }
      });
      if (!r.isConfirmed && !r.isDenied) return;
      action = r.isConfirmed ? 'pass' : 'fail';
      note = String(r.value || '').trim();
    } else {
      Swal.fire({ icon: 'info', title: 'Testing', text: 'Move tickets you test between To Do, In Progress and Done.' });
      return;
    }
    if (!action) return;
    try {
      const res = await fetch(`${API_BASE_URL}/it-kanban/issues/${encodeURIComponent(key)}/testing/${action}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        Swal.fire('Could not save the change', data.error || 'Update rejected by the server', 'error');
      } else {
        const logged = data.seconds ? ` · ${data.logged} logged` : '';
        showSuccessToast({ start: `Testing ${key}`, pause: `Paused${logged}`, pass: `Passed${logged}`, fail: `Failed${logged}` }[action]);
      }
    } catch (e) {
      Swal.fire('Could not save the change', 'The server could not be reached.', 'error');
    }
    fetchKanbanData();
  };

  const onDragEnd = (result) => {
    if (!result.destination) return;
    const { source, destination, type } = result;

    if (type === 'column') {
      // Indexes are positions among the shown columns (testers don't see Testing).
      const from = columnOrder.indexOf(visibleColumns[source.index]);
      const to = columnOrder.indexOf(visibleColumns[destination.index]);
      if (from === -1 || to === -1) return;
      const newColumnOrder = Array.from(columnOrder);
      const [removed] = newColumnOrder.splice(from, 1);
      newColumnOrder.splice(to, 0, removed);
      setColumnOrder(newColumnOrder);
      return;
    }

    if (source.droppableId !== destination.droppableId) {
      const newStatus = destination.droppableId;
      const dragged = (boardData[source.droppableId] || [])[source.index];
      if (dragged?.testView) {
        moveTestCard(dragged, source.droppableId, newStatus);
        return;
      }
      const isMovingToDone = String(newStatus || '').toUpperCase() === 'DONE';

      // Check reporter-only rule when moving to DONE
      if (isMovingToDone) {
        const itemToCheck = (boardData[source.droppableId] || [])[source.index];
        if (itemToCheck) {
          let taskReporter = itemToCheck.reporter;
          if (itemToCheck.isSubtask) {
            const parent = allRawIssues.find(i => (i.issue_key === itemToCheck.parentKey || i.key === itemToCheck.parentKey));
            taskReporter = itemToCheck.reporter || parent?.reporter;
          }
          if (!isUserTaskReporter(taskReporter, user, myIdentities)) {
            Swal.fire({
              icon: 'warning',
              title: 'Only Reporter Can Mark Done',
              text: `Only the reporter of this task (${taskReporter || 'Reporter'}) can move it to Done.`
            });
            return;
          }
        }
      }

      // Taking work off hold is for its assignee or a manager (the server enforces the same);
      // an unassigned card can be picked up by anyone.
      const moving = (boardData[source.droppableId] || [])[source.index];
      if (moving && !isManager && isHoldStatus(moving.status) && !isHoldStatus(newStatus)
        && hasOwner(moving.assignee) && !isUserTaskReporter(moving.assignee, user, myIdentities)) {
        Swal.fire({
          icon: 'warning',
          title: 'On hold',
          text: `Only ${typeof moving.assignee === 'object' ? moving.assignee.name : moving.assignee} (the assignee) or a manager can take this off hold.`
        });
        return;
      }

      // Into Testing: ask who tests it; the card moves once a tester is picked.
      if (moving && !moving.isSubtask && isTestingStatus(newStatus) && !isTestingStatus(moving.status)) {
        setTesterPick({ issueKey: moving.key || moving.issue_key, title: moving.title, assignee: moving.assignee, tester: moving.tester, moving: true, status: newStatus });
        return;
      }

      const sourceCol = [...(boardData[source.droppableId] || [])];
      const destCol = [...(boardData[destination.droppableId] || [])];
      const [removed] = sourceCol.splice(source.index, 1);
      if (!removed) return;

      if (removed.isSubtask) {
        removed.status = newStatus;
        destCol.splice(destination.index, 0, removed);
        setBoardData({
          ...boardData,
          [source.droppableId]: sourceCol,
          [destination.droppableId]: destCol
        });

        // Update the parent's subtasks array in allRawIssues and DB
        const parent = allRawIssues.find(i => (i.issue_key === removed.parentKey || i.key === removed.parentKey));
        let parentSubtasks = [];
        if (parent?.subtasks) {
          if (typeof parent.subtasks === 'string') {
            try { parentSubtasks = JSON.parse(parent.subtasks); } catch (e) { parentSubtasks = []; }
          } else if (Array.isArray(parent.subtasks)) {
            parentSubtasks = [...parent.subtasks];
          }
        }

        const isDone = newStatus.toUpperCase() === 'DONE';
        const updatedSubtasks = parentSubtasks.map(st => {
          if (String(st.id) === String(removed.subtaskId)) {
            return {
              ...st,
              status: newStatus,
              completed: isDone
            };
          }
          return st;
        });

        updateIssue(removed.parentKey, { subtasks: updatedSubtasks });
        return;
      }

      if (newStatus === 'IN PROGRESS') {
        setPendingDragResult(result);
        setTimeTrackingTask(removed);
        setIsTimeTrackingModalOpen(true);
        return;
      }

      // Update the card's status to match the new column
      removed.status = newStatus;
      destCol.splice(destination.index, 0, removed);
      setBoardData({
        ...boardData,
        [source.droppableId]: sourceCol,
        [destination.droppableId]: destCol
      });
      // Persist through updateIssue rather than a bare fetch: it reports a rejected
      // transition (such as the unfinished-subtasks rule) and snaps the card back, instead
      // of leaving it parked in a column the server never accepted. It also attributes the
      // change to a person in the History tab.
      updateIssue(removed.key || removed.issue_key, { status: newStatus });
    } else {
      const col = [...(boardData[source.droppableId] || [])];
      const [removed] = col.splice(source.index, 1);
      if (!removed) return;
      col.splice(destination.index, 0, removed);
      setBoardData({
        ...boardData,
        [source.droppableId]: col
      });
    }
  };

  const handleTimeTrackingConfirm = (timeData) => {
    if (!pendingDragResult || !timeTrackingTask) return;

    const { source, destination } = pendingDragResult;
    const sourceCol = [...(boardData[source.droppableId] || [])];
    const destCol = [...(boardData[destination.droppableId] || [])];
    const [removed] = sourceCol.splice(source.index, 1);

    if (!removed) {
      setIsTimeTrackingModalOpen(false);
      setPendingDragResult(null);
      setTimeTrackingTask(null);
      return;
    }

    const newStatus = destination.droppableId;
    removed.status = newStatus;

    destCol.splice(destination.index, 0, removed);
    setBoardData({
      ...boardData,
      [source.droppableId]: sourceCol,
      [destination.droppableId]: destCol
    });

    // Also update with timer data
    const updatePayload = {
      status: newStatus,
      is_timer_running: true,
      timer_start_time: timeData.start_time
    };

    if (timeData.estimated_time) {
      updatePayload.original_estimate = timeData.estimated_time;
      // We can optimistically update the local issue state
      removed.original_estimate = timeData.estimated_time;
    }
    removed.is_timer_running = true;
    removed.timer_start_time = timeData.start_time;

    updateIssue(removed.key || removed.issue_key, updatePayload);

    setIsTimeTrackingModalOpen(false);
    setPendingDragResult(null);
    setTimeTrackingTask(null);
  };

  const handleTimeTrackingCancel = () => {
    // Just revert the UI state (do nothing to boardData)
    setIsTimeTrackingModalOpen(false);
    setPendingDragResult(null);
    setTimeTrackingTask(null);
  };

  return (
    <>
      {bulkMode && (
        <BulkAssignBar
          count={bulkKeys.length}
          usersList={usersList}
          busy={bulkBusy}
          onAssign={bulkAssign}
          statuses={columnOrder.filter(c => c !== PENDING_COLUMN && !(isTester && isTestingStatus(c)))}
          onMove={bulkMove}
          onClear={() => setBulkKeys([])}
          onExit={exitBulk}
        />
      )}
      {currentDept === 'Marketing' ? (
        <MarketingCreateIssueDrawer
          isOpen={isCreateDrawerOpen}
          initialStatus={createDrawerInitialStatus}
          initialSummary={createDrawerInitialSummary}
          onIssueCreated={fetchKanbanData}
          onClose={() => {
            setIsCreateDrawerOpen(false);
            setCreateDrawerInitialStatus(null);
            setCreateDrawerInitialSummary('');
          }}
        />
      ) : (
        <ITCreateIssueDrawer
          department={currentDept}
          isOpen={isCreateDrawerOpen}
          initialStatus={createDrawerInitialStatus}
          initialSummary={createDrawerInitialSummary}
          projectId={selectedProjectId !== 'ALL' ? selectedProjectId : null}
          onIssueCreated={fetchKanbanData}
          onClose={() => {
            setIsCreateDrawerOpen(false);
            setCreateDrawerInitialStatus(null);
            setCreateDrawerInitialSummary('');
          }}
        />
      )}

      <TimeTrackingModal
        isOpen={isTimeTrackingModalOpen}
        onClose={handleTimeTrackingCancel}
        onConfirm={handleTimeTrackingConfirm}
        taskDetails={timeTrackingTask}
        lockEstimate={!isManager && hasStartedStatus(timeTrackingTask?.status)}
      />
      <TesterPickerModal info={testerPick} users={usersList} onDone={handleTesterPicked} />
      <div className="flex w-full h-full max-h-full bg-white overflow-hidden font-sans">
        <div className="flex-1 flex flex-col h-full overflow-hidden">
          {/* HEADER */}
          <div className="h-14 border-b border-gray-200 flex items-center justify-between px-6 bg-white shrink-0">
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <span className="hover:underline cursor-pointer">Projects</span>
              <ChevronRight size={14} />
              <span className="hover:underline cursor-pointer font-medium text-gray-700">
                {selectedProjectId !== 'ALL'
                  ? (projectsList.find(p => Number(p.id) === Number(selectedProjectId))?.name || 'Selected Project')
                  : 'All Projects'}
              </span>
              <ChevronRight size={14} />
              <span className="text-gray-900 font-medium">Kanban Board</span>
            </div>

            <div className="flex items-center gap-4">
              <button
                onClick={() => {
                  setCreateDrawerInitialStatus(null);
                  setCreateDrawerInitialSummary('');
                  setIsCreateDrawerOpen(true);
                }}
                className="bg-red-600 hover:bg-blue-700 text-white px-4 py-1.5 rounded text-sm font-medium flex items-center gap-1.5 transition-colors"
              >
                <Plus size={14} /> Create
              </button>
            </div>
          </div>

          <BoardTabs department={currentDept} />

          <div className="flex-1 overflow-hidden flex relative">
            {(
              <div className="flex-1 flex flex-col p-4 pb-0 min-w-0 bg-white">

                <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
                  <div className="flex-1 min-w-0">
                    {/* No sprint name or status here: Jira's board header carries only the
                      toolbar and the Complete sprint button. Which sprints are running is
                      the Backlog's job to show. */}
                    <div className="flex items-center gap-2 flex-wrap relative">

                      {/* JIRA USER AVATAR BUBBLES */}
                      <div className="flex items-center -space-x-1.5 mr-1">
                        {itUsersList.slice(0, 5).map((u) => {
                          const fullName = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username || 'User';
                          const initials = (u.first_name ? u.first_name[0] : (u.username ? u.username[0] : 'U')) +
                            (u.last_name ? u.last_name[0] : '');
                          const uppercaseInitials = initials.toUpperCase();

                          const isSelected = selectedAssignees.some(a =>
                            a.toLowerCase() === fullName.toLowerCase() ||
                            a.toLowerCase() === (u.username || '').toLowerCase() ||
                            (u.first_name && a.toLowerCase().includes(u.first_name.toLowerCase()))
                          );

                          const colors = [
                            'bg-emerald-600 text-white',
                            'bg-red-600 text-white',
                            'bg-purple-600 text-white',
                            'bg-amber-600 text-white',
                            'bg-pink-600 text-white',
                            'bg-red-600 text-white',
                            'bg-teal-600 text-white'
                          ];
                          const colorClass = colors[Number(u.id || 0) % colors.length];

                          return (
                            <button
                              key={u.id || u.username}
                              onClick={() => {
                                if (isSelected) {
                                  setSelectedAssignees(prev => prev.filter(a =>
                                    a.toLowerCase() !== fullName.toLowerCase() &&
                                    a.toLowerCase() !== (u.username || '').toLowerCase() &&
                                    !(u.first_name && a.toLowerCase().includes(u.first_name.toLowerCase()))
                                  ));
                                } else {
                                  setSelectedAssignees(prev => [...prev, fullName]);
                                  setOnlyMyIssues(false);
                                }
                              }}
                              title={`Filter issues by ${fullName}`}
                              className={`w-7 h-7 rounded-full flex items-center justify-center text-[10px]  transition-all relative border-2 border-white cursor-pointer ${isSelected
                                ? 'ring-2 ring-blue-600 ring-offset-1 z-20 scale-110 shadow-md'
                                : 'hover:z-10 hover:scale-105 opacity-90 hover:opacity-100'
                                } ${colorClass}`}
                            >
                              {uppercaseInitials}
                            </button>
                          );
                        })}
                        {itUsersList.length > 5 && (
                          <div className="w-7 h-7 rounded-full flex items-center justify-center text-[10px]  bg-gray-100 text-gray-600 border-2 border-white z-0 ml-[-8px]" title={`${itUsersList.length - 5} more members`}>
                            +{itUsersList.length - 5}
                          </div>
                        )}
                      </div>

                      {/* Project Filter (Searchable Select) */}
                      <div className="w-40">
                        <SearchableSelect
                          prefix="Project:"
                          buttonClassName={`h-8 px-2.5 rounded text-xs font-medium border transition-colors whitespace-nowrap ${selectedProjectId !== 'ALL' ? ' border-blue-200 text-blue-700 ' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                          dropdownClassName="w-64"
                          options={[
                            { value: 'ALL', label: 'All Projects' },
                            ...projectsList.map(p => ({ value: String(p.id), label: p.name }))
                          ]}
                          value={String(selectedProjectId)}
                          onChange={(val) => setSelectedProjectId(val || 'ALL')}
                          placeholder="All Projects"
                        />
                      </div>

                      {/* Status Filter Dropdown */}
                      <div className="relative" data-filter-dropdown="status">
                        <button
                          onClick={() => setActiveFilterDropdown(activeFilterDropdown === 'status' ? null : 'status')}
                          className={`flex items-center gap-1.5 h-8 px-2.5 rounded text-xs font-medium border whitespace-nowrap hover:bg-gray-50 transition-colors ${selectedStatus !== 'ALL' ? ' border-blue-200 text-blue-700 ' : 'bg-white border-gray-300 text-gray-700'}`}
                        >
                          Status: {selectedStatus !== 'ALL' ? selectedStatus : 'All'} <ChevronDown size={14} />
                        </button>
                        {activeFilterDropdown === 'status' && (
                          <div className="absolute left-0 top-full mt-1 w-40 bg-white border border-gray-200 rounded shadow-xl py-1 z-50 text-xs text-gray-700">
                            {['ALL', ...columnOrder].map(s => (
                              <div
                                key={s}
                                onClick={() => { setSelectedStatus(s); setActiveFilterDropdown(null); }}
                                className={`px-3 py-1.5 hover:bg-gray-100 cursor-pointer ${selectedStatus === s ? 'text-blue-600  ' : ''}`}
                              >
                                {s === 'ALL' ? 'All Statuses' : s}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Priority Filter Dropdown */}
                      <div className="relative" data-filter-dropdown="priority">
                        <button
                          onClick={() => setActiveFilterDropdown(activeFilterDropdown === 'priority' ? null : 'priority')}
                          className={`flex items-center gap-1.5 h-8 px-2.5 rounded text-xs font-medium border whitespace-nowrap hover:bg-gray-50 transition-colors ${selectedPriority !== 'ALL' ? '  ' : 'bg-white border-gray-300 text-gray-700'}`}
                        >
                          Priority: {selectedPriority !== 'ALL' ? selectedPriority : 'All'} <ChevronDown size={14} />
                        </button>
                        {activeFilterDropdown === 'priority' && (
                          <div className="absolute left-0 top-full mt-1 w-36 bg-white border border-gray-200 rounded shadow-xl py-1 z-50 text-xs text-gray-700">
                            {['ALL', 'Critical', 'High', 'Medium', 'Low'].map(p => (
                              <div
                                key={p}
                                onClick={() => { setSelectedPriority(p); setActiveFilterDropdown(null); }}
                                className={`px-3 py-1.5 hover:bg-gray-100 cursor-pointer ${selectedPriority === p ? 'text-blue-600  ' : ''}`}
                              >
                                {p === 'ALL' ? 'All Priorities' : p}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Labels Filter Dropdown */}
                      <div className="relative" data-filter-dropdown="labels">
                        <button
                          onClick={() => { setActiveFilterDropdown(activeFilterDropdown === 'labels' ? null : 'labels'); setLabelSearch(''); }}
                          className={`flex items-center gap-1.5 h-8 px-2.5 rounded text-xs font-medium border whitespace-nowrap hover:bg-gray-50 transition-colors ${selectedLabels.length > 0 ? ' border-blue-200 text-blue-700' : 'bg-white border-gray-300 text-gray-700'}`}
                        >
                          Labels: {selectedLabels.length === 0 ? 'All' : selectedLabels.length === 1 ? selectedLabels[0] : `${selectedLabels.length} selected`} <ChevronDown size={14} />
                        </button>
                        {activeFilterDropdown === 'labels' && (() => {
                          // Every label in use, with how many tickets carry it ('content-calendar' only marks the source).
                          const counts = new Map();
                          allRawIssues.forEach(issue => labelsOf(issue).forEach(l => {
                            if (HIDDEN_CARD_LABELS.has(l.toLowerCase())) return;
                            counts.set(l, (counts.get(l) || 0) + 1);
                          }));
                          const q = labelSearch.trim().toLowerCase();
                          const options = [...counts.entries()]
                            .filter(([l]) => !q || l.toLowerCase().includes(q))
                            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
                          const toggle = (l) => setSelectedLabels(prev => prev.includes(l) ? prev.filter(x => x !== l) : [...prev, l]);
                          return (
                            <div className="absolute left-0 top-full mt-1 w-64 bg-white border border-gray-200 rounded shadow-xl z-50 text-xs text-gray-700">
                              <div className="p-2 border-b border-gray-100">
                                <input
                                  autoFocus
                                  value={labelSearch}
                                  onChange={(e) => setLabelSearch(e.target.value)}
                                  placeholder="Search labels..."
                                  className="w-full border border-gray-300 rounded px-2 py-1.5 outline-none focus:border-blue-500"
                                />
                              </div>
                              <div className="max-h-64 overflow-y-auto py-1">
                                {options.length === 0 ? (
                                  <div className="px-3 py-2 text-gray-400">No labels found</div>
                                ) : options.map(([l, n]) => (
                                  <label key={l} className="flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 cursor-pointer select-none">
                                    <input type="checkbox" checked={selectedLabels.includes(l)} onChange={() => toggle(l)} />
                                    <span className={` text-[10px] font-semibold uppercase tracking-wide truncate max-w-[150px] ${getLabelStyle(l).chip}`}>{l}</span>
                                    <span className="ml-auto text-gray-400 tabular-nums">{n}</span>
                                  </label>
                                ))}
                              </div>
                              {selectedLabels.length > 0 && (
                                <div className="p-2 border-t border-gray-100 flex justify-between">
                                  <button onClick={() => setSelectedLabels([])} className="text-red-600 hover:underline cursor-pointer">Clear</button>
                                  <button onClick={() => setActiveFilterDropdown(null)} className="text-blue-600 font-medium hover:underline cursor-pointer">Done</button>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      {/* Date Filter Dropdown */}
                      <div className="relative" data-filter-dropdown="date">
                        <button
                          onClick={() => setActiveFilterDropdown(activeFilterDropdown === 'date' ? null : 'date')}
                          className={`flex items-center gap-1.5 h-8 px-2.5 rounded text-xs font-medium border whitespace-nowrap hover:bg-gray-50 transition-colors ${dateFilter !== 'ALL' ? ' border-blue-200 text-blue-700 ' : 'bg-white border-gray-300 text-gray-700'}`}
                          title="Filter issues date wise"
                        >
                          <Calendar size={13} className={dateFilter !== 'ALL' ? 'text-blue-600' : 'text-gray-500'} />
                          <span>{getDateFilterLabel()}</span>
                          <ChevronDown size={14} />
                        </button>
                        {activeFilterDropdown === 'date' && (
                          <div className="absolute left-0 top-full mt-1 w-72 bg-white border border-gray-200 rounded shadow-xl p-3 z-50 text-xs text-gray-700 font-sans">
                            <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-100">
                              <span className=" text-gray-800 flex items-center gap-1.5">
                                <Calendar size={13} className="text-blue-600" /> Filter by Date
                              </span>
                              {dateFilter !== 'ALL' && (
                                <button
                                  onClick={() => {
                                    setDateFilter('ALL');
                                    setExactDate('');
                                    setRangeStart('');
                                    setRangeEnd('');
                                  }}
                                  className="text-[11px] text-blue-600 hover:text-blue-800 font-medium"
                                >
                                  Clear
                                </button>
                              )}
                            </div>

                            {/* Quick presets grid */}
                            <div className="grid grid-cols-2 gap-1 mb-2.5">
                              {[
                                { key: 'ALL', label: 'All Dates' },
                                { key: 'TODAY', label: 'Today' },
                                { key: 'TOMORROW', label: 'Tomorrow' },
                                { key: 'THIS_WEEK', label: 'This Week' },
                                { key: 'THIS_MONTH', label: 'This Month' },
                                { key: 'OVERDUE', label: 'Overdue' },
                                { key: 'NO_DATE', label: 'No Date' }
                              ].map(item => (
                                <button
                                  key={item.key}
                                  onClick={() => {
                                    setDateFilter(item.key);
                                    if (item.key !== 'EXACT' && item.key !== 'RANGE') {
                                      setActiveFilterDropdown(null);
                                    }
                                  }}
                                  className={`px-2.5 py-1.5 rounded text-left transition-colors flex items-center justify-between ${dateFilter === item.key
                                    ? ' text-blue-700  border border-blue-200'
                                    : 'hover:bg-gray-100 text-gray-700 border border-transparent'
                                    }`}
                                >
                                  <span>{item.label}</span>
                                  {dateFilter === item.key && <Check size={12} className="text-blue-600" />}
                                </button>
                              ))}
                            </div>

                            {/* Custom Specific Date Picker */}
                            <div className="border-t border-gray-100 pt-2 space-y-2">
                              <div>
                                <label className="block text-[11px]  text-gray-600 mb-1">
                                  Specific Date:
                                </label>
                                <input
                                  type="date"
                                  value={dateFilter === 'EXACT' ? exactDate : ''}
                                  onChange={(e) => {
                                    setExactDate(e.target.value);
                                    setDateFilter('EXACT');
                                  }}
                                  className={`w-full px-2 py-1 text-xs border rounded focus:outline-none transition-all ${dateFilter === 'EXACT'
                                    ? 'border-blue-500 ring-1 ring-blue-500 /40 text-blue-900 font-medium'
                                    : 'border-gray-300 hover:border-gray-400'
                                    }`}
                                />
                              </div>

                              {/* Custom Date Range Picker */}
                              <div>
                                <label className="block text-[11px]  text-gray-600 mb-1">
                                  Date Range:
                                </label>
                                <div className="grid grid-cols-2 gap-1.5">
                                  <div>
                                    <span className="text-[10px] text-gray-400 block mb-0.5">From</span>
                                    <input
                                      type="date"
                                      value={dateFilter === 'RANGE' ? rangeStart : ''}
                                      onChange={(e) => {
                                        setRangeStart(e.target.value);
                                        setDateFilter('RANGE');
                                      }}
                                      className={`w-full px-1.5 py-1 text-[11px] border rounded focus:outline-none ${dateFilter === 'RANGE'
                                        ? 'border-blue-500 /40'
                                        : 'border-gray-300'
                                        }`}
                                    />
                                  </div>
                                  <div>
                                    <span className="text-[10px] text-gray-400 block mb-0.5">To</span>
                                    <input
                                      type="date"
                                      value={dateFilter === 'RANGE' ? rangeEnd : ''}
                                      onChange={(e) => {
                                        setRangeEnd(e.target.value);
                                        setDateFilter('RANGE');
                                      }}
                                      className={`w-full px-1.5 py-1 text-[11px] border rounded focus:outline-none ${dateFilter === 'RANGE'
                                        ? 'border-blue-500 /40'
                                        : 'border-gray-300'
                                        }`}
                                    />
                                  </div>
                                </div>
                              </div>

                              {/* Done / Close button */}
                              <div className="pt-1.5 flex justify-end">
                                <button
                                  onClick={() => setActiveFilterDropdown(null)}
                                  className="px-3 py-1 bg-red-600 hover:bg-blue-700 text-white rounded text-xs font-medium transition-colors"
                                >
                                  Done
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Assignee Filter (Searchable Select) */}
                      <div className="w-40">
                        <SearchableSelect
                          prefix="Assignee:"
                          multiple={true}
                          buttonClassName={`h-8 px-2.5 rounded text-xs font-medium border transition-colors whitespace-nowrap ${selectedAssignees.length > 0 ? ' border-blue-200 text-blue-700 ' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}
                          dropdownClassName="w-64"
                          options={[
                            { value: 'ALL', label: 'All Assignees' },
                            { value: 'UNASSIGNED', label: 'Unassigned' },
                            ...usersList.map(u => {
                              const uName = u.name || `${u.first_name || ''} ${u.last_name || ''}`.trim();
                              if (!uName) return null;
                              return {
                                value: uName,
                                label: uName,
                                avatar: getInitials(uName)
                              };
                            }).filter(Boolean)
                          ]}
                          value={selectedAssignees}
                          onChange={(val) => {
                            const nextAssignees = Array.isArray(val) ? val : (val && val !== 'ALL' ? [val] : []);
                            setSelectedAssignees(nextAssignees);
                            if (nextAssignees.length > 0) {
                              setOnlyMyIssues(false);
                            }
                          }}
                          placeholder="All"
                        />
                      </div>

                      <span className="w-px h-6 bg-gray-200 mx-1" aria-hidden="true" />

                      {/* Only My Tasks Quick Filter Pill — Visible to All */}
                      <button
                        onClick={() => {
                          const nextVal = !onlyMyIssues;
                          setOnlyMyIssues(nextVal);
                          if (nextVal) {
                            setSelectedAssignees([]);
                          }
                        }}
                        className={`flex items-center gap-1.5 h-8 px-3 rounded text-xs font-medium border transition-all cursor-pointer whitespace-nowrap ${onlyMyIssues
                          ? 'bg-red-600 border-red-600 text-white shadow-sm'
                          : 'bg-gray-100 border-gray-200 text-gray-700 hover:bg-gray-200'
                          }`}
                        title="Show only tasks assigned to me"
                      >
                        <User size={13} />
                        Only My Tasks
                      </button>

                      {/* Clear Filters reset button */}
                      {(selectedProjectId !== 'ALL' || selectedType !== 'ALL' || selectedStatus !== 'ALL' || selectedPriority !== 'ALL' || selectedLabels.length > 0 || selectedAssignees.length > 0 || onlyMyIssues || searchQuery || dateFilter !== 'ALL') && (
                        <button
                          onClick={() => {
                            setSelectedProjectId('ALL');
                            setSelectedType('ALL');
                            setSelectedStatus('ALL');
                            setSelectedPriority('ALL');
                            setSelectedLabels([]);
                            setSelectedAssignees([]);
                            setOnlyMyIssues(false);
                            setSearchQuery('');
                            setDateFilter('ALL');
                            setExactDate('');
                            setRangeStart('');
                            setRangeEnd('');
                          }}
                          className="h-8 px-1 text-xs text-red-600 font-medium hover:underline whitespace-nowrap cursor-pointer"
                        >
                          Reset filters
                        </button>
                      )}
                      {/* <button className="flex items-center gap-1 p-2 text-xs text-gray-600 hover:bg-gray-50 rounded">
                      More filters <ChevronDown size={14} />
                    </button> */}
                      {/* <button className="text-xs text-blue-600 font-medium hover:underline ml-2">Save filter</button> */}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {/* Sprint controls are manager-only; employees just work the board. */}
                    {isManager && activeSprints.length > 0 && (
                      <>
                        <button
                          onClick={() => { setCompleteAll(false); setIsCompletingSprint(true); }}
                          className="h-8 px-3 text-xs font-semibold rounded bg-red-600 text-white hover:bg-red-700 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Complete sprint
                        </button>
                        <button
                          onClick={() => { setCompleteAll(true); setIsCompletingSprint(true); }}
                          title="Pick running sprints from every department (ended ones are ticked) and complete them together"
                          className="h-8 px-3 text-xs font-semibold rounded border border-red-600 text-red-700 bg-white hover:bg-red-50 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Complete sprints{endedSprintCount > 0 ? ` (${endedSprintCount} ended)` : ''}
                        </button>

                        {/* Jira's sprint details popover: what is running, and how long is left. */}
                        <div className="relative sprint-details-popover">
                          <button
                            onClick={() => setShowSprintDetails(!showSprintDetails)}
                            title="Sprint details"
                            className={`h-8 w-8 flex items-center justify-center rounded border transition-colors cursor-pointer ${showSprintDetails
                              ? ' border-blue-300 text-blue-700'
                              : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50'}`}
                          >
                            <IterationCw size={16} />
                          </button>

                          {showSprintDetails && (
                            <div className="absolute right-0 top-full mt-2 w-[350px] bg-white border border-gray-200 rounded shadow-xl z-50 p-5 max-h-[70vh] overflow-y-auto">
                              {activeSprints.map((s, i) => (
                                <div key={s.id} className={i > 0 ? 'mt-5 pt-5 border-t border-gray-200' : ''}>
                                  <h4 className="text-[15px]  text-gray-900">{s.name}</h4>
                                  <p className="text-[14px] text-gray-700 mt-1.5">{sprintTimeLeft(s.end_date)}</p>
                                  {s.goal && <p className="text-[12px] text-gray-500 mt-1.5 italic">{s.goal}</p>}
                                  <div className="grid grid-cols-2 gap-3 mt-3">
                                    <div>
                                      <div className="text-[12px] text-gray-500">Start date</div>
                                      <div className="text-[13px] text-gray-900">{formatSprintDate(s.start_date)}</div>
                                    </div>
                                    <div>
                                      <div className="text-[12px] text-gray-500">End date</div>
                                      <div className="text-[13px] text-gray-900">{formatSprintDate(s.end_date)}</div>
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                    {isManager && activeSprints.length > 0 && (
                      <button
                        onClick={() => (bulkMode ? exitBulk() : setBulkMode(true))}
                        className={`h-8 px-3 flex items-center gap-1.5 rounded border text-xs font-medium whitespace-nowrap cursor-pointer ${bulkMode ? ' border-blue-500 text-blue-700' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}
                        title="Pick several tickets and assign them to one person"
                      >
                        <CheckSquare size={14} /> {bulkMode ? 'Cancel selection' : 'Select'}
                      </button>
                    )}
                    <button className="h-8 px-3 flex items-center gap-1.5 rounded border border-gray-300 bg-white text-xs font-medium text-gray-700 hover:bg-gray-50 whitespace-nowrap cursor-pointer"><Download size={14} /> Export</button>
                    {/* <button className="text-gray-400 hover:text-gray-600"><MoreHorizontal size={16} /></button> */}
                  </div>
                </div>

                {/* METRICS ROW */}

                {/* KANBAN BOARD.
                  With no sprint running the board is intentionally empty — work waits in the
                  Backlog until a sprint is started, which is how a Scrum board behaves. */}
                {activeSprints.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center py-16">
                    <div className="w-14 h-14 rounded bg-gray-100 flex items-center justify-center mb-4">
                      <LayoutList size={24} className="text-gray-400" />
                    </div>
                    {isManager ? (
                      <>
                        <h3 className="text-base  text-gray-900 mb-1">Get started in the backlog</h3>
                        <p className="text-sm text-gray-500 mb-4">Plan and start a sprint to see work items here.</p>
                        <button
                          onClick={() => navigate(`${workspaceBase}/backlog`)}
                          className="p-2 bg-red-600 text-white rounded text-sm font-medium hover:bg-blue-700 transition-colors"
                        >
                          Go to Backlog
                        </button>
                      </>
                    ) : (
                      // Employees cannot open the Backlog, so pointing them there would dead-end.
                      <>
                        <h3 className="text-base  text-gray-900 mb-1">No work items yet</h3>
                        <p className="text-sm text-gray-500">
                          Your manager hasn't started a sprint. Work will appear here once it does.
                        </p>
                      </>
                    )}
                  </div>
                ) : (
                  <div className=" flex-1 flex flex-col min-h-0">
                    <DragDropContext onDragEnd={onDragEnd}>
                      <Droppable droppableId="all-columns" direction="horizontal" type="column">
                        {(provided) => (
                          <div
                            {...provided.droppableProps}
                            ref={provided.innerRef}
                            className="flex gap-4 overflow-x-auto overflow-y-hidden h-full items-stretch no-scrollbar"
                          >
                            {visibleColumns.map((col, index) => (
                              <Draggable key={col} draggableId={col} index={index}>
                                {(provided) => {
                                  const colBg = COLUMN_COLORS[col] || 'bg-gray-50';
                                  return (
                                    <div
                                      ref={provided.innerRef}
                                      {...provided.draggableProps}
                                      className={`flex-1 min-w-[300px] ${colBg} rounded p-2 flex flex-col`}
                                    >
                                      <div
                                        {...provided.dragHandleProps}
                                        className="flex items-center gap-2 pb-3 pt-1 px-1 shrink-0 cursor-grab active:cursor-grabbing sticky top-0 bg-inherit z-10"
                                      >
                                        <span className={`text-xs ${isHoldStatus(col) ? 'text-slate-600 flex items-center gap-1' : 'text-gray-500'}`}>
                                          {isHoldStatus(col) && <PauseCircle size={12} className="text-slate-500" />}
                                          {columnTitle(col)}
                                        </span>
                                        <span className="text-xs text-gray-400 font-medium">{boardData[col] ? boardData[col].length : 0}</span>
                                        {bulkMode && (() => {
                                          // Only the cards showing in the column, not the ones further down still to load.
                                          const colKeys = (boardData[col] || []).slice(0, limitFor(col)).filter(c => !c.isSubtask).map(c => c.key);
                                          if (!colKeys.length) return null;
                                          const all = colKeys.every(k => bulkKeys.includes(k));
                                          return (
                                            <button
                                              type="button"
                                              onClick={(e) => { e.stopPropagation(); setBulkKeys(prev => (all ? prev.filter(k => !colKeys.includes(k)) : [...new Set([...prev, ...colKeys])])); }}
                                              className="ml-auto text-[11px] font-medium text-blue-600 hover:underline cursor-pointer"
                                            >
                                              {all ? 'Unselect all' : 'Select all'}
                                            </button>
                                          );
                                        })()}
                                      </div>

                                      <Droppable droppableId={col} type="task">
                                        {(provided, snapshot) => (
                                          <div
                                            {...provided.droppableProps}
                                            ref={provided.innerRef}
                                            className={`flex-1 overflow-y-auto min-h-0 flex flex-col gap-2 pb-2 transition-colors rounded custom-scrollbar ${snapshot.isDraggingOver ? '/50' : ''}`}
                                          >
                                            {(boardData[col] || []).slice(0, limitFor(col)).map((card, idx) => (
                                              <Draggable key={card.key} draggableId={card.key} index={idx} isDragDisabled={bulkMode}>
                                                {(provided, snapshot) => (
                                                  <div
                                                    ref={provided.innerRef}
                                                    {...provided.draggableProps}
                                                    {...provided.dragHandleProps}
                                                    onClick={() => {
                                                      if (bulkMode) { if (!card.isSubtask) toggleBulkKey(card.key); return; }
                                                      if (card.isSubtask) {
                                                        setSelectedIssue(card.parentKey);
                                                        setSelectedSubtaskKey(card.subtaskId || card.key);
                                                      } else {
                                                        setSelectedIssue(card.key);
                                                        setSelectedSubtaskKey(null);
                                                      }
                                                    }}
                                                    style={{
                                                      ...provided.draggableProps.style,
                                                    }}
                                                    className={`relative group bg-white border border-gray-200 border-l-4 ${getLabelStyle(getCardLabels(card)[0]).accent} rounded px-3 pt-2.5 pb-2 ${bulkMode && bulkKeys.includes(card.key) ? 'ring-2 ring-blue-500 /60' : ''} ${bulkMode && card.isSubtask ? 'opacity-50' : ''} ${!bulkMode && (selectedIssue === card.key || (card.isSubtask && selectedIssue === card.parentKey && String(selectedSubtaskKey) === String(card.subtaskId))) ? 'ring-2 ring-blue-500 shadow-sm' : ''} ${snapshot.isDragging ? 'shadow-lg' : 'shadow-sm hover:shadow-md transition-shadow duration-150'}`}
                                                  >
                                                    {bulkMode && !card.isSubtask && (
                                                      <span className={`absolute top-2.5 right-2.5 w-4 h-4 rounded border flex items-center justify-center z-10 ${bulkKeys.includes(card.key) ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-gray-400'}`}>
                                                        {bulkKeys.includes(card.key) && <Check size={11} strokeWidth={3} />}
                                                      </span>
                                                    )}
                                                    {/* Delete Trash Button (managers only) */}
                                                    {canDelete && !bulkMode && <button
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        if (card.isSubtask) {
                                                          if (window.confirm(`Are you sure you want to delete subtask "${card.title}"?`)) {
                                                            const parent = allRawIssues.find(i => (i.issue_key === card.parentKey || i.key === card.parentKey));
                                                            if (parent) {
                                                              let curSt = parent.subtasks;
                                                              if (typeof curSt === 'string') {
                                                                try { curSt = JSON.parse(curSt); } catch (err) { curSt = []; }
                                                              }
                                                              const updated = (Array.isArray(curSt) ? curSt : []).filter(s => String(s.id) !== String(card.subtaskId));
                                                              updateIssue(card.parentKey, { subtasks: updated });
                                                            }
                                                          }
                                                        } else {
                                                          if (window.confirm(`Are you sure you want to delete ticket ${card.key}?`)) {
                                                            deleteIssue(card.key);
                                                          }
                                                        }
                                                      }}
                                                      className="absolute top-2.5 right-2.5 p-1 rounded hover:bg-red-50 text-gray-400 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-all duration-200 z-10 cursor-pointer"
                                                      title={card.isSubtask ? "Delete Subtask" : "Delete Ticket"}
                                                    >
                                                      <Trash2 size={13} />
                                                    </button>}

                                                    {(() => {
                                                      const labels = getCardLabels(card);
                                                      const split = splitCardTitle(card);
                                                      const { text } = split;
                                                      // Content-calendar cards name their client; every other card shows its project.
                                                      const cardSprint = card.sprint_id ? sprintById.get(Number(card.sprint_id)) : null;
                                                      const sprintName = cardSprint?.name || (typeof card.sprint === 'string' ? card.sprint : '') || '';
                                                      const client = split.client || card.project_name || (card.project_id ? projectNameById.get(Number(card.project_id)) : null)
                                                        || (cardSprint && Number(cardSprint.project_id) === Number(card.project_id) ? cardSprint.project_name : null) || null;
                                                      return (
                                                        <>
                                                          {/* WORK-TYPE LABELS */}
                                                          {(labels.length > 0 || card.isSubtask || isHoldStatus(card.status) || testingBadgeOf(card)) && (
                                                            <div className="flex items-center gap-1 mb-1.5 flex-wrap pr-6">
                                                              {testingBadgeOf(card) && (
                                                                <span className={`text-[10px] uppercase tracking-wide  flex items-center gap-1 ${testingBadgeOf(card).cls}`}
                                                                  title={`${testingBadgeOf(card).text}${card.tester ? ` · tester: ${card.tester}` : ''}${card.testing_time_spent ? ` · testing time ${card.testing_time_spent}` : ''}`}>
                                                                  {card.test_timer_start && <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse" />}
                                                                  {testingBadgeOf(card).text}{card.tester && card.testing_state === 'TESTING' ? ` · ${String(card.tester).split(' ')[0]}` : ''}
                                                                </span>
                                                              )}
                                                              {isHoldStatus(card.status) && (
                                                                <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-300 flex items-center gap-1" title="Paused: no work or timer until it leaves this column">
                                                                  <PauseCircle size={10} /> On hold
                                                                </span>
                                                              )}
                                                              {card.isSubtask && (
                                                                <span className="text-[10px]  uppercase tracking-wide px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-200 max-w-[180px] truncate" title={`Subtask of ${card.parentKey}: ${card.parentTitle || ''}`}>
                                                                  Subtask of {card.parentKey}
                                                                </span>
                                                              )}
                                                              {labels.map(label => (
                                                                <span
                                                                  key={label}
                                                                  title={label}
                                                                  className={`text-[10px]  uppercase tracking-wide  max-w-[150px] truncate ${getLabelStyle(label).chip}`}
                                                                >
                                                                  {label}
                                                                </span>
                                                              ))}
                                                            </div>
                                                          )}

                                                          {/* CLIENT + TITLE */}
                                                          {(client || sprintName) && (
                                                            <div className={`flex items-center gap-1 text-[11px] text-gray-500 font-medium min-w-0 ${labels.length === 0 ? 'pr-6' : ''}`}>
                                                              {client && <span className="truncate" title={client}>{client}</span>}
                                                              {client && sprintName && <span className="text-gray-300 shrink-0">·</span>}
                                                              {sprintName && (
                                                                <span className="flex items-center gap-0.5 truncate text-blue-700" title={`Sprint: ${sprintName}`}>
                                                                  <Zap size={10} className="shrink-0" />
                                                                  <span className="truncate">{sprintName}</span>
                                                                </span>
                                                              )}
                                                            </div>
                                                          )}
                                                          <div
                                                            className={`text-[13px] text-gray-900 font-medium leading-snug line-clamp-2 mb-2.5 cursor-grab active:cursor-grabbing ${labels.length === 0 && !client && !sprintName ? 'pr-6' : ''}`}
                                                            title={card.title}
                                                          >
                                                            {text}
                                                          </div>
                                                        </>
                                                      );
                                                    })()}

                                                    {/* FOOTER: key + priority | date + assignee */}
                                                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-100">
                                                      <div className="flex items-center gap-1.5 min-w-0">
                                                        {TYPE_ICONS[card.type] || TYPE_ICONS.Task}
                                                        {/* Jira strikes through the key of a finished work item. */}
                                                        <span
                                                          className={`text-[11px]  text-gray-500 hover:text-blue-600 hover:underline cursor-pointer truncate ${isDoneStatus(card.status) ? 'line-through' : ''}`}
                                                          onClick={(e) => {
                                                            e.stopPropagation();
                                                            if (card.isSubtask) {
                                                              setSelectedIssue(card.parentKey);
                                                              setSelectedSubtaskKey(card.subtaskId || card.key);
                                                            } else {
                                                              setSelectedIssue(card.key);
                                                              setSelectedSubtaskKey(null);
                                                            }
                                                          }}
                                                        >
                                                          {card.key}
                                                        </span>
                                                        <div className="relative card-priority-dropdown shrink-0">
                                                          <button
                                                            type="button"
                                                            onClick={(e) => {
                                                              handleOpenCardPriority(e, card.key);
                                                            }}
                                                            className={`flex items-center gap-0.5 pl-0.5 pr-1 py-0.5 rounded text-[11px] text-gray-600 hover:bg-gray-100 transition cursor-pointer ${openCardPriorityDropdown === card.key ? 'bg-gray-100' : ''}`}
                                                            title={`Priority: ${card.priority || 'None'} (click to change)`}
                                                          >
                                                            {PRIORITY_ICONS[card.priority] || <ArrowUp size={14} className="text-gray-300" />}
                                                            <span>{card.priority || 'Set'}</span>
                                                          </button>

                                                          {openCardPriorityDropdown === card.key && (
                                                            <BodyPortal>
                                                              <div
                                                                onClick={(e) => e.stopPropagation()}
                                                                onMouseDown={(e) => e.stopPropagation()}
                                                                onPointerDown={(e) => e.stopPropagation()}
                                                                style={{
                                                                  position: 'fixed',
                                                                  top: `${cardPriorityPos.top}px`,
                                                                  left: `${cardPriorityPos.left}px`,
                                                                  width: '160px',
                                                                  zIndex: 99999
                                                                }}
                                                                className="card-priority-dropdown bg-white border border-gray-200 rounded shadow-xl py-1 text-xs text-gray-700"
                                                              >
                                                                <div className="px-3 pt-1 pb-1.5 text-[10px]  uppercase tracking-wide text-gray-400">Priority</div>
                                                                {['Critical', 'High', 'Medium', 'Low'].map(p => (
                                                                  <div
                                                                    key={p}
                                                                    onClick={() => handleUpdateCardPriority(card, p)}
                                                                    className={`px-3 py-1.5 flex items-center gap-2 cursor-pointer hover: transition-colors ${card.priority === p ? 'bg-[#deebff]  text-blue-900' : ''}`}
                                                                  >
                                                                    {PRIORITY_ICONS[p]}
                                                                    <span>{p}</span>
                                                                    {card.priority === p && <Check size={14} className="text-blue-600 ml-auto" />}
                                                                  </div>
                                                                ))}
                                                              </div>
                                                            </BodyPortal>
                                                          )}
                                                        </div>
                                                      </div>
                                                      <div className="flex items-center gap-1.5 shrink-0">
                                                        {/* Due / Start Date Badge */}
                                                        {(() => {
                                                          const value = card.due_date || card.start_date;
                                                          const text = formatDate(value);
                                                          const isDue = !!card.due_date;
                                                          const overdue = isDue && !isDoneStatus(card.status) && isPastDate(value);
                                                          // Anyone can set or move the date of unfinished work; every move is logged.
                                                          const canMove = !isDoneStatus(card.status);
                                                          const dayStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                                                          const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
                                                          // Next working day (Sunday is off).
                                                          const nextWorkingDay = () => { const d = addDays(1); if (d.getDay() === 0) d.setDate(d.getDate() + 1); return d; };
                                                          const nextMonday = () => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); return d; };
                                                          const current = getIssueDateParts(value);
                                                          const quick = [
                                                            ['Today', dayStr(new Date())],
                                                            ['Next working day', dayStr(nextWorkingDay())],
                                                            ['Next Monday', dayStr(nextMonday())],
                                                            ['In one week', dayStr(addDays(7))]
                                                          ];
                                                          if (!text && !canMove) return null;
                                                          return (
                                                            <div className="relative card-date-dropdown shrink-0">
                                                              <button
                                                                type="button"
                                                                onClick={(e) => canMove ? handleOpenCardDate(e, card.key) : e.stopPropagation()}
                                                                title={canMove ? `${text ? `${isDue ? 'Due' : 'Starts'} ${text}${overdue ? ' (overdue)' : ''}. ` : ''}Click to reschedule` : `${isDue ? 'Due' : 'Started'} ${text}`}
                                                                className={`inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded border transition ${canMove ? 'cursor-pointer hover:ring-1 hover:ring-blue-400' : 'cursor-default'} ${openCardDateDropdown === card.key ? 'ring-1 ring-blue-500' : ''} ${overdue
                                                                  ? 'bg-red-50 text-red-700 border-red-200 font-medium'
                                                                  : 'bg-gray-50 text-gray-600 border-gray-200'
                                                                  }`}
                                                              >
                                                                <Calendar size={11} className={overdue ? 'text-red-500' : 'text-gray-500'} />
                                                                {text || 'Set date'}
                                                              </button>

                                                              {openCardDateDropdown === card.key && (
                                                                <BodyPortal>
                                                                  <div
                                                                    className="card-date-dropdown bg-white border border-gray-200 rounded shadow-2xl p-3 text-xs text-gray-700 border-t-2 border-t-blue-500"
                                                                    onClick={(e) => e.stopPropagation()}
                                                                    onMouseDown={(e) => e.stopPropagation()}
                                                                    style={{ position: 'fixed', top: `${cardDatePos.top}px`, left: `${cardDatePos.left}px`, width: '250px', zIndex: 99999 }}
                                                                  >
                                                                    <div className="font-semibold text-gray-900 mb-0.5">Reschedule {card.key}</div>
                                                                    <div className="text-[11px] text-gray-500 mb-2">{text ? `Currently ${isDue ? 'due' : 'starting'} ${text}` : 'No date set'}</div>
                                                                    <div className="grid grid-cols-2 gap-1.5 mb-2">
                                                                      {quick.map(([label, d]) => (
                                                                        <button
                                                                          key={label}
                                                                          type="button"
                                                                          disabled={d === current}
                                                                          onClick={() => handleRescheduleCard(card, d)}
                                                                          className="px-2 py-1.5 rounded border border-gray-200 hover: hover:border-blue-300 text-left disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                                                        >
                                                                          <div className="font-medium text-gray-800">{label}</div>
                                                                          <div className="text-[10px] text-gray-500">{new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })}</div>
                                                                        </button>
                                                                      ))}
                                                                    </div>
                                                                    <label className="block text-[11px] text-gray-600 mb-1" htmlFor={`resched-${card.key}`}>Or pick a date</label>
                                                                    <input
                                                                      id={`resched-${card.key}`}
                                                                      type="date"
                                                                      autoFocus
                                                                      min={dayStr(new Date())}
                                                                      defaultValue={current || ''}
                                                                      onChange={(e) => { if (e.target.value) handleRescheduleCard(card, e.target.value); }}
                                                                      className="w-full border border-gray-300 rounded px-2 py-1.5 text-sm outline-none focus:border-blue-500"
                                                                    />
                                                                    <p className="text-[10px] text-gray-400 mt-2">The change is saved in the ticket's History.</p>
                                                                  </div>
                                                                </BodyPortal>
                                                              )}
                                                            </div>
                                                          );
                                                        })()}

                                                        {col === 'DONE' ? (
                                                          <CheckCircleIcon className="text-green-500" size={16} />
                                                        ) : (!card.isSubtask && isTestingStatus(card.status)) ? (
                                                          <button
                                                            onClick={(e) => { e.stopPropagation(); setTesterPick({ issueKey: card.key || card.issue_key, title: card.title, assignee: card.assignee, tester: card.tester, moving: false }); }}
                                                            className={`w-6 h-6 rounded-full flex items-center justify-center text-[9px] border border-white shrink-0 cursor-pointer transition-transform hover:scale-110 ${testerOf(card) ? 'bg-purple-600 text-white shadow-sm' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}
                                                            title={testerOf(card) ? `Tester: ${card.tester} · developer: ${card.assignee || 'Unassigned'} (Click to change the tester)` : 'No tester yet (Click to pick one)'}
                                                          >
                                                            {testerOf(card) ? getInitials(card.tester) : <FlaskConical size={12} className="text-gray-500" />}
                                                          </button>
                                                        ) : (
                                                          <div className="relative card-assignee-dropdown">
                                                            <button
                                                              onClick={(e) => handleOpenCardAssignee(e, card.key)}
                                                              className={`w-6 h-6 rounded-full flex items-center justify-center text-[9px]  border border-white shrink-0 cursor-pointer transition-transform hover:scale-110 ${card.assignee === 'Unassigned' || !card.assignee
                                                                ? 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                                                                : 'bg-red-600 text-white shadow-sm'
                                                                }`}
                                                              title={`Assignee: ${card.assignee || 'Unassigned'} (Click to change)`}
                                                            >
                                                              {card.assignee === 'Unassigned' || !card.assignee ? (
                                                                <User size={12} className="text-gray-500" />
                                                              ) : (
                                                                getInitials(card.assignee)
                                                              )}
                                                            </button>

                                                            {/* JIRA CARD ASSIGNEE POPUP MENU (Right Side Floating) */}
                                                            {openCardAssigneeDropdown === card.key && (
                                                              <BodyPortal>
                                                                <div
                                                                  onClick={(e) => e.stopPropagation()}
                                                                  onMouseDown={(e) => e.stopPropagation()}
                                                                  onPointerDown={(e) => e.stopPropagation()}
                                                                  style={{
                                                                    position: 'fixed',
                                                                    top: `${cardAssigneePos.top}px`,
                                                                    left: `${cardAssigneePos.left}px`,
                                                                    width: '260px',
                                                                    zIndex: 99999
                                                                  }}
                                                                  className="card-assignee-dropdown bg-white border border-gray-200 rounded shadow-2xl py-1.5 text-xs text-gray-700 font-sans border-t-2 border-t-blue-500"
                                                                >
                                                                  {/* Jira Top Active / Search Input Box */}
                                                                  <div className="p-2 border-b border-gray-100 bg-white">
                                                                    <div className="relative">
                                                                      <input
                                                                        type="text"
                                                                        autoFocus
                                                                        value={assigneeSearchQuery}
                                                                        onChange={(e) => setAssigneeSearchQuery(e.target.value)}
                                                                        placeholder="Search users..."
                                                                        className="w-full px-3 py-1.5 text-xs border-2 border-blue-500 rounded focus:outline-none bg-white text-gray-900 font-medium placeholder:text-gray-400"
                                                                      />
                                                                    </div>
                                                                    {card.assignee && card.assignee !== 'Unassigned' && (
                                                                      <div className="mt-1.5 px-0.5 flex items-center justify-between text-[11px] text-gray-500">
                                                                        <span className="truncate">Current: <strong className="text-gray-800 ">{card.assignee}</strong></span>
                                                                        <button
                                                                          type="button"
                                                                          onClick={() => handleUpdateCardAssignee(card.key, 'Unassigned', card)}
                                                                          className="text-red-600 hover:text-red-700 hover:underline  ml-2 shrink-0 cursor-pointer"
                                                                        >
                                                                          Clear / Unassign
                                                                        </button>
                                                                      </div>
                                                                    )}
                                                                  </div>

                                                                  <div className="max-h-60 overflow-y-auto py-1 custom-scrollbar">
                                                                    {/* Unassigned Option */}
                                                                    {(!assigneeSearchQuery.trim() || 'unassigned'.includes(assigneeSearchQuery.toLowerCase().trim())) && (
                                                                      <div
                                                                        onClick={() => handleUpdateCardAssignee(card.key, 'Unassigned', card)}
                                                                        className={`px-3 py-2 hover: cursor-pointer flex items-center gap-2.5 transition-colors ${card.assignee === 'Unassigned' || !card.assignee ? 'bg-[#deebff]  text-blue-900' : 'text-gray-700'
                                                                          }`}
                                                                      >
                                                                        <div className="w-6 h-6 rounded bg-gray-200 flex items-center justify-center text-gray-500 shrink-0">
                                                                          <User size={13} className="text-gray-600" />
                                                                        </div>
                                                                        <span className="text-xs font-medium">Unassigned</span>
                                                                        {(card.assignee === 'Unassigned' || !card.assignee) && <Check size={14} className="text-blue-600 ml-auto shrink-0" />}
                                                                      </div>
                                                                    )}

                                                                    {/* Automatic Option */}
                                                                    <div
                                                                      onClick={() => {
                                                                        const myName = user ? (`${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username) : 'Unassigned';
                                                                        handleUpdateCardAssignee(card.key, myName, card);
                                                                      }}
                                                                      className="px-3 py-2 hover: cursor-pointer flex items-center gap-2.5 text-gray-700 font-medium border-b border-gray-100 transition-colors"
                                                                    >
                                                                      <div className="w-6 h-6 rounded bg-gray-200 flex items-center justify-center text-gray-500 shrink-0">
                                                                        <User size={13} className="text-gray-600" />
                                                                      </div>
                                                                      <span className="text-xs font-medium">Automatic</span>
                                                                    </div>

                                                                    {/* Logged in User (Assign to me) Option */}
                                                                    {user && (
                                                                      <div
                                                                        onClick={() => {
                                                                          const myName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username;
                                                                          handleUpdateCardAssignee(card.key, myName, card);
                                                                        }}
                                                                        className={`px-3 py-2 hover: cursor-pointer flex items-center gap-2.5 transition-colors ${card.assignee && (card.assignee.toLowerCase().includes((user.first_name || '').toLowerCase()) || card.assignee.toLowerCase() === user.username.toLowerCase())
                                                                          ? 'bg-[#deebff]  text-blue-900'
                                                                          : 'text-gray-700'
                                                                          }`}
                                                                      >
                                                                        <div className="w-6 h-6 rounded bg-emerald-600 text-white flex items-center justify-center text-[10px]  shrink-0">
                                                                          {getInitials(user.first_name || user.username)}
                                                                        </div>
                                                                        <div className="flex-1 min-w-0">
                                                                          <div className="truncate text-xs font-medium text-gray-900">
                                                                            {`${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username} <span className="text-[10px] text-gray-500 font-normal">(assign to me)</span>
                                                                          </div>
                                                                          {user.email && <div className="text-[10px] text-gray-500 truncate leading-none mt-0.5">{user.email}</div>}
                                                                        </div>
                                                                      </div>
                                                                    )}

                                                                    {/* Team Users List */}
                                                                    {itUsersList
                                                                      .filter(u => {
                                                                        if (user && (u.id === user.id || u.username === user.username)) return false;
                                                                        const name = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username || '';
                                                                        return name.toLowerCase().includes(assigneeSearchQuery.toLowerCase()) || (u.email && u.email.toLowerCase().includes(assigneeSearchQuery.toLowerCase()));
                                                                      })
                                                                      .map((u) => {
                                                                        const fullName = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username || 'User';
                                                                        const initials = getInitials(fullName);
                                                                        const isCurrentAssignee = card.assignee && card.assignee.toLowerCase() === fullName.toLowerCase();

                                                                        const colors = [
                                                                          'bg-red-600 text-white',
                                                                          'bg-purple-600 text-white',
                                                                          'bg-amber-600 text-white',
                                                                          'bg-pink-600 text-white',
                                                                          'bg-red-600 text-white',
                                                                          'bg-teal-600 text-white'
                                                                        ];
                                                                        const colorClass = colors[Number(u.id || 0) % colors.length];

                                                                        return (
                                                                          <div
                                                                            key={u.id || u.username}
                                                                            onClick={() => handleUpdateCardAssignee(card.key, fullName, card)}
                                                                            className={`px-3 py-2 hover: cursor-pointer flex items-center gap-2.5 transition-colors ${isCurrentAssignee ? 'bg-[#deebff] text-blue-900 ' : 'text-gray-700'
                                                                              }`}
                                                                          >
                                                                            <div className={`w-6 h-6 rounded flex items-center justify-center text-[10px]  shrink-0 ${colorClass}`}>
                                                                              {initials}
                                                                            </div>
                                                                            <div className="flex-1 min-w-0">
                                                                              <div className="truncate text-xs font-medium text-gray-900">{fullName}</div>
                                                                              {u.email && <div className="text-[10px] text-gray-500 truncate leading-none mt-0.5">{u.email}</div>}
                                                                            </div>
                                                                            {isCurrentAssignee && <Check size={14} className="text-blue-600 shrink-0" />}
                                                                          </div>
                                                                        );
                                                                      })}
                                                                  </div>
                                                                </div>
                                                              </BodyPortal>
                                                            )}
                                                          </div>
                                                        )}
                                                      </div>
                                                    </div>
                                                  </div>
                                                )}
                                              </Draggable>
                                            ))}
                                            {provided.placeholder}
                                            {(boardData[col] || []).length > limitFor(col) && (
                                              <button
                                                type="button"
                                                onClick={() => setColumnLimits(prev => ({ ...prev, [col]: limitFor(col) + CARD_PAGE }))}
                                                className="w-full py-2 text-xs font-medium text-gray-600 bg-white/70 border border-dashed border-gray-300 rounded hover:bg-white hover:text-gray-900 cursor-pointer"
                                              >
                                                Show more ({(boardData[col] || []).length - limitFor(col)} hidden)
                                              </button>
                                            )}
                                          </div>
                                        )}
                                      </Droppable>

                                      {activeCreateColumn === col ? (
                                        <div className="mt-2 p-3 bg-white border border-blue-500 rounded shadow-md flex flex-col gap-2.5 font-sans text-xs inline-create-box">
                                          {/* Text Area */}
                                          <textarea
                                            autoFocus
                                            placeholder="What needs to be done?"
                                            value={newIssueTitle}
                                            onChange={(e) => setNewIssueTitle(e.target.value)}
                                            className="w-full text-xs text-gray-800 placeholder-gray-400 focus:outline-none resize-none h-14"
                                            onKeyDown={(e) => {
                                              if (e.key === 'Enter' && !e.shiftKey) {
                                                e.preventDefault();
                                                handleCreateInlineIssue(col);
                                              } else if (e.key === 'Escape') {
                                                setActiveCreateColumn(null);
                                                setOpenInlineDropdown(null);
                                              }
                                            }}
                                          />

                                          {/* Sprint, project and labels: what the ticket belongs to */}
                                          <div className="flex items-center gap-1 flex-wrap">
                                            {activeSprints.length > 0 && (
                                              <div className="relative inline-dropdown">
                                                <button
                                                  type="button"
                                                  onClick={() => setOpenInlineDropdown(openInlineDropdown === 'sprint' ? null : 'sprint')}
                                                  className={`px-1.5 py-1 rounded border flex items-center gap-1 transition ${newIssueSprintId ? 'border-blue-200  text-blue-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}
                                                  title="Sprint"
                                                >
                                                  <Zap size={12} className="shrink-0" />
                                                  <span className="text-[11px] font-medium max-w-[90px] truncate">
                                                    {activeSprints.find(sp => Number(sp.id) === Number(newIssueSprintId))?.name || 'Backlog'}
                                                  </span>
                                                  <ChevronDown size={10} />
                                                </button>
                                                {openInlineDropdown === 'sprint' && (
                                                  <div className="absolute left-0 bottom-full mb-2 w-60 bg-white border border-gray-200 rounded shadow-xl py-1 z-50 text-xs">
                                                    <div className="px-2.5 py-1 text-[10px] text-gray-400 uppercase tracking-wider">Running sprint</div>
                                                    <div className="max-h-48 overflow-y-auto">
                                                      {activeSprints.map(sp => (
                                                        <div
                                                          key={sp.id}
                                                          onClick={() => { chooseInlineSprint(sp.id); setOpenInlineDropdown(null); }}
                                                          className={`px-2.5 py-1.5 hover: cursor-pointer flex items-center gap-2 ${Number(newIssueSprintId) === Number(sp.id) ? 'bg-[#deebff] text-blue-900' : 'text-gray-700'}`}
                                                        >
                                                          <Zap size={12} className="text-blue-500 shrink-0" />
                                                          <div className="min-w-0 flex-1">
                                                            <div className="truncate font-medium">{sp.name}</div>
                                                            {sp.project_name && <div className="truncate text-[10px] text-gray-500">{sp.project_name}</div>}
                                                          </div>
                                                          {Number(newIssueSprintId) === Number(sp.id) && <Check size={12} className="text-blue-600 shrink-0" />}
                                                        </div>
                                                      ))}
                                                      <div
                                                        onClick={() => { setNewIssueSprintId(''); setOpenInlineDropdown(null); }}
                                                        className={`px-2.5 py-1.5 hover: cursor-pointer flex items-center gap-2 border-t border-gray-100 ${!newIssueSprintId ? 'bg-[#deebff] text-blue-900' : 'text-gray-700'}`}
                                                      >
                                                        <div className="min-w-0 flex-1">
                                                          <div className="font-medium">Backlog</div>
                                                          <div className="text-[10px] text-gray-500">Not shown on the board until it is added to a sprint</div>
                                                        </div>
                                                        {!newIssueSprintId && <Check size={12} className="text-blue-600 shrink-0" />}
                                                      </div>
                                                    </div>
                                                  </div>
                                                )}
                                              </div>
                                            )}

                                            {projectsList.length > 0 && (
                                              <div className="relative inline-dropdown">
                                                <button
                                                  type="button"
                                                  onClick={() => { setInlineProjectSearch(''); setOpenInlineDropdown(openInlineDropdown === 'project' ? null : 'project'); }}
                                                  className="px-1.5 py-1 rounded border border-gray-200 hover:bg-gray-50 text-gray-700 flex items-center gap-1 transition"
                                                  title="Project"
                                                >
                                                  <Folder size={12} className="text-amber-500 shrink-0" />
                                                  <span className="text-[11px] font-medium max-w-[90px] truncate">
                                                    {projectsList.find(p => Number(p.id) === Number(newIssueProjectId))?.name || 'No project'}
                                                  </span>
                                                  <ChevronDown size={10} />
                                                </button>
                                                {openInlineDropdown === 'project' && (
                                                  <div className="absolute left-0 bottom-full mb-2 w-60 bg-white border border-gray-200 rounded shadow-xl py-1 z-50 text-xs">
                                                    <div className="px-2.5 py-1 text-[10px] text-gray-400 uppercase tracking-wider">Assign to project</div>
                                                    <div className="px-2 pb-1.5">
                                                      <div className="relative">
                                                        <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
                                                        <input
                                                          autoFocus
                                                          value={inlineProjectSearch}
                                                          onChange={e => setInlineProjectSearch(e.target.value)}
                                                          onKeyDown={e => { if (e.key === 'Escape') setOpenInlineDropdown(null); }}
                                                          placeholder="Search projects"
                                                          className="w-full h-7 pl-7 pr-2 text-xs border border-gray-300 rounded outline-none focus:border-blue-500"
                                                        />
                                                      </div>
                                                    </div>
                                                    <div className="max-h-48 overflow-y-auto">
                                                      {!inlineProjectSearch.trim() && (
                                                        <div
                                                          onClick={() => { chooseInlineProject(''); setOpenInlineDropdown(null); }}
                                                          className={`px-2.5 py-1.5 hover: cursor-pointer flex items-center gap-2 ${!newIssueProjectId ? 'bg-[#deebff] text-blue-900' : 'text-gray-500'}`}
                                                        >
                                                          <Folder size={12} className="text-gray-300 shrink-0" />
                                                          <span className="truncate">No project</span>
                                                        </div>
                                                      )}
                                                      {projectsList
                                                        .filter(p => !inlineProjectSearch.trim() || String(p.name || '').toLowerCase().includes(inlineProjectSearch.trim().toLowerCase()))
                                                        .map(proj => (
                                                          <div
                                                            key={proj.id}
                                                            onClick={() => { chooseInlineProject(proj.id); setOpenInlineDropdown(null); }}
                                                            className={`px-2.5 py-1.5 hover: cursor-pointer flex items-center gap-2 ${Number(newIssueProjectId) === Number(proj.id) ? 'bg-[#deebff] text-blue-900' : 'text-gray-700'}`}
                                                          >
                                                            <Folder size={12} className="text-amber-500 shrink-0" />
                                                            <span className="truncate flex-1">{proj.name}</span>
                                                            {Number(newIssueProjectId) === Number(proj.id) && <Check size={12} className="text-blue-600 shrink-0" />}
                                                          </div>
                                                        ))}
                                                      {inlineProjectSearch.trim() && !projectsList.some(p => String(p.name || '').toLowerCase().includes(inlineProjectSearch.trim().toLowerCase())) && (
                                                        <div className="px-2.5 py-2 text-gray-400">No project matches.</div>
                                                      )}
                                                    </div>
                                                  </div>
                                                )}
                                              </div>
                                            )}

                                            <div className="relative inline-dropdown">
                                              <button
                                                type="button"
                                                onClick={() => { setInlineLabelSearch(''); setOpenInlineDropdown(openInlineDropdown === 'labels' ? null : 'labels'); }}
                                                className="px-1.5 py-1 rounded border border-gray-200 hover:bg-gray-50 text-gray-700 flex items-center gap-1 transition"
                                                title="Labels"
                                              >
                                                <Tag size={12} className="text-gray-500 shrink-0" />
                                                <span className="text-[11px] font-medium">
                                                  {newIssueLabels.length === 0 ? 'Label' : `${newIssueLabels.length} label${newIssueLabels.length > 1 ? 's' : ''}`}
                                                </span>
                                                <ChevronDown size={10} />
                                              </button>
                                              {openInlineDropdown === 'labels' && (() => {
                                                const q = inlineLabelSearch.trim();
                                                const options = [...new Set([...Object.keys(LABEL_STYLES), ...labelOptions])]
                                                  .filter(l => !q || l.toLowerCase().includes(q.toLowerCase()));
                                                const toggle = (l) => setNewIssueLabels(prev => prev.includes(l) ? prev.filter(x => x !== l) : [...prev, l]);
                                                const canAdd = q && !options.some(l => l.toLowerCase() === q.toLowerCase());
                                                return (
                                                  <div className="absolute right-0 bottom-full mb-2 w-56 bg-white border border-gray-200 rounded shadow-xl py-1 z-50 text-xs">
                                                    <div className="px-2.5 py-1 text-[10px] text-gray-400 uppercase tracking-wider">Labels</div>
                                                    <div className="px-2 pb-1.5">
                                                      <div className="relative">
                                                        <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
                                                        <input
                                                          autoFocus
                                                          value={inlineLabelSearch}
                                                          onChange={e => setInlineLabelSearch(e.target.value)}
                                                          onKeyDown={e => {
                                                            if (e.key === 'Enter' && canAdd) { e.preventDefault(); toggle(q); setInlineLabelSearch(''); }
                                                            if (e.key === 'Escape') setOpenInlineDropdown(null);
                                                          }}
                                                          placeholder="Search or add a label"
                                                          className="w-full h-7 pl-7 pr-2 text-xs border border-gray-300 rounded outline-none focus:border-blue-500"
                                                        />
                                                      </div>
                                                    </div>
                                                    <div className="max-h-48 overflow-y-auto">
                                                      {options.map(l => (
                                                        <div
                                                          key={l}
                                                          onClick={() => toggle(l)}
                                                          className="px-2.5 py-1.5 hover: cursor-pointer flex items-center gap-2"
                                                        >
                                                          <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${newIssueLabels.includes(l) ? 'bg-red-600 border-blue-600' : 'border-gray-300'}`}>
                                                            {newIssueLabels.includes(l) && <Check size={10} className="text-white" />}
                                                          </span>
                                                          <span className={`text-[10px] uppercase tracking-wide  truncate ${getLabelStyle(l).chip}`}>{l}</span>
                                                        </div>
                                                      ))}
                                                      {canAdd && (
                                                        <div
                                                          onClick={() => { toggle(q); setInlineLabelSearch(''); }}
                                                          className="px-2.5 py-1.5 hover: cursor-pointer flex items-center gap-2 text-blue-700 border-t border-gray-100"
                                                        >
                                                          <Plus size={12} className="shrink-0" />
                                                          <span className="truncate">Add “{q}”</span>
                                                        </div>
                                                      )}
                                                    </div>
                                                  </div>
                                                );
                                              })()}
                                            </div>
                                          </div>

                                          {newIssueLabels.length > 0 && (
                                            <div className="flex items-center gap-1 flex-wrap -mt-1">
                                              {newIssueLabels.map(l => (
                                                <span key={l} className={`text-[10px] uppercase tracking-wide pl-1.5 pr-1 py-0.5 rounded ring-1 ring-inset flex items-center gap-1 ${getLabelStyle(l).chip}`}>
                                                  {l}
                                                  <button type="button" onClick={() => setNewIssueLabels(prev => prev.filter(x => x !== l))} className="opacity-60 hover:opacity-100" aria-label={`Remove ${l}`}>
                                                    <X size={10} />
                                                  </button>
                                                </span>
                                              ))}
                                            </div>
                                          )}

                                          {/* Bottom Row Controls */}
                                          <div className="flex items-center justify-between mt-1 relative">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                              {/* Work Type selector dropdown */}
                                              <div className="relative inline-dropdown">
                                                <button
                                                  type="button"
                                                  onClick={() => setOpenInlineDropdown(openInlineDropdown === 'type' ? null : 'type')}
                                                  className="flex items-center gap-1 px-1.5 py-1 hover:bg-gray-100 rounded text-gray-600 hover:text-gray-900 transition"
                                                  title={`Type: ${newIssueType}`}
                                                >
                                                  {TYPE_ICONS[newIssueType] || <CheckSquare size={14} className="text-blue-500 fill-blue-100" />}
                                                  <ChevronDown size={10} />
                                                </button>
                                                {openInlineDropdown === 'type' && (
                                                  <div className="absolute left-0 bottom-full mb-1.5 w-40 bg-white border border-gray-200 rounded shadow-xl py-1 z-50 text-xs text-gray-800 animate-in fade-in zoom-in-95 duration-100">
                                                    <div className="px-2.5 py-1 text-[10px]  text-gray-400 uppercase tracking-wider">
                                                      Work Type
                                                    </div>
                                                    {deptIssueTypes.map(type => (
                                                      <div
                                                        key={type}
                                                        onClick={() => {
                                                          setNewIssueType(type);
                                                          setOpenInlineDropdown(null);
                                                        }}
                                                        className={`px-2.5 py-1.5 hover: flex items-center gap-2 cursor-pointer font-medium ${newIssueType === type ? 'bg-[#deebff] text-blue-900 ' : 'text-gray-700'
                                                          }`}
                                                      >
                                                        {TYPE_ICONS_SM[type] || <CheckSquare size={12} className="text-blue-500 fill-blue-100" />}
                                                        <span>{type}</span>
                                                        {newIssueType === type && <Check size={12} className="text-blue-600 ml-auto" />}
                                                      </div>
                                                    ))}
                                                  </div>
                                                )}
                                              </div>

                                              {/* Due date picker popover */}
                                              <div className="relative inline-dropdown">
                                                <button
                                                  type="button"
                                                  onClick={() => setOpenInlineDropdown(openInlineDropdown === 'date' ? null : 'date')}
                                                  className={`px-1.5 py-1 rounded flex items-center gap-1 transition ${newIssueDueDate
                                                    ? ' text-blue-600 font-medium'
                                                    : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700'
                                                    }`}
                                                  title={newIssueDueDate ? `Due: ${newIssueDueDate}` : "Set due date"}
                                                >
                                                  <Calendar size={13} />
                                                  {newIssueDueDate ? (
                                                    <span className="text-[11px] ">
                                                      {(() => {
                                                        const parts = newIssueDueDate.split('-');
                                                        if (parts.length === 3) {
                                                          const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
                                                          return `${parts[2]} ${months[parseInt(parts[1], 10) - 1] || parts[1]}`;
                                                        }
                                                        return newIssueDueDate;
                                                      })()}
                                                    </span>
                                                  ) : null}
                                                </button>
                                                {openInlineDropdown === 'date' && (
                                                  <div className="absolute left-0 bottom-full mb-2 w-64 bg-white border border-gray-200 rounded shadow-2xl p-3 z-50 text-gray-800 animate-in fade-in zoom-in-95 duration-100">
                                                    <div className="flex items-center justify-between pb-2 border-b border-gray-100 mb-2.5">
                                                      <span className=" text-xs text-gray-700 flex items-center gap-1.5">
                                                        <Calendar size={13} className="text-blue-600" /> Due Date
                                                      </span>
                                                      {newIssueDueDate && (
                                                        <button
                                                          type="button"
                                                          onClick={() => {
                                                            setNewIssueDueDate('');
                                                            setOpenInlineDropdown(null);
                                                          }}
                                                          className="text-[11px] text-red-500 hover:text-red-700 font-medium"
                                                        >
                                                          Clear
                                                        </button>
                                                      )}
                                                    </div>

                                                    <input
                                                      type="date"
                                                      value={newIssueDueDate}
                                                      onChange={(e) => {
                                                        setNewIssueDueDate(e.target.value);
                                                        setOpenInlineDropdown(null);
                                                      }}
                                                      className="w-full px-2.5 py-1.5 border border-gray-300 rounded text-xs focus:outline-none focus:border-blue-500 text-gray-800"
                                                    />

                                                    {/* Quick selection chips */}
                                                    <div className="mt-2.5 pt-2 border-t border-gray-100 flex items-center gap-1.5 flex-wrap">
                                                      <button
                                                        type="button"
                                                        onClick={() => {
                                                          const today = new Date();
                                                          const y = today.getFullYear();
                                                          const m = String(today.getMonth() + 1).padStart(2, '0');
                                                          const d = String(today.getDate()).padStart(2, '0');
                                                          setNewIssueDueDate(`${y}-${m}-${d}`);
                                                          setOpenInlineDropdown(null);
                                                        }}
                                                        className="px-2 py-0.5 bg-gray-100 hover: hover:text-blue-600 text-[11px] font-medium rounded transition"
                                                      >
                                                        Today
                                                      </button>
                                                      <button
                                                        type="button"
                                                        onClick={() => {
                                                          const tom = new Date();
                                                          tom.setDate(tom.getDate() + 1);
                                                          const y = tom.getFullYear();
                                                          const m = String(tom.getMonth() + 1).padStart(2, '0');
                                                          const d = String(tom.getDate()).padStart(2, '0');
                                                          setNewIssueDueDate(`${y}-${m}-${d}`);
                                                          setOpenInlineDropdown(null);
                                                        }}
                                                        className="px-2 py-0.5 bg-gray-100 hover: hover:text-blue-600 text-[11px] font-medium rounded transition"
                                                      >
                                                        Tomorrow
                                                      </button>
                                                      <button
                                                        type="button"
                                                        onClick={() => {
                                                          const nextWeek = new Date();
                                                          nextWeek.setDate(nextWeek.getDate() + 7);
                                                          const y = nextWeek.getFullYear();
                                                          const m = String(nextWeek.getMonth() + 1).padStart(2, '0');
                                                          const d = String(nextWeek.getDate()).padStart(2, '0');
                                                          setNewIssueDueDate(`${y}-${m}-${d}`);
                                                          setOpenInlineDropdown(null);
                                                        }}
                                                        className="px-2 py-0.5 bg-gray-100 hover: hover:text-blue-600 text-[11px] font-medium rounded transition"
                                                      >
                                                        Next week
                                                      </button>
                                                    </div>
                                                  </div>
                                                )}
                                              </div>

                                              {/* Assignee selector dropdown */}
                                              <div className="relative inline-dropdown">
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    setOpenInlineDropdown(openInlineDropdown === 'assignee' ? null : 'assignee');
                                                    setInlineAssigneeSearch('');
                                                  }}
                                                  className={`px-1 py-1 rounded flex items-center gap-1 transition ${newIssueAssignee && newIssueAssignee !== 'Unassigned'
                                                    ? ' text-blue-700'
                                                    : 'hover:bg-gray-100 text-gray-500 hover:text-gray-700'
                                                    }`}
                                                  title={`Assignee: ${newIssueAssignee || 'Unassigned'}`}
                                                >
                                                  {newIssueAssignee && newIssueAssignee !== 'Unassigned' && newIssueAssignee !== 'Automatic' ? (
                                                    <div className="w-5 h-5 rounded bg-red-600 text-white flex items-center justify-center text-[9px] ">
                                                      {getInitials(newIssueAssignee)}
                                                    </div>
                                                  ) : (
                                                    <User size={14} />
                                                  )}
                                                  {newIssueAssignee && newIssueAssignee !== 'Unassigned' && (
                                                    <span className="text-[11px] font-medium max-w-[80px] truncate">
                                                      {newIssueAssignee}
                                                    </span>
                                                  )}
                                                </button>
                                                {openInlineDropdown === 'assignee' && (
                                                  <div className="absolute left-0 bottom-full mb-2 w-64 bg-white border border-gray-200 rounded shadow-2xl py-1.5 z-50 text-xs text-gray-700 border-t-2 border-t-blue-500 animate-in fade-in zoom-in-95 duration-100">
                                                    <div className="p-2 border-b border-gray-100 bg-white">
                                                      <input
                                                        type="text"
                                                        autoFocus
                                                        value={inlineAssigneeSearch}
                                                        onChange={(e) => setInlineAssigneeSearch(e.target.value)}
                                                        placeholder="Search team members..."
                                                        className="w-full px-2.5 py-1 text-xs border border-blue-400 rounded focus:outline-none focus:ring-1 focus:ring-blue-500 text-gray-900 placeholder:text-gray-400"
                                                      />
                                                      {newIssueAssignee && newIssueAssignee !== 'Unassigned' && (
                                                        <div className="mt-1 px-0.5 flex items-center justify-between text-[11px] text-gray-500">
                                                          <span className="truncate">Selected: <strong className="text-gray-800">{newIssueAssignee}</strong></span>
                                                          <button
                                                            type="button"
                                                            onClick={() => {
                                                              setNewIssueAssignee('Unassigned');
                                                              setOpenInlineDropdown(null);
                                                            }}
                                                            className="text-red-600 hover:text-red-700 hover:underline  ml-2 shrink-0 cursor-pointer"
                                                          >
                                                            Unassign
                                                          </button>
                                                        </div>
                                                      )}
                                                    </div>

                                                    <div className="max-h-52 overflow-y-auto py-1 custom-scrollbar">
                                                      {/* Unassigned Option */}
                                                      {(!inlineAssigneeSearch.trim() || 'unassigned'.includes(inlineAssigneeSearch.toLowerCase().trim())) && (
                                                        <div
                                                          onClick={() => {
                                                            setNewIssueAssignee('Unassigned');
                                                            setOpenInlineDropdown(null);
                                                          }}
                                                          className={`px-3 py-1.5 hover: cursor-pointer flex items-center gap-2.5 transition-colors ${newIssueAssignee === 'Unassigned' ? 'bg-[#deebff]  text-blue-900' : 'text-gray-700'
                                                            }`}
                                                        >
                                                          <div className="w-5 h-5 rounded bg-gray-200 flex items-center justify-center text-gray-500 shrink-0">
                                                            <User size={12} />
                                                          </div>
                                                          <span className="text-xs font-medium">Unassigned</span>
                                                          {newIssueAssignee === 'Unassigned' && <Check size={13} className="text-blue-600 ml-auto shrink-0" />}
                                                        </div>
                                                      )}

                                                      {/* Automatic Option */}
                                                      {(!inlineAssigneeSearch.trim() || 'automatic'.includes(inlineAssigneeSearch.toLowerCase().trim())) && (
                                                        <div
                                                          onClick={() => {
                                                            setNewIssueAssignee('Automatic');
                                                            setOpenInlineDropdown(null);
                                                          }}
                                                          className={`px-3 py-1.5 hover: cursor-pointer flex items-center gap-2.5 transition-colors ${newIssueAssignee === 'Automatic' ? 'bg-[#deebff]  text-blue-900' : 'text-gray-700'
                                                            }`}
                                                        >
                                                          <div className="w-5 h-5 rounded bg-gray-200 flex items-center justify-center text-gray-500 shrink-0">
                                                            <User size={12} />
                                                          </div>
                                                          <span className="text-xs font-medium">Automatic</span>
                                                          {newIssueAssignee === 'Automatic' && <Check size={13} className="text-blue-600 ml-auto shrink-0" />}
                                                        </div>
                                                      )}

                                                      {/* Logged-in User (Assign to me) Option */}
                                                      {user && (!inlineAssigneeSearch.trim() || 'assign to me'.includes(inlineAssigneeSearch.toLowerCase()) || (user.first_name || '').toLowerCase().includes(inlineAssigneeSearch.toLowerCase())) && (
                                                        <div
                                                          onClick={() => {
                                                            const myName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username;
                                                            setNewIssueAssignee(myName);
                                                            setOpenInlineDropdown(null);
                                                          }}
                                                          className={`px-3 py-1.5 hover: cursor-pointer flex items-center gap-2.5 border-b border-gray-100 transition-colors ${newIssueAssignee && (newIssueAssignee.toLowerCase() === (user.username || '').toLowerCase() || newIssueAssignee.toLowerCase().includes((user.first_name || '').toLowerCase()))
                                                            ? 'bg-[#deebff]  text-blue-900'
                                                            : 'text-gray-700'
                                                            }`}
                                                        >
                                                          <div className="w-5 h-5 rounded bg-emerald-600 text-white flex items-center justify-center text-[9px]  shrink-0">
                                                            {getInitials(user.first_name || user.username)}
                                                          </div>
                                                          <div className="flex-1 min-w-0">
                                                            <div className="truncate text-xs font-medium text-gray-900">
                                                              {`${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username} <span className="text-[10px] text-gray-500 font-normal">(Assign to me)</span>
                                                            </div>
                                                            {user.email && <div className="text-[10px] text-gray-500 truncate leading-none mt-0.5">{user.email}</div>}
                                                          </div>
                                                          {newIssueAssignee && (newIssueAssignee.toLowerCase() === (user.username || '').toLowerCase() || newIssueAssignee.toLowerCase().includes((user.first_name || '').toLowerCase())) && (
                                                            <Check size={13} className="text-blue-600 shrink-0" />
                                                          )}
                                                        </div>
                                                      )}

                                                      {/* Team Users List from real users */}
                                                      {itUsersList
                                                        .filter(u => {
                                                          if (user && (u.id === user.id || u.username === user.username)) return false;
                                                          const name = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username || '';
                                                          return !inlineAssigneeSearch.trim() || name.toLowerCase().includes(inlineAssigneeSearch.toLowerCase()) || (u.email && u.email.toLowerCase().includes(inlineAssigneeSearch.toLowerCase()));
                                                        })
                                                        .map((u) => {
                                                          const fullName = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.username || 'User';
                                                          const initials = getInitials(fullName);
                                                          const isSelected = newIssueAssignee && newIssueAssignee.toLowerCase() === fullName.toLowerCase();

                                                          const colors = [
                                                            'bg-red-600 text-white',
                                                            'bg-purple-600 text-white',
                                                            'bg-amber-600 text-white',
                                                            'bg-pink-600 text-white',
                                                            'bg-red-600 text-white',
                                                            'bg-teal-600 text-white'
                                                          ];
                                                          const colorClass = colors[Number(u.id || 0) % colors.length];

                                                          return (
                                                            <div
                                                              key={u.id || u.username}
                                                              onClick={() => {
                                                                setNewIssueAssignee(fullName);
                                                                setOpenInlineDropdown(null);
                                                              }}
                                                              className={`px-3 py-1.5 hover: cursor-pointer flex items-center gap-2.5 transition-colors ${isSelected ? 'bg-[#deebff] text-blue-900 ' : 'text-gray-700'
                                                                }`}
                                                            >
                                                              <div className={`w-5 h-5 rounded flex items-center justify-center text-[9px]  shrink-0 ${colorClass}`}>
                                                                {initials}
                                                              </div>
                                                              <div className="flex-1 min-w-0">
                                                                <div className="truncate text-xs font-medium text-gray-900">{fullName}</div>
                                                                {u.email && <div className="text-[10px] text-gray-500 truncate leading-none mt-0.5">{u.email}</div>}
                                                              </div>
                                                              {isSelected && <Check size={13} className="text-blue-600 shrink-0" />}
                                                            </div>
                                                          );
                                                        })}
                                                    </div>
                                                  </div>
                                                )}
                                              </div>

                                            </div>

                                            {/* Right Side Action Buttons */}
                                            <div className="flex items-center gap-1">
                                              {/* Expand to Full Create Drawer */}
                                              <button
                                                type="button"
                                                onClick={() => handleExpandToDrawer(col)}
                                                className="p-1 hover:bg-gray-100 rounded text-gray-500 hover:text-gray-800 transition"
                                                title="Open detailed create drawer"
                                              >
                                                <Maximize2 size={13} />
                                              </button>

                                              {/* Cancel Button */}
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setActiveCreateColumn(null);
                                                  setOpenInlineDropdown(null);
                                                }}
                                                className="p-1 hover:bg-gray-100 rounded text-gray-400 hover:text-gray-600 transition"
                                                title="Cancel"
                                              >
                                                <X size={14} />
                                              </button>

                                              {/* Submit Button */}
                                              <button
                                                type="button"
                                                onClick={() => handleCreateInlineIssue(col)}
                                                disabled={!newIssueTitle.trim()}
                                                className={`p-1.5 rounded transition ${newIssueTitle.trim()
                                                  ? 'bg-red-600 text-white hover:bg-blue-700 shadow-sm'
                                                  : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                                                  }`}
                                                title="Create task (Enter)"
                                              >
                                                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 10 4 15 9 20"></polyline><path d="M20 4v7a4 4 0 0 1-4 4H4"></path></svg>
                                              </button>
                                            </div>
                                          </div>
                                        </div>
                                      ) : (
                                        <button
                                          onClick={() => handleOpenInlineCreate(col)}
                                          className="mt-2 shrink-0 flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-800 hover:bg-gray-200 p-2 rounded transition-colors w-full create-trigger-btn"
                                        >
                                          <Plus size={14} /> Create issue
                                        </button>
                                      )}
                                    </div>
                                  )
                                }}
                              </Draggable>
                            ))}
                            {/* ADD NEW COLUMN BUTTON */}
                            <div className="min-w-[260px] h-min rounded p-3 bg-gray-50/50 hover:bg-gray-50 border border-transparent hover:border-gray-200 transition-colors flex flex-col">
                              {isAddingColumn ? (
                                <div className="flex flex-col gap-2">
                                  <input
                                    autoFocus
                                    type="text"
                                    placeholder="Enter column name..."
                                    className="w-full p-2 text-xs border border-gray-300 rounded focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                                    value={newColumnName}
                                    onChange={(e) => setNewColumnName(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' && newColumnName.trim()) {
                                        const colName = newColumnName.toUpperCase();
                                        if (!columnOrder.includes(colName)) {
                                          setColumnOrder([...columnOrder, colName]);
                                          setBoardData({ ...boardData, [colName]: [] });
                                        }
                                        setNewColumnName('');
                                        setIsAddingColumn(false);
                                      } else if (e.key === 'Escape') {
                                        setIsAddingColumn(false);
                                        setNewColumnName('');
                                      }
                                    }}
                                    onBlur={() => {
                                      if (newColumnName.trim()) {
                                        const colName = newColumnName.toUpperCase();
                                        if (!columnOrder.includes(colName)) {
                                          setColumnOrder([...columnOrder, colName]);
                                          setBoardData({ ...boardData, [colName]: [] });
                                        }
                                      }
                                      setNewColumnName('');
                                      setIsAddingColumn(false);
                                    }}
                                  />
                                </div>
                              ) : (
                                <button
                                  onClick={() => setIsAddingColumn(true)}
                                  className="flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-700 w-full"
                                >
                                  <Plus size={14} /> Add column
                                </button>
                              )}
                            </div>

                          </div>
                        )}
                      </Droppable>
                    </DragDropContext>
                  </div>
                )}

              </div>
            )}

            {/* RIGHT SIDE PANEL (ISSUE DETAILS) */}
            <ITIssueDetailsPanel
              issue={selectedIssueData}
              updateIssue={updateIssue}
              deleteIssue={canDelete ? deleteIssue : undefined}
              onClose={() => {
                setSelectedIssue(null);
                setSelectedSubtaskKey(null);
                setProofRequest(null);
              }}
              onIssueCreated={fetchKanbanData}
              department={currentDept}
              initialSubtaskKey={selectedSubtaskKey}
              proofRequest={proofRequest && proofRequest.issueKey === selectedIssue ? proofRequest : null}
              onProofClose={() => setProofRequest(null)}
            />

            <CompleteSprintModal
              isOpen={isCompletingSprint}
              sprints={allSprints}
              initialSprintId={completeAll ? ALL_SPRINTS : activeSprints[0]?.id}
              onCancel={() => setIsCompletingSprint(false)}
              onComplete={handleCompleteSprint}
              onCompleteAll={handleCompleteAllSprints}
            />

          </div>
        </div>
      </div>
    </>
  );
};

export default ITKanbanPage;
