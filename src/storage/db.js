/**
 * IndexedDB Database for Hawaii PM (100% Client-Side Persistence)
 */

import { seedTasks, seedVendors, seedMaintenance, seedOwners } from './seedData.js';
import { addDaysToISO, cascadeTaskDates, getDeltaDays } from './dateCascader.js';

const DB_NAME = 'HawaiiPM_Database';
const DB_VERSION = 1;

let dbInstance = null;
let opening = null;

export async function getDB() {
  if (dbInstance) return dbInstance;

  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('tasks')) {
        db.createObjectStore('tasks', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('vendors')) {
        db.createObjectStore('vendors', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('maintenance')) {
        db.createObjectStore('maintenance', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('owners')) {
        db.createObjectStore('owners', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };

    request.onsuccess = async (event) => {
      dbInstance = event.target.result;
      try { await ensureSeedData(dbInstance); resolve(dbInstance); }
      catch(error) { dbInstance = null; opening = null; reject(error); }
    };

    request.onerror = (event) => {
      opening = null;
      console.error('IndexedDB open error:', event.target.error);
      reject(event.target.error);
    };
  });
  return opening;
}

/**
 * Seed initial data if the database is newly created
 */
async function ensureSeedData(db) {
  const tasks = await getAllFromStore(db, 'tasks');
  if (tasks.length === 0 && seedTasks.length > 0) {
    console.log('Seeding initial tasks, vendors, and owners into local IndexedDB...');
    const tx = db.transaction(['tasks', 'vendors', 'maintenance', 'owners'], 'readwrite');
    const taskStore = tx.objectStore('tasks');
    seedTasks.forEach(t => taskStore.put(t));

    const vendorStore = tx.objectStore('vendors');
    seedVendors.forEach(v => vendorStore.put(v));

    const maintStore = tx.objectStore('maintenance');
    seedMaintenance.forEach(m => maintStore.put(m));

    const ownerStore = tx.objectStore('owners');
    seedOwners.forEach(o => ownerStore.put(o));

    await new Promise((resolve,reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error || new Error('Storage transaction failed')); tx.onabort = () => reject(tx.error || new Error('Storage transaction aborted')); });
  }
}

function getAllFromStore(db, storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function putInStore(db, storeName, item) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(item);
    tx.oncomplete = () => resolve(item);
    tx.onabort = () => reject(tx.error || new Error("Save aborted"));
    req.onerror = () => reject(req.error);
  });
}

function deleteFromStore(db, storeName, id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onabort = () => reject(tx.error || new Error("Delete aborted"));
    req.onerror = () => reject(req.error);
  });
}

// ---------------------------------------------------------------------------
// Tasks API
// ---------------------------------------------------------------------------

export async function dbFetchTasks() {
  const db = await getDB();
  const tasks = await getAllFromStore(db, 'tasks');
  // Sort by order ascending
  return tasks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

export async function dbCreateTask(taskData) {
  const db = await getDB();
  const id = taskData.id || crypto.randomUUID();
  const now = new Date().toISOString();

  const newTask = {
    id,
    parentId: taskData.parentId ?? null,
    order: taskData.order ?? 0,
    name: (taskData.name || '').trim(),
    taskType: taskData.taskType ?? 'task',
    dependency: taskData.dependency ?? '',
    dependsOnTaskId: taskData.dependsOnTaskId ?? null,
    notes: taskData.notes ?? '',
    targetDateStart: taskData.targetDateStart ?? null,
    targetDateFinish: taskData.targetDateFinish ?? null,
    dateStarted: taskData.dateStarted ?? null,
    dateFinished: taskData.dateFinished ?? null,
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
    createdAt: taskData.createdAt || now
  };

  await putInStore(db, 'tasks', newTask);
  return newTask;
}

export async function dbBulkPutTasks(taskList) {
  if (!Array.isArray(taskList) || taskList.length === 0) return [];
  const db = await getDB();
  const now = new Date().toISOString();
  const normalized = taskList.map((taskData) => ({
    id: taskData.id || crypto.randomUUID(),
    parentId: taskData.parentId ?? null,
    order: taskData.order ?? 0,
    name: (taskData.name || '').trim(),
    taskType: taskData.taskType ?? 'task',
    dependency: taskData.dependency ?? '',
    dependsOnTaskId: taskData.dependsOnTaskId ?? null,
    notes: taskData.notes ?? '',
    targetDateStart: taskData.targetDateStart ?? null,
    targetDateFinish: taskData.targetDateFinish ?? null,
    dateStarted: taskData.dateStarted ?? null,
    dateFinished: taskData.dateFinished ?? null,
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
    createdAt: taskData.createdAt || now
  }));

  await new Promise((resolve, reject) => {
    const tx = db.transaction('tasks', 'readwrite');
    const store = tx.objectStore('tasks');
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('Bulk task save failed'));
    tx.onabort = () => reject(tx.error || new Error('Bulk task save aborted'));
    for (const item of normalized) {
      store.put(item);
    }
  });

  return normalized;
}

async function mutateTasks(change) {
 const db = await getDB();
 return new Promise((resolve,reject) => {
  const tx = db.transaction('tasks','readwrite');
  const store = tx.objectStore('tasks');
  let result;
  tx.oncomplete = () => resolve(result);
  tx.onerror = () => reject(tx.error || new Error('Task transaction failed'));
  tx.onabort = () => reject(tx.error || new Error('Task transaction aborted'));
  const request = store.getAll();
  request.onsuccess = () => {
   try { result = change(request.result,store); }
   catch(error) { tx.abort(); reject(error); }
  };
 });
}

export async function dbUpdateTask(id, updates) {
 return mutateTasks((tasks,store) => {
  const taskMap = {};
  tasks.forEach(t => { taskMap[t.id] = { ...t }; });

  const existing = taskMap[id];
  if (!existing) {
    throw new Error(`Task ${id} not found`);
  }

  // Calculate deltaDays for date cascading if target dates changed
  const oldStart = existing.targetDateStart;
  const newStart = updates.targetDateStart !== undefined ? updates.targetDateStart : oldStart;
  let deltaDays = 0;
  if (updates.targetDateStart && updates.targetDateStart !== oldStart) {
    deltaDays = getDeltaDays(oldStart, newStart);
  }

  // Apply updates
  Object.assign(existing, updates);

  // If start changed and there's a duration, adjust finish using UTC ISO math
  if (updates.targetDateStart && existing.duration && !updates.targetDateFinish) {
    existing.targetDateFinish = addDaysToISO(existing.targetDateStart, existing.duration || 1);
  }

  // Cascade dates to dependent tasks (unless autoCascadeDates is disabled)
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
    for (const cid of cascaded) modifiedIds.add(cid);
  }

  for (const modId of modifiedIds) {
    if (taskMap[modId]) store.put(taskMap[modId]);
  }
  return taskMap[id];
 });
}

export async function dbDeleteTask(id) {
 return mutateTasks((tasks,store) => {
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
  const db = await getDB();
  const tx = db.transaction('tasks', 'readwrite');
  const store = tx.objectStore('tasks');

  for (const item of orderings) {
    const req = store.get(item.id);
    req.onsuccess = () => {
      if (req.result) {
        const task = req.result;
        task.order = item.order;
        if (item.parentId !== undefined) {
          task.parentId = item.parentId;
        }
        store.put(task);
      }
    };
  }

  await new Promise((resolve,reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error || new Error('Storage transaction failed')); tx.onabort = () => reject(tx.error || new Error('Storage transaction aborted')); });
  return true;
}

// ---------------------------------------------------------------------------
// Vendors API
// ---------------------------------------------------------------------------

export async function dbFetchVendors() {
  const db = await getDB();
  return getAllFromStore(db, 'vendors');
}

export async function dbCreateVendor(vendorData) {
  const db = await getDB();
  const id = vendorData.id || crypto.randomUUID();
  const newVendor = {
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
    createdAt: vendorData.createdAt || new Date().toISOString().split('T')[0]
  };

  await putInStore(db, 'vendors', newVendor);
  return newVendor;
}

export async function dbUpdateVendor(id, updates) {
  const db = await getDB();
  const vendors = await getAllFromStore(db, 'vendors');
  const vendor = vendors.find(v => v.id === id);
  if (!vendor) throw new Error(`Vendor ${id} not found`);

  Object.assign(vendor, updates);
  await putInStore(db, 'vendors', vendor);
  return vendor;
}

export async function dbDeleteVendor(id) {
  const db = await getDB();
  return deleteFromStore(db, 'vendors', id);
}

export async function dbAddVendorInteraction(vendorId, interaction) {
  const db = await getDB();
  const vendors = await getAllFromStore(db, 'vendors');
  const vendor = vendors.find(v => v.id === vendorId);
  if (!vendor) throw new Error(`Vendor ${vendorId} not found`);

  const entry = {
    id: interaction.id || crypto.randomUUID(),
    date: interaction.date || new Date().toISOString().split('T')[0],
    type: interaction.type || 'phone',
    notes: interaction.notes || ''
  };

  if (!Array.isArray(vendor.interactions)) {
    vendor.interactions = [];
  }
  vendor.interactions.unshift(entry);
  await putInStore(db, 'vendors', vendor);
  return entry;
}

export async function dbUpdateVendorInteraction(vendorId, interactionId, updates) {
  const db = await getDB();
  const vendors = await getAllFromStore(db, 'vendors');
  const vendor = vendors.find(v => v.id === vendorId);
  if (!vendor) throw new Error(`Vendor ${vendorId} not found`);

  const item = (vendor.interactions || []).find(i => i.id === interactionId);
  if (!item) throw new Error(`Interaction ${interactionId} not found`);

  Object.assign(item, updates);
  await putInStore(db, 'vendors', vendor);
  return item;
}

export async function dbDeleteVendorInteraction(vendorId, interactionId) {
  const db = await getDB();
  const vendors = await getAllFromStore(db, 'vendors');
  const vendor = vendors.find(v => v.id === vendorId);
  if (!vendor) throw new Error(`Vendor ${vendorId} not found`);

  vendor.interactions = (vendor.interactions || []).filter(i => i.id !== interactionId);
  await putInStore(db, 'vendors', vendor);
  return true;
}

// ---------------------------------------------------------------------------
// Maintenance API
// ---------------------------------------------------------------------------

export async function dbFetchMaintenance() {
  const db = await getDB();
  return getAllFromStore(db, 'maintenance');
}

export async function dbCreateMaintenance(entryData) {
  const db = await getDB();
  const id = entryData.id || crypto.randomUUID();
  const newEntry = {
    id,
    date: entryData.date || new Date().toISOString().split('T')[0],
    type: entryData.type || 'maintenance',
    description: entryData.description || '',
    notes: entryData.notes || '',
    cost: entryData.cost || 0,
    performedBy: entryData.performedBy || '',
    createdAt: new Date().toISOString()
  };

  await putInStore(db, 'maintenance', newEntry);
  return newEntry;
}

export async function dbUpdateMaintenance(id, updates) {
  const db = await getDB();
  const entries = await getAllFromStore(db, 'maintenance');
  const entry = entries.find(e => e.id === id);
  if (!entry) throw new Error(`Maintenance entry ${id} not found`);

  Object.assign(entry, updates);
  await putInStore(db, 'maintenance', entry);
  return entry;
}

export async function dbDeleteMaintenance(id) {
  const db = await getDB();
  return deleteFromStore(db, 'maintenance', id);
}

// ---------------------------------------------------------------------------
// Owners API
// ---------------------------------------------------------------------------

export async function dbFetchOwners() {
  const db = await getDB();
  return getAllFromStore(db, 'owners');
}

export async function dbCreateOwner(ownerData) {
  const db = await getDB();
  const id = ownerData.id || crypto.randomUUID();
  const newOwner = {
    id,
    name: ownerData.name || '',
    email: ownerData.email || '',
    phone: ownerData.phone || '',
    notes: ownerData.notes || '',
    createdAt: new Date().toISOString().split('T')[0]
  };

  await putInStore(db, 'owners', newOwner);
  return newOwner;
}

export async function dbUpdateOwner(id, updates) {
  const db = await getDB();
  const owners = await getAllFromStore(db, 'owners');
  const owner = owners.find(o => o.id === id);
  if (!owner) throw new Error(`Owner ${id} not found`);

  Object.assign(owner, updates);
  await putInStore(db, 'owners', owner);
  return owner;
}

export async function dbDeleteOwner(id) {
  const db = await getDB();
  return deleteFromStore(db, 'owners', id);
}

// ---------------------------------------------------------------------------
// Meta Store API (Integration state, linked Scallop takeoffs, dispatch fleet)
// ---------------------------------------------------------------------------

export async function dbGetMeta(key, defaultValue = null) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readonly');
    const store = tx.objectStore('meta');
    const req = store.get(key);
    req.onsuccess = () => {
      resolve(req.result ? req.result.value : defaultValue);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function dbSetMeta(key, value) {
  const db = await getDB();
  const record = { key: String(key), value, updatedAt: new Date().toISOString() };
  await putInStore(db, 'meta', record);
  return value;
}

export async function dbDeleteMeta(key) {
  const db = await getDB();
  return deleteFromStore(db, 'meta', String(key));
}

export async function dbGetAllMeta() {
  const db = await getDB();
  const rows = await getAllFromStore(db, 'meta');
  const out = {};
  for (const row of rows) {
    if (row && typeof row.key === 'string') {
      out[row.key] = row.value;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Full Project Export & Import (All Stores)
// ---------------------------------------------------------------------------

export async function dbExportAllData() {
  const db = await getDB();
  const [tasks, vendors, maintenance, owners, metaRows] = await Promise.all([
    getAllFromStore(db, 'tasks'),
    getAllFromStore(db, 'vendors'),
    getAllFromStore(db, 'maintenance'),
    getAllFromStore(db, 'owners'),
    getAllFromStore(db, 'meta')
  ]);

  const meta = {};
  for (const row of metaRows) {
    if (row && typeof row.key === 'string') {
      meta[row.key] = row.value;
    }
  }

  return {
    version: '1.0.1',
    exportedAt: new Date().toISOString(),
    tasks,
    vendors,
    maintenance,
    owners,
    ...(Object.keys(meta).length > 0 ? { meta } : {})
  };
}

export async function dbImportAllData(data) {
  const stores = ['tasks', 'vendors', 'maintenance', 'owners'];
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid project file');
  const included = stores.filter(key => Object.hasOwn(data, key));
  const hasMeta = Object.hasOwn(data, 'meta') && data.meta && typeof data.meta === 'object' && !Array.isArray(data.meta);
  if (!included.length && !hasMeta) throw new Error('No project records found');
  for (const key of included) {
    if (!Array.isArray(data[key])) throw new Error(`Invalid ${key} list`);
    const ids = new Set();
    for (const row of data[key]) {
      if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id || ids.has(row.id)) throw new Error(`Invalid or duplicate ${key} id`);
      ids.add(row.id);
    }
  }
  const txStores = hasMeta ? [...included, 'meta'] : included;
  const db = await getDB();
  const tx = db.transaction(txStores, 'readwrite');
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('Import failed'));
    tx.onabort = () => reject(tx.error || new Error('Import aborted'));
    try {
      for (const key of included) {
        const store = tx.objectStore(key);
        store.clear();
        for (const row of data[key]) store.put(row);
      }
      if (hasMeta) {
        const metaStore = tx.objectStore('meta');
        const now = new Date().toISOString();
        for (const [mKey, mVal] of Object.entries(data.meta)) {
          metaStore.put({ key: String(mKey), value: mVal, updatedAt: now });
        }
      }
    } catch (error) { tx.abort(); reject(error); }
  });
}
