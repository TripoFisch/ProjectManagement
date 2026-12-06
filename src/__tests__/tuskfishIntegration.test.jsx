import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { dbImportAllData, dbDeleteMeta, createMemoryRecordStore, resetStorageDriver } from '../storage/db.js';
import { META_KEYS, BRIDGE_CHANNEL, SCHEMAS, isTrustedOrigin } from '../integrations/tuskfishContract.js';
import { createBigfinSquidApi } from '../integrations/tuskfishApi.js';
import { mountBigfinSquidBridge } from '../integrations/bridgeTransport.js';
import { sequenceStopsForTruck } from '../integrations/dispatchEngine.js';
import App from '../App.jsx';

async function resetLocalStore() {
  resetStorageDriver();
  await dbImportAllData({
    tasks: [],
    vendors: [],
    maintenance: [],
    owners: [],
    dispatch_trucks: [],
    recurring_schedules: [],
    service_visits: [],
  });
  for (const key of Object.values(META_KEYS)) {
    await dbDeleteMeta(key);
  }
}

function makeSampleScallopTakeoff() {
  return {
    schema: 'tuskfish-takeoff-v1',
    projectName: 'Kona House Renovation',
    units: 'imperial',
    floorCount: 1,
    roomCount: 2,
    completeness: { hasClosedRooms: true, isIncompletePlan: false, wallSegmentCount: 10, totalWallLengthM: 42 },
    detectedTrades: ['painting', 'drywall', 'trim-carpentry', 'flooring', 'electrical', 'plumbing', 'hvac'],
    totals: {
      floorAreaM2: 65,
      perimeterM: 36,
      totalWallLengthM: 42,
      grossWallAreaM2: 100,
      openingDeductionM2: 12,
      netWallAreaM2: 88,
      openings: { doors: 3, windows: 4, archways: 1, stairs: 0 },
      utilities: {
        outlets: 10, switches: 5, panels: 1, panelPhotos: 1,
        sinks: 2, disposals: 1, showers: 1, toilets: 1, shutoffs: 1,
        miniSplits: 2, wallAcs: 0, windowAcs: 0, heatPumps: 1,
      },
    },
    trades: {
      painting: { grossWallAreaM2: 100, openingDeductionM2: 12, netWallAreaM2: 88, ceilingAreaM2: 65, basedOnOpenWalls: false },
      trimCarpentry: { baseboardLinearM: 32, crownLinearM: 36, doorCasingCount: 3, windowCasingCount: 4, archwayCasingCount: 1, estimatedCasingLinearM: 48, stairsCount: 0 },
      flooring: { floorAreaM2: 65, perimeterM: 36, roomCount: 2 },
      electrical: {
        outletCount: 10,
        switchCount: 5,
        panelCount: 1,
        panelPhotoCount: 1,
        disposalPowerCount: 1,
        panels: [{ id: 'p1', floorName: 'Floor 1', room: 'Garage', pos: [0, 0], note: '200A Main', hasPhoto: true }],
        fixtures: [
          { id: 'e1', kind: 'outlet', floorName: 'Floor 1', room: 'Kitchen', pos: [5, 2], note: 'GFCI', nearestPanelRun: { manhattanRunM: 7 } },
        ],
      },
      plumbing: {
        sinkCount: 2,
        disposalCount: 1,
        showerCount: 1,
        toiletCount: 1,
        shutoffCount: 1,
        shutoffs: [{ id: 'sh1', floorName: 'Floor 1', room: 'Utility', pos: [1, 1], note: 'Main valve', hasPhoto: false }],
        fixtures: [
          { id: 's1', kind: 'sink', floorName: 'Floor 1', room: 'Kitchen', pos: [5, 3], hasDisposal: true, nearestShutoffRun: { manhattanRunM: 6 } },
        ],
      },
      hvac: {
        miniSplitCount: 2,
        wallAcCount: 0,
        windowAcCount: 0,
        heatPumpCount: 1,
        totalUnitCount: 3,
        placementBreakdown: { ground: 0, wall_bracket: 1, crawlspace: 0 },
        outdoorUnits: [
          { id: 'hp1', kind: 'heat_pump', floorName: 'Floor 1', room: 'Exterior', pos: [0, 6], placement: 'wall_bracket', note: '24k BTU', hasPhoto: false, nearestPanelRun: { manhattanRunM: 6 } },
        ],
        indoorUnits: [
          { id: 'ms1', kind: 'mini_split', floorName: 'Floor 1', room: 'Living Room', pos: [4, 6], note: '12k head', autoDetected: true, hasPhoto: false, nearestOutdoorUnitRun: { manhattanRunM: 4 } },
        ],
      },
    },
    annotations: {
      measurements: [{ floorName: 'Floor 1', lengthM: 4.5, label: 'Island span' }],
      textNotes: [{ floorName: 'Floor 1', room: 'Kitchen', text: 'Semi-gloss trim' }],
      symbolNotes: [{ floorName: 'Floor 1', room: 'Garage', kind: 'panel', note: '200A Main' }],
    },
    rooms: [
      { floorName: 'Floor 1', name: 'Living Room', type: 'room', floorAreaM2: 40, perimeterM: 26, ceilingHeightM: 2.74, grossWallAreaM2: 71.24 },
      { floorName: 'Floor 1', name: 'Kitchen', type: 'room', floorAreaM2: 25, perimeterM: 20, ceilingHeightM: 2.74, grossWallAreaM2: 54.8 },
    ],
    metadata: { client: 'Gavin', address: '11 Mosswood', author: 'Bay Scallop' },
    generatedAt: '2026-12-05T12:00:00.000Z',
  };
}

describe('TuskFish & Bay Scallop Programmatic Integration API', () => {
  beforeEach(async () => {
    await resetLocalStore();
    delete window.__TUSKFISH_HOOKS__;
    delete window.__TUSKFISH_CONFIG__;
  });

  afterEach(() => {
    delete window.__TUSKFISH_HOOKS__;
    delete window.__TUSKFISH_CONFIG__;
  });

  it('imports Bay Scallop tuskfish-takeoff-v1 into sequenced trade sections, dependencies, and supplies idempotently', async () => {
    const api = createBigfinSquidApi();
    const takeoff = makeSampleScallopTakeoff();

    const imported = await api.scallop.importTakeoff(takeoff, { startDate: '2026-12-10' });
    expect(imported.detectedTrades).toEqual(
      expect.arrayContaining(['electrical', 'plumbing', 'hvac', 'drywall', 'trim-carpentry', 'painting', 'flooring'])
    );
    expect(imported.sections.length).toBe(7);
    expect(imported.tasks.length).toBeGreaterThanOrEqual(8);

    // Verify supplies generated from Scallop quantities (disposals, wall bracket, paint gallons)
    const shopping = await api.shopping.list();
    expect(shopping.items.some((i) => /disposal/i.test(i.name))).toBe(true);
    expect(shopping.items.some((i) => /wall-mount bracket/i.test(i.name))).toBe(true);
    expect(shopping.items.some((i) => /wall paint/i.test(i.name))).toBe(true);

    // Verify sequencing dependency (painting depends on trim-carpentry)
    const paintTask = (await api.tasks.list({ trade: 'painting' })).find((t) => t.taskType === 'task');
    expect(paintTask.dependsOnTaskId).toBeTruthy();

    // Update user progress on a task, then re-import updated takeoff in merge mode -> preserves progress & no duplicates!
    await api.tasks.update(paintTask.id, { percentComplete: 60, status: 'In Progress' });
    const countBefore = (await api.tasks.list()).length;
    await api.scallop.importTakeoff(takeoff, { startDate: '2026-12-10', mode: 'merge' });
    const countAfter = (await api.tasks.list()).length;
    expect(countAfter).toBe(countBefore);
    const paintAfter = await api.tasks.get(paintTask.id);
    expect(paintAfter.percentComplete).toBe(60);
    expect(paintAfter.status).toBe('In Progress');

    const linked = await api.scallop.getLinkedTakeoff();
    expect(linked.projectName).toBe('Kona House Renovation');
  });

  it('ingests raw Bay Scallop glb-floorplan JSON directly', async () => {
    const api = createBigfinSquidApi();
    const rawPlan = {
      format: 'glb-floorplan',
      version: 1,
      units: 'm',
      projectName: 'Studio ADU',
      metadata: { client: 'Homeowner', address: '42 Reef Ln' },
      floors: [
        {
          name: 'Main Floor',
          floorHeight: 0,
          ceilingHeight: 2.74,
          walls: [[[0, 0], [5, 0]], [[5, 0], [5, 4]], [[5, 4], [0, 4]], [[0, 4], [0, 0]]],
          rooms: [{ id: 'room-1', name: 'Studio', polygon: [[0, 0], [5, 0], [5, 4], [0, 4]], area: 20, perimeter: 18 }],
          symbols: [
            { id: 'sym-1', kind: 'panel', pos: [0.5, 0.5], note: '100A subpanel', photoDataUrl: 'data:image/jpeg;base64,AAA' },
            { id: 'sym-2', kind: 'sink', pos: [4.5, 1.0], hasDisposal: true },
            { id: 'sym-3', kind: 'heat_pump', pos: [0, 3.5], placement: 'crawlspace' },
            { id: 'sym-4', kind: 'mini_split', pos: [2.5, 3.8], autoDetected: true },
          ],
          measurements: [],
          textNotes: [{ id: 'n1', pos: [2, 2], text: 'Low-VOC paint' }],
        },
      ],
    };

    const res = await api.scallop.importPlan(rawPlan);
    expect(res.takeoff.schema).toBe(SCHEMAS.SCALLOP_TAKEOFF);
    expect(res.takeoff.trades.plumbing.disposalCount).toBe(1);
    expect(res.takeoff.trades.hvac.placementBreakdown.crawlspace).toBe(1);
    expect(res.takeoff.trades.electrical.panelPhotoCount).toBe(1);
  });

  it('syncs TuskFish registered vendors while preserving homeowner CRM notes & builds contractor RFP + PO drafts', async () => {
    const api = createBigfinSquidApi();
    await api.scallop.importTakeoff(makeSampleScallopTakeoff(), { startDate: '2026-12-10' });

    const firstSync = await api.vendors.syncFromTuskFish([
      {
        tuskfishVendorId: 'tf-ven-elec-1',
        company: 'Aloha Electric LLC',
        name: 'Kai',
        phone: '808-555-0111',
        email: 'kai@alohaelectric.example',
        trades: ['electrical'],
        licenseNumber: 'C-12345',
        verified: true,
      },
    ]);
    expect(firstSync.created).toHaveLength(1);
    const vendorId = firstSync.created[0].id;

    // Homeowner logs a local CRM call & personal note
    await api.vendors.upsert({ id: vendorId, notes: 'Preferred crew, ask for morning slot' });
    await api.vendors.logInteraction(vendorId, { type: 'phone', notes: 'Confirmed 200A panel availability' });

    // Re-sync updated phone from TuskFish -> local notes & interaction history must survive!
    const secondSync = await api.vendors.syncFromTuskFish([
      {
        tuskfishVendorId: 'tf-ven-elec-1',
        company: 'Aloha Electric LLC',
        name: 'Kai',
        phone: '808-555-9999',
        trades: ['electrical', 'hvac'],
      },
    ]);
    expect(secondSync.updated).toHaveLength(1);
    expect(secondSync.updated[0].phone).toBe('808-555-9999');
    expect(secondSync.updated[0].notes).toBe('Preferred crew, ask for morning slot');
    expect(secondSync.updated[0].interactions).toHaveLength(1);

    // Match & assign vendor to electrical tasks
    const matched = await api.vendors.matchByTrade('electrical');
    expect(matched.map((v) => v.id)).toContain(vendorId);
    const assigned = await api.vendors.assignToTradeTasks(vendorId, 'electrical');
    expect(assigned.assignedCount).toBeGreaterThanOrEqual(2);

    // Build contractor RFP scope bundle combining Squid tasks + Scallop electrical takeoff
    const rfp = await api.buildContractorScope({ trade: 'electrical' });
    expect(rfp.schema).toBe(SCHEMAS.RFP);
    expect(rfp.trade).toBe('electrical');
    expect(rfp.tasks.length).toBeGreaterThanOrEqual(2);
    expect(rfp.scallopTakeoff.tradeData.panelCount).toBe(1);
    expect(rfp.existingVendors[0].tuskfishVendorId).toBe('tf-ven-elec-1');

    // Export Shopping List as TuskFish Purchase Order draft
    const po = await api.shopping.toPurchaseOrderDraft({ trade: 'electrical', supplierName: 'Island Electric Supply' });
    expect(po.supplierName).toBe('Island Electric Supply');
    expect(po.lines.length).toBeGreaterThan(0);
  });

  it('plans multi-truck dispatch respecting skills, day zones, capacity, 2-Opt routing, and materializes Squid tasks', async () => {
    const api = createBigfinSquidApi();
    await api.dispatch.saveTrucks([
      {
        id: 'truck-north',
        name: 'Truck 1 (North Paint)',
        crewMemberIds: ['crew-a', 'crew-b'],
        crewNames: ['Alex', 'Ben'],
        skills: ['painting', 'drywall'],
        dayZoneIds: ['zone-north'],
        maxHoursPerDay: 8,
        maxStopsPerDay: 4,
        depot: { lat: 47.65, lon: -122.33 },
      },
      {
        id: 'truck-south',
        name: 'Truck 2 (South Paint & Electrical)',
        crewMemberIds: ['crew-c'],
        crewNames: ['Carlos'],
        skills: ['painting', 'electrical'],
        dayZoneIds: ['zone-south'],
        maxHoursPerDay: 8,
        maxStopsPerDay: 4,
        depot: { lat: 47.52, lon: -122.33 },
      },
    ]);

    const plan = await api.dispatch.planMultiTruck({
      date: '2026-12-14',
      materializeAsTasks: true,
      stops: [
        { id: 's-n1', siteId: 'site-1', siteName: 'Ballard House', title: 'Interior Touchup', trade: 'painting', dayZoneId: 'zone-north', lat: 47.67, lon: -122.38, estimatedHours: 3 },
        { id: 's-n2', siteId: 'site-2', siteName: 'Greenlake House', title: 'Trim Coat', trade: 'painting', dayZoneId: 'zone-north', lat: 47.68, lon: -122.32, estimatedHours: 3 },
        { id: 's-s1', siteId: 'site-3', siteName: 'West Seattle Panel', title: '200A Subpanel', trade: 'electrical', dayZoneId: 'zone-south', lat: 47.56, lon: -122.38, estimatedHours: 4 },
        { id: 's-hvac', siteId: 'site-4', siteName: 'Downtown Condenser', title: 'Heat Pump Swap', trade: 'hvac', lat: 47.61, lon: -122.33, estimatedHours: 3 },
      ],
    });

    expect(plan.schema).toBe(SCHEMAS.DISPATCH_PLAN);
    expect(plan.summary.assignedStopCount).toBe(3);
    expect(plan.summary.unassignedStopCount).toBe(1);
    expect(plan.unassignedStops[0].stop.id).toBe('s-hvac');
    expect(plan.unassignedStops[0].reason).toBe('no-matching-skill');

    const northRoute = plan.routes.find((r) => r.truckId === 'truck-north');
    const southRoute = plan.routes.find((r) => r.truckId === 'truck-south');
    expect(northRoute.stopCount).toBe(2);
    expect(southRoute.stopCount).toBe(1);
    expect(southRoute.stops[0].id).toBe('s-s1');

    // Materialized tasks exist in Bigfin Squid with sequential dependencies
    const dispTasks = await api.tasks.list({ truckId: 'truck-north' });
    expect(dispTasks.length).toBe(3); // 1 section + 2 stops
    const stop2 = dispTasks.find((t) => t.tuskfish?.stopOrder === 2);
    expect(stop2.dependsOnTaskId).toBeTruthy();

    // Verify 2-Opt improves/maintains shortest open path
    const seq = sequenceStopsForTruck(
      { lat: 47.60, lon: -122.33 },
      [
        { id: 'far', lat: 47.80, lon: -122.33, estimatedHours: 1 },
        { id: 'near', lat: 47.62, lon: -122.33, estimatedHours: 1 },
        { id: 'mid', lat: 47.70, lon: -122.33, estimatedHours: 1 },
      ]
    );
    expect(seq.stops.map((s) => s.id)).toEqual(['near', 'mid', 'far']);
  });

  it('supports full TuskFish scheduling: Project sync, ChangeOrder cascade, Rain Shift/Swap, RRULE/Events, Conflicts & Slots', async () => {
    const api = createBigfinSquidApi();

    // 1. Import TuskFish Projects -> Bigfin Squid tasks
    const synced = await api.schedule.importTuskFishProjects([
      {
        id: 'p-ext-1',
        customerId: 'c-1',
        name: 'Smith Exterior Paint',
        status: 'booked',
        clientKind: 'Residential',
        projectedStart: '2026-12-14', // Mon
        projectedEnd: '2026-12-16',   // Wed
        siteAddress: '100 Rainy Ave',
        assignedCrewIds: ['crew-1'],
        assignedTruckId: 'truck-1',
        weatherExposure: 'exterior',
        isWeatherSensitive: true,
        tasks: [{ id: 't1', title: 'Wash', done: true, dueDate: '' }, { id: 't2', title: 'Paint', done: false, dueDate: '' }],
      },
      {
        id: 'p-int-1',
        customerId: 'c-2',
        name: 'Jones Interior Living Room',
        status: 'booked',
        clientKind: 'Residential',
        projectedStart: '2026-12-15', // Tue (overlaps crew-1 & truck-1!)
        projectedEnd: '2026-12-17',
        siteAddress: '200 Dry St',
        assignedCrewIds: ['crew-1'],
        assignedTruckId: 'truck-1',
        weatherExposure: 'interior',
        interiorReadyShortNotice: true,
        tasks: [],
      },
    ]);
    expect(synced).toHaveLength(2);

    // 2. Crew & Truck double-booking conflict detection
    const conflicts = await api.dispatch.detectConflicts({
      crew: [{ id: 'crew-1', name: 'Alex Brown' }],
      trucks: [{ id: 'truck-1', name: 'Truck 1' }],
    });
    expect(conflicts.some((c) => c.resourceType === 'crew' && c.crewMemberId === 'crew-1' && c.firstDay === '2026-12-15')).toBe(true);
    expect(conflicts.some((c) => c.resourceType === 'truck' && c.resourceId === 'truck-1')).toBe(true);

    // 3. ChangeOrder schedule delta (+2 workdays) cascades to dependent task
    const extTask = synced.find((t) => t.tuskfish?.projectId === 'p-ext-1');
    const followUp = await api.tasks.create({
      name: 'Final Exterior Walkthrough',
      targetDateStart: '2026-12-17',
      targetDateFinish: '2026-12-17',
      dependsOnTaskId: extTask.id,
      trade: 'painting',
    });
    const deltaRes = await api.schedule.applyScheduleDelta('p-ext-1', 2, { useWorkdays: true, skipWeekends: true });
    expect(deltaRes.modifiedIds).toContain(extTask.id);
    expect(deltaRes.modifiedIds).toContain(followUp.id);
    const updatedFollowUp = await api.tasks.get(followUp.id);
    expect(updatedFollowUp.targetDateStart).toBe('2026-12-19');

    // 4. Rain Shift moves exterior work but leaves booked interior untouched
    const rainRes = await api.schedule.rainShift({ fromDate: '2026-12-15', cascadeEndDate: '2026-12-18', daysToPush: 1 });
    expect(rainRes.shiftedTaskIds).toContain(extTask.id);
    const intTask = synced.find((t) => t.tuskfish?.projectId === 'p-int-1');
    expect(rainRes.untouchedFixedTaskIds).toContain(intTask.id);

    // 5. Polygon Rain Swap surfaces indoor backlog candidate
    const swaps = await api.schedule.findRainSwaps({
      polygon: [
        { lat: 47.5, lon: -122.4 },
        { lat: 47.7, lon: -122.4 },
        { lat: 47.7, lon: -122.2 },
        { lat: 47.5, lon: -122.2 },
      ],
      sites: [
        { id: 'site-dry', name: 'Jones Interior', address: '200 Dry St', lat: 47.61, lon: -122.33 },
      ],
    });
    expect(swaps.indoorSwapCandidates.some((c) => c.projectId === 'p-int-1')).toBe(true);

    // 6. RRULE recurring schedule & Weather/Snow Event trigger -> Fleet dispatch
    await api.dispatch.saveTrucks([
      { id: 'plow-1', name: 'Plow Truck 1', skills: ['landscaping'], maxHoursPerDay: 8, maxStopsPerDay: 10 },
    ]);
    await api.schedule.upsertRecurringSchedule({
      id: 'rec-lawn',
      siteId: 'site-1',
      customerId: 'c-1',
      title: 'Weekly Lawn Care',
      trade: 'landscaping',
      rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TH',
      active: true,
      nextDueDate: '2026-12-14',
      billingMode: 'per_visit',
      perVisitRate: 95,
    });
    await api.schedule.upsertRecurringSchedule({
      id: 'rec-snow',
      siteId: 'site-2',
      customerId: 'c-2',
      title: 'Snow Plow Trigger',
      trade: 'landscaping',
      rrule: 'EVENT:SNOW_2IN',
      triggerEvent: 'SNOW_2IN',
      active: true,
      nextDueDate: '2026-12-14',
      billingMode: 'per_visit',
      perVisitRate: 175,
    });

    const visits = await api.schedule.generateRecurringVisits({ rangeStartIso: '2026-12-14', rangeEndIso: '2026-12-20' });
    expect(visits.map((v) => v.visitDate)).toEqual(['2026-12-14', '2026-12-17']);

    const snowEvent = await api.schedule.triggerEventDispatch({
      eventCode: 'SNOW_2IN',
      visitDate: '2026-12-18',
      dispatchAcrossFleet: true,
      materializeAsTasks: false,
    });
    expect(snowEvent.visits).toHaveLength(1);
    expect(snowEvent.dispatchPlan.summary.assignedStopCount).toBe(1);

    // 7. Export back to TuskFish Project patches + Calendar & Slot finder
    const exported = await api.schedule.exportTuskFishProjects({ onlyTuskFishLinked: true });
    expect(exported.length).toBe(2);

    const cal = await api.schedule.getCalendarRange({ startDate: '2026-12-14', endDate: '2026-12-20' });
    expect(cal.schema).toBe(SCHEMAS.SCHEDULE_CALENDAR);

    const slots = await api.schedule.findAvailableSlots({
      durationDays: 2,
      crewMemberIds: ['crew-1'],
      startAfter: '2026-12-15',
      maxSlots: 1,
    });
    expect(slots).toHaveLength(1);
    expect(slots[0].startDate > '2026-12-17').toBe(true);
  });

  it('exposes co-installed postMessage JSON-RPC with strict origin allowlist and fires silent hooks', async () => {
    const hookEvents = [];
    window.__TUSKFISH_HOOKS__ = {
      onSquidReady: (d) => hookEvents.push(d.action),
      onTaskCreated: (d) => hookEvents.push(d.action),
    };

    const bridge = mountBigfinSquidBridge();
    try {
      expect(window.__BIGFIN_SQUID_API__).toBeDefined();
      expect(hookEvents).toContain('squid-ready');

      // 1. Trusted origin (https://tuskfish.us) receives RPC response
      const trustedReplies = [];
      const trustedSource = { postMessage: (data, origin) => trustedReplies.push({ data, origin }) };
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'https://tuskfish.us',
          source: trustedSource,
          data: { channel: BRIDGE_CHANNEL, target: 'bigfin-squid', id: 'req-1', method: 'ping' },
        })
      );
      await waitFor(() => expect(trustedReplies).toHaveLength(1));
      expect(trustedReplies[0].origin).toBe('https://tuskfish.us');
      expect(trustedReplies[0].data.ok).toBe(true);
      expect(trustedReplies[0].data.result.app).toBe('bigfin-squid');

      // 2. Untrusted origin is silently ignored
      const evilReplies = [];
      const evilSource = { postMessage: (data, origin) => evilReplies.push({ data, origin }) };
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'https://malicious.example.com',
          source: evilSource,
          data: { channel: BRIDGE_CHANNEL, target: 'bigfin-squid', id: 'req-2', method: 'getProjectSnapshot' },
        })
      );
      await new Promise((r) => setTimeout(r, 20));
      expect(evilReplies).toHaveLength(0);

      // 3. Unknown / unsafe method name returns clean error
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'http://localhost:5173',
          source: trustedSource,
          data: { channel: BRIDGE_CHANNEL, target: 'bigfin-squid', id: 'req-3', method: 'constructor.toString' },
        })
      );
      await waitFor(() => expect(trustedReplies).toHaveLength(2));
      expect(trustedReplies[1].data.ok).toBe(false);
      expect(trustedReplies[1].data.error).toMatch(/Unknown Bigfin Squid API method/i);
    } finally {
      bridge.unmount();
    }
  });

  it('keeps the standalone Bigfin Squid UI completely free of visible TuskFish branding while mounting the silent API', async () => {
    const { container, unmount } = render(<App />);
    await waitFor(() => expect(window.__BIGFIN_SQUID_API__).toBeDefined());
    expect(window.__BIGFIN_SQUID_API__.ping().ok).toBe(true);
    expect(container.textContent).not.toMatch(/tuskfish/i);
    unmount();
  });

  it('traps storage-driver swap, canonical TuskFish version:1 records, perpetual-archive + legacy backup compat, and *.tripofisch.com origins', async () => {
    // 1. Origin readiness for tripofisch.com domain move
    expect(isTrustedOrigin('https://projectmanager.tripofisch.com')).toBe(true);
    expect(isTrustedOrigin('https://floorplan.tripofisch.com')).toBe(true);
    expect(isTrustedOrigin('https://tuskfish.tripofisch.com')).toBe(true);
    expect(isTrustedOrigin('https://untrusted.example.com')).toBe(false);

    // 2. Swappable dumb RecordStore driver (simulates Electron tuskfish.db with zero format translation)
    const api = createBigfinSquidApi();
    const memDriver = createMemoryRecordStore();
    try {
      expect(api.storage.setDriver(memDriver).kind).toBe('memory');
      expect(api.storage.getDriverKind()).toBe('memory');

      const task = await api.tasks.create({ name: 'Kitchen Trim', trade: 'trim-carpentry' });
      const vendor = await api.vendors.upsert({ company: 'Kona Trim Co', name: 'Sam' });
      const truck = await api.dispatch.upsertTruck({ id: 'tr-1', name: 'Truck 1', skills: ['painting'] });
      const sched = await api.schedule.upsertRecurringSchedule({
        id: 'rs-1',
        siteId: 'site-1',
        customerId: 'c-1',
        title: 'Monthly Inspection',
        trade: 'handyman',
        rrule: 'FREQ=MONTHLY;INTERVAL=1',
        active: true,
        nextDueDate: '2026-12-15',
      });

      // Every record carries TuskFish's universal envelope (version: 1, id, createdAt, updatedAt)
      for (const rec of [task, vendor, truck, sched]) {
        expect(rec.version).toBe(1);
        expect(typeof rec.id).toBe('string');
        expect(typeof rec.createdAt).toBe('string');
        expect(typeof rec.updatedAt).toBe('string');
      }

      // Direct canonical collection reads (no translation layer!)
      expect((await memDriver.list('tasks')).map((r) => r.id)).toContain(task.id);
      expect((await memDriver.list('vendors')).map((r) => r.id)).toContain(vendor.id);
      expect((await memDriver.list('dispatch_trucks')).map((r) => r.id)).toContain('tr-1');
      expect((await memDriver.list('recurring_schedules')).map((r) => r.id)).toContain('rs-1');

      // 3. Export produces TuskFish perpetual-archive v2 AND keeps top-level legacy keys
      const exported = await api.storage.exportArchive();
      expect(exported.format).toBe('tuskfish-perpetual-archive');
      expect(exported.schemaVersion).toBe(2);
      expect(exported.tables.dispatch_trucks).toHaveLength(1);
      expect(exported.tables.recurring_schedules).toHaveLength(1);
      expect(exported.tasks).toHaveLength(1);

      // 4. Import a pure TuskFish archive (tables-only, no top-level task arrays)
      const freshMem = createMemoryRecordStore();
      api.storage.setDriver(freshMem);
      await api.storage.importArchive({
        format: 'tuskfish-perpetual-archive',
        schemaVersion: 2,
        tables: {
          tasks: [{ version: 1, id: 'tf-t1', name: 'From TuskFish Archive' }],
          vendors: [{ version: 1, id: 'tf-v1', company: 'Archive Vendor' }],
          dispatch_trucks: [{ version: 1, id: 'tr-arch', name: 'Archive Truck' }],
        },
      });
      expect((await api.tasks.list()).map((t) => t.id)).toEqual(['tf-t1']);
      expect((await api.dispatch.listTrucks()).map((t) => t.id)).toEqual(['tr-arch']);

      // 5. Legacy Bigfin Squid v1.0.1 backup (no format, no tables, no version field) still imports cleanly
      await api.storage.importArchive({
        version: '1.0.1',
        tasks: [{ id: 'leg-1', name: 'Legacy Task' }],
        vendors: [{ id: 'leg-v1', company: 'Legacy Co' }],
      });
      expect((await api.tasks.list()).map((t) => t.id)).toEqual(['leg-1']);
      expect((await api.vendors.list()).map((v) => v.id)).toEqual(['leg-v1']);
    } finally {
      resetStorageDriver();
    }
  });
});
