/* ═══════════════════════════════════════════════════════════════
   Recent Items Store — Bigfin Squid Project Management
   Tracks recently visited pages, actions, and tasks for Cmd/Ctrl+K
   ═══════════════════════════════════════════════════════════════ */

const RECENT_STORAGE_KEY = 'bigfin_recent_items_v1';
const MAX_RECENT_ITEMS = 8;

const DEFAULT_RECENT_ITEMS = [
  {
    id: 'page:dashboard',
    kind: 'page',
    targetId: 'dashboard',
    title: 'Dashboard',
    subtitle: 'Overall progress, owner KPIs & late alerts',
    icon: '📊',
    shortcut: 'D',
  },
  {
    id: 'page:gantt',
    kind: 'page',
    targetId: 'gantt',
    title: 'Gantt Timeline',
    subtitle: 'Schedule bars, dependencies & milestones',
    icon: '📅',
    shortcut: 'G',
  },
  {
    id: 'action:create-task',
    kind: 'action',
    targetId: 'create-task',
    title: 'Create New Task',
    subtitle: 'Open task creation modal in Project Tracker',
    icon: '➕',
    shortcut: 'C',
  },
];

export function getRecentItems() {
  try {
    if (typeof localStorage === 'undefined') return [...DEFAULT_RECENT_ITEMS];
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [...DEFAULT_RECENT_ITEMS];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : [...DEFAULT_RECENT_ITEMS];
  } catch {
    return [...DEFAULT_RECENT_ITEMS];
  }
}

export function pushRecentItem(item) {
  if (!item || !item.id) return getRecentItems();
  const current = getRecentItems();
  const entry = {
    ...item,
    timestamp: Date.now(),
  };
  const next = [entry, ...current.filter((r) => r.id !== item.id)].slice(0, MAX_RECENT_ITEMS);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function clearRecentItems() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(RECENT_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
  return [];
}
