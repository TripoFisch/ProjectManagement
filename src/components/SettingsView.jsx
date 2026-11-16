/* ═══════════════════════════════════════════════════════════════
   SettingsView — Logically Grouped Workspace Settings
   Clear descriptions, sensible defaults, change diff & save confirmation
   ═══════════════════════════════════════════════════════════════ */

import React, { useState, useEffect, useMemo } from 'react';
import {
  DEFAULT_SETTINGS,
  SETTINGS_GROUPS,
  computeSettingsDiff,
  resetSettings,
  saveSettings,
} from '../utils/settingsStore.js';
import { exportBackupDownload } from '../api/client.js';

export default function SettingsView({ settings, onSaveSettings }) {
  const [draft, setDraft] = useState(settings);
  const [savedReport, setSavedReport] = useState(null); // { changes, timestamp }
  const [exportStatus, setExportStatus] = useState('');

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const pendingChanges = useMemo(
    () => computeSettingsDiff(settings, draft),
    [settings, draft]
  );

  const isDirty = pendingChanges.length > 0;

  const updateField = (key, value) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setSavedReport(null);
  };

  const handleSave = (e) => {
    e.preventDefault();
    const diff = computeSettingsDiff(settings, draft);
    const saved = saveSettings(draft);
    onSaveSettings?.(saved);
    setDraft(saved);
    setSavedReport({
      changes: diff,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    });
  };

  const handleDiscard = () => {
    setDraft(settings);
    setSavedReport(null);
  };

  const handleResetDefaults = () => {
    const diff = computeSettingsDiff(settings, DEFAULT_SETTINGS);
    const defaults = resetSettings();
    onSaveSettings?.(defaults);
    setDraft(defaults);
    setSavedReport({
      changes: diff,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      wasReset: true,
    });
  };

  const handleExportBackup = async () => {
    try {
      const filename = await exportBackupDownload();
      setExportStatus(`Exported ${filename}`);
      setTimeout(() => setExportStatus(''), 4000);
    } catch (err) {
      setExportStatus(`Export failed: ${err.message}`);
    }
  };

  const formatDefaultHint = (field) => {
    if (field.type === 'boolean') return field.defaultValue ? 'Enabled' : 'Disabled';
    if (field.type === 'select' && field.options) {
      return field.options.find((o) => o.value === field.defaultValue)?.label || field.defaultValue;
    }
    if (field.key === 'defaultDurationDays' || field.key === 'dueSoonDays') {
      return `${field.defaultValue} days`;
    }
    return String(field.defaultValue);
  };

  return (
    <div className="settings-page">
      <div className="settings-header">
        <div>
          <h2 className="section-title" style={{ marginBottom: '0.25rem' }}>⚙️ Workspace Settings</h2>
          <p className="settings-intro">
            Essential workspace defaults, schedule alerts, and display preferences. Internal browser storage identifiers are managed automatically.
          </p>
        </div>
        <div className="settings-header-actions">
          <button
            type="button"
            className="btn btn-ghost btn-md"
            onClick={handleResetDefaults}
          >
            ↺ Restore Defaults
          </button>
        </div>
      </div>

      {/* Save Confirmation Banner */}
      {savedReport && (
        <div className="settings-banner settings-banner--saved glass-panel fade-in-up" role="status">
          <div className="settings-banner-head">
            <span>✅ {savedReport.wasReset ? 'Settings restored to sensible defaults' : 'Settings saved'}</span>
            <span className="settings-banner-time">at {savedReport.timestamp}</span>
          </div>
          {savedReport.changes.length > 0 ? (
            <ul className="settings-diff-list">
              {savedReport.changes.map((c) => (
                <li key={c.key}>
                  <strong>{c.label}:</strong> <span className="diff-from">{c.from}</span> → <span className="diff-to">{c.to}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="settings-banner-note">Your preferences are up to date (no values changed).</p>
          )}
        </div>
      )}

      {/* Pending Unsaved Changes Banner */}
      {isDirty && (
        <div className="settings-banner settings-banner--pending glass-panel fade-in-up" role="region" aria-label="Unsaved changes">
          <div className="settings-banner-head">
            <span>✏️ {pendingChanges.length} unsaved change{pendingChanges.length !== 1 ? 's' : ''} ready to apply</span>
          </div>
          <ul className="settings-diff-list">
            {pendingChanges.map((c) => (
              <li key={c.key}>
                <strong>{c.label}:</strong> <span className="diff-from">{c.from}</span> → <span className="diff-to">{c.to}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <form onSubmit={handleSave} className="settings-groups">
        {SETTINGS_GROUPS.map((group) => (
          <section key={group.id} className="settings-group glass-panel">
            <div className="settings-group-header">
              <h3 className="settings-group-title">
                <span aria-hidden="true">{group.icon}</span> {group.title}
              </h3>
              <p className="settings-group-desc">{group.description}</p>
            </div>

            <div className="settings-fields">
              {group.fields.map((field) => {
                const value = draft[field.key];
                const changed = value !== settings[field.key];
                const inputId = `setting-${field.key}`;

                return (
                  <div key={field.key} className={`settings-row ${changed ? 'settings-row--changed' : ''}`}>
                    <div className="settings-row-meta">
                      <label htmlFor={inputId} className="settings-row-label">
                        {field.label}
                        {changed && <span className="settings-changed-pill">Modified</span>}
                      </label>
                      <p className="settings-row-desc">{field.description}</p>
                      <span className="settings-row-default">Default: {formatDefaultHint(field)}</span>
                    </div>

                    <div className="settings-row-control">
                      {field.type === 'text' && (
                        <input
                          id={inputId}
                          type="text"
                          className="form-input"
                          value={value}
                          placeholder={field.placeholder || ''}
                          onChange={(e) => updateField(field.key, e.target.value)}
                        />
                      )}

                      {field.type === 'number' && (
                        <input
                          id={inputId}
                          type="number"
                          className="form-input settings-number-input"
                          min={field.min}
                          max={field.max}
                          value={value}
                          onChange={(e) => updateField(field.key, Number(e.target.value))}
                        />
                      )}

                      {field.type === 'select' && (
                        <select
                          id={inputId}
                          className="form-select"
                          value={value}
                          onChange={(e) => updateField(field.key, e.target.value)}
                        >
                          {field.options.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                      )}

                      {field.type === 'boolean' && (
                        <label className="settings-toggle" htmlFor={inputId}>
                          <input
                            id={inputId}
                            type="checkbox"
                            className="form-checkbox"
                            checked={Boolean(value)}
                            onChange={(e) => updateField(field.key, e.target.checked)}
                          />
                          <span>{value ? 'Enabled' : 'Disabled'}</span>
                        </label>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        {/* Data & Backup Management */}
        <section className="settings-group glass-panel">
          <div className="settings-group-header">
            <h3 className="settings-group-title">💾 Data &amp; Backup Management</h3>
            <p className="settings-group-desc">
              Your project records stay locally in this browser. Download a portable JSON snapshot anytime.
            </p>
          </div>
          <div className="settings-backup-row">
            <button type="button" className="btn btn-secondary btn-md" onClick={handleExportBackup}>
              ⬇️ Export JSON Backup
            </button>
            {exportStatus && <span className="settings-export-status">{exportStatus}</span>}
          </div>
        </section>

        {/* Save Bar */}
        <div className="settings-save-bar glass-panel">
          <span className="settings-save-status">
            {isDirty
              ? `${pendingChanges.length} pending change${pendingChanges.length !== 1 ? 's' : ''}`
              : 'All settings saved'}
          </span>
          <div className="settings-save-actions">
            {isDirty && (
              <button type="button" className="btn btn-ghost btn-md" onClick={handleDiscard}>
                Discard
              </button>
            )}
            <button type="submit" className="btn btn-primary btn-md">
              💾 Save Settings
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
