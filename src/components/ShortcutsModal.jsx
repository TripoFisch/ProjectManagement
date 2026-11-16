/* ═══════════════════════════════════════════════════════════════
   ShortcutsModal — "?" Keyboard Shortcuts Overlay
   Lists the 10 most common action shortcuts + system shortcuts
   ═══════════════════════════════════════════════════════════════ */

import React from 'react';
import { COMMON_SHORTCUT_ACTIONS, SYSTEM_SHORTCUTS } from '../utils/shortcuts.js';

export default function ShortcutsModal({ isOpen, onClose, onRunAction }) {
  if (!isOpen) return null;

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-content shortcuts-modal">
        <div className="modal-header">
          <div>
            <h2 className="modal-title">⌨️ Keyboard Shortcuts</h2>
            <p className="shortcuts-subtitle">
              Top 10 common actions &amp; command palette keys. Single-key shortcuts are paused automatically when typing inside inputs.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Close shortcuts help"
          >
            ✕
          </button>
        </div>

        <div className="shortcuts-sections">
          <div className="shortcuts-group">
            <h3 className="shortcuts-group-title">10 Most Common Actions</h3>
            <div className="shortcuts-grid">
              {COMMON_SHORTCUT_ACTIONS.map((action) => (
                <div key={action.id} className="shortcut-row">
                  <div className="shortcut-row-info">
                    <span className="shortcut-row-icon" aria-hidden="true">{action.icon}</span>
                    <div>
                      <div className="shortcut-row-label">{action.label}</div>
                      <div className="shortcut-row-desc">{action.description}</div>
                    </div>
                  </div>
                  <div className="shortcut-row-keys">
                    <kbd className="kbd-badge kbd-badge--lg">{action.displayKey}</kbd>
                    {onRunAction && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          onClose();
                          onRunAction(action.id);
                        }}
                        title={`Run ${action.label}`}
                      >
                        Run
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="shortcuts-group">
            <h3 className="shortcuts-group-title">Palette &amp; System Shortcuts</h3>
            <div className="shortcuts-grid">
              {SYSTEM_SHORTCUTS.map((sys) => (
                <div key={sys.id} className="shortcut-row">
                  <div className="shortcut-row-info">
                    <div>
                      <div className="shortcut-row-label">{sys.label}</div>
                      <div className="shortcut-row-desc">{sys.description}</div>
                    </div>
                  </div>
                  <div className="shortcut-row-keys">
                    {sys.keys.map((k, idx) => (
                      <React.Fragment key={k}>
                        {idx > 0 && <span className="shortcut-plus">+</span>}
                        <kbd className="kbd-badge kbd-badge--lg">{k}</kbd>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn btn-primary btn-md" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
