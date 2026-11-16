/**
 * Date Cascader — shifts dependent tasks recursively when a prerequisite changes.
 * Uses an O(N) dependency adjacency map and cycle protection.
 */

import { addDaysToISO, isoToDate } from '../utils/dateUtils.js';

export { addDaysToISO };

export function getDeltaDays(oldIso, newIso) {
  if (!oldIso || !newIso) return 0;
  const d1 = isoToDate(oldIso);
  const d2 = isoToDate(newIso);
  if (!d1 || !d2) return 0;
  return Math.round((d2.getTime() - d1.getTime()) / 86400000);
}

/**
 * Shift target dates for all downstream tasks depending on `changedTaskId`.
 * Returns a Set of modified task IDs for minimal storage writes.
 */
export function cascadeTaskDates(tasksMap, changedTaskId, deltaDays) {
  const modifiedIds = new Set();
  if (!deltaDays || !tasksMap) return modifiedIds;

  // Build dependents index once: O(N) instead of O(N^2) object scanning
  const dependentsMap = new Map();
  for (const task of Object.values(tasksMap)) {
    if (task.dependsOnTaskId) {
      let list = dependentsMap.get(task.dependsOnTaskId);
      if (!list) {
        list = [];
        dependentsMap.set(task.dependsOnTaskId, list);
      }
      list.push(task);
    }
  }

  const visited = new Set([changedTaskId]);
  const queue = [changedTaskId];

  while (queue.length > 0) {
    const currentId = queue.shift();
    const dependents = dependentsMap.get(currentId);
    if (!dependents) continue;

    for (const task of dependents) {
      if (visited.has(task.id)) continue; // Cycle guard prevents infinite recursion
      visited.add(task.id);

      if (task.targetDateStart) {
        task.targetDateStart = addDaysToISO(task.targetDateStart, deltaDays);
      }
      if (task.targetDateFinish) {
        task.targetDateFinish = addDaysToISO(task.targetDateFinish, deltaDays);
      }
      modifiedIds.add(task.id);
      queue.push(task.id);
    }
  }

  return modifiedIds;
}
