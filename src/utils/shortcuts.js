/* ═══════════════════════════════════════════════════════════════
   Shortcuts & Navigation Registry — Bigfin Squid Project Management
   Centralizes Pages, 10 Most Common Action Shortcuts, and Input Guard
   ═══════════════════════════════════════════════════════════════ */

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'submit',
  'reset',
  'checkbox',
  'radio',
  'file',
  'image',
  'color',
]);

/**
 * Guard: returns true when the user is typing inside an editable field
 * so single-key shortcuts and "?" do not steal keystrokes.
 */
export function isEditableElement(el) {
  if (!el || typeof el !== 'object') return false;

  const tagName = (el.tagName || '').toUpperCase();
  if (tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true;
  }

  if (tagName === 'INPUT') {
    const type = String(el.type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }

  if (el.isContentEditable === true) {
    return true;
  }

  if (typeof el.closest === 'function' && el.closest('[contenteditable="true"], [contenteditable=""]')) {
    return true;
  }

  return false;
}

export const APP_PAGES = [
  {
    id: 'dashboard',
    icon: '📊',
    label: 'Dashboard',
    description: 'Overall progress ring, owner breakdown, late tasks & recent milestones',
    shortcut: 'D',
    keywords: 'home summary overview stats kpis progress',
  },
  {
    id: 'tracker',
    icon: '📋',
    label: 'Project Tracker',
    description: 'Hierarchical sections, tasks, dependencies & progress tracking',
    shortcut: 'T',
    keywords: 'tasks table sections hierarchy dependencies worklist',
  },
  {
    id: 'gantt',
    icon: '📅',
    label: 'Gantt Timeline',
    description: 'Visual timeline bars comparing planned vs actual dates',
    shortcut: 'G',
    keywords: 'timeline calendar schedule bars roadmap',
  },
  {
    id: 'daily',
    icon: '🗓️',
    label: 'Daily Tasks',
    description: 'Actionable tasks grouped by owner and current status',
    shortcut: 'L',
    keywords: 'today action items queue owner tasks',
  },
  {
    id: 'completed',
    icon: '✅',
    label: 'Completed',
    description: 'Archive of finished tasks with search, filters & durations',
    shortcut: null,
    keywords: 'done finished archive history',
  },
  {
    id: 'maintenance',
    icon: '📝',
    label: 'Event Log',
    description: 'Repairs, new installations, inspections & project milestones',
    shortcut: 'M',
    keywords: 'maintenance repairs installations milestones log history',
  },
  {
    id: 'vendors',
    icon: '📇',
    label: 'Vendors',
    description: 'Subcontractors, suppliers, accounts & CRM interaction logs',
    shortcut: 'V',
    keywords: 'contractors suppliers crm contacts directory',
  },
  {
    id: 'owners',
    icon: '👤',
    label: 'Owners',
    description: 'Team members, stakeholders & per-owner task progress',
    shortcut: null,
    keywords: 'people stakeholders assignees team members',
  },
  {
    id: 'shopping',
    icon: '🛒',
    label: 'Shopping List',
    description: 'Materials and supplies aggregated across active tasks',
    shortcut: null,
    keywords: 'supplies materials purchases hardware buy',
  },
  {
    id: 'import',
    icon: '📥',
    label: 'Import Data',
    description: 'Import project schedules from Excel (.xlsx / .xls)',
    shortcut: null,
    keywords: 'excel spreadsheet upload import migration',
  },
  {
    id: 'settings',
    icon: '⚙️',
    label: 'Settings',
    description: 'Workspace defaults, schedule thresholds & display preferences',
    shortcut: 'S',
    keywords: 'preferences options defaults configuration density',
  },
];

/**
 * The 10 most common action shortcuts, plus system shortcuts for the "?" overlay.
 */
export const COMMON_SHORTCUT_ACTIONS = [
  {
    id: 'create-task',
    key: 'c',
    displayKey: 'C',
    label: 'Create New Task',
    description: 'Jump to Project Tracker and open the Create Task modal',
    icon: '➕',
    keywords: 'new task add create item',
  },
  {
    id: 'create-section',
    key: 'n',
    displayKey: 'N',
    label: 'Create New Section',
    description: 'Jump to Project Tracker and add a new phase or section header',
    icon: '§',
    keywords: 'new section phase group add',
  },
  {
    id: 'focus-search',
    key: '/',
    displayKey: '/',
    label: 'Focus Search / Filter',
    description: 'Focus the search box on the current page or open Command Palette search',
    icon: '🔍',
    keywords: 'search filter find query lookup',
  },
  {
    id: 'goto-dashboard',
    key: 'd',
    displayKey: 'D',
    label: 'Go to Dashboard',
    description: 'Switch to the Project Summary Dashboard',
    icon: '📊',
    keywords: 'dashboard home summary overview',
  },
  {
    id: 'goto-tracker',
    key: 't',
    displayKey: 'T',
    label: 'Go to Project Tracker',
    description: 'Switch to the main hierarchical Project Tracker table',
    icon: '📋',
    keywords: 'tracker table list tasks',
  },
  {
    id: 'goto-gantt',
    key: 'g',
    displayKey: 'G',
    label: 'Go to Gantt Timeline',
    description: 'Switch to the Gantt Timeline chart view',
    icon: '📅',
    keywords: 'gantt timeline chart dates',
  },
  {
    id: 'goto-daily',
    key: 'l',
    displayKey: 'L',
    label: 'Go to Daily Tasks',
    description: 'Switch to Daily Action Items grouped by owner',
    icon: '🗓️',
    keywords: 'daily action items today list',
  },
  {
    id: 'goto-maintenance',
    key: 'm',
    displayKey: 'M',
    label: 'Go to Event Log',
    description: 'Switch to Repairs, Installations & Milestones Event Log',
    icon: '📝',
    keywords: 'event log maintenance repairs milestones',
  },
  {
    id: 'export-backup',
    key: 'e',
    displayKey: 'E',
    label: 'Export JSON Backup',
    description: 'Download a full JSON backup of tasks, vendors, owners & log entries',
    icon: '⬇️',
    keywords: 'export backup json download save',
  },
  {
    id: 'refresh-data',
    key: 'r',
    displayKey: 'R',
    label: 'Refresh & Sync Data',
    description: 'Reload all project records from local browser storage',
    icon: '🔄',
    keywords: 'refresh reload sync update',
  },
];

export const EXTRA_PALETTE_ACTIONS = [
  {
    id: 'goto-vendors',
    key: 'v',
    displayKey: 'V',
    label: 'Go to Vendors',
    description: 'Open the Vendor & Contractor Directory',
    icon: '📇',
    keywords: 'vendors contractors directory',
  },
  {
    id: 'goto-settings',
    key: 's',
    displayKey: 'S',
    label: 'Open Settings',
    description: 'Configure workspace defaults, schedule alerts & row density',
    icon: '⚙️',
    keywords: 'settings preferences config',
  },
  {
    id: 'toggle-density',
    key: null,
    displayKey: null,
    label: 'Toggle Table Row Density',
    description: 'Switch between Comfortable and Compact table rows',
    icon: '📐',
    keywords: 'compact comfortable density spacing rows',
  },
  {
    id: 'open-shortcuts',
    key: '?',
    displayKey: '?',
    label: 'Show Keyboard Shortcuts',
    description: 'Open the keyboard shortcuts reference overlay',
    icon: '⌨️',
    keywords: 'help shortcuts hotkeys keys',
  },
];

export const SYSTEM_SHORTCUTS = [
  {
    id: 'cmd-k',
    keys: ['Ctrl / ⌘', 'K'],
    label: 'Open Command Palette',
    description: 'Search pages, actions, recent items & tasks from anywhere (works even inside inputs)',
  },
  {
    id: 'help-overlay',
    keys: ['?'],
    label: 'Toggle Shortcuts Help',
    description: 'Open or close this keyboard shortcuts reference overlay',
  },
  {
    id: 'escape',
    keys: ['Esc'],
    label: 'Close Modal / Palette',
    description: 'Dismiss the active overlay, dialog, or sidebar drawer',
  },
];
