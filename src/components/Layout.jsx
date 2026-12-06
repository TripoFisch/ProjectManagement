/* ═══════════════════════════════════════════════════════════════
   Layout — App Shell — Project management software
   ═══════════════════════════════════════════════════════════════ */

import React, { useState, useEffect } from 'react';
import ReportGenerator from './ReportGenerator.jsx';
import LocalFileManager from './LocalFileManager.jsx';
import { APP_PAGES } from '../utils/shortcuts.js';

const BOTTOM_IDS = new Set(['import', 'settings']);
const NAV_ITEMS = APP_PAGES.filter((p) => !BOTTOM_IDS.has(p.id));
const NAV_BOTTOM = APP_PAGES.filter((p) => BOTTOM_IDS.has(p.id));

const VIEW_TITLES = Object.fromEntries(
  APP_PAGES.map((p) => [p.id, p.id === 'completed' ? 'Completed Tasks' : p.label])
);

export default function Layout({
  currentView,
  onNavigate,
  children,
  tasks,
  maintenanceEntries,
  lastSynced,
  onDataReload,
  onOpenPalette,
  onOpenShortcuts,
  settings,
  onDismissStorageNotice,
}) {
  const [syncLabel, setSyncLabel] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (!lastSynced) return;
    const update = () => {
      const secs = Math.floor((Date.now() - lastSynced) / 1000);
      if (secs < 5) setSyncLabel('just now');
      else if (secs < 60) setSyncLabel(`${secs}s ago`);
      else setSyncLabel(`${Math.floor(secs / 60)}m ago`);
    };
    update();
    const id = setInterval(update, 5000);
    return () => clearInterval(id);
  }, [lastSynced]);

  const handleNavClick = (id) => {
    setMobileNavOpen(false);
    onNavigate(id);
  };

  const projectTitle = settings?.projectName || 'Bigfin Squid';
  const showNotice = settings?.showStorageNotice !== false;

  return (
    <div className="app-layout">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* ── Sidebar ─────────────────────────────────────── */}
      <aside className={`sidebar ${mobileNavOpen ? 'sidebar--mobile-open' : ''}`} aria-label="Main navigation">
        <div className="sidebar-header">
          <img
            src={`${import.meta.env.BASE_URL}brand/bigfin-squid-logo.jpg`}
            alt=""
            className="sidebar-brand-logo"
          />
          <span className="sidebar-title">
            {projectTitle}
            <small className="sidebar-subtitle">Project management software</small>
          </span>
          <button
            type="button"
            className="btn-icon sidebar-mobile-close"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
          >
            ✕
          </button>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${currentView === item.id ? 'active' : ''}`}
              onClick={() => handleNavClick(item.id)}
              title={item.shortcut ? `${item.label} (${item.shortcut})` : item.label}
              aria-current={currentView === item.id ? 'page' : undefined}
            >
              <span className="nav-icon" aria-hidden="true">{item.icon}</span>
              <span className="nav-label">{item.label}</span>
              {item.shortcut && <kbd className="nav-shortcut-hint">{item.shortcut}</kbd>}
            </button>
          ))}
          <div className="sidebar-nav-spacer" />
          {NAV_BOTTOM.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item nav-item-bottom ${currentView === item.id ? 'active' : ''}`}
              onClick={() => handleNavClick(item.id)}
              title={item.shortcut ? `${item.label} (${item.shortcut})` : item.label}
              aria-current={currentView === item.id ? 'page' : undefined}
            >
              <span className="nav-icon" aria-hidden="true">{item.icon}</span>
              <span className="nav-label">{item.label}</span>
              {item.shortcut && <kbd className="nav-shortcut-hint">{item.shortcut}</kbd>}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer-hints">
          <button
            type="button"
            className="sidebar-hint-btn"
            onClick={() => {
              setMobileNavOpen(false);
              onOpenShortcuts?.();
            }}
          >
            <span>Keyboard shortcuts</span>
            <kbd className="kbd-badge">?</kbd>
          </button>
        </div>
      </aside>

      {/* ── Main Area ───────────────────────────────────── */}
      <main className="main-content">
        <header className="main-header">
          <div className="main-header-left">
            <button
              type="button"
              className="mobile-nav-toggle btn-icon"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
            >
              ☰
            </button>
            <h1 className="main-header-title">
              {VIEW_TITLES[currentView] || 'Project management software'}
            </h1>
          </div>

          <div className="main-header-actions">
            {/* Command Palette Trigger */}
            <button
              type="button"
              id="open-command-palette-btn"
              className="cmd-trigger-btn"
              onClick={onOpenPalette}
              title="Open Command Palette (Ctrl+K / Cmd+K)"
            >
              <span aria-hidden="true">⌘</span>
              <span className="cmd-trigger-text">Quick search…</span>
              <kbd className="kbd-badge cmd-trigger-kbd">Ctrl K</kbd>
            </button>

            {/* Keyboard Shortcuts "?" Trigger */}
            <button
              type="button"
              id="open-shortcuts-btn"
              className="btn btn-ghost btn-sm header-help-btn"
              onClick={onOpenShortcuts}
              title="Keyboard Shortcuts (?)"
              aria-label="Keyboard Shortcuts (?)"
            >
              ?
            </button>

            {/* Local File & Storage Manager */}
            <LocalFileManager onDataReload={onDataReload} />

            {lastSynced && (
              <span className="sync-indicator" title={`Last refreshed from local browser storage: ${syncLabel}`}>
                <span className="sync-dot" />
                <span className="sync-text">Local · {syncLabel}</span>
              </span>
            )}

            {/* Report Generator */}
            <ReportGenerator tasks={tasks} maintenanceEntries={maintenanceEntries} />
          </div>
        </header>

        {showNotice && (
          <div className="storage-notice-bar">
            <span>
              Project data stays in this browser. Export JSON backups regularly; clearing browser storage removes local records.{' '}
              <a href="/projectmanager/">Bigfin Squid</a> · <a href="/">TripoFisch</a>
            </span>
            {onDismissStorageNotice && (
              <button
                type="button"
                className="storage-notice-dismiss"
                onClick={onDismissStorageNotice}
                title="Hide this notice (can be re-enabled in Settings)"
                aria-label="Dismiss storage notice"
              >
                ✕
              </button>
            )}
          </div>
        )}

        <div className="content-area">
          {children}
        </div>
      </main>
    </div>
  );
}
