/**
 * Dumb RecordStore Persistence Driver for Bigfin Squid.
 *
 * Performs ZERO data-format translation — stores and retrieves canonical
 * TuskFish/Bigfin Squid JSON records verbatim:
 *   - Web / PWA default: IndexedDB (`HawaiiPM_Database`, preserving existing local data)
 *   - Licensed TuskFish Electron: host injects a `tuskfish.db` SQLite driver via
 *     `setStorageDriver(driver)` or `window.__TUSKFISH_STORAGE_DRIVER__`
 *
 * Interface:
 *   {
 *     kind: string,
 *     list(collection): Promise<Array<Object>>,
 *     get(collection, id): Promise<Object | null>,
 *     put(collection, record): Promise<Object>,
 *     bulkPut(collection, records): Promise<Array<Object>>,
 *     delete(collection, id): Promise<boolean>,
 *     replaceMany(tableMap, kvEntries?): Promise<boolean>,
 *     mutateCollection(collection, mutatorFn): Promise<any>,
 *     getKv(key, defaultValue?): Promise<any>,
 *     setKv(key, value): Promise<any>,
 *     deleteKv(key): Promise<boolean>,
 *     getAllKv(): Promise<Record<string, any>>,
 *   }
 */

const DB_NAME = 'HawaiiPM_Database';
const DB_VERSION = 1;
const NATIVE_IDB_STORES = new Set(['tasks', 'vendors', 'maintenance', 'owners']);
const TABLE_META_PREFIX = 'tf_table:';

export const TUSKFISH_COLLECTIONS = [
  'tasks',
  'vendors',
  'maintenance',
  'owners',
  'sites',
  'work_orders',
  'recurring_schedules',
  'service_visits',
  'day_zones',
  'purchase_orders',
  'dispatch_trucks',
];

export function createIndexedDbRecordStore({ dbName = DB_NAME, dbVersion = DB_VERSION, onSeed = null } = {}) {
  let dbInstance = null;
  let opening = null;

  async function openDb() {
    if (dbInstance) return dbInstance;
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, dbVersion);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        for (const name of ['tasks', 'vendors', 'maintenance', 'owners']) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: 'id' });
          }
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };

      request.onsuccess = async (event) => {
        dbInstance = event.target.result;
        try {
          if (typeof onSeed === 'function') await onSeed(dbInstance);
          resolve(dbInstance);
        } catch (err) {
          dbInstance = null;
          opening = null;
          reject(err);
        }
      };

      request.onerror = (event) => {
        opening = null;
        reject(event.target.error);
      };
    });
    return opening;
  }

  function idbGetAll(db, storeName) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  function idbGet(db, storeName, key) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  function idbPut(db, storeName, record) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onabort = () => reject(tx.error || new Error('Save aborted'));
      req.onerror = () => reject(req.error);
    });
  }

  function idbDelete(db, storeName, key) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => reject(tx.error || new Error('Delete aborted'));
      req.onerror = () => reject(req.error);
    });
  }

  async function readMetaCollection(db, collection) {
    const row = await idbGet(db, 'meta', `${TABLE_META_PREFIX}${collection}`);
    return Array.isArray(row?.value) ? row.value : [];
  }

  async function writeMetaCollection(db, collection, rows) {
    await idbPut(db, 'meta', {
      key: `${TABLE_META_PREFIX}${collection}`,
      value: rows,
      updatedAt: new Date().toISOString(),
    });
    return rows;
  }

  const driver = {
    kind: 'indexeddb',

    async list(collection) {
      const db = await openDb();
      if (NATIVE_IDB_STORES.has(collection)) {
        return idbGetAll(db, collection);
      }
      return readMetaCollection(db, collection);
    },

    async get(collection, id) {
      const db = await openDb();
      if (NATIVE_IDB_STORES.has(collection)) {
        return idbGet(db, collection, id);
      }
      const rows = await readMetaCollection(db, collection);
      return rows.find((r) => r.id === id) || null;
    },

    async put(collection, record) {
      const db = await openDb();
      if (NATIVE_IDB_STORES.has(collection)) {
        return idbPut(db, collection, record);
      }
      const rows = await readMetaCollection(db, collection);
      const idx = rows.findIndex((r) => r.id === record.id);
      const next = idx >= 0 ? rows.map((r, i) => (i === idx ? record : r)) : [...rows, record];
      await writeMetaCollection(db, collection, next);
      return record;
    },

    async bulkPut(collection, records) {
      if (!Array.isArray(records) || records.length === 0) return [];
      const db = await openDb();
      if (NATIVE_IDB_STORES.has(collection)) {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(collection, 'readwrite');
          const store = tx.objectStore(collection);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error || new Error('Bulk save failed'));
          tx.onabort = () => reject(tx.error || new Error('Bulk save aborted'));
          for (const rec of records) store.put(rec);
        });
        return records;
      }
      const rows = await readMetaCollection(db, collection);
      const map = new Map(rows.map((r) => [r.id, r]));
      for (const rec of records) map.set(rec.id, rec);
      await writeMetaCollection(db, collection, [...map.values()]);
      return records;
    },

    async delete(collection, id) {
      const db = await openDb();
      if (NATIVE_IDB_STORES.has(collection)) {
        return idbDelete(db, collection, id);
      }
      const rows = await readMetaCollection(db, collection);
      const next = rows.filter((r) => r.id !== id);
      await writeMetaCollection(db, collection, next);
      return true;
    },

    async mutateCollection(collection, mutatorFn) {
      const db = await openDb();
      if (NATIVE_IDB_STORES.has(collection)) {
        return new Promise((resolve, reject) => {
          const tx = db.transaction(collection, 'readwrite');
          const store = tx.objectStore(collection);
          let result;
          tx.oncomplete = () => resolve(result);
          tx.onerror = () => reject(tx.error || new Error(`${collection} transaction failed`));
          tx.onabort = () => reject(tx.error || new Error(`${collection} transaction aborted`));
          const req = store.getAll();
          req.onsuccess = () => {
            try {
              result = mutatorFn(req.result || [], {
                put: (item) => store.put(item),
                delete: (id) => store.delete(id),
              });
            } catch (err) {
              tx.abort();
              reject(err);
            }
          };
        });
      }
      const rows = await readMetaCollection(db, collection);
      const map = new Map(rows.map((r) => [r.id, { ...r }]));
      const result = mutatorFn([...map.values()], {
        put: (item) => map.set(item.id, item),
        delete: (id) => map.delete(id),
      });
      await writeMetaCollection(db, collection, [...map.values()]);
      return result;
    },

    async replaceMany(tableMap = {}, kvEntries = null) {
      const db = await openDb();
      const nativeTables = Object.keys(tableMap).filter((k) => NATIVE_IDB_STORES.has(k));
      const metaTables = Object.keys(tableMap).filter((k) => !NATIVE_IDB_STORES.has(k));
      const needsMeta = metaTables.length > 0 || (kvEntries && Object.keys(kvEntries).length > 0);
      const txStores = needsMeta ? [...new Set([...nativeTables, 'meta'])] : nativeTables;
      if (txStores.length === 0) return true;

      return new Promise((resolve, reject) => {
        const tx = db.transaction(txStores, 'readwrite');
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error || new Error('Import failed'));
        tx.onabort = () => reject(tx.error || new Error('Import aborted'));
        try {
          for (const key of nativeTables) {
            const store = tx.objectStore(key);
            store.clear();
            for (const row of tableMap[key]) store.put(row);
          }
          if (needsMeta) {
            const metaStore = tx.objectStore('meta');
            const now = new Date().toISOString();
            for (const key of metaTables) {
              metaStore.put({ key: `${TABLE_META_PREFIX}${key}`, value: tableMap[key], updatedAt: now });
            }
            if (kvEntries) {
              for (const [mKey, mVal] of Object.entries(kvEntries)) {
                metaStore.put({ key: String(mKey), value: mVal, updatedAt: now });
              }
            }
          }
        } catch (err) {
          tx.abort();
          reject(err);
        }
      });
    },

    async getKv(key, defaultValue = null) {
      const db = await openDb();
      const row = await idbGet(db, 'meta', String(key));
      return row ? row.value : defaultValue;
    },

    async setKv(key, value) {
      const db = await openDb();
      await idbPut(db, 'meta', { key: String(key), value, updatedAt: new Date().toISOString() });
      return value;
    },

    async deleteKv(key) {
      const db = await openDb();
      return idbDelete(db, 'meta', String(key));
    },

    async getAllKv() {
      const db = await openDb();
      const rows = await idbGetAll(db, 'meta');
      const out = {};
      for (const row of rows) {
        if (row && typeof row.key === 'string' && !row.key.startsWith(TABLE_META_PREFIX)) {
          out[row.key] = row.value;
        }
      }
      return out;
    },
  };

  return driver;
}

/**
 * In-memory RecordStore driver (useful for unit tests, SSR, or embedded TuskFish mocks).
 */
export function createMemoryRecordStore(initialTables = {}, initialKv = {}) {
  const tables = new Map();
  for (const [name, rows] of Object.entries(initialTables)) {
    tables.set(name, new Map((rows || []).map((r) => [r.id, { ...r }])));
  }
  const kv = new Map(Object.entries(initialKv || {}));

  const ensureTable = (name) => {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name);
  };

  return {
    kind: 'memory',
    async list(collection) {
      return [...ensureTable(collection).values()].map((r) => ({ ...r }));
    },
    async get(collection, id) {
      const row = ensureTable(collection).get(id);
      return row ? { ...row } : null;
    },
    async put(collection, record) {
      ensureTable(collection).set(record.id, { ...record });
      return { ...record };
    },
    async bulkPut(collection, records) {
      const tbl = ensureTable(collection);
      for (const r of records) tbl.set(r.id, { ...r });
      return records.map((r) => ({ ...r }));
    },
    async delete(collection, id) {
      ensureTable(collection).delete(id);
      return true;
    },
    async mutateCollection(collection, mutatorFn) {
      const tbl = ensureTable(collection);
      const snapshot = [...tbl.values()].map((r) => ({ ...r }));
      const pendingPuts = [];
      const pendingDeletes = [];
      const result = mutatorFn(snapshot, {
        put: (item) => pendingPuts.push({ ...item }),
        delete: (id) => pendingDeletes.push(id),
      });
      for (const item of pendingPuts) tbl.set(item.id, item);
      for (const id of pendingDeletes) tbl.delete(id);
      return result;
    },
    async replaceMany(tableMap = {}, kvEntries = null) {
      for (const [name, rows] of Object.entries(tableMap)) {
        tables.set(name, new Map((rows || []).map((r) => [r.id, { ...r }])));
      }
      if (kvEntries) {
        for (const [k, v] of Object.entries(kvEntries)) kv.set(String(k), v);
      }
      return true;
    },
    async getKv(key, defaultValue = null) {
      return kv.has(String(key)) ? kv.get(String(key)) : defaultValue;
    },
    async setKv(key, value) {
      kv.set(String(key), value);
      return value;
    },
    async deleteKv(key) {
      kv.delete(String(key));
      return true;
    },
    async getAllKv() {
      return Object.fromEntries(kv.entries());
    },
  };
}

let defaultIdbDriver = null;
let activeDriver = null;

function validateDriver(driver) {
  const required = ['list', 'get', 'put', 'bulkPut', 'delete', 'replaceMany', 'getKv', 'setKv', 'deleteKv', 'getAllKv'];
  for (const fn of required) {
    if (!driver || typeof driver[fn] !== 'function') {
      throw new Error(`Invalid RecordStore driver: missing "${fn}()" method.`);
    }
  }
}

export function getStorageDriver(seedHook = null) {
  if (activeDriver) return activeDriver;
  if (typeof window !== 'undefined' && window.__TUSKFISH_STORAGE_DRIVER__) {
    validateDriver(window.__TUSKFISH_STORAGE_DRIVER__);
    activeDriver = window.__TUSKFISH_STORAGE_DRIVER__;
    return activeDriver;
  }
  if (!defaultIdbDriver) {
    defaultIdbDriver = createIndexedDbRecordStore({ onSeed: seedHook });
  }
  return defaultIdbDriver;
}

/**
 * Swap the active persistence driver at runtime (e.g. TuskFish Electron injecting
 * its `tuskfish.db` SQLite driver). Zero data-format translation occurs.
 */
export function setStorageDriver(driver) {
  if (driver === null) {
    activeDriver = null;
    return getStorageDriver();
  }
  validateDriver(driver);
  activeDriver = driver;
  return activeDriver;
}

export function resetStorageDriver() {
  activeDriver = null;
}
