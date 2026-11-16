/* ═══════════════════════════════════════════════════════════════
   Color Utilities — Project management software
   ═══════════════════════════════════════════════════════════════ */

import { isBeforeTarget, isoToDate, getTodayUTC } from './dateUtils.js';

/**
 * Return the CSS class name for a task row based on its status.
 *  - 'row-completed'     → if the task is finished
 *  - 'row-border-red'    → if the task is past its target finish and not done
 *  - 'row-border-yellow' → if due soon within threshold
 *  - 'row-border-green'  → if in progress and not late
 *  - 'row-default'       → otherwise
 */
export function getRowClass(task, options = {}) {
  if (!task) return 'row-default';

  if (task.status === 'Completed' || task.percentComplete === 100 || task.dateFinished) {
    return 'row-completed';
  }

  const { highlightOverdue = true, dueSoonDays = 3 } = options;
  const inProgressDays = Math.max(1, Math.min(dueSoonDays, dueSoonDays - 2 || 1));
  const notStartedDays = Math.max(1, dueSoonDays - 1);

  // Calculate days remaining using UTC calendar date parsing
  let daysRemaining = null;
  if (task.targetDateFinish) {
    const target = isoToDate(task.targetDateFinish);
    if (target) {
      daysRemaining = (target.getTime() - getTodayUTC()) / 86400000;
    }
  }

  const isOverdue = highlightOverdue && daysRemaining !== null && daysRemaining < 0;
  const inProgress = task.status === 'In Progress' || (task.percentComplete || 0) > 0;

  // RED MEANS LATE whether started or not
  if (isOverdue) {
    return 'row-border-red';
  }

  // YELLOW MEANS IN PROGRESS WITHIN threshold OR NOT STARTED within threshold
  if (daysRemaining !== null) {
    if ((inProgress && daysRemaining <= inProgressDays) || (!inProgress && daysRemaining <= notStartedDays)) {
      return 'row-border-yellow';
    }
  }

  // GREEN side bar MEANS IN PROGRESS NOT LATE
  if (inProgress) {
    return 'row-border-green';
  }

  return 'row-default';
}

/**
 * Return a cell highlight class for date comparison.
 *  - 'cell-green' → actual date is before target
 *  - 'cell-red'   → actual date is on or after target
 *  - ''           → if either date is missing
 */
export function getDateCellClass(actualDate, targetDate) {
  if (!actualDate || !targetDate) return '';
  if (isBeforeTarget(actualDate, targetDate)) {
    return 'cell-green';
  }
  return 'cell-red';
}

/**
 * Return a CSS background gradient string for percent complete.
 * The fill is proportional to the percent value.
 * Color ramps from red (0%) → amber (50%) → green (100%).
 */
export function getPercentGradient(percent) {
  const num = Number(percent);
  const p = Math.max(0, Math.min(100, Number.isFinite(num) ? num : 0));

  let r, g, b;

  if (p <= 50) {
    // Red (#ef4444) → Amber (#f59e0b)
    const t = p / 50;
    r = Math.round(239 + (245 - 239) * t);
    g = Math.round(68 + (158 - 68) * t);
    b = Math.round(68 + (11 - 68) * t);
  } else {
    // Amber (#f59e0b) → Green (#10b981)
    const t = (p - 50) / 50;
    r = Math.round(245 + (16 - 245) * t);
    g = Math.round(158 + (185 - 158) * t);
    b = Math.round(11 + (129 - 11) * t);
  }

  const color = `rgb(${r}, ${g}, ${b})`;
  const bgColor = `rgba(${r}, ${g}, ${b}, 0.2)`;

  // A linear gradient that fills `p%` with the accent color, then transparent
  return `linear-gradient(90deg, ${color} 0%, ${color} ${p}%, ${bgColor} ${p}%, ${bgColor} 100%)`;
}
