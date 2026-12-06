/**
 * Bay Scallop (GLB_PDF_floorplan) -> Bigfin Squid Adapter.
 *
 * Natively consumes BOTH:
 *   1) `tuskfish-takeoff-v1` (emitted by Bay Scallop's `buildTuskFishTakeoff`)
 *   2) `glb-floorplan` v1 JSON (exported by Bay Scallop's `buildPlanData`)
 *
 * Converts rooms, walls, openings, electrical/plumbing/HVAC markers, run distances,
 * placement metadata, and homeowner annotations into sequenced Bigfin Squid sections,
 * tasks with trade dependencies, and calculated Shopping List supplies.
 */

import { addDaysToISO, today } from '../utils/dateUtils.js';
import { SCHEMAS, TRADE_METADATA, extractVendorTrades, normalizeTrade } from './tuskfishContract.js';

const M_TO_FT = 3.280839895;
const M2_TO_SQFT = 10.763910417;
const DEFAULT_DOOR_H_M = 2.1;
const DEFAULT_WINDOW_H_M = 1.2;
const DEFAULT_ARCHWAY_H_M = 2.1;
const PAINT_COVERAGE_M2_PER_GAL = 32.516; // ~350 sq ft / gallon (matches TuskFish tpack.ts)

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

function formatArea(m2, units = 'imperial') {
  const val = Number(m2) || 0;
  if (units === 'metric') return `${r2(val)} m²`;
  return `${Math.round(val * M2_TO_SQFT)} sq ft (${r2(val)} m²)`;
}

function formatLength(m, units = 'imperial') {
  const val = Number(m) || 0;
  if (units === 'metric') return `${r2(val)} m`;
  return `${Math.round(val * M_TO_FT)} ft (${r2(val)} m)`;
}

function pointDist(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return 0;
  return Math.hypot((Number(b[0]) || 0) - (Number(a[0]) || 0), (Number(b[1]) || 0) - (Number(a[1]) || 0));
}

function pointInPoly(pt, poly) {
  if (!Array.isArray(pt) || !Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  const x = Number(pt[0]) || 0;
  const y = Number(pt[1]) || 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = Number(poly[i][0]) || 0;
    const yi = Number(poly[i][1]) || 0;
    const xj = Number(poly[j][0]) || 0;
    const yj = Number(poly[j][1]) || 0;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function nearestSourceRun(pos, sources) {
  if (!Array.isArray(pos) || !Array.isArray(sources) || sources.length === 0) return null;
  let best = null;
  for (const src of sources) {
    const dx = Math.abs((Number(pos[0]) || 0) - (Number(src.pos[0]) || 0));
    const dy = Math.abs((Number(pos[1]) || 0) - (Number(src.pos[1]) || 0));
    const straight = Math.hypot(dx, dy);
    const manhattan = dx + dy;
    if (!best || manhattan < best.manhattanRunM) {
      best = {
        sourceId: src.id || null,
        sourceLabel: src.note || src.defaultLabel,
        sourceRoom: src.room,
        straightLineM: r2(straight),
        manhattanRunM: r2(manhattan),
      };
    }
  }
  return best;
}

/**
 * Convert a raw Bay Scallop `glb-floorplan` v1 JSON export into a compatible
 * `tuskfish-takeoff-v1` structure so Bigfin Squid can ingest saved plan files directly.
 */
export function deriveTakeoffFromScallopPlan(plan, { units = 'imperial' } = {}) {
  if (!plan || typeof plan !== 'object' || plan.format !== SCHEMAS.SCALLOP_PLAN || !Array.isArray(plan.floors)) {
    throw new Error('Invalid Bay Scallop plan: expected format "glb-floorplan" with a floors array.');
  }

  let totalFloorAreaM2 = 0;
  let totalPerimeterM = 0;
  let totalGrossWallAreaM2 = 0;
  let totalOpeningDeductionM2 = 0;
  let totalWallLengthM = 0;
  let totalOpenWallAreaEstimateM2 = 0;
  let totalWallSegments = 0;

  let doorCount = 0;
  let windowCount = 0;
  let archwayCount = 0;
  let stairsCount = 0;
  let totalDoorArchWidthM = 0;
  let totalCasingLinearM = 0;

  let outletCount = 0;
  let switchCount = 0;
  let panelCount = 0;
  let panelPhotoCount = 0;
  let sinkCount = 0;
  let disposalCount = 0;
  let showerCount = 0;
  let toiletCount = 0;
  let shutoffCount = 0;
  let miniSplitCount = 0;
  let wallAcCount = 0;
  let windowAcCount = 0;
  let heatPumpCount = 0;
  const hvacPlacementCounts = { ground: 0, wall_bracket: 0, crawlspace: 0 };

  const roomTakeoffs = [];
  const electricalPanels = [];
  const electricalFixtures = [];
  const plumbingShutoffs = [];
  const plumbingFixtures = [];
  const hvacOutdoorUnits = [];
  const hvacIndoorUnits = [];
  const manualMeasurements = [];
  const allTextNotes = [];
  const allSymbolNotes = [];

  for (let fi = 0; fi < plan.floors.length; fi++) {
    const floor = plan.floors[fi] || {};
    const floorName = floor.name || `Floor ${fi + 1}`;
    const ceilingSpan = Math.max(
      2.0,
      Math.abs((floor.ceilingHeight ?? (floor.floorHeight ?? 0) + 2.74) - (floor.floorHeight ?? 0)) || 2.74
    );
    const walls = Array.isArray(floor.walls) ? floor.walls : [];
    const rooms = Array.isArray(floor.rooms) ? floor.rooms : [];
    const symbols = Array.isArray(floor.symbols) ? floor.symbols : [];

    const roomLookup = (pos) => {
      for (let ri = 0; ri < rooms.length; ri++) {
        if (pointInPoly(pos, rooms[ri]?.polygon)) {
          return rooms[ri].name || `Room ${ri + 1}`;
        }
      }
      return 'Unassigned / Open Plan';
    };

    let floorWallLen = 0;
    for (const seg of walls) {
      if (Array.isArray(seg) && seg.length === 2) {
        floorWallLen += pointDist(seg[0], seg[1]);
      }
    }
    totalWallSegments += walls.length;
    totalWallLengthM += floorWallLen;
    totalOpenWallAreaEstimateM2 += floorWallLen * ceilingSpan;

    for (const room of rooms) {
      const areaM2 = Number(room.area) || 0;
      const perimM = Number(room.perimeter) || 0;
      const grossWallM2 = perimM * ceilingSpan;
      totalFloorAreaM2 += areaM2;
      totalPerimeterM += perimM;
      totalGrossWallAreaM2 += grossWallM2;
      roomTakeoffs.push({
        floorName,
        name: room.name || 'Room',
        type: room.type || 'room',
        floorAreaM2: r2(areaM2),
        perimeterM: r2(perimM),
        ceilingHeightM: r2(ceilingSpan),
        grossWallAreaM2: r2(grossWallM2),
      });
    }

    const floorPanels = [];
    const floorShutoffs = [];
    const floorHeatPumps = [];

    for (const sym of symbols) {
      if (!sym || !Array.isArray(sym.pos)) continue;
      const roomName = roomLookup(sym.pos);
      const hasPhoto = typeof sym.photoDataUrl === 'string' && sym.photoDataUrl.startsWith('data:image/');
      if (sym.note && String(sym.note).trim()) {
        allSymbolNotes.push({ floorName, room: roomName, kind: sym.kind, note: String(sym.note).trim() });
      }
      if (sym.kind === 'panel') {
        panelCount++;
        if (hasPhoto) panelPhotoCount++;
        const entry = {
          id: sym.id || null,
          floorName,
          room: roomName,
          pos: [r2(sym.pos[0]), r2(sym.pos[1])],
          note: sym.note || '',
          hasPhoto,
          defaultLabel: 'Breaker Panel',
        };
        floorPanels.push(entry);
        electricalPanels.push({ id: entry.id, floorName, room: roomName, pos: entry.pos, note: entry.note, hasPhoto });
      } else if (sym.kind === 'shutoff') {
        shutoffCount++;
        const entry = {
          id: sym.id || null,
          floorName,
          room: roomName,
          pos: [r2(sym.pos[0]), r2(sym.pos[1])],
          note: sym.note || '',
          hasPhoto,
          defaultLabel: 'Water Shutoff',
        };
        floorShutoffs.push(entry);
        plumbingShutoffs.push({ id: entry.id, floorName, room: roomName, pos: entry.pos, note: entry.note, hasPhoto });
      } else if (sym.kind === 'heat_pump') {
        heatPumpCount++;
        const placement = sym.placement === 'wall_bracket' || sym.placement === 'crawlspace' ? sym.placement : 'ground';
        hvacPlacementCounts[placement]++;
        floorHeatPumps.push({
          id: sym.id || null,
          floorName,
          room: roomName,
          pos: [r2(sym.pos[0]), r2(sym.pos[1])],
          placement,
          note: sym.note || '',
          hasPhoto,
          defaultLabel: `Heat Pump (${placement})`,
        });
      }
    }

    for (const hp of floorHeatPumps) {
      hvacOutdoorUnits.push({
        id: hp.id,
        kind: 'heat_pump',
        floorName: hp.floorName,
        room: hp.room,
        pos: hp.pos,
        placement: hp.placement,
        note: hp.note,
        hasPhoto: hp.hasPhoto,
        nearestPanelRun: nearestSourceRun(hp.pos, floorPanels),
      });
    }

    for (const sym of symbols) {
      if (!sym || !Array.isArray(sym.pos)) continue;
      const roomName = roomLookup(sym.pos);
      const hasPhoto = typeof sym.photoDataUrl === 'string' && sym.photoDataUrl.startsWith('data:image/');
      if (sym.kind === 'door') {
        const w = Number(sym.width) || 0.9;
        doorCount++;
        totalDoorArchWidthM += w;
        totalOpeningDeductionM2 += w * DEFAULT_DOOR_H_M;
        totalCasingLinearM += (DEFAULT_DOOR_H_M * 2 + w) * 2;
      } else if (sym.kind === 'window') {
        const w = Number(sym.width) || 1.2;
        windowCount++;
        totalOpeningDeductionM2 += w * DEFAULT_WINDOW_H_M;
        totalCasingLinearM += (w + DEFAULT_WINDOW_H_M) * 2;
      } else if (sym.kind === 'archway') {
        const w = Number(sym.width) || 1.2;
        archwayCount++;
        totalDoorArchWidthM += w;
        totalOpeningDeductionM2 += w * DEFAULT_ARCHWAY_H_M;
        totalCasingLinearM += (DEFAULT_ARCHWAY_H_M * 2 + w) * 2;
      } else if (sym.kind === 'stairs') {
        stairsCount++;
      } else if (sym.kind === 'outlet' || sym.kind === 'switch') {
        if (sym.kind === 'outlet') outletCount++;
        else switchCount++;
        electricalFixtures.push({
          id: sym.id || null,
          kind: sym.kind,
          floorName,
          room: roomName,
          pos: [r2(sym.pos[0]), r2(sym.pos[1])],
          note: sym.note || '',
          nearestPanelRun: nearestSourceRun(sym.pos, floorPanels),
        });
      } else if (sym.kind === 'sink' || sym.kind === 'shower' || sym.kind === 'toilet') {
        const hasDisposal = sym.kind === 'sink' && Boolean(sym.hasDisposal);
        if (sym.kind === 'sink') {
          sinkCount++;
          if (hasDisposal) disposalCount++;
        } else if (sym.kind === 'shower') {
          showerCount++;
        } else {
          toiletCount++;
        }
        plumbingFixtures.push({
          id: sym.id || null,
          kind: sym.kind,
          floorName,
          room: roomName,
          pos: [r2(sym.pos[0]), r2(sym.pos[1])],
          note: sym.note || '',
          ...(sym.kind === 'sink' ? { hasDisposal } : {}),
          nearestShutoffRun: nearestSourceRun(sym.pos, floorShutoffs),
        });
      } else if (sym.kind === 'mini_split' || sym.kind === 'wall_ac' || sym.kind === 'window_ac') {
        if (sym.kind === 'mini_split') miniSplitCount++;
        else if (sym.kind === 'wall_ac') wallAcCount++;
        else windowAcCount++;
        hvacIndoorUnits.push({
          id: sym.id || null,
          kind: sym.kind,
          floorName,
          room: roomName,
          pos: [r2(sym.pos[0]), r2(sym.pos[1])],
          note: sym.note || '',
          autoDetected: Boolean(sym.autoDetected),
          hasPhoto,
          nearestOutdoorUnitRun: sym.kind === 'mini_split' ? nearestSourceRun(sym.pos, floorHeatPumps) : null,
          nearestPanelRun: nearestSourceRun(sym.pos, floorPanels),
        });
      }
    }

    for (const m of floor.measurements || []) {
      if (m?.p1 && m?.p2) {
        manualMeasurements.push({ floorName, lengthM: r2(pointDist(m.p1, m.p2)), label: m.text || '' });
      }
    }
    for (const n of floor.textNotes || []) {
      if (n?.text && String(n.text).trim()) {
        allTextNotes.push({ floorName, room: roomLookup(n.pos), text: String(n.text).trim() });
      }
    }
  }

  const effectiveGrossWallAreaM2 = totalGrossWallAreaM2 > 0 ? totalGrossWallAreaM2 : totalOpenWallAreaEstimateM2;
  const netWallAreaM2 = Math.max(0, effectiveGrossWallAreaM2 - totalOpeningDeductionM2);
  const effectiveBaseboardSourceM = totalPerimeterM > 0 ? totalPerimeterM : totalWallLengthM;
  const baseboardLinearM = Math.max(0, effectiveBaseboardSourceM - totalDoorArchWidthM);

  const hasClosedRooms = roomTakeoffs.length > 0;
  const totalHvacCount = miniSplitCount + wallAcCount + windowAcCount + heatPumpCount;
  const isIncompletePlan = !hasClosedRooms && (
    totalWallSegments > 0 || electricalFixtures.length > 0 || plumbingFixtures.length > 0 || totalHvacCount > 0 || manualMeasurements.length > 0
  );

  const detectedTrades = [];
  if (effectiveGrossWallAreaM2 > 0) detectedTrades.push('painting', 'drywall');
  if (baseboardLinearM > 0 || doorCount > 0 || windowCount > 0 || archwayCount > 0 || stairsCount > 0) {
    detectedTrades.push('trim-carpentry');
  }
  if (totalFloorAreaM2 > 0) detectedTrades.push('flooring');
  if (outletCount > 0 || switchCount > 0 || panelCount > 0 || disposalCount > 0 || miniSplitCount > 0 || heatPumpCount > 0) {
    detectedTrades.push('electrical');
  }
  if (sinkCount > 0 || showerCount > 0 || toiletCount > 0 || shutoffCount > 0) {
    detectedTrades.push('plumbing');
  }
  if (totalHvacCount > 0) detectedTrades.push('hvac');

  return {
    schema: SCHEMAS.SCALLOP_TAKEOFF,
    projectName: plan.projectName || 'Floor Plan',
    units,
    floorCount: plan.floors.length,
    roomCount: roomTakeoffs.length,
    completeness: {
      hasClosedRooms,
      isIncompletePlan,
      wallSegmentCount: totalWallSegments,
      totalWallLengthM: r2(totalWallLengthM),
    },
    detectedTrades,
    totals: {
      floorAreaM2: r2(totalFloorAreaM2),
      perimeterM: r2(totalPerimeterM),
      totalWallLengthM: r2(totalWallLengthM),
      grossWallAreaM2: r2(effectiveGrossWallAreaM2),
      openingDeductionM2: r2(totalOpeningDeductionM2),
      netWallAreaM2: r2(netWallAreaM2),
      openings: { doors: doorCount, windows: windowCount, archways: archwayCount, stairs: stairsCount },
      utilities: {
        outlets: outletCount,
        switches: switchCount,
        panels: panelCount,
        panelPhotos: panelPhotoCount,
        sinks: sinkCount,
        disposals: disposalCount,
        showers: showerCount,
        toilets: toiletCount,
        shutoffs: shutoffCount,
        miniSplits: miniSplitCount,
        wallAcs: wallAcCount,
        windowAcs: windowAcCount,
        heatPumps: heatPumpCount,
      },
    },
    trades: {
      painting: {
        grossWallAreaM2: r2(effectiveGrossWallAreaM2),
        openingDeductionM2: r2(totalOpeningDeductionM2),
        netWallAreaM2: r2(netWallAreaM2),
        ceilingAreaM2: r2(totalFloorAreaM2),
        basedOnOpenWalls: !hasClosedRooms && totalWallSegments > 0,
      },
      trimCarpentry: {
        baseboardLinearM: r2(baseboardLinearM),
        crownLinearM: r2(effectiveBaseboardSourceM),
        doorCasingCount: doorCount,
        windowCasingCount: windowCount,
        archwayCasingCount: archwayCount,
        estimatedCasingLinearM: r2(totalCasingLinearM),
        stairsCount,
      },
      flooring: {
        floorAreaM2: r2(totalFloorAreaM2),
        perimeterM: r2(totalPerimeterM),
        roomCount: roomTakeoffs.length,
      },
      electrical: {
        outletCount,
        switchCount,
        panelCount,
        panelPhotoCount,
        disposalPowerCount: disposalCount,
        panels: electricalPanels,
        fixtures: electricalFixtures,
      },
      plumbing: {
        sinkCount,
        disposalCount,
        showerCount,
        toiletCount,
        shutoffCount,
        shutoffs: plumbingShutoffs,
        fixtures: plumbingFixtures,
      },
      hvac: {
        miniSplitCount,
        wallAcCount,
        windowAcCount,
        heatPumpCount,
        totalUnitCount: totalHvacCount,
        placementBreakdown: { ...hvacPlacementCounts },
        outdoorUnits: hvacOutdoorUnits,
        indoorUnits: hvacIndoorUnits,
      },
    },
    annotations: {
      measurements: manualMeasurements,
      textNotes: allTextNotes,
      symbolNotes: allSymbolNotes,
    },
    rooms: roomTakeoffs,
    metadata: {
      client: plan.metadata?.client || '',
      address: plan.metadata?.address || '',
      author: plan.metadata?.author || '',
    },
    generatedAt: plan.exportedAt || new Date().toISOString(),
  };
}

/**
 * Normalize either a `tuskfish-takeoff-v1` object or a raw `glb-floorplan` object
 * into a validated `tuskfish-takeoff-v1` payload.
 */
export function normalizeScallopPayload(input, opts = {}) {
  if (!input || typeof input !== 'object') {
    throw new Error('Scallop payload must be a JSON object.');
  }
  if (input.format === SCHEMAS.SCALLOP_PLAN) {
    return deriveTakeoffFromScallopPlan(input, opts);
  }
  if (input.schema === SCHEMAS.SCALLOP_TAKEOFF) {
    return input;
  }
  throw new Error(
    `Unsupported Bay Scallop payload: expected schema "${SCHEMAS.SCALLOP_TAKEOFF}" or format "${SCHEMAS.SCALLOP_PLAN}".`
  );
}

function makePlanKey(takeoff, explicitPlanId) {
  if (explicitPlanId) return String(explicitPlanId).trim();
  const base = `${takeoff.projectName || 'plan'}-${takeoff.metadata?.address || 'site'}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return base || 'scallop-plan';
}

function makeSupply(id, name, qty, cost = '') {
  return { id, name, qty: String(qty), cost: cost === '' ? '' : Number(cost), checkedOff: false };
}

/**
 * Pure planner: transforms a Bay Scallop takeoff (or raw plan) into sequenced
 * Bigfin Squid sections, tasks with realistic trade dependencies, and calculated
 * Shopping List supplies.
 */
export function buildScallopImportPlan(input, options = {}) {
  const takeoff = normalizeScallopPayload(input, { units: options.units });
  const units = options.units || takeoff.units || 'imperial';
  const startDate = options.startDate || today();
  const planId = makePlanKey(takeoff, options.planId);
  const existingTasks = Array.isArray(options.existingTasks) ? options.existingTasks : [];
  const vendors = Array.isArray(options.vendors) ? options.vendors : [];
  const autoAssignVendors = Boolean(options.autoAssignVendors);
  const defaultDuration = Math.max(1, Number(options.defaultDurationDays) || 3);

  const selectedSet = Array.isArray(options.selectedTrades) && options.selectedTrades.length > 0
    ? new Set(options.selectedTrades.map(normalizeTrade))
    : null;

  const detected = new Set((takeoff.detectedTrades || []).map(normalizeTrade));
  const activeTrades = [...detected]
    .filter((t) => !selectedSet || selectedSet.has(t))
    .sort((a, b) => (TRADE_METADATA[a]?.order ?? 50) - (TRADE_METADATA[b]?.order ?? 50));

  const existingByRef = new Map();
  for (const t of existingTasks) {
    if (t?.externalRef) existingByRef.set(t.externalRef, t);
  }

  const vendorForTrade = (trade) => {
    if (!autoAssignVendors) return null;
    const match = vendors.find((v) => extractVendorTrades(v).includes(trade));
    return match ? match.id : null;
  };

  const roomsSummary = (takeoff.rooms || [])
    .map((r) => `${r.floorName ? `${r.floorName} / ` : ''}${r.name} (${formatArea(r.floorAreaM2, units)})`)
    .slice(0, 12)
    .join(', ');

  const symbolNotesForKinds = (kinds) =>
    (takeoff.annotations?.symbolNotes || [])
      .filter((n) => kinds.includes(n.kind))
      .map((n) => `${n.room}: [${n.kind}] ${n.note}`);

  const baseRootOrder = existingTasks.filter((t) => !t.parentId).length;
  const sections = [];
  const tasks = [];
  const tradeLastTaskId = new Map();

  let cursorDay = 0;
  const allocDates = (durDays, afterTaskId = null) => {
    const start = addDaysToISO(startDate, cursorDay);
    const finish = addDaysToISO(start, Math.max(1, durDays));
    cursorDay += Math.max(1, durDays);
    return { targetDateStart: start, targetDateFinish: finish, duration: Math.max(1, durDays), afterTaskId };
  };

  const makeSection = (trade, idx, notes) => {
    const meta = TRADE_METADATA[trade] || { label: trade };
    const externalRef = `scallop:${planId}:section:${trade}`;
    const prev = existingByRef.get(externalRef);
    const section = {
      id: prev?.id || `sc-sec-${planId}-${trade}`,
      parentId: null,
      order: prev?.order ?? baseRootOrder + idx,
      name: `${meta.label} — ${takeoff.projectName}`,
      taskType: 'section',
      status: prev?.status || 'Not Started',
      percentComplete: prev?.percentComplete ?? 0,
      notes,
      trade,
      externalRef,
      scallopRef: {
        planId,
        takeoffSchema: takeoff.schema,
        projectName: takeoff.projectName,
        floorCount: takeoff.floorCount,
        roomCount: takeoff.roomCount,
        address: takeoff.metadata?.address || '',
      },
      supplies: [],
    };
    sections.push(section);
    return section;
  };

  const addTradeTask = ({
    trade,
    sectionId,
    slug,
    order,
    name,
    notes,
    duration = defaultDuration,
    dependsOn = null,
    supplies = [],
    symbolIds = [],
    roomNames = [],
    isHardware = false,
    hardwareText = '',
  }) => {
    const externalRef = `scallop:${planId}:task:${trade}:${slug}`;
    const prev = existingByRef.get(externalRef);
    const dates = allocDates(duration, dependsOn?.id || null);
    const task = {
      id: prev?.id || `sc-task-${planId}-${trade}-${slug}`,
      parentId: sectionId,
      order,
      name,
      taskType: 'task',
      status: prev?.status || 'Not Started',
      percentComplete: prev?.percentComplete ?? 0,
      targetDateStart: prev?.targetDateStart || dates.targetDateStart,
      targetDateFinish: prev?.targetDateFinish || dates.targetDateFinish,
      dateStarted: prev?.dateStarted ?? null,
      dateFinished: prev?.dateFinished ?? null,
      duration: prev?.duration || dates.duration,
      dependsOnTaskId: prev?.dependsOnTaskId ?? (dependsOn?.id || null),
      dependency: prev?.dependency || (dependsOn?.name || ''),
      vendorId: prev?.vendorId ?? vendorForTrade(trade),
      ownerId: prev?.ownerId ?? null,
      isHardware,
      hardwareText,
      notes,
      supplies: prev?.supplies?.length ? prev.supplies : supplies,
      trade,
      externalRef,
      scallopRef: {
        planId,
        takeoffSchema: takeoff.schema,
        projectName: takeoff.projectName,
        symbolIds: symbolIds.filter(Boolean),
        roomNames: [...new Set(roomNames.filter(Boolean))],
      },
    };
    tasks.push(task);
    tradeLastTaskId.set(trade, task);
    return task;
  };

  const tr = takeoff.trades || {};

  activeTrades.forEach((trade, idx) => {
    if (trade === 'electrical' && tr.electrical) {
      const e = tr.electrical;
      const totalRunM = (e.fixtures || []).reduce((acc, f) => acc + (f.nearestPanelRun?.manhattanRunM || 0), 0);
      const secNotes = [
        `Bay Scallop Electrical Takeoff: ${e.panelCount || 0} breaker panel(s) (${e.panelPhotoCount || 0} with photo), ${e.outletCount || 0} outlet(s), ${e.switchCount || 0} switch(es), ${e.disposalPowerCount || 0} disposal circuit(s).`,
        totalRunM > 0 ? `Estimated combined fixture-to-panel wire run: ${formatLength(totalRunM, units)}.` : '',
        ...symbolNotesForKinds(['panel', 'outlet', 'switch']),
      ].filter(Boolean).join('\n');
      const sec = makeSection(trade, idx, secNotes);

      let prevTask = null;
      if ((e.panelCount || 0) > 0) {
        const panelRooms = (e.panels || []).map((p) => p.room);
        prevTask = addTradeTask({
          trade,
          sectionId: sec.id,
          slug: 'panel',
          order: 0,
          name: `Verify breaker panel capacity & circuit map (${e.panelCount})`,
          notes: [
            `Panels: ${(e.panels || []).map((p) => `${p.room}${p.note ? ` (${p.note})` : ''}${p.hasPhoto ? ' [panel photo attached in Scallop]' : ''}`).join('; ')}`,
            e.disposalPowerCount ? `Dedicated garbage disposal circuit(s) needed: ${e.disposalPowerCount}.` : '',
          ].filter(Boolean).join('\n'),
          duration: 2,
          symbolIds: (e.panels || []).map((p) => p.id),
          roomNames: panelRooms,
          isHardware: true,
          hardwareText: `${e.panelCount} breaker panel(s)`,
        });
      }

      const supplies = [];
      if (e.outletCount > 0) supplies.push(makeSupply(`sc-sup-${planId}-outlets`, 'Duplex electrical outlets & boxes', e.outletCount));
      if (e.switchCount > 0) supplies.push(makeSupply(`sc-sup-${planId}-switches`, 'Light switches & plates', e.switchCount));
      if (e.disposalPowerCount > 0) supplies.push(makeSupply(`sc-sup-${planId}-disposal-pwr`, 'Garbage disposal switch/outlet kit', e.disposalPowerCount));
      if (totalRunM > 0) {
        supplies.push(makeSupply(`sc-sup-${planId}-nm-wire`, 'NM-B electrical cable (estimated run + 15%)', formatLength(totalRunM * 1.15, units)));
      }

      addTradeTask({
        trade,
        sectionId: sec.id,
        slug: 'rough-in',
        order: prevTask ? 1 : 0,
        name: `Rough-in & trim electrical (${e.outletCount || 0} outlets, ${e.switchCount || 0} switches)`,
        notes: secNotes,
        duration: Math.max(2, Math.ceil(((e.outletCount || 0) + (e.switchCount || 0)) / 8)),
        dependsOn: prevTask,
        supplies,
        symbolIds: (e.fixtures || []).map((f) => f.id),
        roomNames: (e.fixtures || []).map((f) => f.room),
      });
      return;
    }

    if (trade === 'plumbing' && tr.plumbing) {
      const p = tr.plumbing;
      const totalRunM = (p.fixtures || []).reduce((acc, f) => acc + (f.nearestShutoffRun?.manhattanRunM || 0), 0);
      const secNotes = [
        `Bay Scallop Plumbing Takeoff: ${p.shutoffCount || 0} shutoff(s), ${p.sinkCount || 0} sink(s) (${p.disposalCount || 0} w/ InSinkErator disposal), ${p.showerCount || 0} shower/tub(s), ${p.toiletCount || 0} toilet(s).`,
        totalRunM > 0 ? `Estimated combined fixture-to-shutoff run: ${formatLength(totalRunM, units)}.` : '',
        ...symbolNotesForKinds(['shutoff', 'sink', 'shower', 'toilet']),
      ].filter(Boolean).join('\n');
      const sec = makeSection(trade, idx, secNotes);

      const supplies = [];
      if (p.sinkCount > 0) supplies.push(makeSupply(`sc-sup-${planId}-sinks`, 'Sink & faucet assembly', p.sinkCount));
      if (p.disposalCount > 0) supplies.push(makeSupply(`sc-sup-${planId}-disposals`, 'InSinkErator / garbage disposal unit', p.disposalCount));
      if (p.showerCount > 0) supplies.push(makeSupply(`sc-sup-${planId}-showers`, 'Shower / tub valve & trim kit', p.showerCount));
      if (p.toiletCount > 0) supplies.push(makeSupply(`sc-sup-${planId}-toilets`, 'Toilet & wax ring kit', p.toiletCount));
      if (p.shutoffCount > 0) supplies.push(makeSupply(`sc-sup-${planId}-shutoffs`, 'Main / angle shutoff valves', p.shutoffCount));

      addTradeTask({
        trade,
        sectionId: sec.id,
        slug: 'rough-in-fixtures',
        order: 0,
        name: `Plumbing rough-in & fixtures (${p.sinkCount || 0} sinks, ${p.showerCount || 0} showers, ${p.toiletCount || 0} toilets)`,
        notes: secNotes,
        duration: Math.max(2, (p.sinkCount || 0) + (p.showerCount || 0) + (p.toiletCount || 0)),
        supplies,
        symbolIds: [...(p.shutoffs || []).map((s) => s.id), ...(p.fixtures || []).map((f) => f.id)],
        roomNames: [...(p.shutoffs || []).map((s) => s.room), ...(p.fixtures || []).map((f) => f.room)],
        isHardware: (p.disposalCount || 0) > 0 || (p.sinkCount || 0) > 0,
        hardwareText: p.disposalCount ? `${p.disposalCount} disposal(s)` : '',
      });
      return;
    }

    if (trade === 'hvac' && tr.hvac) {
      const h = tr.hvac;
      const pb = h.placementBreakdown || {};
      const lineSetRunM = (h.indoorUnits || []).reduce((acc, u) => acc + (u.nearestOutdoorUnitRun?.manhattanRunM || 0), 0);
      const secNotes = [
        `Bay Scallop HVAC Takeoff: ${h.miniSplitCount || 0} mini-split head(s), ${h.wallAcCount || 0} in-wall AC, ${h.windowAcCount || 0} window AC, ${h.heatPumpCount || 0} outdoor heat pump(s).`,
        h.heatPumpCount ? `Outdoor placement: ground=${pb.ground || 0}, wall_bracket=${pb.wall_bracket || 0}, crawlspace=${pb.crawlspace || 0}.` : '',
        lineSetRunM > 0 ? `Estimated mini-split line-set run: ${formatLength(lineSetRunM, units)}.` : '',
        ...symbolNotesForKinds(['mini_split', 'wall_ac', 'window_ac', 'heat_pump']),
      ].filter(Boolean).join('\n');
      const sec = makeSection(trade, idx, secNotes);

      const elecDep = tradeLastTaskId.get('electrical') || null;
      let outdoorTask = null;
      if ((h.heatPumpCount || 0) > 0) {
        const outdoorSupplies = [
          makeSupply(`sc-sup-${planId}-hp`, 'Outdoor heat pump / condenser unit', h.heatPumpCount),
        ];
        if (pb.wall_bracket > 0) outdoorSupplies.push(makeSupply(`sc-sup-${planId}-hp-bracket`, 'Exterior condenser wall-mount bracket', pb.wall_bracket));
        if (pb.ground > 0) outdoorSupplies.push(makeSupply(`sc-sup-${planId}-hp-pad`, 'Equipment concrete/composite pad', pb.ground));
        if (pb.crawlspace > 0) outdoorSupplies.push(makeSupply(`sc-sup-${planId}-hp-crawl`, 'Crawlspace vibration isolation mounts', pb.crawlspace));

        outdoorTask = addTradeTask({
          trade,
          sectionId: sec.id,
          slug: 'outdoor-units',
          order: 0,
          name: `Mount outdoor heat pump / condenser units (${h.heatPumpCount})`,
          notes: (h.outdoorUnits || [])
            .map((u) => `${u.floorName} (${u.placement})${u.nearestPanelRun ? ` · panel run ${formatLength(u.nearestPanelRun.manhattanRunM, units)}` : ''}${u.note ? ` · ${u.note}` : ''}`)
            .join('\n') || secNotes,
          duration: Math.max(2, h.heatPumpCount),
          dependsOn: elecDep,
          supplies: outdoorSupplies,
          symbolIds: (h.outdoorUnits || []).map((u) => u.id),
          roomNames: (h.outdoorUnits || []).map((u) => u.room),
          isHardware: true,
          hardwareText: `${h.heatPumpCount} heat pump(s)`,
        });
      }

      const indoorCount = (h.miniSplitCount || 0) + (h.wallAcCount || 0) + (h.windowAcCount || 0);
      if (indoorCount > 0) {
        const indoorSupplies = [];
        if (h.miniSplitCount > 0) indoorSupplies.push(makeSupply(`sc-sup-${planId}-minisplit`, 'Mini-split indoor wall head', h.miniSplitCount));
        if (h.wallAcCount > 0) indoorSupplies.push(makeSupply(`sc-sup-${planId}-wallac`, 'Through-wall AC sleeve & unit', h.wallAcCount));
        if (h.windowAcCount > 0) indoorSupplies.push(makeSupply(`sc-sup-${planId}-winac`, 'Window AC unit & support bracket', h.windowAcCount));
        if (lineSetRunM > 0) {
          indoorSupplies.push(makeSupply(`sc-sup-${planId}-lineset`, 'Insulated copper refrigerant line set (+10%)', formatLength(lineSetRunM * 1.1, units)));
        }

        addTradeTask({
          trade,
          sectionId: sec.id,
          slug: 'indoor-units',
          order: outdoorTask ? 1 : 0,
          name: `Install indoor AC / mini-split heads & commission (${indoorCount})`,
          notes: secNotes,
          duration: Math.max(2, indoorCount),
          dependsOn: outdoorTask || elecDep,
          supplies: indoorSupplies,
          symbolIds: (h.indoorUnits || []).map((u) => u.id),
          roomNames: (h.indoorUnits || []).map((u) => u.room),
          isHardware: true,
          hardwareText: `${indoorCount} indoor HVAC unit(s)`,
        });
      }
      return;
    }

    if (trade === 'drywall') {
      const grossM2 = takeoff.totals?.grossWallAreaM2 || tr.painting?.grossWallAreaM2 || 0;
      const netM2 = takeoff.totals?.netWallAreaM2 || tr.painting?.netWallAreaM2 || 0;
      const dep = tradeLastTaskId.get('hvac') || tradeLastTaskId.get('plumbing') || tradeLastTaskId.get('electrical') || null;
      const sec = makeSection(trade, idx, `Wall area: ${formatArea(netM2, units)} net (${formatArea(grossM2, units)} gross).`);
      const sheets = Math.max(1, Math.ceil((netM2 * 1.1) / 2.973)); // 4x8 sheet = 2.973 m2
      addTradeTask({
        trade,
        sectionId: sec.id,
        slug: 'wall-prep',
        order: 0,
        name: `Drywall, tape & wall prep (${formatArea(netM2, units)})`,
        notes: [
          `Net wall area: ${formatArea(netM2, units)}.`,
          takeoff.completeness?.isIncompletePlan ? 'Note: Derived from open/partial wall sketch in Bay Scallop.' : '',
          roomsSummary ? `Rooms: ${roomsSummary}` : '',
        ].filter(Boolean).join('\n'),
        duration: Math.max(2, Math.ceil(netM2 / 60)),
        dependsOn: dep,
        supplies: [makeSupply(`sc-sup-${planId}-drywall`, '4x8 Drywall sheets (est. +10% waste)', sheets)],
        roomNames: (takeoff.rooms || []).map((r) => r.name),
      });
      return;
    }

    if (trade === 'trim-carpentry' && tr.trimCarpentry) {
      const tc = tr.trimCarpentry;
      const dep = tradeLastTaskId.get('drywall') || null;
      const secNotes = `Baseboard: ${formatLength(tc.baseboardLinearM, units)} · Crown: ${formatLength(tc.crownLinearM, units)} · Doors: ${tc.doorCasingCount || 0} · Windows: ${tc.windowCasingCount || 0} · Archways: ${tc.archwayCasingCount || 0} · Stairs: ${tc.stairsCount || 0}.`;
      const sec = makeSection(trade, idx, secNotes);

      const supplies = [];
      if (tc.baseboardLinearM > 0) {
        supplies.push(makeSupply(`sc-sup-${planId}-baseboard`, 'Baseboard molding (+10% waste)', formatLength(tc.baseboardLinearM * 1.1, units)));
      }
      if (tc.estimatedCasingLinearM > 0) {
        supplies.push(makeSupply(`sc-sup-${planId}-casing`, 'Door & window casing trim (+10% waste)', formatLength(tc.estimatedCasingLinearM * 1.1, units)));
      }

      addTradeTask({
        trade,
        sectionId: sec.id,
        slug: 'trim-install',
        order: 0,
        name: `Install trim, baseboard & opening casings`,
        notes: secNotes,
        duration: Math.max(2, Math.ceil((tc.baseboardLinearM || 15) / 25)),
        dependsOn: dep,
        supplies,
        roomNames: (takeoff.rooms || []).map((r) => r.name),
      });
      return;
    }

    if (trade === 'painting' && tr.painting) {
      const pt = tr.painting;
      const dep = tradeLastTaskId.get('trim-carpentry') || tradeLastTaskId.get('drywall') || null;
      const wallM2 = pt.netWallAreaM2 || 0;
      const ceilM2 = pt.ceilingAreaM2 || 0;
      const paintGallons = Math.max(1, Math.ceil(((wallM2 * 2) * 1.1) / PAINT_COVERAGE_M2_PER_GAL));
      const primerGallons = Math.max(1, Math.ceil((wallM2 * 1.1) / PAINT_COVERAGE_M2_PER_GAL));
      const ceilingGallons = ceilM2 > 0 ? Math.max(1, Math.ceil(((ceilM2 * 2) * 1.1) / PAINT_COVERAGE_M2_PER_GAL)) : 0;

      const secNotes = [
        `Net wall area: ${formatArea(wallM2, units)} · Ceiling area: ${formatArea(ceilM2, units)}.`,
        pt.basedOnOpenWalls ? 'Estimated from open wall segments (incomplete room closure).' : '',
        roomsSummary ? `Rooms: ${roomsSummary}` : '',
        ...(takeoff.annotations?.textNotes || []).slice(0, 6).map((n) => `Note (${n.room}): ${n.text}`),
      ].filter(Boolean).join('\n');
      const sec = makeSection(trade, idx, secNotes);

      const supplies = [
        makeSupply(`sc-sup-${planId}-primer`, 'Interior primer (1 coat est. @ 350 sq ft/gal)', `${primerGallons} gal`),
        makeSupply(`sc-sup-${planId}-paint`, 'Interior wall paint (2 coats est. @ 350 sq ft/gal)', `${paintGallons} gal`),
      ];
      if (ceilingGallons > 0) {
        supplies.push(makeSupply(`sc-sup-${planId}-ceilpaint`, 'Flat ceiling paint (2 coats est.)', `${ceilingGallons} gal`));
      }

      addTradeTask({
        trade,
        sectionId: sec.id,
        slug: 'paint-interior',
        order: 0,
        name: `Prime & paint walls${ceilM2 > 0 ? ' & ceilings' : ''} (${formatArea(wallM2, units)})`,
        notes: secNotes,
        duration: Math.max(2, Math.ceil((wallM2 + ceilM2) / 70)),
        dependsOn: dep,
        supplies,
        roomNames: (takeoff.rooms || []).map((r) => r.name),
      });
      return;
    }

    if (trade === 'flooring' && tr.flooring) {
      const fl = tr.flooring;
      const dep = tradeLastTaskId.get('painting') || tradeLastTaskId.get('trim-carpentry') || null;
      const areaM2 = fl.floorAreaM2 || 0;
      const secNotes = `Floor area: ${formatArea(areaM2, units)} across ${fl.roomCount || 0} room(s).${roomsSummary ? `\nRooms: ${roomsSummary}` : ''}`;
      const sec = makeSection(trade, idx, secNotes);

      addTradeTask({
        trade,
        sectionId: sec.id,
        slug: 'flooring-install',
        order: 0,
        name: `Install flooring across ${fl.roomCount || 1} room(s) (${formatArea(areaM2, units)})`,
        notes: secNotes,
        duration: Math.max(2, Math.ceil(areaM2 / 45)),
        dependsOn: dep,
        supplies: [
          makeSupply(`sc-sup-${planId}-flooring`, 'Flooring material (+10% waste factor)', formatArea(areaM2 * 1.1, units)),
        ],
        roomNames: (takeoff.rooms || []).map((r) => r.name),
      });
    }
  });

  const allPlanned = [...sections, ...tasks];
  const suppliesCount = tasks.reduce((acc, t) => acc + (t.supplies?.length || 0), 0);

  return {
    planId,
    projectName: takeoff.projectName,
    units,
    takeoff,
    detectedTrades: activeTrades,
    sections,
    tasks,
    allRecords: allPlanned,
    summary: {
      sectionCount: sections.length,
      taskCount: tasks.length,
      suppliesCount,
      startDate,
      estimatedEndDate: addDaysToISO(startDate, Math.max(1, cursorDay)),
    },
  };
}
