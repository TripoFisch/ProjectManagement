/**
 * Canonical Local Persistence Layer for Bigfin Squid (TuskFish-native record format).
 *
 * Delegates all storage I/O to the dumb `RecordStore` driver (`src/storage/recordStore.js`):
 *   - Web / PWA: IndexedDB (`HawaiiPM_Database`)
 *   - TuskFish Electron: injected `tuskfish.db` SQLite driver (zero format translation)
 *
 * Every record uses TuskFish's universal envelope (`version: 1`, `id`, `createdAt`, `updatedAt`)
 * while preserving 100% read/import compatibility with legacy Bigfin Squid v1.0.x backups.
 */

import { seedTasks, seedVendors, seedMaintenance, seedOwners } from './seedData.js';
import { addDaysToISO, cascadeTaskDates, getDeltaDays } from './dateCascader.js';
import {
  TUSKFISH_COLLECTIONS,
  getStorageDriver,
  setStorageDriver,
  resetStorageDriver,
  createIndexedDbRecordStore,
  createMemoryRecordStore,
} from './recordStore.js';

export {
  TUSKFISH_COLLECTIONS,
  getStorageDriver,
  setStorageDriver,
  resetStorageDriver,
  createIndexedDbRecordStore,
  createMemoryRecordStore,
};

const CORE_STORES = ['tasks', 'vendors', 'maintenance', 'owners'];
const EXTRA_TUSKFISH_STORES = [
  'sites',
  'work_orders',
  'recurring_schedules',
  'service_visits',
  'day_zones',
  'purchase_orders',
  'dispatch_trucks',
];

async function seedIfNeeded(db) {
  if (seedTasks.length === 0) return;
  const tasks = await new Promise((resolve, reject) => {
    const tx = db.transaction('tasks', 'readonly');
    const req = tx.objectStore('tasks').getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
  if (tasks.length === 0) {
    const tx = db.transaction(['tasks', 'vendors', 'maintenance', 'owners'], 'readwrite');
    seedTasks.forEach((t) => tx.objectStore('tasks').put(t));
    seedVendors.forEach((v) => tx.objectStore('vendors').put(v));
    seedMaintenance.forEach((m) => tx.objectStore('maintenance').put(m));
    seedOwners.forEach((o) => tx.objectStore('owners').put(o));
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Seed transaction failed'));
      tx.onabort = () => reject(tx.error || new Error('Seed transaction aborted'));
    });
  }
}

function driver() {
  return getStorageDriver(seedIfNeeded);
}

function normalizeTaskRecord(taskData, now = new Date().toISOString()) {
  const id = taskData.id || crypto.randomUUID();
  return {
    version: 1,
    id,
    parentId: taskData.parentId ?? null,
    order: taskData.order ?? 0,
    name: (taskData.name || '').trim(),
    taskType: taskData.taskType ?? 'task',
    dependency: taskData.dependency ?? '',
    dependsOnTaskId: taskData.dependsOnTaskId ?? null,
    notes: taskData.notes ?? '',
    targetDateStart: taskData.targetDateStart ?? taskData.projectedStart ?? null,
    targetDateFinish: taskData.targetDateFinish ?? taskData.projectedEnd ?? null,
    dateStarted: taskData.dateStarted ?? taskData.actualStart ?? null,
    dateFinished: taskData.dateFinished ?? taskData.actualEnd ?? null,
    duration: taskData.duration ?? 0,
    status: taskData.status ?? 'Not Started',
    delayed: Boolean(taskData.delayed),
    percentComplete: taskData.percentComplete ?? 0,
    isMilestone: Boolean(taskData.isMilestone),
    milestoneText: taskData.milestoneText ?? '',
    isHardware: Boolean(taskData.isHardware),
    hardwareText: taskData.hardwareText ?? '',
    vendorId: taskData.vendorId ?? null,
    ownerId: taskData.ownerId ?? null,
    supplies: Array.isArray(taskData.supplies) ? taskData.supplies : [],
    ...(taskData.trade ? { trade: String(taskData.trade) } : {}),
    ...(taskData.externalRef ? { externalRef: String(taskData.externalRef) } : {}),
    ...(taskData.scallopRef && typeof taskData.scallopRef === 'object' ? { scallopRef: taskData.scallopRef } : {}),
    ...(taskData.tuskfish && typeof taskData.tuskfish === 'object' ? { tuskfish: taskData.tuskfish } : {}),
    ...(typeof taskData.estimatedCost === 'number' && Number.isFinite(taskData.estimatedCost)
      ? { estimatedCost: taskData.estimatedCost }
      : {}),
    createdAt: taskData.createdAt || now,
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// Tasks API
// ---------------------------------------------------------------------------

export async function dbFetchTasks() {
  const tasks = await driver().list('tasks');
  return tasks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

export async function dbCreateTask(taskData) {
  const newTask = normalizeTaskRecord(taskData);
  await driver().put('tasks', newTask);
  return newTask;
}

export async function dbBulkPutTasks(taskList) {
  if (!Array.isArray(taskList) || taskList.length === 0) return [];
  const now = new Date().toISOString();
  const normalized = taskList.map((t) => normalizeTaskRecord(t, now));
  await driver().bulkPut('tasks', normalized);
  return normalized;
}

async function mutateTasks(change) {
  const d = driver();
  if (typeof d.mutateCollection === 'function') {
    return d.mutateCollection('tasks', change);
  }
  const tasks = await d.list('tasks');
  const puts = [];
  const deletes = [];
  const result = change(tasks, {
    put: (item) => puts.push(item),
    delete: (id) => deletes.push(id),
  });
  if (puts.length > 0) await d.bulkPut('tasks', puts);
  for (const id of deletes) await d.delete('tasks', id);
  return result;
}

export async function dbUpdateTask(id, updates) {
  return mutateTasks((tasks, store) => {
    const taskMap = {};
    tasks.forEach((t) => {
      taskMap[t.id] = { ...t };
    });

    const existing = taskMap[id];
    if (!existing) {
      throw new Error(`Task ${id} not found`);
    }

    const oldStart = existing.targetDateStart;
    const newStart = updates.targetDateStart !== undefined ? updates.targetDateStart : oldStart;
    let deltaDays = 0;
    if (updates.targetDateStart && updates.targetDateStart !== oldStart) {
      deltaDays = getDeltaDays(oldStart, newStart);
    }

    const now = new Date().toISOString();
    Object.assign(existing, updates, { version: existing.version || 1, updatedAt: now });

    if (updates.targetDateStart && existing.duration && !updates.targetDateFinish) {
      existing.targetDateFinish = addDaysToISO(existing.targetDateStart, existing.duration || 1);
    }

    let autoCascade = true;
    try {
      const rawSettings = typeof localStorage !== 'undefined' ? localStorage.getItem('bigfin_settings_v1') : null;
      if (rawSettings) {
        const parsed = JSON.parse(rawSettings);
        if (parsed && typeof parsed.autoCascadeDates === 'boolean') {
          autoCascade = parsed.autoCascadeDates;
        }
      }
    } catch (_) {}

    const modifiedIds = new Set([id]);
    if (autoCascade && deltaDays !== 0) {
      const cascaded = cascadeTaskDates(taskMap, id, deltaDays);
      for (const cid of cascaded) {
        modifiedIds.add(cid);
        if (taskMap[cid]) taskMap[cid].updatedAt = now;
      }
    }

    for (const modId of modifiedIds) {
      if (taskMap[modId]) store.put(taskMap[modId]);
    }
    return taskMap[id];
  });
}

export async function dbDeleteTask(id) {
  return mutateTasks((tasks, store) => {
    const toDelete = new Set([id]);

    let added = true;
    while (added) {
      added = false;
      for (const t of tasks) {
        if (t.parentId && toDelete.has(t.parentId) && !toDelete.has(t.id)) {
          toDelete.add(t.id);
          added = true;
        }
      }
    }

    for (const taskId of toDelete) store.delete(taskId);
    return true;
  });
}

export async function dbReorderTasks(orderings) {
  return mutateTasks((tasks, store) => {
    const byId = new Map(tasks.map((t) => [t.id, { ...t }]));
    const now = new Date().toISOString();
    for (const item of orderings) {
      const task = byId.get(item.id);
      if (task) {
        task.order = item.order;
        if (item.parentId !== undefined) task.parentId = item.parentId;
        task.updatedAt = now;
        store.put(task);
      }
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// Vendors API
// ---------------------------------------------------------------------------

export async function dbFetchVendors() {
  return driver().list('vendors');
}

export async function dbCreateVendor(vendorData) {
  const now = new Date().toISOString();
  const id = vendorData.id || crypto.randomUUID();
  const newVendor = {
    version: 1,
    id,
    name: vendorData.name || '',
    company: vendorData.company || '',
    category: vendorData.category || '',
    phone: vendorData.phone || '',
    email: vendorData.email || '',
    address: vendorData.address || '',
    accountNumber: vendorData.accountNumber || '',
    website: vendorData.website || '',
    onlineAccess: vendorData.onlineAccess || '',
    username: vendorData.username || '',
    password: vendorData.password || '',
    notes: vendorData.notes || '',
    interactions: Array.isArray(vendorData.interactions) ? vendorData.interactions : [],
    ...(Array.isArray(vendorData.trades) ? { trades: vendorData.trades } : {}),
    ...(vendorData.source ? { source: String(vendorData.source) } : {}),
    ...(vendorData.tuskfishVendorId ? { tuskfishVendorId: String(vendorData.tuskfishVendorId) } : {}),
    ...(vendorData.tuskfishProfileUrl ? { tuskfishProfileUrl: String(vendorData.tuskfishProfileUrl) } : {}),
    ...(vendorData.licenseNumber ? { licenseNumber: String(vendorData.licenseNumber) } : {}),
    ...(typeof vendorData.verified === 'boolean' ? { verified: vendorData.verified } : {}),
    ...(vendorData.serviceArea ? { serviceArea: String(vendorData.serviceArea) } : {}),
    ...(vendorData.externalMeta && typeof vendorData.externalMeta === 'object' ? { externalMeta: vendorData.externalMeta } : {}),
    createdAt: vendorData.createdAt || now,
    updatedAt: now,
  };

  await driver().put('vendors', newVendor);
  return newVendor;
}

export async function dbUpdateVendor(id, updates) {
  const vendor = await driver().get('vendors', id);
  if (!vendor) throw new Error(`Vendor ${id} not found`);

  const updated = { ...vendor, ...updates, version: vendor.version || 1, updatedAt: new Date().toISOString() };
  await driver().put('vendors', updated);
  return updated;
}

export async function dbDeleteVendor(id) {
  return driver().delete('vendors', id);
}

export async function dbAddVendorInteraction(vendorId, interaction) {
  const vendor = await driver().get('vendors', vendorId);
  if (!vendor) throw new Error(`Vendor ${vendorId} not found`);

  const entry = {
    id: interaction.id || crypto.randomUUID(),
    date: interaction.date || new Date().toISOString().split('T')[0],
    type: interaction.type || 'phone',
    notes: interaction.notes || '',
  };

  const interactions = Array.isArray(vendor.interactions) ? [entry, ...vendor.interactions] : [entry];
  await driver().put('vendors', { ...vendor, interactions, updatedAt: new Date().toISOString() });
  return entry;
}

export async function dbUpdateVendorInteraction(vendorId, interactionId, updates) {
  const vendor = await driver().get('vendors', vendorId);
  if (!vendor) throw new Error(`Vendor ${vendorId} not found`);

  let updatedEntry = null;
  const interactions = (vendor.interactions || []).map((i) => {
    if (i.id === interactionId) {
      updatedEntry = { ...i, ...updates };
      return updatedEntry;
    }
    return i;
  });
  if (!updatedEntry) throw new Error(`Interaction ${interactionId} not found`);

  await driver().put('vendors', { ...vendor, interactions, updatedAt: new Date().toISOString() });
  return updatedEntry;
}

export async function dbDeleteVendorInteraction(vendorId, interactionId) {
  const vendor = await driver().get('vendors', vendorId);
  if (!vendor) throw new Error(`Vendor ${vendorId} not found`);

  const interactions = (vendor.interactions || []).filter((i) => i.id !== interactionId);
  await driver().put('vendors', { ...vendor, interactions, updatedAt: new Date().toISOString() });
  return true;
}

// ---------------------------------------------------------------------------
// Maintenance API
// ---------------------------------------------------------------------------

export async function dbFetchMaintenance() {
  return driver().list('maintenance');
}

export async function dbCreateMaintenance(entryData) {
  const now = new Date().toISOString();
  const id = entryData.id || crypto.randomUUID();
  const newEntry = {
    version: 1,
    id,
    date: entryData.date || now.split('T')[0],
    type: entryData.type || 'maintenance',
    description: entryData.description || '',
    notes: entryData.notes || '',
    cost: entryData.cost || 0,
    performedBy: entryData.performedBy || '',
    createdAt: entryData.createdAt || now,
    updatedAt: now,
  };

  await driver().put('maintenance', newEntry);
  return newEntry;
}

export async function dbUpdateMaintenance(id, updates) {
  const entry = await driver().get('maintenance', id);
  if (!entry) throw new Error(`Maintenance entry ${id} not found`);

  const updated = { ...entry, ...updates, version: entry.version || 1, updatedAt: new Date().toISOString() };
  await driver().put('maintenance', updated);
  return updated;
}

export async function dbDeleteMaintenance(id) {
  return driver().delete('maintenance', id);
}

// ---------------------------------------------------------------------------
// Owners API
// ---------------------------------------------------------------------------

export async function dbFetchOwners() {
  return driver().list('owners');
}

export async function dbCreateOwner(ownerData) {
  const now = new Date().toISOString();
  const id = ownerData.id || crypto.randomUUID();
  const newOwner = {
    version: 1,
    id,
    name: ownerData.name || '',
    email: ownerData.email || '',
    phone: ownerData.phone || '',
    notes: ownerData.notes || '',
    createdAt: ownerData.createdAt || now,
    updatedAt: now,
  };

  await driver().put('owners', newOwner);
  return newOwner;
}

export async function dbUpdateOwner(id, updates) {
  const owner = await driver().get('owners', id);
  if (!owner) throw new Error(`Owner ${id} not found`);

  const updated = { ...owner, ...updates, version: owner.version || 1, updatedAt: new Date().toISOString() };
  await driver().put('owners', updated);
  return updated;
}

export async function dbDeleteOwner(id) {
  return driver().delete('owners', id);
}

// ---------------------------------------------------------------------------
// Native TuskFish Normalized Collections API (zero translation)
// ---------------------------------------------------------------------------

export async function dbListCollection(collection) {
  return driver().list(collection);
}

export async function dbGetCollectionRecord(collection, id) {
  return driver().get(collection, id);
}

export async function dbPutCollectionRecord(collection, record) {
  if (!record || typeof record !== 'object') throw new Error(`Invalid record for ${collection}`);
  const now = new Date().toISOString();
  const stamped = {
    version: record.version || 1,
    ...record,
    id: record.id || crypto.randomUUID(),
    createdAt: record.createdAt || now,
    updatedAt: now,
  };
  await driver().put(collection, stamped);
  return stamped;
}

export async function dbBulkPutCollection(collection, records) {
  if (!Array.isArray(records) || records.length === 0) return [];
  const now = new Date().toISOString();
  const stamped = records.map((record) => ({
    version: record.version || 1,
    ...record,
    id: record.id || crypto.randomUUID(),
    createdAt: record.createdAt || now,
    updatedAt: now,
  }));
  await driver().bulkPut(collection, stamped);
  return stamped;
}

export async function dbDeleteCollectionRecord(collection, id) {
  return driver().delete(collection, id);
}

export async function dbReplaceCollection(collection, records = []) {
  if (!Array.isArray(records)) throw new Error(`Invalid ${collection} list`);
  const now = new Date().toISOString();
  const stamped = records.map((record) => ({
    version: record.version || 1,
    ...record,
    id: record.id || crypto.randomUUID(),
    createdAt: record.createdAt || now,
    updatedAt: now,
  }));
  await driver().replaceMany({ [collection]: stamped });
  return stamped;
}

// ---------------------------------------------------------------------------
// Meta / KV Store API
// ---------------------------------------------------------------------------

export async function dbGetMeta(key, defaultValue = null) {
  return driver().getKv(key, defaultValue);
}

export async function dbSetMeta(key, value) {
  return driver().setKv(key, value);
}

export async function dbDeleteMeta(key) {
  return driver().deleteKv(key);
}

export async function dbGetAllMeta() {
  return driver().getAllKv();
}

// ---------------------------------------------------------------------------
// Full Project Export & Import (TuskFish Perpetual Archive + Legacy Squid Compat)
// ---------------------------------------------------------------------------

export async function dbExportAllData() {
  const d = driver();
  const [tasks, vendors, maintenance, owners, meta] = await Promise.all([
    d.list('tasks'),
    d.list('vendors'),
    d.list('maintenance'),
    d.list('owners'),
    d.getAllKv(),
  ]);

  const extraTables = {};
  for (const tbl of EXTRA_TUSKFISH_STORES) {
    const rows = await d.list(tbl);
    if (rows.length > 0) extraTables[tbl] = rows;
  }

  return {
    format: 'tuskfish-perpetual-archive',
    schemaVersion: 2,
    version: '1.0.1',
    exportedAt: new Date().toISOString(),
    // Top-level arrays kept for 100% legacy Bigfin Squid backup compatibility
    tasks,
    vendors,
    maintenance,
    owners,
    // Canonical TuskFish archive tables envelope
    tables: {
      tasks,
      vendors,
      maintenance,
      owners,
      ...extraTables,
    },
    ...(Object.keys(meta).length > 0 ? { meta } : {}),
  };
}

function validateRowList(key, list) {
  if (!Array.isArray(list)) throw new Error(`Invalid ${key} list`);
  const ids = new Set();
  for (const row of list) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id || ids.has(row.id)) {
      throw new Error(`Invalid or duplicate ${key} id`);
    }
    ids.add(row.id);
  }
}

export async function dbImportAllData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid project file');
  }

  // Accept BOTH canonical TuskFish `tables: { ... }` archives AND legacy Squid v1.0.x backups
  const sourceTables =
    data.tables && typeof data.tables === 'object' && !Array.isArray(data.tables) ? data.tables : null;

  const tableMap = {};
  for (const key of CORE_STORES) {
    if (Object.hasOwn(data, key)) {
      validateRowList(key, data[key]);
      tableMap[key] = data[key];
    } else if (sourceTables && Object.hasOwn(sourceTables, key)) {
      validateRowList(key, sourceTables[key]);
      tableMap[key] = sourceTables[key];
    }
  }

  for (const key of EXTRA_TUSKFISH_STORES) {
    const raw = Object.hasOwn(data, key)
      ? data[key]
      : sourceTables && Object.hasOwn(sourceTables, key)
        ? sourceTables[key]
        : undefined;
    if (raw !== undefined) {
      validateRowList(key, raw);
      tableMap[key] = raw;
    }
  }

  const hasMeta = Object.hasOwn(data, 'meta') && data.meta && typeof data.meta === 'object' && !Array.isArray(data.meta);
  if (Object.keys(tableMap).length === 0 && !hasMeta) {
    throw new Error('No project records found');
  }

  return driver().replaceMany(tableMap, hasMeta ? data.meta : null);
}
