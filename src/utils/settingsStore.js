/* ═══════════════════════════════════════════════════════════════
   Settings Store — Bigfin Squid Project Management
   Logical groups, sensible defaults, change diffing & persistence
   ═══════════════════════════════════════════════════════════════ */

export const SETTINGS_STORAGE_KEY = 'bigfin_settings_v1';

export const DEFAULT_SETTINGS = {
  projectName: 'Bigfin Squid',
  defaultView: 'tracker',
  defaultTaskStatus: 'Not Started',
  defaultDurationDays: 7,
  dueSoonDays: 3,
  autoCascadeDates: true,
  highlightOverdue: true,
  tableDensity: 'comfortable', // 'comfortable' | 'compact'
  showStorageNotice: true,
};

export const SETTINGS_GROUPS = [
  {
    id: 'workspace',
    title: 'Project & Workspace Defaults',
    icon: '🏠',
    description: 'Configure your project identity, initial landing page, and defaults applied to newly created tasks.',
    fields: [
      {
        key: 'projectName',
        label: 'Project Title',
        type: 'text',
        placeholder: 'e.g. Hawaii House Renovation',
        description: 'Displayed in the sidebar header and used to identify your workspace.',
        defaultValue: DEFAULT_SETTINGS.projectName,
      },
      {
        key: 'defaultView',
        label: 'Startup Page',
        type: 'select',
        description: 'Which screen opens automatically when you launch Bigfin Squid.',
        defaultValue: DEFAULT_SETTINGS.defaultView,
        options: [
          { value: 'tracker', label: 'Project Tracker' },
          { value: 'dashboard', label: 'Dashboard Overview' },
          { value: 'daily', label: 'Daily Tasks' },
          { value: 'gantt', label: 'Gantt Timeline' },
        ],
      },
      {
        key: 'defaultTaskStatus',
        label: 'Default Status for New Tasks',
        type: 'select',
        description: 'Initial status pre-selected in the Create Task dialog.',
        defaultValue: DEFAULT_SETTINGS.defaultTaskStatus,
        options: [
          { value: 'Not Started', label: 'Not Started' },
          { value: 'In Progress', label: 'In Progress' },
        ],
      },
      {
        key: 'defaultDurationDays',
        label: 'Default Task Duration (days)',
        type: 'number',
        min: 1,
        max: 365,
        description: 'Suggested duration when creating a task with a start date.',
        defaultValue: DEFAULT_SETTINGS.defaultDurationDays,
      },
    ],
  },
  {
    id: 'schedule',
    title: 'Schedule & Risk Alerts',
    icon: '⏱️',
    description: 'Control how deadlines, overdue warnings, and dependent task shifts behave across the tracker.',
    fields: [
      {
        key: 'dueSoonDays',
        label: 'Due-Soon Warning Window (days)',
        type: 'number',
        min: 1,
        max: 30,
        description: 'Highlight active tasks in amber when their target finish date is within this many days.',
        defaultValue: DEFAULT_SETTINGS.dueSoonDays,
      },
      {
        key: 'autoCascadeDates',
        label: 'Auto-Cascade Dependent Task Dates',
        type: 'boolean',
        description: 'Automatically shift successor task dates when a prerequisite task schedule moves.',
        defaultValue: DEFAULT_SETTINGS.autoCascadeDates,
      },
      {
        key: 'highlightOverdue',
        label: 'Highlight Overdue Tasks in Red',
        type: 'boolean',
        description: 'Show red accent borders on unfinished tasks whose target finish date has passed.',
        defaultValue: DEFAULT_SETTINGS.highlightOverdue,
      },
    ],
  },
  {
    id: 'display',
    title: 'Display & Table Density',
    icon: '🎨',
    description: 'Tailor row density and informational banners to match your screen size and workflow.',
    fields: [
      {
        key: 'tableDensity',
        label: 'Table Row Density',
        type: 'select',
        description: 'Choose Comfortable for touch & relaxed reading, or Compact to fit more tasks on screen.',
        defaultValue: DEFAULT_SETTINGS.tableDensity,
        options: [
          { value: 'comfortable', label: 'Comfortable (Standard)' },
          { value: 'compact', label: 'Compact (High Density)' },
        ],
      },
      {
        key: 'showStorageNotice',
        label: 'Show Local Storage Reminder Bar',
        type: 'boolean',
        description: 'Display the subtle top reminder to back up local browser data regularly.',
        defaultValue: DEFAULT_SETTINGS.showStorageNotice,
      },
    ],
  },
];

const FIELD_BY_KEY = new Map();
for (const group of SETTINGS_GROUPS) {
  for (const field of group.fields) {
    FIELD_BY_KEY.set(field.key, field);
  }
}

export function sanitizeSettings(raw = {}) {
  const next = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object') return next;

  if (typeof raw.projectName === 'string' && raw.projectName.trim()) {
    next.projectName = raw.projectName.trim().slice(0, 80);
  }

  const validViews = new Set(['tracker', 'dashboard', 'daily', 'gantt']);
  if (validViews.has(raw.defaultView)) next.defaultView = raw.defaultView;

  const validStatuses = new Set(['Not Started', 'In Progress']);
  if (validStatuses.has(raw.defaultTaskStatus)) next.defaultTaskStatus = raw.defaultTaskStatus;

  const dur = Number(raw.defaultDurationDays);
  if (Number.isFinite(dur)) next.defaultDurationDays = Math.max(1, Math.min(365, Math.round(dur)));

  const due = Number(raw.dueSoonDays);
  if (Number.isFinite(due)) next.dueSoonDays = Math.max(1, Math.min(30, Math.round(due)));

  if (typeof raw.autoCascadeDates === 'boolean') next.autoCascadeDates = raw.autoCascadeDates;
  if (typeof raw.highlightOverdue === 'boolean') next.highlightOverdue = raw.highlightOverdue;

  if (raw.tableDensity === 'compact' || raw.tableDensity === 'comfortable') {
    next.tableDensity = raw.tableDensity;
  }

  if (typeof raw.showStorageNotice === 'boolean') next.showStorageNotice = raw.showStorageNotice;

  return next;
}

export function loadSettings() {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_SETTINGS };
    const saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!saved) return { ...DEFAULT_SETTINGS };
    return sanitizeSettings(JSON.parse(saved));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  const clean = sanitizeSettings(settings);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch (err) {
    console.warn('Could not persist settings to localStorage:', err);
  }
  return clean;
}

export function resetSettings() {
  return saveSettings(DEFAULT_SETTINGS);
}

function formatSettingValue(field, val) {
  if (!field) return String(val);
  if (field.type === 'boolean') return val ? 'Enabled' : 'Disabled';
  if (field.type === 'select' && field.options) {
    const opt = field.options.find((o) => o.value === val);
    return opt ? opt.label : String(val);
  }
  if (field.key === 'defaultDurationDays' || field.key === 'dueSoonDays') {
    return `${val} day${Number(val) === 1 ? '' : 's'}`;
  }
  return String(val);
}

/**
 * Compute human-readable diffs between two settings snapshots.
 * Returns [{ key, label, from, to }].
 */
export function computeSettingsDiff(prevSettings, nextSettings) {
  const prev = sanitizeSettings(prevSettings);
  const next = sanitizeSettings(nextSettings);
  const changes = [];

  for (const [key, field] of FIELD_BY_KEY.entries()) {
    if (prev[key] !== next[key]) {
      changes.push({
        key,
        label: field.label,
        from: formatSettingValue(field, prev[key]),
        to: formatSettingValue(field, next[key]),
      });
    }
  }

  return changes;
}
