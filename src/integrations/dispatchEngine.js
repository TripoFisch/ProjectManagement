/**
 * Multi-Truck / Multi-Crew Dispatch & Conflict Engine for Bigfin Squid <-> TuskFish.
 *
 * Designed so TuskFish can delegate multi-truck daily/weekly routing, stop allocation,
 * capacity balancing, and crew/truck double-booking checks directly to Bigfin Squid
 * when co-installed — 100% offline with zero third-party routing API keys.
 */

import { SCHEMAS, normalizeTrade } from './tuskfishContract.js';

const EARTH_RADIUS_MILES = 3958.8;
const ROAD_FACTOR = 1.28;
const DEFAULT_SPEED_MPH = 28;
const toRad = (deg) => (deg * Math.PI) / 180;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r1 = (v) => Math.round((Number(v) || 0) * 10) / 10;

export function haversineMiles(a, b) {
  if (!a || !b) return 0;
  const dLat = toRad((Number(b.lat) || 0) - (Number(a.lat) || 0));
  const dLon = toRad((Number(b.lon) || 0) - (Number(a.lon) || 0));
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(Number(a.lat) || 0)) * Math.cos(toRad(Number(b.lat) || 0)) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Deterministic fallback coordinate resolver (matches TuskFish `estimateSiteCoordinates`
 * in `src/shared/routing.ts`) when a site has an address/id but no GPS lat/lon yet.
 */
export function estimateSiteCoordinates(site, depotLat = 47.6062, depotLon = -122.3321) {
  if (
    site &&
    typeof site.lat === 'number' &&
    Number.isFinite(site.lat) &&
    typeof site.lon === 'number' &&
    Number.isFinite(site.lon)
  ) {
    return { lat: site.lat, lon: site.lon };
  }
  const key = String(site?.address || site?.siteAddress || site?.siteId || site?.id || 'site')
    .trim()
    .toLowerCase();
  let h1 = 2166136261;
  let h2 = 374761393;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 2246822519) >>> 0;
  }
  const dLat = (h1 % 2400) / 10000 - 0.12;
  const dLon = (h2 % 2400) / 10000 - 0.12;
  return {
    lat: Math.round((depotLat + dLat) * 100000) / 100000,
    lon: Math.round((depotLon + dLon) * 100000) / 100000,
  };
}

/**
 * Ray-casting point-in-polygon check (matches TuskFish `routing.ts` for Rain Swap polygons).
 */
export function isPointInLatLonPolygon(point, polygon) {
  if (!point || !Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = Number(polygon[i].lon) || 0;
    const yi = Number(polygon[i].lat) || 0;
    const xj = Number(polygon[j].lon) || 0;
    const yj = Number(polygon[j].lat) || 0;
    const intersect =
      yi > point.lat !== yj > point.lat &&
      point.lon < ((xj - xi) * (point.lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Sequence stops for a single truck using Nearest-Neighbor + 2-Opt refinement.
 * Pure offline solver compatible with TuskFish `sequenceDayZoneStops`.
 */
export function sequenceStopsForTruck(origin, stops, options = {}) {
  if (!Array.isArray(stops) || stops.length === 0) {
    return { stops: [], totalMiles: 0, totalDriveMinutes: 0 };
  }
  const speedMph = Math.max(5, Number(options.defaultSpeedMph) || DEFAULT_SPEED_MPH);
  const startHour = Number.isFinite(Number(options.startHour)) ? Number(options.startHour) : 8;
  const depot = origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lon)
    ? origin
    : { lat: 47.6062, lon: -122.3321 };

  const coords = [
    depot,
    ...stops.map((s) => estimateSiteCoordinates(s, depot.lat, depot.lon)),
  ];
  const n = coords.length;
  const dist = Array.from({ length: n }, () => new Array(n).fill(0));
  const mins = Array.from({ length: n }, () => new Array(n).fill(0));

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const miles = haversineMiles(coords[i], coords[j]) * ROAD_FACTOR;
      dist[i][j] = miles;
      mins[i][j] = (miles / speedMph) * 60;
    }
  }

  // Nearest-neighbor initial tour over indices 1..n-1
  const visited = new Set([0]);
  const tour = [];
  let cur = 0;
  while (tour.length < stops.length) {
    let bestIdx = -1;
    let bestD = Infinity;
    for (let cand = 1; cand < n; cand++) {
      if (visited.has(cand)) continue;
      if (dist[cur][cand] < bestD) {
        bestD = dist[cur][cand];
        bestIdx = cand;
      }
    }
    if (bestIdx < 0) break;
    visited.add(bestIdx);
    tour.push(bestIdx);
    cur = bestIdx;
  }

  // Deterministic 2-Opt open-path refinement anchored at depot (0)
  const reverseSlice = (arr, left, right) => {
    while (left < right) {
      const tmp = arr[left];
      arr[left] = arr[right];
      arr[right] = tmp;
      left++;
      right--;
    }
  };

  let improved = true;
  let guard = 0;
  while (improved && guard < 200) {
    improved = false;
    guard++;
    for (let i = 0; i < tour.length - 1; i++) {
      for (let k = i + 1; k < tour.length; k++) {
        const prev = i === 0 ? 0 : tour[i - 1];
        let oldCost = dist[prev][tour[i]];
        for (let m = i; m < k; m++) oldCost += dist[tour[m]][tour[m + 1]];
        let newCost = dist[prev][tour[k]];
        for (let m = k; m > i; m--) newCost += dist[tour[m]][tour[m - 1]];
        if (k + 1 < tour.length) {
          oldCost += dist[tour[k]][tour[k + 1]];
          newCost += dist[tour[i]][tour[k + 1]];
        }
        if (newCost + 1e-6 < oldCost) {
          reverseSlice(tour, i, k);
          improved = true;
          break;
        }
      }
      if (improved) break;
    }
  }

  let cumulativeMiles = 0;
  let totalDriveMinutes = 0;
  let clockHours = startHour;
  let prevNode = 0;

  const sequenced = tour.map((nodeIdx, pos) => {
    const legMiles = r2(dist[prevNode][nodeIdx]);
    const legMinutes = r1(mins[prevNode][nodeIdx]);
    cumulativeMiles = r2(cumulativeMiles + legMiles);
    totalDriveMinutes = r1(totalDriveMinutes + legMinutes);
    clockHours += legMinutes / 60;

    const stop = stops[nodeIdx - 1];
    const windowStart = Number(stop.timeWindow?.startHour);
    if (Number.isFinite(windowStart) && clockHours < windowStart) {
      clockHours = windowStart;
    }
    const workHours = Math.max(0.25, Number(stop.estimatedHours) || 1);
    const etaStartHour = r2(clockHours);
    const etaEndHour = r2(clockHours + workHours);
    clockHours = etaEndHour;
    prevNode = nodeIdx;

    return {
      ...stop,
      lat: coords[nodeIdx].lat,
      lon: coords[nodeIdx].lon,
      order: pos + 1,
      legMiles,
      legMinutes,
      cumulativeMiles,
      etaStartHour,
      etaEndHour,
    };
  });

  return {
    stops: sequenced,
    totalMiles: cumulativeMiles,
    totalDriveMinutes,
  };
}

export function normalizeTruck(raw, idx = 0) {
  const skills = new Set();
  for (const s of [...(raw?.skills || []), ...(raw?.trades || [])]) {
    if (s) skills.add(normalizeTrade(s));
  }
  return {
    id: String(raw?.id || `truck-${idx + 1}`),
    name: String(raw?.name || `Truck ${idx + 1}`).trim(),
    vehicleLabel: String(raw?.vehicleLabel || '').trim(),
    active: raw?.active !== false,
    crewMemberIds: Array.isArray(raw?.crewMemberIds) ? raw.crewMemberIds.map(String) : [],
    crewNames: Array.isArray(raw?.crewNames) ? raw.crewNames.map(String) : [],
    skills: [...skills],
    dayZoneIds: Array.isArray(raw?.dayZoneIds) ? raw.dayZoneIds.map(String) : [],
    maxHoursPerDay: Math.max(1, Number(raw?.maxHoursPerDay) || 8),
    maxStopsPerDay: Math.max(1, Number(raw?.maxStopsPerDay) || 12),
    startHour: Number.isFinite(Number(raw?.startHour)) ? Number(raw.startHour) : 8,
    depot: raw?.depot && Number.isFinite(Number(raw.depot.lat)) && Number.isFinite(Number(raw.depot.lon))
      ? { lat: Number(raw.depot.lat), lon: Number(raw.depot.lon), address: raw.depot.address || '' }
      : { lat: 47.6062, lon: -122.3321, address: raw?.depot?.address || '' },
    color: raw?.color || '',
    notes: raw?.notes || '',
  };
}

function truckSatisfiesSkills(truck, requiredSkills) {
  if (!requiredSkills || requiredSkills.length === 0) return true;
  if (!truck.skills || truck.skills.length === 0) return true; // general-purpose truck
  return requiredSkills.every((req) => truck.skills.includes(req));
}

function normalizeStop(raw, idx = 0, defaultDepot = { lat: 47.6062, lon: -122.3321 }) {
  const reqSkills = new Set();
  if (Array.isArray(raw?.requiredSkills)) {
    for (const s of raw.requiredSkills) if (s) reqSkills.add(normalizeTrade(s));
  }
  if (Array.isArray(raw?.skillTags)) {
    for (const s of raw.skillTags) if (s) reqSkills.add(normalizeTrade(s));
  }
  if (raw?.trade && reqSkills.size === 0) {
    const norm = normalizeTrade(raw.trade);
    if (norm !== 'general') reqSkills.add(norm);
  }
  const coords = estimateSiteCoordinates(raw, defaultDepot.lat, defaultDepot.lon);
  return {
    id: String(raw?.id || `stop-${idx + 1}`),
    title: String(raw?.title || raw?.name || raw?.taskTitle || `Stop ${idx + 1}`).trim(),
    siteId: String(raw?.siteId || raw?.id || `site-${idx + 1}`),
    siteName: String(raw?.siteName || raw?.name || raw?.title || `Site ${idx + 1}`).trim(),
    address: String(raw?.address || raw?.siteAddress || '').trim(),
    lat: coords.lat,
    lon: coords.lon,
    estimatedHours: Math.max(0.25, Number(raw?.estimatedHours) || 1),
    trade: normalizeTrade(raw?.trade || raw?.requiredSkills?.[0] || 'general'),
    requiredSkills: [...reqSkills],
    dayZoneId: raw?.dayZoneId ? String(raw.dayZoneId) : '',
    fixedTruckId: raw?.fixedTruckId || raw?.assignedTruckId || null,
    assignedCrewIds: Array.isArray(raw?.assignedCrewIds) ? raw.assignedCrewIds.map(String) : [],
    priority: Number(raw?.priority) || 0,
    timeWindow: raw?.timeWindow || null,
    projectId: raw?.projectId || null,
    workOrderId: raw?.workOrderId || null,
    visitId: raw?.visitId || null,
    scheduleId: raw?.scheduleId || null,
    customerId: raw?.customerId || null,
    isWeatherSensitive: Boolean(raw?.isWeatherSensitive),
    interiorReadyShortNotice: Boolean(raw?.interiorReadyShortNotice),
    gateCode: raw?.gateCode || '',
    dogWarnings: raw?.dogWarnings || '',
    accessNotes: raw?.accessNotes || '',
    checklist: Array.isArray(raw?.checklist) ? raw.checklist : [],
  };
}

/**
 * Multi-Truck Dispatch Planner:
 * Allocates stops across multiple active trucks respecting pinned assignments,
 * skill/trade requirements, day-zone affinity, truck hour/stop capacity, and
 * geographic clustering, then 2-Opt sequences each truck's route.
 */
export function planMultiTruckDispatch({
  date,
  trucks = [],
  stops = [],
  depot = null,
  defaultSpeedMph = DEFAULT_SPEED_MPH,
} = {}) {
  const dispatchDate = date || new Date().toISOString().split('T')[0];
  const activeTrucks = trucks.map((t, i) => normalizeTruck(t, i)).filter((t) => t.active);
  const fallbackDepot = depot || activeTrucks[0]?.depot || { lat: 47.6062, lon: -122.3321 };
  const normalizedStops = stops.map((s, i) => normalizeStop(s, i, fallbackDepot));

  if (activeTrucks.length === 0) {
    return {
      schema: SCHEMAS.DISPATCH_PLAN,
      date: dispatchDate,
      generatedAt: new Date().toISOString(),
      routes: [],
      unassignedStops: normalizedStops.map((s) => ({ stop: s, reason: 'no-active-trucks' })),
      conflicts: [],
      summary: {
        truckCount: 0,
        assignedStopCount: 0,
        unassignedStopCount: normalizedStops.length,
        totalMiles: 0,
        totalDriveMinutes: 0,
        totalWorkHours: 0,
      },
    };
  }

  // Mutable working bucket per truck
  const buckets = new Map(
    activeTrucks.map((truck) => [
      truck.id,
      {
        truck,
        stops: [],
        usedHours: 0,
        anchor: truck.depot || fallbackDepot,
      },
    ])
  );
  const unassignedStops = [];

  // Sort stops: pinned first, then higher priority, then stricter skills, then longer jobs
  const orderedStops = [...normalizedStops].sort((a, b) => {
    const aPinned = a.fixedTruckId ? 1 : 0;
    const bPinned = b.fixedTruckId ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    if (a.priority !== b.priority) return b.priority - a.priority;
    if (a.requiredSkills.length !== b.requiredSkills.length) return b.requiredSkills.length - a.requiredSkills.length;
    return b.estimatedHours - a.estimatedHours;
  });

  for (const stop of orderedStops) {
    // 1. Pinned truck assignment
    if (stop.fixedTruckId) {
      const bucket = buckets.get(String(stop.fixedTruckId));
      if (!bucket) {
        unassignedStops.push({ stop, reason: `pinned-truck-not-found:${stop.fixedTruckId}` });
        continue;
      }
      if (!truckSatisfiesSkills(bucket.truck, stop.requiredSkills)) {
        unassignedStops.push({ stop, reason: 'pinned-truck-missing-skills' });
        continue;
      }
      if (bucket.stops.length >= bucket.truck.maxStopsPerDay || bucket.usedHours + stop.estimatedHours > bucket.truck.maxHoursPerDay + 0.001) {
        unassignedStops.push({ stop, reason: 'capacity-exceeded' });
        continue;
      }
      bucket.stops.push(stop);
      bucket.usedHours += stop.estimatedHours;
      bucket.anchor = { lat: stop.lat, lon: stop.lon };
      continue;
    }

    // 2. Crew-id affinity if stop specifies assignedCrewIds
    const skillEligible = [...buckets.values()].filter((b) => truckSatisfiesSkills(b.truck, stop.requiredSkills));
    if (skillEligible.length === 0) {
      unassignedStops.push({ stop, reason: 'no-matching-skill' });
      continue;
    }

    const capacityEligible = skillEligible.filter(
      (b) =>
        b.stops.length < b.truck.maxStopsPerDay &&
        b.usedHours + stop.estimatedHours <= b.truck.maxHoursPerDay + 0.001
    );
    if (capacityEligible.length === 0) {
      unassignedStops.push({ stop, reason: 'capacity-exceeded' });
      continue;
    }

    // Score each candidate truck:
    //  - strong bonus for matching crewMemberIds or DayZone
    //  - geographic proximity to truck's current route centroid/anchor
    //  - gentle load-balancing penalty so multiple trucks split work cleanly
    let bestBucket = null;
    let bestScore = Infinity;

    for (const b of capacityEligible) {
      const crewMatch = stop.assignedCrewIds.some((cid) => b.truck.crewMemberIds.includes(cid));
      const zoneMatch = stop.dayZoneId && b.truck.dayZoneIds.includes(stop.dayZoneId);

      // Compute centroid of already assigned stops (or depot if empty)
      let refLat = b.truck.depot.lat;
      let refLon = b.truck.depot.lon;
      if (b.stops.length > 0) {
        refLat = b.stops.reduce((acc, st) => acc + st.lat, 0) / b.stops.length;
        refLon = b.stops.reduce((acc, st) => acc + st.lon, 0) / b.stops.length;
      }
      const distMiles = haversineMiles({ lat: refLat, lon: refLon }, { lat: stop.lat, lon: stop.lon });
      const loadRatio = b.usedHours / Math.max(1, b.truck.maxHoursPerDay);

      let score = distMiles + loadRatio * 8;
      if (crewMatch) score -= 50;
      if (zoneMatch) score -= 20;

      if (score < bestScore) {
        bestScore = score;
        bestBucket = b;
      }
    }

    bestBucket.stops.push(stop);
    bestBucket.usedHours += stop.estimatedHours;
    bestBucket.anchor = { lat: stop.lat, lon: stop.lon };
  }

  // Sequence each truck's assigned stops with 2-Opt TSP
  const routes = [];
  let totalMiles = 0;
  let totalDriveMinutes = 0;
  let totalWorkHours = 0;
  let assignedStopCount = 0;

  for (const bucket of buckets.values()) {
    const seq = sequenceStopsForTruck(bucket.truck.depot, bucket.stops, {
      defaultSpeedMph,
      startHour: bucket.truck.startHour,
    });
    const workHours = r2(bucket.stops.reduce((acc, s) => acc + s.estimatedHours, 0));
    const totalHours = r2(workHours + seq.totalDriveMinutes / 60);
    const utilizationPct = Math.min(100, Math.round((workHours / bucket.truck.maxHoursPerDay) * 100));

    totalMiles = r2(totalMiles + seq.totalMiles);
    totalDriveMinutes = r1(totalDriveMinutes + seq.totalDriveMinutes);
    totalWorkHours = r2(totalWorkHours + workHours);
    assignedStopCount += seq.stops.length;

    routes.push({
      truckId: bucket.truck.id,
      truckName: bucket.truck.name,
      vehicleLabel: bucket.truck.vehicleLabel,
      crewMemberIds: bucket.truck.crewMemberIds,
      crewNames: bucket.truck.crewNames,
      skills: bucket.truck.skills,
      dayZoneIds: bucket.truck.dayZoneIds,
      depot: bucket.truck.depot,
      stops: seq.stops,
      stopCount: seq.stops.length,
      workHours,
      totalDriveMinutes: seq.totalDriveMinutes,
      totalMiles: seq.totalMiles,
      totalRouteHours: totalHours,
      maxHoursPerDay: bucket.truck.maxHoursPerDay,
      utilizationPct,
    });
  }

  // Check if any crew member is assigned to multiple active trucks with stops on the same day
  const crewRouteMap = new Map();
  const conflicts = [];
  for (const route of routes) {
    if (route.stopCount === 0) continue;
    for (const cid of route.crewMemberIds) {
      const prev = crewRouteMap.get(cid);
      if (prev && prev !== route.truckId) {
        conflicts.push({
          resourceType: 'crew',
          resourceId: cid,
          itemId: route.truckId,
          otherItemId: prev,
          firstDay: dispatchDate,
          lastDay: dispatchDate,
          reason: `Crew member ${cid} is assigned to both ${prev} and ${route.truckId} on ${dispatchDate}`,
        });
      } else {
        crewRouteMap.set(cid, route.truckId);
      }
    }
  }

  return {
    schema: SCHEMAS.DISPATCH_PLAN,
    date: dispatchDate,
    generatedAt: new Date().toISOString(),
    routes,
    unassignedStops,
    conflicts,
    summary: {
      truckCount: routes.filter((r) => r.stopCount > 0).length,
      activeFleetCount: activeTrucks.length,
      assignedStopCount,
      unassignedStopCount: unassignedStops.length,
      totalMiles,
      totalDriveMinutes,
      totalWorkHours,
    },
  };
}

/**
 * Materialize a multi-truck dispatch plan into Bigfin Squid sections & ordered child tasks
 * so the homeowner or contractor can view/adjust the fleet schedule in Tracker, Gantt, or Daily Tasks.
 */
export function buildTasksFromDispatchPlan(dispatchPlan, { existingTasks = [] } = {}) {
  if (!dispatchPlan || !Array.isArray(dispatchPlan.routes)) {
    throw new Error('Invalid dispatch plan');
  }
  const date = dispatchPlan.date;
  const existingByRef = new Map();
  for (const t of existingTasks) {
    if (t?.externalRef) existingByRef.set(t.externalRef, t);
  }
  let rootOrder = existingTasks.filter((t) => !t.parentId).length;
  const records = [];

  for (const route of dispatchPlan.routes) {
    if (!route.stops || route.stops.length === 0) continue;
    const secRef = `tuskfish:dispatch:${date}:truck:${route.truckId}`;
    const prevSec = existingByRef.get(secRef);
    const secId = prevSec?.id || `tf-disp-sec-${date}-${route.truckId}`;

    records.push({
      id: secId,
      parentId: null,
      order: prevSec?.order ?? rootOrder++,
      name: `${route.truckName} · Dispatch ${date} (${route.stopCount} stops, ${route.totalMiles} mi)`,
      taskType: 'section',
      status: prevSec?.status || 'Not Started',
      percentComplete: prevSec?.percentComplete ?? 0,
      targetDateStart: date,
      targetDateFinish: date,
      duration: 1,
      notes: [
        route.crewNames?.length ? `Crew: ${route.crewNames.join(', ')}` : '',
        `Work: ${route.workHours}h · Drive: ${route.totalDriveMinutes} min (${route.totalMiles} mi) · Utilization: ${route.utilizationPct}%`,
      ].filter(Boolean).join('\n'),
      externalRef: secRef,
      trade: route.skills?.[0] || 'general',
      tuskfish: {
        kind: 'dispatch-route',
        scheduledDate: date,
        assignedTruckId: route.truckId,
        assignedCrewIds: route.crewMemberIds,
        totalMiles: route.totalMiles,
        totalDriveMinutes: route.totalDriveMinutes,
        utilizationPct: route.utilizationPct,
      },
      supplies: [],
    });

    let prevTask = null;
    for (const stop of route.stops) {
      const stopRef = `tuskfish:dispatch:${date}:stop:${stop.id}`;
      const prev = existingByRef.get(stopRef);
      const task = {
        id: prev?.id || `tf-disp-stop-${date}-${stop.id}`,
        parentId: secId,
        order: stop.order - 1,
        name: `#${stop.order} ${stop.siteName} — ${stop.title}`,
        taskType: 'task',
        status: prev?.status || 'Not Started',
        percentComplete: prev?.percentComplete ?? 0,
        targetDateStart: date,
        targetDateFinish: date,
        duration: 1,
        dependsOnTaskId: prevTask?.id || null,
        dependency: prevTask?.name || '',
        notes: [
          stop.address ? `Address: ${stop.address}` : '',
          `ETA: ${stop.etaStartHour}:00–${stop.etaEndHour}:00 · Est. work: ${stop.estimatedHours}h · Leg: ${stop.legMiles} mi (${stop.legMinutes} min)`,
          stop.gateCode ? `Gate: ${stop.gateCode}` : '',
          stop.dogWarnings ? `Dog warning: ${stop.dogWarnings}` : '',
          stop.accessNotes ? `Access: ${stop.accessNotes}` : '',
        ].filter(Boolean).join('\n'),
        trade: stop.trade || 'general',
        externalRef: stopRef,
        tuskfish: {
          kind: 'dispatch-stop',
          scheduledDate: date,
          assignedTruckId: route.truckId,
          assignedCrewIds: route.crewMemberIds,
          stopOrder: stop.order,
          legMiles: stop.legMiles,
          legMinutes: stop.legMinutes,
          etaStartHour: stop.etaStartHour,
          etaEndHour: stop.etaEndHour,
          estimatedHours: stop.estimatedHours,
          siteId: stop.siteId,
          siteName: stop.siteName,
          address: stop.address,
          projectId: stop.projectId,
          workOrderId: stop.workOrderId,
          visitId: stop.visitId,
          scheduleId: stop.scheduleId,
          customerId: stop.customerId,
          dayZoneId: stop.dayZoneId,
          isWeatherSensitive: stop.isWeatherSensitive,
          interiorReadyShortNotice: stop.interiorReadyShortNotice,
          skillTags: stop.requiredSkills,
          gateCode: stop.gateCode,
          dogWarnings: stop.dogWarnings,
          accessNotes: stop.accessNotes,
        },
        supplies: prev?.supplies || [],
      };
      records.push(task);
      prevTask = task;
    }
  }

  return records;
}

const ACTIVE_SQUID_STATUSES = new Set(['Not Started', 'In Progress', 'On Hold']);
const ACTIVE_TF_STATUSES = new Set(['booked', 'in-progress', 'on-hold', 'scheduled']);

function isIsoDay(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function extractItemWindow(item) {
  // Supports Bigfin Squid Task, TuskFish Project, or Dispatch Stop
  const start =
    (isIsoDay(item.dateStarted) ? item.dateStarted : null) ||
    (isIsoDay(item.actualStart) ? item.actualStart : null) ||
    (isIsoDay(item.targetDateStart) ? item.targetDateStart : null) ||
    (isIsoDay(item.projectedStart) ? item.projectedStart : null) ||
    (isIsoDay(item.tuskfish?.scheduledDate) ? item.tuskfish.scheduledDate : null) ||
    (isIsoDay(item.visitDate) ? item.visitDate : null);
  if (!start) return null;

  const endCand =
    (isIsoDay(item.dateFinished) ? item.dateFinished : null) ||
    (isIsoDay(item.actualEnd) ? item.actualEnd : null) ||
    (isIsoDay(item.targetDateFinish) ? item.targetDateFinish : null) ||
    (isIsoDay(item.projectedEnd) ? item.projectedEnd : null) ||
    start;
  const end = endCand >= start ? endCand : start;

  const startHour = Number(item.tuskfish?.etaStartHour ?? item.etaStartHour ?? item.timeWindow?.startHour);
  const endHour = Number(item.tuskfish?.etaEndHour ?? item.etaEndHour ?? item.timeWindow?.endHour);
  const hasHours = Number.isFinite(startHour) && Number.isFinite(endHour) && endHour > startHour;

  return { start, end, startHour: hasHours ? startHour : null, endHour: hasHours ? endHour : null };
}

function isItemActiveForConflict(item) {
  if (item.taskType === 'section') return false;
  if (item.tuskfish?.status) {
    return ACTIVE_TF_STATUSES.has(String(item.tuskfish.status).toLowerCase());
  }
  if (typeof item.status === 'string') {
    const low = item.status.toLowerCase();
    if (low === 'completed' || low === 'complete' || low === 'cancelled' || low === 'skipped' || low === 'lead' || low === 'proposed') {
      return false;
    }
    return ACTIVE_SQUID_STATUSES.has(item.status) || ACTIVE_TF_STATUSES.has(low);
  }
  return true;
}

/**
 * Unified Crew, Truck, Vendor & Owner double-booking conflict detector.
 * Compatible with TuskFish `crewSchedule.ts` (`crewConflicts` / `doubleBookedProjects`)
 * and extended for multi-truck dispatch & same-day time-window overlaps.
 */
export function detectScheduleConflicts(items = [], { crew = [], trucks = [], vendors = [], owners = [] } = {}) {
  const crewById = new Map(crew.map((c) => [c.id, c.name || c.id]));
  const truckById = new Map(trucks.map((t) => [t.id, t.name || t.id]));
  const vendorById = new Map(vendors.map((v) => [v.id, v.company || v.name || v.id]));
  const ownerById = new Map(owners.map((o) => [o.id, o.name || o.id]));

  const active = items
    .filter(isItemActiveForConflict)
    .map((item) => ({ item, win: extractItemWindow(item) }))
    .filter((x) => Boolean(x.win));

  const conflicts = [];
  const seenPairs = new Set();

  const pushConflict = (resourceType, resourceId, resourceName, a, b, firstDay, lastDay, overlapMinutes = null) => {
    const pairKey = [resourceType, resourceId, ...[a.id, b.id].sort()].join('::');
    if (seenPairs.has(pairKey)) return;
    seenPairs.add(pairKey);
    conflicts.push({
      resourceType,
      resourceId,
      resourceName,
      // TuskFish CrewConflict-compatible fields:
      ...(resourceType === 'crew' ? { crewMemberId: resourceId, crewName: resourceName } : {}),
      itemId: a.id,
      itemName: a.name || a.title || a.id,
      otherItemId: b.id,
      otherItemName: b.name || b.title || b.id,
      otherProjectId: b.tuskfish?.projectId || b.id,
      otherProjectName: b.name || b.title || b.id,
      firstDay,
      lastDay,
      ...(overlapMinutes !== null ? { overlapMinutes } : {}),
    });
  };

  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const { item: a, win: wa } = active[i];
      const { item: b, win: wb } = active[j];
      const firstDay = wa.start > wb.start ? wa.start : wb.start;
      const lastDay = wa.end < wb.end ? wa.end : wb.end;
      if (firstDay > lastDay) continue;

      // If both have explicit same-day time windows on a single day, only conflict if hours overlap!
      let overlapMinutes = null;
      if (wa.start === wa.end && wb.start === wb.end && wa.startHour !== null && wb.startHour !== null) {
        const oStart = Math.max(wa.startHour, wb.startHour);
        const oEnd = Math.min(wa.endHour, wb.endHour);
        if (oStart >= oEnd - 1e-6) continue;
        overlapMinutes = Math.round((oEnd - oStart) * 60);
      }

      // Check trucks
      const truckA = a.tuskfish?.assignedTruckId || a.assignedTruckId;
      const truckB = b.tuskfish?.assignedTruckId || b.assignedTruckId;
      if (truckA && truckB && truckA === truckB) {
        pushConflict('truck', truckA, truckById.get(truckA) || truckA, a, b, firstDay, lastDay, overlapMinutes);
      }

      // Check crew members (matches TuskFish `assignedCrewIds`)
      const crewA = a.tuskfish?.assignedCrewIds || a.assignedCrewIds || [];
      const crewB = b.tuskfish?.assignedCrewIds || b.assignedCrewIds || [];
      if (crewA.length && crewB.length) {
        const setB = new Set(crewB);
        for (const cid of crewA) {
          if (setB.has(cid)) {
            pushConflict('crew', cid, crewById.get(cid) || 'Crew member', a, b, firstDay, lastDay, overlapMinutes);
          }
        }
      }

      // Check vendor overlap when both are explicitly assigned to the same vendor
      if (a.vendorId && b.vendorId && a.vendorId === b.vendorId) {
        pushConflict('vendor', a.vendorId, vendorById.get(a.vendorId) || a.vendorId, a, b, firstDay, lastDay, overlapMinutes);
      }

      // Check owner overlap only if caller explicitly passed owners list
      if (owners.length > 0 && a.ownerId && b.ownerId && a.ownerId === b.ownerId) {
        pushConflict('owner', a.ownerId, ownerById.get(a.ownerId) || a.ownerId, a, b, firstDay, lastDay, overlapMinutes);
      }
    }
  }

  return conflicts;
}
