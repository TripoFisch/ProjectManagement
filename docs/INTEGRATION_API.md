# Bigfin Squid ↔ Bay Scallop ↔ TuskFish Integration API (`bigfin-squid-api-v1`)

Bigfin Squid is designed to be **useful standalone and free for homeowners**, while providing a **silent, programmatic integration API** so that when co-installed alongside **Bay Scallop** (`floorplan.11mosswood.us`) and **TuskFish** (`tuskfish.us`), all three products can interoperate seamlessly.

> **Visibility rule:** No TuskFish branding, upsell banners, or marketplace UI is rendered in standalone Bigfin Squid. All hooks and RPC transports are strictly programmatic.

---

## 1. Co-Installed Discovery & Transports

When Bigfin Squid mounts, `src/integrations/bridgeTransport.js` registers four silent transports:

| Transport | Mechanism | Best For |
| --- | --- | --- |
| **Direct Global API** | `window.__BIGFIN_SQUID_API__` & `window.__BIGFIN_SQUID_STATE__` | Same-window / Electron preload / embedded module shell |
| **Cross-Window JSON-RPC** | `window.postMessage` (`channel: 'tripo-bridge-v1'`, `target: 'bigfin-squid'`) | Cross-origin iframe or popup window (`tuskfish.us` ↔ `projectmanager.11mosswood.us`) |
| **Same-Origin Bus** | `BroadcastChannel('tripofisch-building-bridge-v1')` | Co-installed PWA tabs / localhost / unified desktop host |
| **Silent Outbound Hooks** | `window.__TUSKFISH_HOOKS__` + `CustomEvent('tuskfish:*')` | Passive listeners (mirrors Bay Scallop's `dispatchTuskFishHook`) |

### Security & Origin Allowlist (`postMessage`)
Only trusted origins are accepted by default:
- Current `window.location.origin`
- `https://tuskfish.us`, `https://www.tuskfish.us`
- `https://floorplan.11mosswood.us`, `https://projectmanager.11mosswood.us`
- `https://floorplan.tripofisch.com`, `https://projectmanager.tripofisch.com`, `https://tuskfish.tripofisch.com`, and `https://*.tripofisch.com`
- `https://tripofisch.com`, `https://www.tripofisch.com`
- `http://localhost:*` and `http://127.0.0.1:*`
- Additional origins configured programmatically via `window.__TUSKFISH_CONFIG__ = { allowedOrigins: [...], allowFileOrigin: true }`

### JSON-RPC Envelope (`postMessage` & `BroadcastChannel`)
```js
// Request
targetWindow.postMessage({
  channel: 'tripo-bridge-v1',
  target: 'bigfin-squid',
  id: 'req-1',
  method: 'dispatch.planMultiTruck',
  params: { date: '2026-12-14', stops: [...], materializeAsTasks: true }
}, 'https://projectmanager.11mosswood.us');

// Response
{
  channel: 'tripo-bridge-v1',
  type: 'response',
  source: 'bigfin-squid',
  apiVersion: '1.0.0',
  id: 'req-1',
  ok: true,
  result: { ... }
}
```

---

## 2. Method Reference

### Discovery & Project Snapshots
- `ping()` → `{ ok, app: 'bigfin-squid', apiVersion, schema: 'bigfin-squid-api-v1', capabilities }`
- `getCapabilities()` → schemas, capability list, linked Scallop status, active truck count
- `getProjectSnapshot()` → `bigfin-squid-snapshot-v1` (project summary, per-trade progress & open supply totals, linked Scallop takeoff summary)
- `buildContractorScope({ trade?, onlyUnassigned?, includeCompleted? })` → `tuskfish-rfp-v1` quote/bid scope bundle combining Squid tasks, schedule window, supplies, matching vendors, and the linked Bay Scallop trade takeoff

### Bay Scallop Integration (`scallop.*`)
- `scallop.previewTakeoffImport(takeoffOrPlan, options?)` — dry-run preview of generated sections, tasks, dependencies, and supplies
- `scallop.importTakeoff(takeoffOrPlan, { mode?: 'merge'|'append'|'replace', startDate?, selectedTrades?, autoAssignVendors?, units?, planId? })` — consumes `tuskfish-takeoff-v1` (or `glb-floorplan`), creates/merges sequenced trade sections (Electrical → Plumbing → HVAC → Drywall → Trim & Carpentry → Painting → Flooring) with dependencies and calculated Shopping List items, and persists the takeoff in IndexedDB `meta`
- `scallop.importPlan(glbFloorplanJson, options?)` — converts a raw `glb-floorplan` v1 export into `tuskfish-takeoff-v1` and imports it
- `scallop.getLinkedTakeoff()` / `scallop.clearLinkedTakeoff()`

### Homeowner Multi-Vendor CRM & TuskFish Vendor Sync (`vendors.*`)
- `vendors.list({ trade?, source?, tuskfishVendorId? })`
- `vendors.upsert(vendorData)`
- `vendors.syncFromTuskFish(vendorList, { source? })` — idempotent sync by `tuskfishVendorId` / `id` that **preserves homeowner local notes and CRM interaction history**
- `vendors.logInteraction(vendorId, { date?, type, notes })`
- `vendors.matchByTrade(trade)`
- `vendors.assignToTradeTasks(vendorId, trade, { onlyUnassigned? })`

### Multi-Truck Dispatch & Fleet Routing (`dispatch.*`)
Designed so TuskFish can delegate multi-truck daily routing, stop allocation, and conflict checks directly to Bigfin Squid:
- `dispatch.listTrucks()` / `dispatch.saveTrucks(trucks)` / `dispatch.upsertTruck(truck)` / `dispatch.removeTruck(truckId)`
- `dispatch.planMultiTruck({ date, trucks?, stops, depot?, defaultSpeedMph?, persistPlan?, materializeAsTasks? })` → `tuskfish-dispatch-plan-v1`
  - Respects `fixedTruckId`, required skills/trades, Day Zone affinity (`dayZoneId`), `maxHoursPerDay`, `maxStopsPerDay`, geographic clustering, and offline 2-Opt TSP stop sequencing.
  - Reports any `unassignedStops` with explicit reasons (`no-matching-skill`, `capacity-exceeded`, `no-active-trucks`).
  - When `materializeAsTasks: true`, creates a section per truck+date and dependency-chained child tasks visible in Squid's Tracker, Gantt, and Daily views.
- `dispatch.getDispatchPlan(date)` / `dispatch.listDispatchPlans()`
- `dispatch.detectConflicts({ items?, crew?, trucks?, vendors?, owners? })` — detects multi-day overlaps and same-day time-window overlaps across trucks, crew members (`CrewConflict`-compatible), vendors, and owners.

### Unified TuskFish Scheduling (`schedule.*`)
Covers every scheduling flow in TuskFish:
- `schedule.importTuskFishProjects(projects, { parentSectionName? })` & `schedule.exportTuskFishProjects({ onlyTuskFishLinked? })` — bidirectional adapter for TuskFish `Project` records (preserving `status`, `projectedStart/End`, `actualStart/End`, `assignedCrewIds`, `assignedTruckId`, `weatherExposure`)
- `schedule.applyScheduleDelta(targetId, deltaDays, { cascadeDependents?, useWorkdays?, skipWeekends?, holidayDates?, extendDurationOnly? })` — ChangeOrder schedule adjustment with automatic O(N) dependent task cascading
- `schedule.rainShift({ fromDate, cascadeEndDate?, daysToPush?, holidayDates?, skipWeekends? })` — shifts weather-sensitive outdoor tasks & scheduled `ServiceVisit`s forward by workdays while leaving fixed interior bookings untouched
- `schedule.findRainSwaps({ polygon, sites, targetDate?, maxRadiusMiles? })` — polygon lasso lookup returning impacted stops and distance-ranked interior-ready swap candidates
- `schedule.listRecurringSchedules()` / `schedule.upsertRecurringSchedule(sched)` / `schedule.deleteRecurringSchedule(id)`
- `schedule.listServiceVisits()` / `schedule.generateRecurringVisits({ rangeStartIso, rangeEndIso, persist? })` — local RRULE engine (`DAILY`, `WEEKLY`, `BIWEEKLY`, `MONTHLY`, `SEASONAL`, `INTERVAL`, `BYDAY`, `BYMONTHDAY`, `COUNT`, `UNTIL`)
- `schedule.triggerEventDispatch({ eventCode, eventLabel?, visitDate?, dispatchAcrossFleet?, materializeAsTasks?, trucks? })` — weather/event triggers (e.g. `SNOW_2IN`, `FREEZE`, `STORM`) optionally fed straight into `dispatch.planMultiTruck`
- `schedule.getCalendarRange({ startDate, endDate, crew?, holidayDates? })` → `tuskfish-schedule-calendar-v1`
- `schedule.findAvailableSlots({ durationDays?, requiredSkills?, truckId?, crewMemberIds?, vendorId?, startAfter?, maxSearchDays?, maxSlots?, skipWeekends?, holidayDates? })`

### Storage Driver & Native TuskFish Archive (`storage.*`)
Bigfin Squid uses a dumb `RecordStore` persistence driver (`src/storage/recordStore.js`) with **zero data-format translation** — all records use TuskFish's universal `version: 1` / `createdAt` / `updatedAt` envelope and canonical collection names (`tasks`, `vendors`, `maintenance`, `owners`, `sites`, `work_orders`, `recurring_schedules`, `service_visits`, `day_zones`, `purchase_orders`, `dispatch_trucks`):
- **Web default:** IndexedDB (`HawaiiPM_Database`)
- **TuskFish Electron:** preload `window.__TUSKFISH_STORAGE_DRIVER__` or call `storage.setDriver(tuskfishSqliteDriver)` to point directly at `tuskfish.db`
- Methods: `storage.getDriverKind()`, `storage.setDriver(driver)`, `storage.listCollection(name)`, `storage.getCollectionRecord(name, id)`, `storage.putCollectionRecord(name, record)`, `storage.deleteCollectionRecord(name, id)`, `storage.exportArchive()` (`tuskfish-perpetual-archive` v2 + legacy top-level arrays), `storage.importArchive(bundle)` (accepts both TuskFish archives and legacy Squid v1.0.x backups)

### Core Entities, Shopping & UI Sync
- `tasks`: `list`, `get`, `create`, `update`, `delete`, `bulkUpsert`
- `owners`: `list`, `upsert`
- `maintenance`: `list`, `create`
- `shopping`: `list`, `addToTask`, `setCheckedOff`, `toPurchaseOrderDraft` (TuskFish `tpack.ts` `PurchaseOrder` shape)
- `ui`: `refresh()`, `navigate(viewId, { taskId?, sectionId? })`, `getContext()`, `setContext(ctx)`

---

## 3. Outbound Hook Events (`tuskfish:*` & `bigfin-squid:*`)

Register callbacks on `window.__TUSKFISH_HOOKS__` or listen for `CustomEvent`s:
- `squid-ready` (`onSquidReady`)
- `project-updated` (`onProjectUpdated`)
- `task-created` / `task-updated` / `task-deleted` (`onTaskCreated`, `onTaskUpdated`, `onTaskDeleted`)
- `vendor-created` / `vendor-updated` / `vendor-deleted` / `vendor-synced` / `vendor-interaction` (`onVendorCreated`, `onVendorUpdated`, `onVendorDeleted`, `onVendorSynced`, `onVendorInteraction`)
- `maintenance-created` (`onMaintenanceCreated`)
- `scallop-takeoff-imported` (`onTakeoffImported`)
- `dispatch-planned` (`onDispatchPlanned`)
- `schedule-changed` (`onScheduleChanged`)
- `contractor-scope-requested` (`onContractorScope`)
