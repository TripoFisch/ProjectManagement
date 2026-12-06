/**
 * Bigfin Squid Programmatic API (`window.__BIGFIN_SQUID_API__`, schema `bigfin-squid-api-v1`).
 *
 * Strictly programmatic — exposes zero visible UI in standalone homeowner mode,
 * while giving a co-installed TuskFish or Bay Scallop shell seamless read/write
 * access to:
 *   - Project snapshots & trade breakdowns
 *   - Contractor quote/RFP scope bundles (combining Squid schedule + Scallop takeoffs)
 *   - Bay Scallop `tuskfish-takeoff-v1` & `glb-floorplan` ingestion
 *   - Multi-vendor CRM sync, trade matching & task assignment
 *   - Multi-truck / multi-crew dispatch planning, 2-Opt routing & conflict detection
 *   - Unified TuskFish scheduling (Projects, ChangeOrders, Rain Shift/Swap, RRULE, Events, Calendar, Slots)
 *   - Shopping list aggregation & TuskFish Purchase Order drafts
 */

import {
  dbAddVendorInteraction,
  dbBulkPutCollection,
  dbBulkPutTasks,
  dbCreateMaintenance,
  dbCreateOwner,
  dbCreateTask,
  dbCreateVendor,
  dbDeleteCollectionRecord,
  dbDeleteMeta,
  dbDeleteTask,
  dbExportAllData,
  dbFetchMaintenance,
  dbFetchOwners,
  dbFetchTasks,
  dbFetchVendors,
  dbGetCollectionRecord,
  dbGetMeta,
  dbImportAllData,
  dbListCollection,
  dbPutCollectionRecord,
  dbReplaceCollection,
  dbSetMeta,
  dbUpdateOwner,
  dbUpdateTask,
  dbUpdateVendor,
  getStorageDriver,
  setStorageDriver,
} from '../storage/db.js';
import { triggerAutoSave } from '../storage/fileSystem.js';
import { loadSettings } from '../utils/settingsStore.js';
import { today } from '../utils/dateUtils.js';
import {
  API_VERSION,
  APP_ID,
  META_KEYS,
  SCHEMAS,
  TRADE_METADATA,
  dispatchTuskFishHook,
  extractVendorTrades,
  normalizeTrade,
} from './tuskfishContract.js';
import { buildScallopImportPlan, normalizeScallopPayload } from './scallopAdapter.js';
import {
  buildTasksFromDispatchPlan,
  detectScheduleConflicts,
  normalizeTruck,
  planMultiTruckDispatch,
} from './dispatchEngine.js';
import {
  buildScheduleCalendarRange,
  computeRainShift,
  computeScheduleDelta,
  findAvailableScheduleSlots,
  findPolygonRainSwaps,
  generateRecurringVisits,
  squidTaskToTuskFishProjectPatch,
  triggerEventVisits,
  tuskFishProjectToSquidTask,
} from './scheduleEngine.js';

function parseSupplyCost(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const cleaned = String(raw ?? '').replace(/[^0-9.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function collectShoppingList(tasks, filter = {}) {
  const tradeFilter = filter.trade ? normalizeTrade(filter.trade) : null;
  const vendorFilter = filter.vendorId || null;
  const includeCheckedOff = Boolean(filter.includeCheckedOff);
  const includeCompletedTasks = Boolean(filter.includeCompletedTasks);

  const items = [];
  let totalEstimatedCost = 0;

  for (const t of tasks) {
    if (t.taskType === 'section') continue;
    if (!includeCompletedTasks && t.status === 'Completed') continue;
    const taskTrade = normalizeTrade(t.trade || 'general');
    if (tradeFilter && taskTrade !== tradeFilter) continue;
    if (vendorFilter && t.vendorId !== vendorFilter) continue;

    for (const sup of t.supplies || []) {
      if (!includeCheckedOff && sup.checkedOff) continue;
      const cost = parseSupplyCost(sup.cost);
      totalEstimatedCost += cost;
      items.push({
        id: sup.id,
        taskId: t.id,
        taskName: t.name,
        trade: taskTrade,
        vendorId: t.vendorId || null,
        targetDateStart: t.targetDateStart || null,
        targetDateFinish: t.targetDateFinish || null,
        name: sup.name,
        qty: sup.qty ?? '1',
        cost,
        checkedOff: Boolean(sup.checkedOff),
      });
    }
  }

  return {
    items,
    count: items.length,
    totalEstimatedCost: Math.round(totalEstimatedCost * 100) / 100,
  };
}

/**
 * Build a complete `bigfin-squid-snapshot-v1` project snapshot from current records.
 */
export function buildTuskFishProjectSnapshot({
  tasks = [],
  vendors = [],
  owners = [],
  maintenance = [],
  settings = null,
  linkedTakeoff = null,
  trucks = [],
  tuskfishContext = null,
} = {}) {
  const leafTasks = tasks.filter((t) => t.taskType !== 'section');
  const completedTasks = leafTasks.filter((t) => t.status === 'Completed');
  const todayIso = today();
  const overdueTasks = leafTasks.filter(
    (t) => t.status !== 'Completed' && t.targetDateFinish && t.targetDateFinish < todayIso
  );
  const overallPercent = leafTasks.length
    ? Math.round(leafTasks.reduce((acc, t) => acc + (Number(t.percentComplete) || 0), 0) / leafTasks.length)
    : 0;

  const byTrade = {};
  for (const t of leafTasks) {
    const tr = normalizeTrade(t.trade || 'general');
    if (!byTrade[tr]) {
      byTrade[tr] = {
        trade: tr,
        label: TRADE_METADATA[tr]?.label || tr,
        taskCount: 0,
        completedCount: 0,
        unassignedVendorCount: 0,
        vendorIds: new Set(),
        earliestStart: null,
        latestFinish: null,
        openSupplyCount: 0,
        estimatedSupplyCost: 0,
      };
    }
    const g = byTrade[tr];
    g.taskCount++;
    if (t.status === 'Completed') g.completedCount++;
    if (t.vendorId) g.vendorIds.add(t.vendorId);
    else if (t.status !== 'Completed') g.unassignedVendorCount++;

    if (t.targetDateStart && (!g.earliestStart || t.targetDateStart < g.earliestStart)) g.earliestStart = t.targetDateStart;
    if (t.targetDateFinish && (!g.latestFinish || t.targetDateFinish > g.latestFinish)) g.latestFinish = t.targetDateFinish;
    if (t.status !== 'Completed') {
      for (const s of t.supplies || []) {
        if (!s.checkedOff) {
          g.openSupplyCount++;
          g.estimatedSupplyCost += parseSupplyCost(s.cost);
        }
      }
    }
  }

  const trades = {};
  for (const [k, g] of Object.entries(byTrade)) {
    trades[k] = {
      trade: g.trade,
      label: g.label,
      taskCount: g.taskCount,
      completedCount: g.completedCount,
      completionPercent: g.taskCount ? Math.round((g.completedCount / g.taskCount) * 100) : 0,
      unassignedVendorCount: g.unassignedVendorCount,
      vendorIds: [...g.vendorIds],
      earliestStart: g.earliestStart,
      latestFinish: g.latestFinish,
      openSupplyCount: g.openSupplyCount,
      estimatedSupplyCost: Math.round(g.estimatedSupplyCost * 100) / 100,
    };
  }

  const shopping = collectShoppingList(tasks);

  return {
    schema: SCHEMAS.SNAPSHOT,
    app: APP_ID,
    apiVersion: API_VERSION,
    generatedAt: new Date().toISOString(),
    project: {
      name: settings?.projectName || linkedTakeoff?.projectName || 'Bigfin Squid',
      client: linkedTakeoff?.metadata?.client || tuskfishContext?.clientName || '',
      address: linkedTakeoff?.metadata?.address || tuskfishContext?.siteAddress || '',
      taskCount: leafTasks.length,
      sectionCount: tasks.length - leafTasks.length,
      completedCount: completedTasks.length,
      overdueCount: overdueTasks.length,
      overallPercent,
      vendorCount: vendors.length,
      ownerCount: owners.length,
      maintenanceCount: maintenance.length,
      truckCount: trucks.length,
      hasLinkedScallopTakeoff: Boolean(linkedTakeoff),
    },
    trades,
    shoppingList: shopping,
    linkedTakeoff: linkedTakeoff
      ? {
          schema: linkedTakeoff.schema,
          projectName: linkedTakeoff.projectName,
          units: linkedTakeoff.units,
          floorCount: linkedTakeoff.floorCount,
          roomCount: linkedTakeoff.roomCount,
          detectedTrades: linkedTakeoff.detectedTrades || [],
          totals: linkedTakeoff.totals || {},
          metadata: linkedTakeoff.metadata || {},
          generatedAt: linkedTakeoff.generatedAt || null,
        }
      : null,
    tuskfishContext: tuskfishContext || null,
  };
}

/**
 * Create the callable Bigfin Squid API bound to IndexedDB + optional live UI callbacks.
 */
export function createBigfinSquidApi({
  onDataChanged = null,
  onNavigate = null,
  getSettings = () => loadSettings(),
} = {}) {
  const notifyUi = async (hookAction = null, hookDetail = {}) => {
    triggerAutoSave();
    if (typeof onDataChanged === 'function') {
      await onDataChanged();
    }
    if (hookAction) {
      dispatchTuskFishHook(hookAction, hookDetail);
    }
  };

  const getProjectSnapshot = async () => {
    const [tasks, vendors, owners, maintenance, linkedTakeoff, trucks, tuskfishContext] = await Promise.all([
      dbFetchTasks(),
      dbFetchVendors(),
      dbFetchOwners(),
      dbFetchMaintenance(),
      dbGetMeta(META_KEYS.SCALLOP_TAKEOFF, null),
      dispatchApi.listTrucks(),
      dbGetMeta(META_KEYS.TUSKFISH_CONTEXT, null),
    ]);
    const snap = buildTuskFishProjectSnapshot({
      tasks,
      vendors,
      owners,
      maintenance,
      settings: getSettings?.() || loadSettings(),
      linkedTakeoff,
      trucks: Array.isArray(trucks) ? trucks : [],
      tuskfishContext,
    });
    if (typeof window !== 'undefined') {
      window.__BIGFIN_SQUID_STATE__ = snap;
    }
    return snap;
  };

  const buildContractorScope = async ({ trade = null, onlyUnassigned = false, includeCompleted = false } = {}) => {
    const [tasks, vendors, linkedTakeoff, tuskfishContext] = await Promise.all([
      dbFetchTasks(),
      dbFetchVendors(),
      dbGetMeta(META_KEYS.SCALLOP_TAKEOFF, null),
      dbGetMeta(META_KEYS.TUSKFISH_CONTEXT, null),
    ]);
    const normTrade = trade ? normalizeTrade(trade) : null;
    const filteredTasks = tasks.filter((t) => {
      if (t.taskType === 'section') return false;
      if (!includeCompleted && t.status === 'Completed') return false;
      if (onlyUnassigned && t.vendorId) return false;
      if (normTrade && normalizeTrade(t.trade || 'general') !== normTrade) return false;
      return true;
    });

    const starts = filteredTasks.map((t) => t.targetDateStart).filter(Boolean).sort();
    const finishes = filteredTasks.map((t) => t.targetDateFinish).filter(Boolean).sort();
    const shopping = collectShoppingList(filteredTasks, { includeCompletedTasks: includeCompleted });

    const tradeTakeoffKey = normTrade === 'trim-carpentry' ? 'trimCarpentry' : normTrade;
    const scallopTradeSlice =
      linkedTakeoff?.trades && tradeTakeoffKey && linkedTakeoff.trades[tradeTakeoffKey]
        ? linkedTakeoff.trades[tradeTakeoffKey]
        : linkedTakeoff?.trades || null;

    const matchingVendors = normTrade
      ? vendors.filter((v) => extractVendorTrades(v).includes(normTrade))
      : vendors;

    const rfp = {
      schema: SCHEMAS.RFP,
      source: APP_ID,
      generatedAt: new Date().toISOString(),
      trade: normTrade || 'all',
      project: {
        name: getSettings?.()?.projectName || linkedTakeoff?.projectName || 'Bigfin Squid',
        client: linkedTakeoff?.metadata?.client || tuskfishContext?.clientName || '',
        address: linkedTakeoff?.metadata?.address || tuskfishContext?.siteAddress || '',
      },
      scheduleWindow: {
        earliestStart: starts[0] || null,
        latestFinish: finishes[finishes.length - 1] || null,
        taskCount: filteredTasks.length,
      },
      tasks: filteredTasks.map((t) => ({
        id: t.id,
        name: t.name,
        trade: normalizeTrade(t.trade || 'general'),
        status: t.status,
        targetDateStart: t.targetDateStart,
        targetDateFinish: t.targetDateFinish,
        duration: t.duration,
        vendorId: t.vendorId,
        notes: t.notes,
        scallopRef: t.scallopRef || null,
      })),
      supplies: shopping,
      scallopTakeoff: scallopTradeSlice
        ? {
            schema: linkedTakeoff.schema,
            units: linkedTakeoff.units,
            rooms: linkedTakeoff.rooms || [],
            annotations: linkedTakeoff.annotations || {},
            tradeData: scallopTradeSlice,
          }
        : null,
      existingVendors: matchingVendors.map((v) => ({
        id: v.id,
        company: v.company,
        name: v.name,
        phone: v.phone,
        email: v.email,
        trades: extractVendorTrades(v),
        tuskfishVendorId: v.tuskfishVendorId || null,
      })),
    };

    dispatchTuskFishHook('contractor-scope-requested', { rfp });
    return rfp;
  };

  /* ── Tasks Namespace ──────────────────────────────────────── */
  const tasksApi = {
    async list(filter = {}) {
      let list = await dbFetchTasks();
      if (filter.taskType) list = list.filter((t) => t.taskType === filter.taskType);
      if (filter.status) list = list.filter((t) => t.status === filter.status);
      if (filter.trade) {
        const tr = normalizeTrade(filter.trade);
        list = list.filter((t) => normalizeTrade(t.trade || 'general') === tr);
      }
      if (filter.vendorId) list = list.filter((t) => t.vendorId === filter.vendorId);
      if (filter.ownerId) list = list.filter((t) => t.ownerId === filter.ownerId);
      if (filter.truckId) list = list.filter((t) => t.tuskfish?.assignedTruckId === filter.truckId);
      if (filter.crewMemberId) {
        list = list.filter((t) => (t.tuskfish?.assignedCrewIds || []).includes(filter.crewMemberId));
      }
      if (filter.unassignedVendor) list = list.filter((t) => t.taskType !== 'section' && !t.vendorId);
      return list;
    },
    async get(id) {
      const list = await dbFetchTasks();
      return list.find((t) => t.id === id) || null;
    },
    async create(taskData) {
      const created = await dbCreateTask(taskData);
      await notifyUi('task-created', { task: created });
      return created;
    },
    async update(id, updates) {
      const updated = await dbUpdateTask(id, updates);
      await notifyUi('task-updated', { task: updated });
      return updated;
    },
    async delete(id) {
      const res = await dbDeleteTask(id);
      await notifyUi('task-deleted', { id });
      return res;
    },
    async bulkUpsert(taskList) {
      const saved = await dbBulkPutTasks(taskList);
      await notifyUi('project-updated', { updatedTaskCount: saved.length });
      return saved;
    },
  };

  /* ── Vendors Namespace (Homeowner Multi-Vendor CRM + TuskFish Registry Sync) ─ */
  const vendorsApi = {
    async list(filter = {}) {
      let list = await dbFetchVendors();
      if (filter.trade) {
        const tr = normalizeTrade(filter.trade);
        list = list.filter((v) => extractVendorTrades(v).includes(tr));
      }
      if (filter.source) list = list.filter((v) => (v.source || 'local') === filter.source);
      if (filter.tuskfishVendorId) list = list.filter((v) => v.tuskfishVendorId === filter.tuskfishVendorId);
      return list;
    },
    async upsert(vendorData) {
      const existing = await dbFetchVendors();
      const match = existing.find(
        (v) =>
          (vendorData.tuskfishVendorId && v.tuskfishVendorId === vendorData.tuskfishVendorId) ||
          (vendorData.id && v.id === vendorData.id)
      );
      if (match) {
        // Preserve homeowner's local notes & CRM interaction history unless explicitly replaced
        const merged = {
          ...vendorData,
          id: match.id,
          notes: vendorData.notes !== undefined && vendorData.notes !== '' ? vendorData.notes : match.notes,
          interactions: Array.isArray(vendorData.interactions) ? vendorData.interactions : match.interactions,
        };
        const updated = await dbUpdateVendor(match.id, merged);
        await notifyUi('vendor-updated', { vendor: updated });
        return updated;
      }
      const created = await dbCreateVendor(vendorData);
      await notifyUi('vendor-created', { vendor: created });
      return created;
    },
    async syncFromTuskFish(vendorList = [], { source = 'tuskfish' } = {}) {
      if (!Array.isArray(vendorList)) throw new Error('vendorList must be an array');
      const existing = await dbFetchVendors();
      const created = [];
      const updated = [];

      for (const raw of vendorList) {
        const tfId = raw.tuskfishVendorId || raw.id || null;
        const trades = Array.isArray(raw.trades)
          ? raw.trades.map(normalizeTrade)
          : raw.category
            ? [normalizeTrade(raw.category)]
            : ['general'];
        const payload = {
          company: raw.company || raw.businessName || raw.name || '',
          name: raw.name || raw.contactName || '',
          category: raw.category || TRADE_METADATA[trades[0]]?.category || '',
          phone: raw.phone || '',
          email: raw.email || '',
          address: raw.address || '',
          website: raw.website || '',
          accountNumber: raw.accountNumber || '',
          trades,
          source,
          tuskfishVendorId: tfId ? String(tfId) : undefined,
          tuskfishProfileUrl: raw.tuskfishProfileUrl || raw.profileUrl || undefined,
          licenseNumber: raw.licenseNumber || undefined,
          verified: typeof raw.verified === 'boolean' ? raw.verified : undefined,
          serviceArea: raw.serviceArea || undefined,
          externalMeta: raw.externalMeta || undefined,
        };

        const match = existing.find(
          (v) =>
            (tfId && v.tuskfishVendorId === String(tfId)) ||
            (raw.id && v.id === raw.id)
        );
        if (match) {
          // Never wipe homeowner's local notes or interaction log on registry sync
          const saved = await dbUpdateVendor(match.id, {
            ...payload,
            notes: match.notes || raw.notes || '',
            interactions: match.interactions || [],
          });
          updated.push(saved);
        } else {
          const saved = await dbCreateVendor({ ...payload, notes: raw.notes || '' });
          created.push(saved);
        }
      }

      await notifyUi('vendor-synced', { createdCount: created.length, updatedCount: updated.length });
      return { created, updated, totalSynced: created.length + updated.length };
    },
    async logInteraction(vendorId, interaction) {
      const entry = await dbAddVendorInteraction(vendorId, interaction);
      await notifyUi('vendor-interaction', { vendorId, interaction: entry });
      return entry;
    },
    async matchByTrade(trade) {
      const tr = normalizeTrade(trade);
      const list = await dbFetchVendors();
      return list.filter((v) => extractVendorTrades(v).includes(tr));
    },
    async assignToTradeTasks(vendorId, trade, { onlyUnassigned = true } = {}) {
      const tr = normalizeTrade(trade);
      const all = await dbFetchTasks();
      const targets = all.filter(
        (t) =>
          t.taskType !== 'section' &&
          normalizeTrade(t.trade || 'general') === tr &&
          (!onlyUnassigned || !t.vendorId)
      );
      if (targets.length === 0) return { assignedCount: 0, taskIds: [] };
      const patched = targets.map((t) => ({ ...t, vendorId }));
      await dbBulkPutTasks(patched);
      await notifyUi('project-updated', { vendorId, trade: tr, assignedCount: patched.length });
      return { assignedCount: patched.length, taskIds: patched.map((t) => t.id) };
    },
  };

  /* ── Owners & Maintenance Namespaces ─────────────────────── */
  const ownersApi = {
    async list() {
      return dbFetchOwners();
    },
    async upsert(ownerData) {
      const list = await dbFetchOwners();
      const match = ownerData.id ? list.find((o) => o.id === ownerData.id) : null;
      const saved = match ? await dbUpdateOwner(match.id, ownerData) : await dbCreateOwner(ownerData);
      await notifyUi('project-updated', { owner: saved });
      return saved;
    },
  };

  const maintenanceApi = {
    async list() {
      return dbFetchMaintenance();
    },
    async create(entryData) {
      const created = await dbCreateMaintenance(entryData);
      await notifyUi('maintenance-created', { entry: created });
      return created;
    },
  };

  /* ── Shopping List & Purchase Order Draft Namespace ──────── */
  const shoppingApi = {
    async list(filter = {}) {
      const tasks = await dbFetchTasks();
      return collectShoppingList(tasks, filter);
    },
    async addToTask(taskId, supplyItem) {
      const list = await dbFetchTasks();
      const task = list.find((t) => t.id === taskId);
      if (!task) throw new Error(`Task ${taskId} not found`);
      const item = {
        id: supplyItem.id || `sup-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: String(supplyItem.name || '').trim(),
        qty: String(supplyItem.qty ?? '1'),
        cost: supplyItem.cost ?? '',
        checkedOff: Boolean(supplyItem.checkedOff),
      };
      const updated = await dbUpdateTask(taskId, { supplies: [...(task.supplies || []), item] });
      await notifyUi('task-updated', { task: updated });
      return item;
    },
    async setCheckedOff(taskId, supplyId, checkedOff) {
      const list = await dbFetchTasks();
      const task = list.find((t) => t.id === taskId);
      if (!task) throw new Error(`Task ${taskId} not found`);
      const supplies = (task.supplies || []).map((s) => (s.id === supplyId ? { ...s, checkedOff: Boolean(checkedOff) } : s));
      const updated = await dbUpdateTask(taskId, { supplies });
      await notifyUi('task-updated', { task: updated });
      return updated;
    },
    /**
     * Export active shopping items in TuskFish's `PurchaseOrder` shape (`src/shared/tpack.ts`).
     */
    async toPurchaseOrderDraft({
      supplierName = 'Local Supplier',
      deliverySiteName = '',
      deliveryAddress = '',
      requestedDeliveryDate = today(),
      contactName = '',
      contactPhone = '',
      trade = null,
      vendorId = null,
      notes = '',
    } = {}) {
      const [tasks, linkedTakeoff] = await Promise.all([
        dbFetchTasks(),
        dbGetMeta(META_KEYS.SCALLOP_TAKEOFF, null),
      ]);
      const shopping = collectShoppingList(tasks, { trade, vendorId });
      return {
        id: `po-squid-${Date.now()}`,
        poNumber: `PO-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`,
        quoteId: '',
        supplierName,
        deliverySiteName: deliverySiteName || linkedTakeoff?.projectName || getSettings?.()?.projectName || 'Project Site',
        deliveryAddress: deliveryAddress || linkedTakeoff?.metadata?.address || '',
        requestedDeliveryDate,
        contactName: contactName || linkedTakeoff?.metadata?.client || '',
        contactPhone,
        lines: shopping.items.map((item) => ({
          sku: item.id,
          description: item.name,
          quantity: Number(String(item.qty).replace(/[^0-9.]/g, '')) || 1,
          packUnit: String(item.qty || 'Each'),
          notes: `Task: ${item.taskName} (${item.trade})`,
        })),
        notes: notes || `Generated from Bigfin Squid shopping list (${shopping.count} items).`,
        createdAt: new Date().toISOString(),
      };
    },
  };

  /* ── Bay Scallop Integration Namespace ───────────────────── */
  const scallopApi = {
    async previewTakeoffImport(takeoffOrPlan, options = {}) {
      const [existingTasks, vendors] = await Promise.all([dbFetchTasks(), dbFetchVendors()]);
      return buildScallopImportPlan(takeoffOrPlan, { ...options, existingTasks, vendors });
    },
    async importTakeoff(takeoffOrPlan, options = {}) {
      const mode = options.mode || 'merge'; // 'merge' | 'append' | 'replace'
      const [existingTasks, vendors] = await Promise.all([dbFetchTasks(), dbFetchVendors()]);
      const plan = buildScallopImportPlan(takeoffOrPlan, {
        ...options,
        existingTasks: mode === 'merge' ? existingTasks : [],
        vendors,
      });

      if (mode === 'replace') {
        await dbImportAllData({ tasks: plan.allRecords });
      } else {
        await dbBulkPutTasks(plan.allRecords);
      }

      await dbSetMeta(META_KEYS.SCALLOP_TAKEOFF, plan.takeoff);
      await notifyUi('scallop-takeoff-imported', {
        planId: plan.planId,
        projectName: plan.projectName,
        detectedTrades: plan.detectedTrades,
        summary: plan.summary,
      });
      return plan;
    },
    async importPlan(planJson, options = {}) {
      const takeoff = normalizeScallopPayload(planJson, { units: options.units });
      return scallopApi.importTakeoff(takeoff, options);
    },
    async getLinkedTakeoff() {
      return dbGetMeta(META_KEYS.SCALLOP_TAKEOFF, null);
    },
    async clearLinkedTakeoff() {
      await dbDeleteMeta(META_KEYS.SCALLOP_TAKEOFF);
      await notifyUi('project-updated', { clearedTakeoff: true });
      return true;
    },
  };

  /* ── Multi-Truck Dispatch Namespace ──────────────────────── */
  const dispatchApi = {
    async listTrucks() {
      const rows = await dbListCollection('dispatch_trucks');
      if (rows.length > 0) return rows;
      const legacy = await dbGetMeta(META_KEYS.DISPATCH_FLEET, []);
      return Array.isArray(legacy) ? legacy : [];
    },
    async saveTrucks(trucks = []) {
      const normalized = (Array.isArray(trucks) ? trucks : []).map((t, i) => normalizeTruck(t, i));
      await dbReplaceCollection('dispatch_trucks', normalized);
      await notifyUi('project-updated', { truckCount: normalized.length });
      return normalized;
    },
    async upsertTruck(truckData) {
      const fleet = await dispatchApi.listTrucks();
      const norm = normalizeTruck(truckData, fleet.length);
      const saved = await dbPutCollectionRecord('dispatch_trucks', norm);
      await notifyUi('project-updated', { truck: saved });
      return saved;
    },
    async removeTruck(truckId) {
      await dbDeleteCollectionRecord('dispatch_trucks', truckId);
      const next = await dispatchApi.listTrucks();
      await notifyUi('project-updated', { removedTruckId: truckId });
      return next;
    },
    /**
     * Plan a multi-truck dispatch for a date, optionally persisting the plan and
     * materializing truck routes & ordered stops as real Bigfin Squid tasks.
     */
    async planMultiTruck({
      date = today(),
      trucks = null,
      stops = [],
      depot = null,
      defaultSpeedMph = 28,
      persistPlan = true,
      materializeAsTasks = false,
    } = {}) {
      const fleet = Array.isArray(trucks) && trucks.length > 0 ? trucks : await dispatchApi.listTrucks();
      const plan = planMultiTruckDispatch({ date, trucks: fleet, stops, depot, defaultSpeedMph });

      if (persistPlan) {
        const stored = (await dbGetMeta(META_KEYS.DISPATCH_PLANS, {})) || {};
        stored[plan.date] = plan;
        await dbSetMeta(META_KEYS.DISPATCH_PLANS, stored);
      }

      let materializedTasks = [];
      if (materializeAsTasks) {
        const existingTasks = await dbFetchTasks();
        materializedTasks = buildTasksFromDispatchPlan(plan, { existingTasks });
        if (materializedTasks.length > 0) {
          await dbBulkPutTasks(materializedTasks);
        }
      }

      if (persistPlan || materializeAsTasks) {
        await notifyUi('dispatch-planned', {
          date: plan.date,
          summary: plan.summary,
          materializedTaskCount: materializedTasks.length,
        });
      }

      return { ...plan, materializedTasks };
    },
    async getDispatchPlan(date = today()) {
      const stored = (await dbGetMeta(META_KEYS.DISPATCH_PLANS, {})) || {};
      return stored[date] || null;
    },
    async listDispatchPlans() {
      const stored = (await dbGetMeta(META_KEYS.DISPATCH_PLANS, {})) || {};
      return stored;
    },
    async detectConflicts({ items = null, crew = [], trucks = null, vendors = null, owners = [] } = {}) {
      const [dbTasks, dbTrucks, dbVendors] = await Promise.all([
        items ? Promise.resolve(items) : dbFetchTasks(),
        trucks ? Promise.resolve(trucks) : dispatchApi.listTrucks(),
        vendors ? Promise.resolve(vendors) : dbFetchVendors(),
      ]);
      return detectScheduleConflicts(dbTasks, { crew, trucks: dbTrucks, vendors: dbVendors, owners });
    },
  };

  /* ── Unified TuskFish Scheduling Namespace ───────────────── */
  const scheduleApi = {
    /**
     * Import or sync TuskFish `Project[]` jobs into Bigfin Squid tasks.
     */
    async importTuskFishProjects(projects = [], { parentSectionName = null } = {}) {
      if (!Array.isArray(projects)) throw new Error('projects must be an array');
      const existing = await dbFetchTasks();
      const byRef = new Map();
      for (const t of existing) {
        if (t.externalRef) byRef.set(t.externalRef, t);
      }

      let parentId = null;
      const toPut = [];
      if (parentSectionName) {
        const secRef = `tuskfish:section:${String(parentSectionName).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        const prevSec = byRef.get(secRef);
        const sec = {
          id: prevSec?.id || `tf-sec-${Date.now()}`,
          parentId: null,
          order: prevSec?.order ?? existing.filter((t) => !t.parentId).length,
          name: parentSectionName,
          taskType: 'section',
          status: prevSec?.status || 'In Progress',
          percentComplete: prevSec?.percentComplete ?? 0,
          externalRef: secRef,
          supplies: [],
        };
        parentId = sec.id;
        toPut.push(sec);
      }

      let order = 0;
      for (const proj of projects) {
        const prev = byRef.get(`tuskfish:project:${proj.id}`);
        toPut.push(tuskFishProjectToSquidTask(proj, { existingTask: prev, parentId, order: order++ }));
      }

      const saved = await dbBulkPutTasks(toPut);
      await notifyUi('schedule-changed', { action: 'import-projects', count: projects.length });
      return saved;
    },

    /**
     * Export Bigfin Squid tasks back in TuskFish `Project`-compatible schedule format.
     */
    async exportTuskFishProjects({ onlyTuskFishLinked = false } = {}) {
      const list = await dbFetchTasks();
      return list
        .filter((t) => t.taskType !== 'section' && (!onlyTuskFishLinked || Boolean(t.tuskfish?.projectId)))
        .map(squidTaskToTuskFishProjectPatch);
    },

    /**
     * Apply a schedule shift (e.g. ChangeOrder `+3 working days`) and cascade dependents atomically.
     */
    async applyScheduleDelta(targetId, deltaDays, options = {}) {
      const tasks = await dbFetchTasks();
      const result = computeScheduleDelta(tasks, targetId, deltaDays, options);
      if (result.updatedTasks.length > 0) {
        await dbBulkPutTasks(result.updatedTasks);
        await notifyUi('schedule-changed', {
          action: 'schedule-delta',
          targetId,
          deltaDays,
          modifiedIds: result.modifiedIds,
        });
      }
      return result;
    },

    /**
     * Rain Shift Cascade across scheduled tasks & ServiceVisits (leaves fixed interior bookings untouched).
     */
    async rainShift(options = {}) {
      const [tasks, visits] = await Promise.all([
        dbFetchTasks(),
        scheduleApi.listServiceVisits(),
      ]);
      const result = computeRainShift({
        tasks,
        visits: Array.isArray(visits) ? visits : [],
        ...options,
      });

      if (result.shiftedTasks.length > 0) {
        await dbBulkPutTasks(result.shiftedTasks);
      }
      if (result.delayedVisitIds.length > 0) {
        await dbReplaceCollection('service_visits', result.shiftedVisits);
      }
      if (result.shiftedTasks.length > 0 || result.delayedVisitIds.length > 0) {
        await notifyUi('schedule-changed', {
          action: 'rain-shift',
          shiftedTaskIds: result.shiftedTaskIds,
          delayedVisitIds: result.delayedVisitIds,
        });
      }
      return result;
    },

    /**
     * Polygon Rain Swap: find impacted stops in a rain polygon & nearby indoor backlog tasks.
     */
    async findRainSwaps(options = {}) {
      const [tasks, visits] = await Promise.all([
        dbFetchTasks(),
        scheduleApi.listServiceVisits(),
      ]);
      return findPolygonRainSwaps({
        tasks,
        visits: Array.isArray(visits) ? visits : [],
        ...options,
      });
    },

    async listRecurringSchedules() {
      const rows = await dbListCollection('recurring_schedules');
      if (rows.length > 0) return rows;
      const legacy = await dbGetMeta(META_KEYS.RECURRING_SCHEDULES, []);
      return Array.isArray(legacy) ? legacy : [];
    },
    async upsertRecurringSchedule(schedule) {
      if (!schedule || !schedule.id) throw new Error('RecurringSchedule requires an id');
      const saved = await dbPutCollectionRecord('recurring_schedules', schedule);
      await notifyUi('schedule-changed', { action: 'upsert-recurring', scheduleId: schedule.id });
      return saved;
    },
    async deleteRecurringSchedule(id) {
      await dbDeleteCollectionRecord('recurring_schedules', id);
      await notifyUi('schedule-changed', { action: 'delete-recurring', scheduleId: id });
      return true;
    },
    async listServiceVisits() {
      const rows = await dbListCollection('service_visits');
      if (rows.length > 0) return rows;
      const legacy = await dbGetMeta(META_KEYS.SERVICE_VISITS, []);
      return Array.isArray(legacy) ? legacy : [];
    },
    async generateRecurringVisits({ rangeStartIso = today(), rangeEndIso, persist = true } = {}) {
      const [schedules, existingVisits] = await Promise.all([
        scheduleApi.listRecurringSchedules(),
        scheduleApi.listServiceVisits(),
      ]);
      const endIso = rangeEndIso || rangeStartIso;
      const generated = generateRecurringVisits(schedules, rangeStartIso, endIso, existingVisits);
      if (persist && generated.length > 0) {
        await dbBulkPutCollection('service_visits', generated);
        await notifyUi('schedule-changed', { action: 'generate-visits', count: generated.length });
      }
      return generated;
    },
    async triggerEventDispatch({
      eventCode,
      eventLabel = '',
      visitDate = today(),
      dispatchAcrossFleet = false,
      materializeAsTasks = false,
      trucks = null,
    } = {}) {
      const [schedules, existingVisits] = await Promise.all([
        scheduleApi.listRecurringSchedules(),
        scheduleApi.listServiceVisits(),
      ]);
      const created = triggerEventVisits({ schedules, eventCode, eventLabel, visitDate, existingVisits });
      if (created.length > 0) {
        await dbBulkPutCollection('service_visits', created);
      }

      let dispatchPlan = null;
      if (dispatchAcrossFleet && created.length > 0) {
        dispatchPlan = await dispatchApi.planMultiTruck({
          date: visitDate,
          trucks,
          stops: created.map((v) => ({
            id: v.id,
            visitId: v.id,
            scheduleId: v.scheduleId,
            siteId: v.siteId,
            siteName: v.siteName || v.title,
            title: v.title,
            trade: v.trade,
            dayZoneId: v.dayZoneId,
            estimatedHours: v.estimatedHours || 1,
            checklist: v.checklist || [],
            customerId: v.customerId,
          })),
          persistPlan: true,
          materializeAsTasks,
        });
      }

      await notifyUi('schedule-changed', { action: 'trigger-event', eventCode, visitCount: created.length });
      return { visits: created, dispatchPlan };
    },
    async getCalendarRange({ startDate = today(), endDate = null, crew = [], holidayDates = [] } = {}) {
      const [tasks, visits, trucks, vendors] = await Promise.all([
        dbFetchTasks(),
        scheduleApi.listServiceVisits(),
        dispatchApi.listTrucks(),
        dbFetchVendors(),
      ]);
      return buildScheduleCalendarRange({
        tasks,
        visits,
        trucks,
        crew,
        vendors,
        startDate,
        endDate: endDate || startDate,
        holidayDates,
      });
    },
    async findAvailableSlots(options = {}) {
      const [tasks, trucks] = await Promise.all([dbFetchTasks(), dispatchApi.listTrucks()]);
      return findAvailableScheduleSlots({ tasks, trucks, ...options });
    },
  };

  /* ── Storage Driver & Native TuskFish Collections Namespace ─ */
  const storageApi = {
    getDriverKind() {
      return getStorageDriver().kind || 'custom';
    },
    setDriver(customDriver) {
      const active = setStorageDriver(customDriver);
      return { kind: active.kind || 'custom' };
    },
    listCollection(collection) {
      return dbListCollection(collection);
    },
    getCollectionRecord(collection, id) {
      return dbGetCollectionRecord(collection, id);
    },
    async putCollectionRecord(collection, record) {
      const saved = await dbPutCollectionRecord(collection, record);
      await notifyUi('project-updated', { collection, id: saved.id });
      return saved;
    },
    async deleteCollectionRecord(collection, id) {
      const res = await dbDeleteCollectionRecord(collection, id);
      await notifyUi('project-updated', { collection, deletedId: id });
      return res;
    },
    exportArchive() {
      return dbExportAllData();
    },
    async importArchive(bundle) {
      await dbImportAllData(bundle);
      await notifyUi('project-updated', { importedArchive: true });
      return true;
    },
  };

  /* ── UI & Context Namespace ──────────────────────────────── */
  const uiApi = {
    async refresh() {
      if (typeof onDataChanged === 'function') await onDataChanged();
      return getProjectSnapshot();
    },
    navigate(viewId, options = {}) {
      if (typeof onNavigate === 'function') {
        onNavigate(viewId, options);
        return { navigated: true, viewId, options };
      }
      return { navigated: false, viewId };
    },
    async getContext() {
      return dbGetMeta(META_KEYS.TUSKFISH_CONTEXT, null);
    },
    async setContext(ctx) {
      await dbSetMeta(META_KEYS.TUSKFISH_CONTEXT, ctx);
      await notifyUi('project-updated', { context: ctx });
      return ctx;
    },
  };

  const capabilities = [
    'project.snapshot',
    'project.contractor-scope-rfp',
    'tasks.crud',
    'vendors.crm-sync',
    'vendors.trade-match',
    'owners.crud',
    'maintenance.log',
    'shopping.purchase-order-draft',
    'scallop.takeoff-v1-import',
    'scallop.glb-floorplan-import',
    'dispatch.multi-truck-routing',
    'dispatch.conflict-detection',
    'schedule.tuskfish-project-sync',
    'schedule.change-order-cascade',
    'schedule.rain-shift-and-swap',
    'schedule.rrule-and-event-triggers',
    'schedule.calendar-and-slot-finder',
  ];

  const ping = () => ({
    ok: true,
    app: APP_ID,
    apiVersion: API_VERSION,
    schema: SCHEMAS.API,
    capabilities,
    timestamp: new Date().toISOString(),
  });

  const getCapabilities = async () => {
    const linked = await dbGetMeta(META_KEYS.SCALLOP_TAKEOFF, null);
    const fleet = await dispatchApi.listTrucks();
    return {
      app: APP_ID,
      apiVersion: API_VERSION,
      schema: SCHEMAS.API,
      schemas: SCHEMAS,
      capabilities,
      hasLinkedScallopTakeoff: Boolean(linked),
      activeTruckCount: fleet.filter((t) => t.active !== false).length,
    };
  };

  const api = {
    app: APP_ID,
    apiVersion: API_VERSION,
    schema: SCHEMAS.API,
    ping,
    getCapabilities,
    getProjectSnapshot,
    buildContractorScope,
    tasks: tasksApi,
    vendors: vendorsApi,
    owners: ownersApi,
    maintenance: maintenanceApi,
    shopping: shoppingApi,
    scallop: scallopApi,
    dispatch: dispatchApi,
    schedule: scheduleApi,
    storage: storageApi,
    ui: uiApi,
  };

  /**
   * Dotted-path RPC method invoker for `postMessage` and `BroadcastChannel` bridges.
   * Examples: `'ping'`, `'dispatch.planMultiTruck'`, `'scallop.importTakeoff'`, `'schedule.rainShift'`.
   */
  const ALLOWED_NAMESPACES = new Set([
    'tasks',
    'vendors',
    'owners',
    'maintenance',
    'shopping',
    'scallop',
    'dispatch',
    'schedule',
    'storage',
    'ui',
  ]);
  const ALLOWED_ROOT_METHODS = new Set(['ping', 'getCapabilities', 'getProjectSnapshot', 'buildContractorScope']);

  api.invoke = async (method, params) => {
    if (typeof method !== 'string' || !method.trim()) {
      throw new Error('RPC method name is required');
    }
    const parts = method.trim().split('.');
    let fn = null;
    if (parts.length === 1 && ALLOWED_ROOT_METHODS.has(parts[0])) {
      fn = api[parts[0]];
    } else if (parts.length === 2 && ALLOWED_NAMESPACES.has(parts[0])) {
      const ns = api[parts[0]];
      if (ns && Object.hasOwn(ns, parts[1]) && typeof ns[parts[1]] === 'function') {
        fn = ns[parts[1]];
      }
    }
    if (typeof fn !== 'function') {
      throw new Error(`Unknown Bigfin Squid API method: "${method}"`);
    }
    if (Array.isArray(params)) {
      return fn(...params);
    }
    if (params !== undefined) {
      return fn(params);
    }
    return fn();
  };

  return api;
}
