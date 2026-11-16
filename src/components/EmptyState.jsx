/* ═══════════════════════════════════════════════════════════════
   EmptyState — Reusable Helpful Empty State Component
   Explains purpose, provides a single clear primary action, and offers templates
   ═══════════════════════════════════════════════════════════════ */

import React from 'react';

export default function EmptyState({
  icon = '📋',
  title,
  purpose,
  primaryAction,
  secondaryAction,
  templates = [],
  samplePreview = null,
}) {
  return (
    <div className="empty-state-card glass-panel fade-in-up" role="region" aria-label={title}>
      <div className="empty-state-card__icon" aria-hidden="true">{icon}</div>
      <h3 className="empty-state-card__title">{title}</h3>
      {purpose && <p className="empty-state-card__purpose">{purpose}</p>}

      {samplePreview && (
        <div className="empty-state-card__sample">
          {samplePreview}
        </div>
      )}

      {(primaryAction || secondaryAction) && (
        <div className="empty-state-card__actions">
          {primaryAction && (
            <button
              type="button"
              className="btn btn-primary btn-md"
              onClick={primaryAction.onClick}
            >
              {primaryAction.label}
            </button>
          )}
          {secondaryAction && (
            <button
              type="button"
              className="btn btn-secondary btn-md"
              onClick={secondaryAction.onClick}
            >
              {secondaryAction.label}
            </button>
          )}
        </div>
      )}

      {templates.length > 0 && (
        <div className="empty-state-card__templates">
          <span className="empty-state-card__templates-label">Quick templates:</span>
          <div className="empty-state-card__templates-list">
            {templates.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={tpl.onClick}
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
