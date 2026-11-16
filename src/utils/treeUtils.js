/* ═══════════════════════════════════════════════════════════════
   Tree Utilities — Project management software
   ═══════════════════════════════════════════════════════════════ */

import { isLate } from './dateUtils.js';

const childrenMapCache = new WeakMap();

/**
 * Build a Map<parentId, Task[]> from a flat array of tasks in O(N).
 * Caches by array reference (+ length sanity check) for O(1) repeated lookups during renders.
 */
export function buildChildrenMap(allTasks) {
  if (!Array.isArray(allTasks) || allTasks.length === 0) return new Map();

  const cached = childrenMapCache.get(allTasks);
  if (cached && cached.len === allTasks.length) {
    return cached.map;
  }

  const map = new Map();
  for (const t of allTasks) {
    if (t.parentId) {
      let arr = map.get(t.parentId);
      if (!arr) {
        arr = [];
        map.set(t.parentId, arr);
      }
      arr.push(t);
    }
  }

  childrenMapCache.set(allTasks, { len: allTasks.length, map });
  return map;
}

/**
 * Return all leaf tasks (tasks with no children) in O(N) time.
 */
export function getLeafTasks(allTasks) {
  if (!Array.isArray(allTasks) || allTasks.length === 0) return [];
  const parentIds = new Set();
  for (const t of allTasks) {
    if (t.parentId) parentIds.add(t.parentId);
  }
  return allTasks.filter((t) => !parentIds.has(t.id));
}

/**
 * Build a nested tree from a flat array of tasks.
 * Each task should have `id` and `parentId` (null for top-level).
 * Tasks get a `children` array. Sorted by `order` within each level.
 */
export function buildTree(flatTasks) {
  if (!flatTasks || flatTasks.length === 0) return [];

  const taskMap = new Map();
  const roots = [];

  // Index all tasks by id
  for (const task of flatTasks) {
    taskMap.set(task.id, { ...task, children: [] });
  }

  // Build parent-child relationships
  for (const task of flatTasks) {
    const node = taskMap.get(task.id);
    
    // If it depends on a task in the SAME section, it's a child of that task structurally
    let nestedAsDependency = false;
    if (task.dependsOnTaskId && taskMap.has(task.dependsOnTaskId)) {
      const predecessor = taskMap.get(task.dependsOnTaskId);
      if (predecessor.parentId === task.parentId) {
        predecessor.children.push(node);
        nestedAsDependency = true;
      }
    }

    if (!nestedAsDependency) {
      if (task.parentId && taskMap.has(task.parentId)) {
        taskMap.get(task.parentId).children.push(node);
      } else {
        roots.push(node);
      }
    }
  }

  // Sort children by `order`, except roots which are alphabetical
  const sortChildren = (nodes, isRoot) => {
    if (isRoot) {
      nodes.sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' }));
    } else {
      nodes.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }
    for (const node of nodes) {
      if (node.children.length > 0) {
        sortChildren(node.children, false);
      }
    }
  };

  sortChildren(roots, true);
  return roots;
}

/**
 * Flatten a tree back to a flat array (depth-first).
 * Each task gets a `depth` property (0 for root).
 */
export function flattenTree(tree, depth = 0) {
  const result = [];
  for (const node of tree) {
    result.push({ ...node, depth, hasChildren: node.children && node.children.length > 0 });
    if (node.children && node.children.length > 0) {
      result.push(...flattenTree(node.children, depth + 1));
    }
  }
  return result;
}

/**
 * Calculate dependency depth for a flattened array of tasks.
 * If A->B->C, A is depDepth 0, B is 1, C is 2.
 * Uses memoization so each chain is traversed at most once (O(n) total).
 */
export function applyDependencyDepths(flatTasks) {
  const taskMap = new Map();
  flatTasks.forEach(t => taskMap.set(t.id, t));
  const cache = new Map();

  const getDepDepth = (taskId, visited = new Set()) => {
    if (!taskId) return 0;
    if (cache.has(taskId)) return cache.get(taskId);
    if (visited.has(taskId)) return 0; // circular dependency protection
    visited.add(taskId);

    const task = taskMap.get(taskId);
    if (!task || !task.dependsOnTaskId) {
      cache.set(taskId, 0);
      return 0;
    }

    const depth = 1 + getDepDepth(task.dependsOnTaskId, visited);
    cache.set(taskId, depth);
    return depth;
  };

  return flatTasks.map(task => ({
    ...task,
    depDepth: getDepDepth(task.id)
  }));
}

/**
 * Get all descendant IDs for a given task ID in O(N) with cycle protection.
 */
export function getDescendantIds(taskId, flatTasks) {
  if (!taskId || !Array.isArray(flatTasks) || flatTasks.length === 0) return [];
  const childrenMap = buildChildrenMap(flatTasks);
  const descendants = [];
  const visited = new Set([taskId]);

  const walk = (parentId) => {
    const children = childrenMap.get(parentId) || [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      descendants.push(child.id);
      walk(child.id);
    }
  };

  walk(taskId);
  return descendants;
}

/**
 * Collect all leaf descendants (tasks with no children) under a given parentId.
 * Uses a shared accumulator and cycle guard for O(N) traversal.
 */
export function getAllLeafDescendants(parentId, childrenMap, out = [], visited = new Set()) {
  const directChildren = childrenMap.get(parentId) || [];
  for (const child of directChildren) {
    if (visited.has(child.id)) continue;
    visited.add(child.id);
    const grandchildren = childrenMap.get(child.id);
    if (!grandchildren || grandchildren.length === 0) {
      out.push(child);
    } else {
      getAllLeafDescendants(child.id, childrenMap, out, visited);
    }
  }
  return out;
}

/**
 * Calculate rollup stats for a parent/section from ALL descendant leaf tasks.
 * Returns { percentComplete, status, totalChildren, completedChildren, lateChildren }.
 * Uses cached childrenMap for O(1) amortized / O(N) total traversal across all rows.
 */
export function calculateRollup(parentTask, allTasks) {
  const childrenMap = buildChildrenMap(allTasks);

  const directChildren = childrenMap.get(parentTask.id) || [];
  if (directChildren.length === 0) {
    return {
      percentComplete: parentTask.percentComplete || 0,
      status: parentTask.status || 'Not Started',
      totalChildren: 0,
      completedChildren: 0,
      lateChildren: 0,
    };
  }

  // For display in the badge (X/Y done), use direct children count
  const totalChildren = directChildren.length;
  const completedChildren = directChildren.filter(
    (c) => c.status === 'Completed' || c.percentComplete === 100
  ).length;

  // For percentComplete, use all leaf descendants for accurate rollup
  const leaves = getAllLeafDescendants(parentTask.id, childrenMap, [], new Set([parentTask.id]));
  const totalLeaves = leaves.length || 1; // avoid div by zero

  let lateChildren = 0;
  let percentSum = 0;
  for (const c of leaves) {
    percentSum += c.percentComplete || 0;
    if (c.status !== 'Completed' && isLate(c.targetDateFinish, c.dateFinished)) {
      lateChildren++;
    }
  }

  const percentComplete = Math.round(percentSum / totalLeaves);

  let status;
  if (completedChildren === totalChildren && totalChildren > 0) {
    status = 'Completed';
  } else if (directChildren.some((c) => c.status === 'In Progress' || (c.percentComplete || 0) > 0)) {
    status = 'In Progress';
  } else {
    status = 'Not Started';
  }

  return { percentComplete, status, totalChildren, completedChildren, lateChildren };
}


/**
 * Check if a task can start (its dependency predecessor is completed).
 * Returns { canStart: boolean, blockedBy: string|null }.
 */
export function canStartTask(task, allTasks) {
  if (!task.dependsOnTaskId) {
    return { canStart: true, blockedBy: null };
  }

  const predecessor = allTasks.find((t) => t.id === task.dependsOnTaskId);
  if (!predecessor) {
    // Predecessor not found — allow start
    return { canStart: true, blockedBy: null };
  }

  if (predecessor.status === 'Completed' || predecessor.percentComplete === 100) {
    return { canStart: true, blockedBy: null };
  }

  return {
    canStart: false,
    blockedBy: predecessor.name || predecessor.id,
  };
}

/**
 * Re-number the `order` field of all siblings under a given parentId
 * to be sequential (0, 1, 2, ...).
 * Returns a new array with updated order values.
 */
export function reorderSiblings(tasks, parentId) {
  const siblings = tasks
    .filter((t) => t.parentId === (parentId || null))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const updates = [];
  siblings.forEach((task, idx) => {
    if (task.order !== idx) {
      updates.push({ ...task, order: idx });
    }
  });

  if (updates.length === 0) return tasks;

  const updateMap = new Map(updates.map((u) => [u.id, u]));
  return tasks.map((t) => (updateMap.has(t.id) ? updateMap.get(t.id) : t));
}
