/* ═══════════════════════════════════════════════════════════════
   CommandPalette — Cmd/Ctrl+K Quick Launcher & Search
   Searches Pages, Actions, Recent Items, and Project Tasks
   ═══════════════════════════════════════════════════════════════ */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { APP_PAGES, COMMON_SHORTCUT_ACTIONS, EXTRA_PALETTE_ACTIONS } from '../utils/shortcuts.js';

const TABS = [
  { id: 'all', label: 'All' },
  { id: 'recent', label: 'Recent' },
  { id: 'pages', label: 'Pages' },
  { id: 'actions', label: 'Actions' },
];

export default function CommandPalette({
  isOpen,
  onClose,
  recentItems = [],
  tasks = [],
  onNavigate,
  onRunAction,
  onOpenTask,
}) {
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveTab('all');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isOpen]);

  const allActions = useMemo(
    () => [...COMMON_SHORTCUT_ACTIONS, ...EXTRA_PALETTE_ACTIONS],
    []
  );

  const normalizedQuery = query.trim().toLowerCase();

  const matchesQuery = (text = '') => {
    if (!normalizedQuery) return true;
    return String(text).toLowerCase().includes(normalizedQuery);
  };

  const sections = useMemo(() => {
    const out = [];

    // 1. Recent Items
    if (activeTab === 'all' || activeTab === 'recent') {
      const recentMatches = recentItems
        .filter((r) => matchesQuery(`${r.title} ${r.subtitle} ${r.shortcut || ''}`))
        .slice(0, activeTab === 'recent' ? 8 : 4)
        .map((r) => ({
          ...r,
          section: 'Recent Items',
          paletteKey: `recent-${r.id}`,
        }));
      if (recentMatches.length > 0) {
        out.push({ title: 'Recent Items', items: recentMatches });
      }
    }

    // 2. Pages
    if (activeTab === 'all' || activeTab === 'pages') {
      const pageMatches = APP_PAGES
        .filter((p) => matchesQuery(`${p.label} ${p.description} ${p.keywords} ${p.shortcut || ''}`))
        .map((p) => ({
          id: `page:${p.id}`,
          paletteKey: `page-${p.id}`,
          kind: 'page',
          targetId: p.id,
          title: p.label,
          subtitle: p.description,
          icon: p.icon,
          shortcut: p.shortcut,
          section: 'Pages',
        }));
      if (pageMatches.length > 0) {
        out.push({ title: 'Pages', items: pageMatches });
      }
    }

    // 3. Actions
    if (activeTab === 'all' || activeTab === 'actions') {
      const actionMatches = allActions
        .filter((a) => matchesQuery(`${a.label} ${a.description} ${a.keywords} ${a.displayKey || ''}`))
        .map((a) => ({
          id: `action:${a.id}`,
          paletteKey: `action-${a.id}`,
          kind: 'action',
          targetId: a.id,
          title: a.label,
          subtitle: a.description,
          icon: a.icon,
          shortcut: a.displayKey,
          section: 'Actions',
        }));
      if (actionMatches.length > 0) {
        out.push({ title: 'Actions', items: actionMatches });
      }
    }

    // 4. Matching Project Tasks when searching
    if (activeTab === 'all' && normalizedQuery.length >= 2 && tasks.length > 0) {
      const taskMatches = tasks
        .filter((t) => matchesQuery(`${t.name} ${t.notes || ''} ${t.status || ''}`))
        .slice(0, 6)
        .map((t) => ({
          id: `task:${t.id}`,
          paletteKey: `task-${t.id}`,
          kind: 'task',
          targetId: t.id,
          title: t.name,
          subtitle: `${t.taskType === 'section' ? 'Section' : 'Task'} · ${t.status || 'Not Started'}${t.targetDateFinish ? ` · Due ${t.targetDateFinish}` : ''}`,
          icon: t.taskType === 'section' ? '§' : '📌',
          shortcut: null,
          section: 'Tasks',
        }));
      if (taskMatches.length > 0) {
        out.push({ title: 'Matching Tasks', items: taskMatches });
      }
    }

    return out;
  }, [activeTab, normalizedQuery, recentItems, allActions, tasks]);

  const flatItems = useMemo(
    () => sections.flatMap((s) => s.items),
    [sections]
  );

  useEffect(() => {
    setSelectedIndex((prev) => (flatItems.length === 0 ? 0 : Math.min(prev, flatItems.length - 1)));
  }, [flatItems.length]);

  const executeItem = (item) => {
    if (!item) return;
    if (item.kind === 'page') {
      onNavigate?.(item.targetId);
    } else if (item.kind === 'action') {
      onRunAction?.(item.targetId);
    } else if (item.kind === 'task') {
      onOpenTask?.(item.targetId, item);
    }
    onClose();
  };

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % flatItems.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (flatItems[selectedIndex]) {
        executeItem(flatItems[selectedIndex]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  useEffect(() => {
    const activeEl = listRef.current?.querySelector('[data-selected="true"]');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  if (!isOpen) return null;

  let runningIdx = 0;

  return (
    <div
      className="modal-overlay palette-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="palette-modal glass-panel" onKeyDown={handleKeyDown}>
        {/* Search Input Row */}
        <div className="palette-search-row">
          <span className="palette-search-icon" aria-hidden="true">⌘</span>
          <input
            ref={inputRef}
            type="text"
            className="palette-search-input"
            placeholder="Search pages, actions, recent items, or tasks…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            aria-label="Command palette search"
          />
          {query && (
            <button
              type="button"
              className="btn-icon"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              ✕
            </button>
          )}
          <kbd className="kbd-badge">Esc</kbd>
        </div>

        {/* Category Filter Tabs */}
        <div className="palette-tabs" role="tablist" aria-label="Command palette categories">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`palette-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => {
                setActiveTab(tab.id);
                setSelectedIndex(0);
                inputRef.current?.focus();
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Results */}
        <div className="palette-results" ref={listRef}>
          {flatItems.length === 0 ? (
            <div className="palette-empty">
              <div className="palette-empty-title">No matching pages, actions, or recent items</div>
              <div className="palette-empty-hint">
                Try searching for &ldquo;Dashboard&rdquo;, &ldquo;Gantt&rdquo;, &ldquo;Create Task&rdquo;, or &ldquo;Settings&rdquo;.
              </div>
            </div>
          ) : (
            sections.map((section) => (
              <div key={section.title} className="palette-section">
                <div className="palette-section-title">{section.title}</div>
                {section.items.map((item) => {
                  const idx = runningIdx++;
                  const isSelected = idx === selectedIndex;
                  return (
                    <button
                      key={item.paletteKey}
                      type="button"
                      data-selected={isSelected}
                      className={`palette-item ${isSelected ? 'selected' : ''}`}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => executeItem(item)}
                    >
                      <span className="palette-item-icon" aria-hidden="true">{item.icon}</span>
                      <div className="palette-item-text">
                        <span className="palette-item-title">{item.title}</span>
                        {item.subtitle && (
                          <span className="palette-item-sub">{item.subtitle}</span>
                        )}
                      </div>
                      <span className="palette-item-meta">
                        <span className={`palette-kind-tag palette-kind-${item.kind}`}>
                          {item.kind}
                        </span>
                        {item.shortcut && <kbd className="kbd-badge">{item.shortcut}</kbd>}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="palette-footer">
          <span><kbd className="kbd-badge">↑</kbd> <kbd className="kbd-badge">↓</kbd> Navigate</span>
          <span><kbd className="kbd-badge">↵</kbd> Select</span>
          <span><kbd className="kbd-badge">?</kbd> All Shortcuts</span>
          <span><kbd className="kbd-badge">Esc</kbd> Close</span>
        </div>
      </div>
    </div>
  );
}
