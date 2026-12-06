/* ═══════════════════════════════════════════════════════════════
   App — Root Component — Project management software
   ═══════════════════════════════════════════════════════════════ */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Layout from './components/Layout.jsx';
import TaskTable from './components/TaskTable.jsx';
import SummaryDashboard from './components/SummaryDashboard.jsx';
import DailyTaskList from './components/DailyTaskList.jsx';
import CompletedView from './components/CompletedView.jsx';
import MaintenanceLog from './components/MaintenanceLog.jsx';
import ImportWizard from './components/ImportWizard.jsx';
import GanttTimeline from './components/GanttTimeline.jsx';
import VendorPanel from './components/VendorPanel.jsx';
import OwnerPanel from './components/OwnerPanel.jsx';
import ShoppingList from './components/ShoppingList.jsx';
import SettingsView from './components/SettingsView.jsx';
import PdfReportView from './components/PdfReportView.jsx';
import CommandPalette from './components/CommandPalette.jsx';
import ShortcutsModal from './components/ShortcutsModal.jsx';
import {
  fetchTasks, fetchMaintenance,
  updateTask, deleteTask, createTask,
  createMaintenance, updateMaintenance, deleteMaintenance,
  fetchVendors, createVendor,
  fetchOwners, createOwner,
  exportBackupDownload,
} from './api/client.js';
import { dbImportAllData } from './storage/db.js';
import { loadSettings, saveSettings } from './utils/settingsStore.js';
import { getRecentItems, pushRecentItem } from './utils/recentItemsStore.js';
import {
  APP_PAGES,
  COMMON_SHORTCUT_ACTIONS,
  EXTRA_PALETTE_ACTIONS,
  isEditableElement,
} from './utils/shortcuts.js';
import { buildRenovationStarterData } from './utils/starterTemplates.js';
import { mountBigfinSquidBridge } from './integrations/bridgeTransport.js';

const VIEWS = {
  dashboard:    'dashboard',
  tracker:      'tracker',
  gantt:        'gantt',
  daily:        'daily',
  completed:    'completed',
  maintenance:  'maintenance',
  vendors:      'vendors',
  owners:       'owners',
  shopping:     'shopping',
  import:       'import',
  settings:     'settings',
};

const ALL_SHORTCUT_ACTIONS = [...COMMON_SHORTCUT_ACTIONS, ...EXTRA_PALETTE_ACTIONS];
const PAGE_BY_ID = new Map(APP_PAGES.map((p) => [p.id, p]));
const ACTION_BY_ID = new Map(ALL_SHORTCUT_ACTIONS.map((a) => [a.id, a]));

export default function App() {
  const [settings, setSettings] = useState(() => loadSettings());
  const [currentView, setCurrentView] = useState(() => settings.defaultView || VIEWS.tracker);
  const [tasks, setTasks] = useState([]);
  const [maintenanceEntries, setMaintenanceEntries] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [owners, setOwners] = useState([]);
  const [loading, setLoading] = useState(true);
  const [lastSynced, setLastSynced] = useState(null);  // timestamp of last background refresh
  const [activeModalCount] = useState(0); // pause poll when modals open

  /* Navigation & Shortcut Overlays */
  const [recentItems, setRecentItems] = useState(() => getRecentItems());
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [pendingCreateType, setPendingCreateType] = useState(null); // 'task' | 'section' | null
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  /* Dashboard Navigation State */
  const [focusedSectionId, setFocusedSectionId] = useState(null);
  const [focusedTaskId, setFocusedTaskId] = useState(null);
  /* Vendor-triggered task creation defaults */
  const [vendorTaskDefaults, setVendorTaskDefaults] = useState(null);

  const showToast = useCallback((message, variant = 'success') => {
    setToast({ message, variant, id: Date.now() });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const recordRecent = useCallback((entry) => {
    setRecentItems(pushRecentItem(entry));
  }, []);

  /* ── Data Loading ───────────────────────────────────────── */
  const refreshTasks = useCallback(async () => {
    try {
      const data = await fetchTasks();
      const arr = data?.tasks ?? data; setTasks(Array.isArray(arr) ? arr : []);
    } catch (err) {
      console.error('Failed to fetch tasks:', err);
    }
  }, []);

  const refreshMaintenance = useCallback(async () => {
    try {
      const data = await fetchMaintenance();
      const mArr = data?.maintenance ?? data; setMaintenanceEntries(Array.isArray(mArr) ? mArr : []);
    } catch (err) {
      console.error('Failed to fetch maintenance:', err);
    }
  }, []);

  const refreshVendors = useCallback(async () => {
    try {
      const data = await fetchVendors();
      const vArr = data?.vendors ?? data; setVendors(Array.isArray(vArr) ? vArr : []);
    } catch (err) {
      console.error('Failed to fetch vendors:', err);
    }
  }, []);

  const refreshOwners = useCallback(async () => {
    try {
      const data = await fetchOwners();
      const oArr = data?.owners ?? data; setOwners(Array.isArray(oArr) ? oArr : []);
    } catch (err) {
      console.error('Failed to fetch owners:', err);
    }
  }, []);

  const handleDataReload = useCallback(async () => {
    setLoading(true);
    await Promise.all([refreshTasks(), refreshMaintenance(), refreshVendors(), refreshOwners()]);
    setLoading(false);
    setLastSynced(Date.now());
  }, [refreshTasks, refreshMaintenance, refreshVendors, refreshOwners]);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      await Promise.all([refreshTasks(), refreshMaintenance(), refreshVendors(), refreshOwners()]);
      setLoading(false);
      setLastSynced(Date.now());
    };
    load();
  }, [refreshTasks, refreshMaintenance, refreshVendors, refreshOwners]);

  /* ── Background Poll — 30s, paused while any modal is open ── */
  useEffect(() => {
    const INTERVAL_MS = 30_000;
    const id = setInterval(async () => {
      if (activeModalCount > 0) return; // don't refresh mid-edit
      await Promise.all([refreshTasks(), refreshVendors(), refreshOwners()]);
      setLastSynced(Date.now());
    }, INTERVAL_MS);
    return () => clearInterval(id);
  }, [activeModalCount, refreshTasks, refreshVendors, refreshOwners]);

  /* ── Navigation & Action Execution ──────────────────────── */
  const navigateTo = useCallback((viewId) => {
    setCurrentView(viewId);
    const page = PAGE_BY_ID.get(viewId);
    if (page) {
      recordRecent({
        id: `page:${page.id}`,
        kind: 'page',
        targetId: page.id,
        title: page.label,
        subtitle: page.description,
        icon: page.icon,
        shortcut: page.shortcut,
      });
    }
  }, [recordRecent]);

  /* ── Silent TuskFish / Bay Scallop Co-Installed API Bridge ─ */
  const bridgeRef = useRef(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const reloadRef = useRef(handleDataReload);
  reloadRef.current = handleDataReload;
  const navigateRef = useRef(navigateTo);
  navigateRef.current = navigateTo;

  useEffect(() => {
    const bridge = mountBigfinSquidBridge({
      onDataChanged: async () => {
        await reloadRef.current?.();
      },
      onNavigate: (viewId, opts = {}) => {
        if (opts.sectionId) setFocusedSectionId(opts.sectionId);
        if (opts.taskId) setFocusedTaskId(opts.taskId);
        if (viewId && Object.values(VIEWS).includes(viewId)) {
          navigateRef.current?.(viewId);
        }
      },
      getSettings: () => settingsRef.current,
    });
    bridgeRef.current = bridge;
    return () => {
      bridge.unmount();
      bridgeRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!loading && bridgeRef.current) {
      bridgeRef.current.publishSnapshot();
    }
  }, [loading, tasks, vendors, owners, maintenanceEntries, settings]);

  const focusPageSearch = useCallback(() => {
    const existingInput = document.getElementById('global-search-input');
    if (existingInput) {
      existingInput.focus();
      existingInput.select?.();
      return;
    }
    setCurrentView(VIEWS.tracker);
    setTimeout(() => {
      const trackerInput = document.getElementById('global-search-input');
      if (trackerInput) {
        trackerInput.focus();
        trackerInput.select?.();
      }
    }, 60);
  }, []);

  const executeAction = useCallback(async (actionId) => {
    const meta = ACTION_BY_ID.get(actionId);
    if (meta && actionId !== 'open-shortcuts') {
      recordRecent({
        id: `action:${meta.id}`,
        kind: 'action',
        targetId: meta.id,
        title: meta.label,
        subtitle: meta.description,
        icon: meta.icon,
        shortcut: meta.displayKey,
      });
    }

    switch (actionId) {
      case 'create-task':
        setCurrentView(VIEWS.tracker);
        setPendingCreateType('task');
        break;
      case 'create-section':
        setCurrentView(VIEWS.tracker);
        setPendingCreateType('section');
        break;
      case 'focus-search':
        focusPageSearch();
        break;
      case 'goto-dashboard':
        navigateTo(VIEWS.dashboard);
        break;
      case 'goto-tracker':
        navigateTo(VIEWS.tracker);
        break;
      case 'goto-gantt':
        navigateTo(VIEWS.gantt);
        break;
      case 'goto-daily':
        navigateTo(VIEWS.daily);
        break;
      case 'goto-maintenance':
        navigateTo(VIEWS.maintenance);
        break;
      case 'goto-vendors':
        navigateTo(VIEWS.vendors);
        break;
      case 'goto-settings':
        navigateTo(VIEWS.settings);
        break;
      case 'export-backup':
        try {
          const filename = await exportBackupDownload();
          showToast(`Exported backup: ${filename}`);
        } catch (err) {
          showToast(`Backup failed: ${err.message}`, 'error');
        }
        break;
      case 'refresh-data':
        await handleDataReload();
        showToast('Project data refreshed from local storage');
        break;
      case 'toggle-density': {
        const nextDensity = settings.tableDensity === 'compact' ? 'comfortable' : 'compact';
        const saved = saveSettings({ ...settings, tableDensity: nextDensity });
        setSettings(saved);
        showToast(`Table density set to ${nextDensity}`);
        break;
      }
      case 'open-shortcuts':
        setIsShortcutsOpen(true);
        break;
      default:
        break;
    }
  }, [focusPageSearch, handleDataReload, navigateTo, recordRecent, settings, showToast]);

  /* ── Global Keyboard Shortcuts & Command Palette ────────── */
  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      const keyLower = (e.key || '').toLowerCase();

      // Cmd/Ctrl + K toggles Command Palette (always active, even in inputs)
      if ((e.metaKey || e.ctrlKey) && keyLower === 'k') {
        e.preventDefault();
        setIsShortcutsOpen(false);
        setIsPaletteOpen((prev) => !prev);
        return;
      }

      if (e.key === 'Escape') {
        if (isPaletteOpen) {
          e.preventDefault();
          setIsPaletteOpen(false);
          return;
        }
        if (isShortcutsOpen) {
          e.preventDefault();
          setIsShortcutsOpen(false);
          return;
        }
      }

      // Let Command Palette handle keys when open
      if (isPaletteOpen) return;

      // Input Guard: NEVER fire single-key shortcuts or "?" while typing in inputs
      if (isEditableElement(e.target) || isEditableElement(document.activeElement)) {
        return;
      }

      // Never hijack browser/OS modifier combinations
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '?') {
        e.preventDefault();
        setIsShortcutsOpen((prev) => !prev);
        return;
      }

      // If Shortcuts overlay is open, don't fire background single-key shortcuts
      if (isShortcutsOpen) return;

      const matched = ALL_SHORTCUT_ACTIONS.find((a) => a.key && a.key === keyLower);
      if (matched) {
        e.preventDefault();
        executeAction(matched.id);
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [executeAction, isPaletteOpen, isShortcutsOpen]);

  /* ── Task Handlers ──────────────────────────────────────── */
  const handleTaskUpdate = useCallback(async (id, updates) => {
    try {
      const updated = await updateTask(id, updates);
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...updated } : t)));
      refreshTasks(); // fetch full tree to show lock-step date cascading
    } catch (err) {
      console.error('Failed to update task:', err);
    }
  }, [refreshTasks]);

  const handleTaskDelete = useCallback(async (id) => {
    try {
      await deleteTask(id);
      refreshTasks(); // fetch full tree to remove cascaded deletions
    } catch (err) {
      console.error('Failed to delete task:', err);
    }
  }, [refreshTasks]);

  const handleTaskCreate = useCallback(async (task) => {
    try {
      const created = await createTask(task);
      setTasks((prev) => [...prev, created]);
      return created; // Return so callers (e.g. prerequisite flow) can use the new ID
    } catch (err) {
      console.error('Failed to create task:', err);
      return null;
    }
  }, []);

  const handleVendorCreate = useCallback(async (stub) => {
    try {
      const created = await createVendor(stub);
      setVendors(prev => [...prev, created]);
      return created;
    } catch (err) {
      console.error('Failed to create vendor stub:', err);
      return null;
    }
  }, []);

  const handleOwnerCreate = useCallback(async (stub) => {
    try {
      const created = await createOwner(stub);
      setOwners(prev => [...prev, created]);
      return created;
    } catch (err) {
      console.error('Failed to create owner stub:', err);
      return null;
    }
  }, []);

  /* ── Maintenance CRUD ──────────────────────────────────── */
  const handleMaintenanceAdd = useCallback(async (entry) => {
    const created = await createMaintenance(entry);
    setMaintenanceEntries((prev) => [...prev, created]);
  }, []);

  const handleMaintenanceUpdate = useCallback(async (id, updates) => {
    const updated = await updateMaintenance(id, updates);
    setMaintenanceEntries((prev) =>
      prev.map((e) => (e.id === id ? { ...e, ...updated } : e))
    );
  }, []);

  const handleMaintenanceDelete = useCallback(async (id) => {
    await deleteMaintenance(id);
    setMaintenanceEntries((prev) => prev.filter((e) => e.id !== id));
  }, []);

  /* ── Import & Starter Template ─────────────────────────── */
  const handleImportComplete = useCallback(async () => {
    await refreshTasks();
  }, [refreshTasks]);

  const handleLoadStarterTemplate = useCallback(async () => {
    const starter = buildRenovationStarterData();
    await dbImportAllData(starter);
    await handleDataReload();
    showToast('Loaded sample renovation starter project');
  }, [handleDataReload, showToast]);

  const handleOpenTaskFromPalette = useCallback((taskId, item) => {
    if (item) {
      recordRecent({
        id: `task:${taskId}`,
        kind: 'task',
        targetId: taskId,
        title: item.title,
        subtitle: item.subtitle,
        icon: item.icon || '📌',
      });
    }
    setFocusedTaskId(taskId);
    setCurrentView(VIEWS.tracker);
  }, [recordRecent]);

  /* ── View Rendering ─────────────────────────────────────── */
  const renderContent = () => {
    if (loading) {
      return (
        <div className="empty-state">
          <div className="loading-spinner" />
          <p className="empty-state-text">Loading project data…</p>
        </div>
      );
    }

    switch (currentView) {
      case VIEWS.tracker:
        return (
          <TaskTable
            tasks={tasks}
            vendors={vendors}
            owners={owners}
            maintenanceEntries={maintenanceEntries}
            settings={settings}
            onTaskUpdate={handleTaskUpdate}
            onTaskDelete={handleTaskDelete}
            onTaskCreate={handleTaskCreate}
            onTasksRefresh={refreshTasks}
            onVendorCreate={handleVendorCreate}
            onOwnerCreate={handleOwnerCreate}
            onLoadStarterTemplate={handleLoadStarterTemplate}
            focusedSectionId={focusedSectionId}
            focusedTaskId={focusedTaskId}
            vendorTaskDefaults={vendorTaskDefaults}
            externalCreateType={pendingCreateType}
            onClearExternalCreate={() => setPendingCreateType(null)}
            onClearFocus={() => { setFocusedSectionId(null); setFocusedTaskId(null); setVendorTaskDefaults(null); }}
          />
        );

      case VIEWS.dashboard:
        return (
          <SummaryDashboard
            tasks={tasks}
            owners={owners}
            maintenanceEntries={maintenanceEntries}
            onFocusSection={(id) => {
              setFocusedSectionId(id);
              navigateTo(VIEWS.tracker);
            }}
            onFocusTask={(id) => {
              setFocusedTaskId(id);
              navigateTo(VIEWS.tracker);
            }}
            onNavigate={navigateTo}
            onCreateFirstTask={() => executeAction('create-task')}
            onLoadStarterTemplate={handleLoadStarterTemplate}
          />
        );

      case VIEWS.daily:
        return (
          <DailyTaskList
            tasks={tasks}
            owners={owners}
            onTaskUpdate={handleTaskUpdate}
            onNavigateTracker={() => navigateTo(VIEWS.tracker)}
          />
        );

      case VIEWS.completed:
        return (
          <CompletedView
            tasks={tasks}
            onNavigateTracker={() => navigateTo(VIEWS.tracker)}
          />
        );

      case VIEWS.gantt:
        return (
          <div className="gantt-full-view">
            <GanttTimeline
              tasks={tasks}
              fullPage
              onFocusTask={(id) => {
                setFocusedTaskId(id);
                navigateTo(VIEWS.tracker);
              }}
              onNavigateTracker={() => navigateTo(VIEWS.tracker)}
            />
          </div>
        );

      case VIEWS.maintenance:
        return (
          <MaintenanceLog
            entries={maintenanceEntries}
            onAdd={handleMaintenanceAdd}
            onUpdate={handleMaintenanceUpdate}
            onDelete={handleMaintenanceDelete}
            tasks={tasks}
          />
        );

      case VIEWS.import:
        return <ImportWizard onImportComplete={handleImportComplete} />;

      case VIEWS.vendors:
        return (
          <VendorPanel
            vendors={vendors}
            onVendorsChange={setVendors}
            tasks={tasks}
            onCreateTask={(defaults) => {
              setVendorTaskDefaults(defaults);
              navigateTo(VIEWS.tracker);
            }}
          />
        );

      case VIEWS.owners:
        return (
          <OwnerPanel
            owners={owners}
            onOwnersChange={setOwners}
            tasks={tasks}
            onFocusTask={(id) => {
              setFocusedTaskId(id);
              navigateTo(VIEWS.tracker);
            }}
          />
        );

      case VIEWS.shopping:
        return (
          <ShoppingList
            tasks={tasks}
            onTaskUpdate={handleTaskUpdate}
            onTasksRefresh={refreshTasks}
            onNavigateTracker={() => navigateTo(VIEWS.tracker)}
          />
        );

      case VIEWS.settings:
        return (
          <SettingsView
            settings={settings}
            onSaveSettings={(next) => {
              setSettings(next);
              showToast('Workspace settings updated');
            }}
          />
        );

      default:
        return null;
    }
  };

  /* ── Render ─────────────────────────────────────────────────── */
  return (
    <div className={settings.tableDensity === 'compact' ? 'table-density-compact' : ''}>
      <Layout
        currentView={currentView}
        onNavigate={navigateTo}
        tasks={tasks}
        maintenanceEntries={maintenanceEntries}
        lastSynced={lastSynced}
        onDataReload={handleDataReload}
        onOpenPalette={() => setIsPaletteOpen(true)}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        settings={settings}
        onDismissStorageNotice={() => {
          const updated = saveSettings({ ...settings, showStorageNotice: false });
          setSettings(updated);
          showToast('Storage reminder hidden (re-enable anytime in Settings)');
        }}
      >
        {renderContent()}
      </Layout>

      <CommandPalette
        isOpen={isPaletteOpen}
        onClose={() => setIsPaletteOpen(false)}
        recentItems={recentItems}
        tasks={tasks}
        onNavigate={navigateTo}
        onRunAction={executeAction}
        onOpenTask={handleOpenTaskFromPalette}
      />

      <ShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
        onRunAction={executeAction}
      />

      <PdfReportView tasks={tasks} maintenanceEntries={maintenanceEntries} vendors={vendors} owners={owners} />

      {toast && (
        <div className="toast-container" role="status" aria-live="polite">
          <div className={`toast toast-${toast.variant}`}>
            <span className="toast-icon" aria-hidden="true">
              {toast.variant === 'error' ? '⚠️' : '✓'}
            </span>
            <span>{toast.message}</span>
            <button
              type="button"
              className="toast-dismiss"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
