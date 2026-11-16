import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import 'fake-indexeddb/auto';
import App from '../App.jsx';
import CommandPalette from '../components/CommandPalette.jsx';
import ShortcutsModal from '../components/ShortcutsModal.jsx';
import SettingsView from '../components/SettingsView.jsx';
import { isEditableElement, COMMON_SHORTCUT_ACTIONS } from '../utils/shortcuts.js';
import { DEFAULT_SETTINGS, computeSettingsDiff } from '../utils/settingsStore.js';
import { getLeafTasks, calculateRollup, getDescendantIds } from '../utils/treeUtils.js';
import { cascadeTaskDates } from '../storage/dateCascader.js';

describe('Input Guard (isEditableElement)', () => {
  it('detects text inputs, textareas, selects, and contenteditable elements', () => {
    const textInput = document.createElement('input');
    textInput.type = 'text';
    expect(isEditableElement(textInput)).toBe(true);

    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    expect(isEditableElement(searchInput)).toBe(true);

    const textarea = document.createElement('textarea');
    expect(isEditableElement(textarea)).toBe(true);

    const select = document.createElement('select');
    expect(isEditableElement(select)).toBe(true);

    const editableDiv = document.createElement('div');
    editableDiv.setAttribute('contenteditable', 'true');
    const childSpan = document.createElement('span');
    editableDiv.appendChild(childSpan);
    expect(isEditableElement(childSpan)).toBe(true);
  });

  it('allows shortcuts on non-text controls and static elements', () => {
    const button = document.createElement('button');
    expect(isEditableElement(button)).toBe(false);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    expect(isEditableElement(checkbox)).toBe(false);

    const div = document.createElement('div');
    expect(isEditableElement(div)).toBe(false);
    expect(isEditableElement(null)).toBe(false);
  });
});

describe('CommandPalette', () => {
  const recentItems = [
    { id: 'page:dashboard', kind: 'page', targetId: 'dashboard', title: 'Dashboard', subtitle: 'Overview', icon: '📊', shortcut: 'D' },
  ];
  const tasks = [
    { id: 't1', name: 'Install Solar Inverter', status: 'In Progress', taskType: 'task', targetDateFinish: '2026-12-01' },
  ];

  it('renders Recent Items, Pages, and Actions and filters by query', () => {
    const onNavigate = vi.fn();
    const onRunAction = vi.fn();
    const onClose = vi.fn();

    render(
      <CommandPalette
        isOpen={true}
        onClose={onClose}
        recentItems={recentItems}
        tasks={tasks}
        onNavigate={onNavigate}
        onRunAction={onRunAction}
      />
    );

    expect(screen.getByText('Recent Items')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Pages' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Actions' })).toBeInTheDocument();
    expect(screen.getAllByText('Pages').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Actions').length).toBeGreaterThanOrEqual(2);

    const input = screen.getByLabelText('Command palette search');
    fireEvent.change(input, { target: { value: 'Solar Inverter' } });
    expect(screen.getByText('Matching Tasks')).toBeInTheDocument();
    expect(screen.getByText('Install Solar Inverter')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'Create New Task' } });
    expect(screen.getByText('Create New Task')).toBeInTheDocument();
  });

  it('supports ArrowDown and Enter keyboard navigation', () => {
    const onRunAction = vi.fn();
    const onClose = vi.fn();

    render(
      <CommandPalette
        isOpen={true}
        onClose={onClose}
        recentItems={[]}
        tasks={[]}
        onNavigate={vi.fn()}
        onRunAction={onRunAction}
      />
    );

    const input = screen.getByLabelText('Command palette search');
    fireEvent.change(input, { target: { value: 'Export JSON Backup' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onRunAction).toHaveBeenCalledWith('export-backup');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('ShortcutsModal ("?" overlay)', () => {
  it('lists all 10 most common actions and system shortcuts', () => {
    expect(COMMON_SHORTCUT_ACTIONS).toHaveLength(10);

    render(<ShortcutsModal isOpen={true} onClose={vi.fn()} onRunAction={vi.fn()} />);

    expect(screen.getByText('10 Most Common Actions')).toBeInTheDocument();
    for (const action of COMMON_SHORTCUT_ACTIONS) {
      expect(screen.getByText(action.label)).toBeInTheDocument();
    }
    expect(screen.getByText('Open Command Palette')).toBeInTheDocument();
    expect(screen.getByText('Toggle Shortcuts Help')).toBeInTheDocument();
  });
});

describe('App Keyboard Shortcuts & Input Guard Integration', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('opens Command Palette with Ctrl+K and Shortcuts with ?, while blocking shortcuts inside inputs', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.queryByText(/Loading project data/i)).not.toBeInTheDocument();
    });

    // Press "?" outside inputs -> opens ShortcutsModal
    fireEvent.keyDown(window, { key: '?' });
    expect(screen.getByRole('dialog', { name: 'Keyboard Shortcuts' })).toBeInTheDocument();

    // Press Escape -> closes ShortcutsModal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Keyboard Shortcuts' })).not.toBeInTheDocument();

    // Press Ctrl+K -> opens CommandPalette
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Command Palette' })).toBeInTheDocument();

    // Typing "?" or "c" inside the palette search input must NOT open ShortcutsModal or CreateTaskModal
    const paletteInput = screen.getByLabelText('Command palette search');
    paletteInput.focus();
    fireEvent.keyDown(paletteInput, { key: '?' });
    fireEvent.keyDown(paletteInput, { key: 'c' });
    expect(screen.queryByRole('dialog', { name: 'Keyboard Shortcuts' })).not.toBeInTheDocument();

    // Close Command Palette, navigate to Settings ("s"), and test typing shortcut letters into an <input>
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 's' });
    const projectNameInput = await screen.findByLabelText(/Project Title/i);
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();

    projectNameInput.focus();
    for (const ch of ['c', 'n', 'd', 't', 'g', 'l', 'm', 'e', 'r', '?', '/']) {
      fireEvent.keyDown(projectNameInput, { key: ch });
    }
    // Must still remain on Settings with no Shortcuts modal opened
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Keyboard Shortcuts' })).not.toBeInTheDocument();
  });
});

describe('SettingsView & Diff Confirmation', () => {
  it('tracks what changed and displays save confirmation', () => {
    const modified = { ...DEFAULT_SETTINGS, tableDensity: 'compact', dueSoonDays: 5 };
    const diff = computeSettingsDiff(DEFAULT_SETTINGS, modified);
    expect(diff).toHaveLength(2);
    expect(diff.map((d) => d.key)).toEqual(['dueSoonDays', 'tableDensity']);

    const onSave = vi.fn();
    function Harness() {
      const [settings, setSettings] = useState(DEFAULT_SETTINGS);
      return (
        <SettingsView
          settings={settings}
          onSaveSettings={(next) => {
            setSettings(next);
            onSave(next);
          }}
        />
      );
    }

    render(<Harness />);

    const densitySelect = screen.getByLabelText(/Table Row Density/i);
    fireEvent.change(densitySelect, { target: { value: 'compact' } });

    expect(screen.getByLabelText('Unsaved changes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Save Settings/i }));

    expect(onSave).toHaveBeenCalledTimes(1);
    const savedBanner = screen.getByRole('status');
    expect(within(savedBanner).getByText(/Settings saved/i)).toBeInTheDocument();
    expect(within(savedBanner).getByText(/Compact \(High Density\)/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Unsaved changes')).not.toBeInTheDocument();
  });
});

describe('Math & Cycle-Guard Optimizations', () => {
  it('computes leaf tasks in O(N) and handles cyclic trees/dependencies safely', () => {
    const tasks = [
      { id: 'sec', parentId: null, taskType: 'section', status: 'Not Started', percentComplete: 0 },
      { id: 't1', parentId: 'sec', taskType: 'task', status: 'Completed', percentComplete: 100 },
      { id: 't2', parentId: 'sec', taskType: 'task', status: 'In Progress', percentComplete: 50 },
    ];
    const leaves = getLeafTasks(tasks);
    expect(leaves.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(calculateRollup(tasks[0], tasks).percentComplete).toBe(75);

    // Cyclic parentIds should terminate cleanly
    const cyclicTree = [
      { id: 'a', parentId: 'b', percentComplete: 20 },
      { id: 'b', parentId: 'a', percentComplete: 80 },
    ];
    expect(() => getDescendantIds('a', cyclicTree)).not.toThrow();
    expect(() => calculateRollup(cyclicTree[0], cyclicTree)).not.toThrow();

    // Cyclic dependencies in dateCascader should terminate cleanly without stack overflow
    const cyclicMap = {
      a: { id: 'a', dependsOnTaskId: 'b', targetDateStart: '2026-05-01', targetDateFinish: '2026-05-05' },
      b: { id: 'b', dependsOnTaskId: 'a', targetDateStart: '2026-05-06', targetDateFinish: '2026-05-10' },
    };
    const modified = cascadeTaskDates(cyclicMap, 'a', 3);
    expect(modified.has('b')).toBe(true);
    expect(cyclicMap.b.targetDateStart).toBe('2026-05-09');
    expect(cyclicMap.a.targetDateStart).toBe('2026-05-01');
  });
});
