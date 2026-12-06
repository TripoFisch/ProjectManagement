/**
 * Unified Scheduling Engine for TuskFish <-> Bigfin Squid Interoperability.
 *
 * Covers every scheduling surface in TuskFish so TuskFish can seamlessly adopt
 * Bigfin Squid's scheduling engine when co-installed:
 *   1) Bidirectional TuskFish Project <-> Bigfin Squid Task sync
 *   2) ChangeOrder schedule delta shifts + O(N) dependent task cascading
 *   3) Rain Shift Cascade & Polygon Rain Swap (matches TuskFish `rainSwap.ts`)
 *   4) Local RRULE Recurrence & Event-Triggered Dispatches (matches TuskFish `recurrence.ts`)
 *   5) Calendar range queries & earliest conflict-free slot finder
 */

import { addDaysToISO, daysBetween, isoToDate, today } from '../utils/dateUtils.js';
import { cascadeTaskDates } from '../storage/dateCascader.js';
import {
  SCHEMAS,
  mapSquidStatusToTuskFish,
  mapTuskFishStatusToSquid,
  normalizeTrade,
} from './tuskfishContract.js';
import {
  detectScheduleConflicts,
  estimateSiteCoordinates,
  haversineMiles,
  isPointInLatLonPolygon,
} from './dispatchEngine.js';

const DAY_CODES = {
  SU: 0, SUN: 0,
  MO: 1, MON: 1,
  TU: 2, TUE: 2,
  WE: 3, WED: 3,
  TH: 4, THU: 4,
  FR: 5, FRI: 5,
  SA: 6, SAT: 6,
};

function isIsoDay(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/**
 * Advance (or rewind) an ISO date by N working days, skipping weekends & holiday dates.
 */
export function shiftIsoByWorkdays(dateIso, deltaDays, { skipWeekends = true, holidayDates = [] } = {}) {
  if (!isIsoDay(dateIso) || !deltaDays) return dateIso;
  const holidays = new Set(holidayDates);
  const step = deltaDays > 0 ? 1 : -1;
  let remaining = Math.abs(Math.trunc(deltaDays));
  let cursor = dateIso;
  let safety = 0;

  while (remaining > 0 && safety < 2000) {
    safety++;
    cursor = addDaysToISO(cursor, step);
    const d = isoToDate(cursor);
    if (!d) break;
    const dow = d.getUTCDay();
    const isWeekend = skipWeekends && (dow === 0 || dow === 6);
    if (!isWeekend && !holidays.has(cursor)) {
      remaining--;
    }
  }
  return cursor;
}

export function nextWorkDay(dateIso, { skipWeekends = true, holidayDates = [] } = {}) {
  if (!isIsoDay(dateIso)) return dateIso;
  const holidays = new Set(holidayDates);
  let cursor = dateIso;
  for (let i = 0; i < 45; i++) {
    const d = isoToDate(cursor);
    if (!d) return cursor;
    const dow = d.getUTCDay();
    const isWeekend = skipWeekends && (dow === 0 || dow === 6);
    if (!isWeekend && !holidays.has(cursor)) return cursor;
    cursor = addDaysToISO(cursor, 1);
  }
  return cursor;
}

// ---------------------------------------------------------------------------
// 1. Bidirectional TuskFish Project <-> Bigfin Squid Task Adapter
// ---------------------------------------------------------------------------

/**
 * Convert a TuskFish `Project` (from `PaintingBusinessManager/src/shared/projectTypes.ts`)
 * into a Bigfin Squid task record (with optional parent section & child checklist tasks).
 */
export function tuskFishProjectToSquidTask(project, { existingTask = null, parentId = null, order = 0 } = {}) {
  if (!project || typeof project !== 'object' || !project.id) {
    throw new Error('Invalid TuskFish project: missing id');
  }
  const externalRef = `tuskfish:project:${project.id}`;
  const start = isIsoDay(project.projectedStart) ? project.projectedStart : null;
  const finish = isIsoDay(project.projectedEnd) ? project.projectedEnd : start;
  const duration = start && finish ? Math.max(1, daysBetween(start, finish) || 1) : (existingTask?.duration || 1);
  const trade = normalizeTrade(project.trade || project.clientKind || 'painting');
  const status = mapTuskFishStatusToSquid(project.status);
  const doneCount = Array.isArray(project.tasks) ? project.tasks.filter((t) => t.done).length : 0;
  const pct =
    status === 'Completed'
      ? 100
      : Array.isArray(project.tasks) && project.tasks.length > 0
        ? Math.round((doneCount / project.tasks.length) * 100)
        : (existingTask?.percentComplete ?? 0);

  return {
    id: existingTask?.id || `tf-proj-${project.id}`,
    parentId: existingTask?.parentId ?? parentId,
    order: existingTask?.order ?? order,
    name: String(project.name || 'Untitled Job').trim(),
    taskType: existingTask?.taskType || 'task',
    status,
    percentComplete: pct,
    targetDateStart: start,
    targetDateFinish: finish,
    dateStarted: isIsoDay(project.actualStart) ? project.actualStart : (existingTask?.dateStarted ?? null),
    dateFinished: isIsoDay(project.actualEnd) ? project.actualEnd : (existingTask?.dateFinished ?? null),
    duration,
    dependsOnTaskId: existingTask?.dependsOnTaskId ?? null,
    dependency: existingTask?.dependency ?? '',
    vendorId: existingTask?.vendorId ?? null,
    ownerId: existingTask?.ownerId ?? null,
    notes: [
      project.siteAddress ? `Site: ${project.siteAddress}${project.cityStateZip ? `, ${project.cityStateZip}` : ''}` : '',
      project.crew ? `Crew note: ${project.crew}` : '',
      ...(Array.isArray(project.notes) ? project.notes.slice(-3).map((n) => `[${n.at || ''}] ${n.text}`) : []),
    ].filter(Boolean).join('\n') || (existingTask?.notes || ''),
    supplies: existingTask?.supplies || [],
    trade,
    externalRef,
    tuskfish: {
      ...(existingTask?.tuskfish || {}),
      kind: 'project',
      projectId: project.id,
      customerId: project.customerId || '',
      siteId: project.siteId || '',
      quoteId: project.crewSheet?.quoteId || project.quoteId || '',
      status: project.status || 'lead',
      clientKind: project.clientKind || 'Residential',
      siteAddress: project.siteAddress || '',
      cityStateZip: project.cityStateZip || '',
      crew: project.crew || '',
      assignedCrewIds: Array.isArray(project.assignedCrewIds) ? project.assignedCrewIds.map(String) : [],
      assignedTruckId: project.assignedTruckId || existingTask?.tuskfish?.assignedTruckId || null,
      weatherExposure: project.weatherExposure || 'auto',
      isWeatherSensitive: project.weatherExposure === 'exterior' || Boolean(project.isWeatherSensitive),
      interiorReadyShortNotice: project.weatherExposure === 'interior' || Boolean(project.interiorReadyShortNotice),
      checklist: Array.isArray(project.tasks) ? project.tasks : [],
    },
  };
}

/**
 * Convert a Bigfin Squid task back into a TuskFish `Project`-compatible schedule patch.
 */
export function squidTaskToTuskFishProjectPatch(task) {
  const tf = task.tuskfish || {};
  return {
    id: tf.projectId || task.id,
    squidTaskId: task.id,
    name: task.name,
    customerId: tf.customerId || '',
    siteId: tf.siteId || '',
    quoteId: tf.quoteId || '',
    status: mapSquidStatusToTuskFish(task.status, tf.status),
    clientKind: tf.clientKind || 'Residential',
    projectedStart: task.targetDateStart || '',
    projectedEnd: task.targetDateFinish || '',
    actualStart: task.dateStarted || '',
    actualEnd: task.dateFinished || '',
    siteAddress: tf.siteAddress || '',
    cityStateZip: tf.cityStateZip || '',
    crew: tf.crew || '',
    assignedCrewIds: Array.isArray(tf.assignedCrewIds) ? tf.assignedCrewIds : [],
    assignedTruckId: tf.assignedTruckId || null,
    weatherExposure: tf.weatherExposure || 'auto',
    percentComplete: task.percentComplete ?? 0,
    trade: task.trade || 'general',
  };
}

// ---------------------------------------------------------------------------
// 2. Schedule Delta / ChangeOrder Cascading (Workday + Dependency Aware)
// ---------------------------------------------------------------------------

/**
 * Pure helper: shift a task (by task id OR TuskFish projectId) by `deltaDays`
 * (calendar or working days) and cascade dependent tasks automatically.
 */
export function computeScheduleDelta(tasks, targetId, deltaDays, {
  cascadeDependents = true,
  useWorkdays = true,
  skipWeekends = true,
  holidayDates = [],
  extendDurationOnly = false,
} = {}) {
  const delta = Math.trunc(Number(deltaDays) || 0);
  const taskMap = {};
  for (const t of tasks) taskMap[t.id] = { ...t };

  const target =
    taskMap[targetId] ||
    Object.values(taskMap).find((t) => t.tuskfish?.projectId === targetId || t.externalRef === `tuskfish:project:${targetId}`);
  if (!target) {
    throw new Error(`Scheduled task or TuskFish project "${targetId}" not found.`);
  }
  if (!delta) {
    return { updatedTasks: [target], modifiedIds: [target.id], calendarShiftDays: 0 };
  }

  const shiftFn = (iso) =>
    useWorkdays ? shiftIsoByWorkdays(iso, delta, { skipWeekends, holidayDates }) : addDaysToISO(iso, delta);

  const oldFinish = target.targetDateFinish || target.targetDateStart;
  if (extendDurationOnly) {
    if (target.targetDateFinish) {
      target.targetDateFinish = shiftFn(target.targetDateFinish);
    } else if (target.targetDateStart) {
      target.targetDateFinish = shiftFn(target.targetDateStart);
    }
    target.duration = Math.max(1, (Number(target.duration) || 1) + delta);
  } else {
    if (target.targetDateStart) target.targetDateStart = shiftFn(target.targetDateStart);
    if (target.targetDateFinish) target.targetDateFinish = shiftFn(target.targetDateFinish);
  }

  const newFinish = target.targetDateFinish || target.targetDateStart;
  const calendarShiftDays = oldFinish && newFinish ? daysBetween(oldFinish, newFinish) : delta;

  const modifiedIds = new Set([target.id]);
  if (cascadeDependents && calendarShiftDays !== 0) {
    const cascaded = cascadeTaskDates(taskMap, target.id, calendarShiftDays);
    for (const cid of cascaded) modifiedIds.add(cid);
  }

  return {
    updatedTasks: [...modifiedIds].map((id) => taskMap[id]),
    modifiedIds: [...modifiedIds],
    calendarShiftDays,
  };
}

// ---------------------------------------------------------------------------
// 3. Rain Shift Cascade & Polygon Rain Swap (matches TuskFish `rainSwap.ts`)
// ---------------------------------------------------------------------------

function isOutdoorTask(task) {
  if (task.tuskfish?.weatherExposure === 'exterior') return true;
  if (task.tuskfish?.weatherExposure === 'interior') return false;
  if (task.tuskfish?.isWeatherSensitive === true) return true;
  const trade = normalizeTrade(task.trade);
  return trade === 'roofing' || trade === 'landscaping' || trade === 'marine';
}

function isFixedInteriorBooking(task) {
  if (!isOutdoorTask(task)) return true;
  if (task.tuskfish?.status === 'booked' && task.tuskfish?.isWeatherSensitive !== true) return true;
  return false;
}

/**
 * Rain Shift Cascade across both Bigfin Squid scheduled tasks and TuskFish ServiceVisits.
 * Never shifts fixed-date interior bookings; cascades dependent tasks when outdoor work moves.
 */
export function computeRainShift({
  tasks = [],
  visits = [],
  fromDate,
  cascadeEndDate = null,
  daysToPush = 1,
  holidayDates = [],
  skipWeekends = true,
} = {}) {
  if (!isIsoDay(fromDate)) throw new Error('rainShift requires valid fromDate (YYYY-MM-DD)');
  const endDate = isIsoDay(cascadeEndDate) ? cascadeEndDate : addDaysToISO(fromDate, 6);
  const push = Math.max(1, Math.trunc(Number(daysToPush) || 1));

  const shiftDate = (day) => shiftIsoByWorkdays(day, push, { skipWeekends, holidayDates });

  const delayedVisitIds = [];
  const shiftedVisits = visits.map((v) => {
    if (v.status !== 'scheduled') return v;
    if (!isIsoDay(v.visitDate) || v.visitDate < fromDate || v.visitDate > endDate) return v;
    delayedVisitIds.push(v.id);
    const nextDate = shiftDate(v.visitDate);
    return {
      ...v,
      visitDate: nextDate,
      crewNotes: v.crewNotes ? `${v.crewNotes} [Rain-shifted from ${v.visitDate}]` : `Rain-shifted from ${v.visitDate}`,
    };
  });

  const taskMap = {};
  for (const t of tasks) taskMap[t.id] = { ...t };
  const shiftedTaskIds = new Set();
  const untouchedFixedTaskIds = [];

  for (const t of Object.values(taskMap)) {
    if (t.taskType === 'section') continue;
    if (t.status === 'Completed' || t.tuskfish?.status === 'cancelled') continue;
    const start = t.targetDateStart;
    if (!isIsoDay(start) || start < fromDate || start > endDate) continue;

    if (isFixedInteriorBooking(t)) {
      untouchedFixedTaskIds.push(t.id);
      continue;
    }

    const newStart = shiftDate(start);
    const calDelta = daysBetween(start, newStart);
    t.targetDateStart = newStart;
    if (isIsoDay(t.targetDateFinish)) {
      t.targetDateFinish = shiftDate(t.targetDateFinish);
    }
    if (t.tuskfish?.scheduledDate) {
      t.tuskfish = { ...t.tuskfish, scheduledDate: newStart };
    }
    shiftedTaskIds.add(t.id);

    if (calDelta !== 0) {
      const cascaded = cascadeTaskDates(taskMap, t.id, calDelta);
      for (const cid of cascaded) shiftedTaskIds.add(cid);
    }
  }

  return {
    shiftedTasks: [...shiftedTaskIds].map((id) => taskMap[id]),
    shiftedTaskIds: [...shiftedTaskIds],
    untouchedFixedTaskIds,
    shiftedVisits,
    delayedVisitIds,
  };
}

/**
 * Polygon Rain Swap: finds scheduled visits/tasks inside a rain-impacted lasso polygon
 * and ranks nearby interior-ready backlog tasks/jobs to swap into the crew/truck day.
 */
export function findPolygonRainSwaps({
  polygon = [],
  visits = [],
  tasks = [],
  sites = [],
  targetDate = null,
  maxRadiusMiles = 25,
} = {}) {
  const siteById = new Map(sites.map((s) => [s.id, s]));
  const impactedSiteIds = [];
  for (const s of sites) {
    if (typeof s.lat === 'number' && typeof s.lon === 'number' && isPointInLatLonPolygon({ lat: s.lat, lon: s.lon }, polygon)) {
      impactedSiteIds.push(s.id);
    }
  }
  const impactedSet = new Set(impactedSiteIds);

  const impactedVisitIds = visits
    .filter((v) => v.status === 'scheduled' && (!targetDate || v.visitDate === targetDate) && impactedSet.has(v.siteId))
    .map((v) => v.id);

  const impactedTaskIds = tasks
    .filter((t) => {
      if (t.taskType === 'section' || t.status === 'Completed') return false;
      if (targetDate && t.targetDateStart !== targetDate) return false;
      const sid = t.tuskfish?.siteId;
      return sid && impactedSet.has(sid);
    })
    .map((t) => t.id);

  let centroid = null;
  const pts = impactedSiteIds
    .map((id) => siteById.get(id))
    .filter((s) => s && typeof s.lat === 'number' && typeof s.lon === 'number');
  if (pts.length > 0) {
    centroid = {
      lat: pts.reduce((a, b) => a + b.lat, 0) / pts.length,
      lon: pts.reduce((a, b) => a + b.lon, 0) / pts.length,
    };
  } else if (polygon.length > 0) {
    centroid = {
      lat: polygon.reduce((a, b) => a + b.lat, 0) / polygon.length,
      lon: polygon.reduce((a, b) => a + b.lon, 0) / polygon.length,
    };
  }

  const indoorSwapCandidates = [];
  for (const t of tasks) {
    if (t.taskType === 'section' || t.status === 'Completed' || t.tuskfish?.status === 'cancelled') continue;
    if (isOutdoorTask(t) && !t.tuskfish?.interiorReadyShortNotice) continue;

    const matchedSite =
      (t.tuskfish?.siteId ? siteById.get(t.tuskfish.siteId) : null) ||
      sites.find(
        (s) =>
          (s.address && t.tuskfish?.siteAddress && s.address.toLowerCase() === t.tuskfish.siteAddress.toLowerCase()) ||
          (s.name && t.name && t.name.toLowerCase().includes(s.name.toLowerCase()))
      );
    const coords = matchedSite
      ? estimateSiteCoordinates(matchedSite)
      : t.tuskfish?.siteAddress
        ? estimateSiteCoordinates({ id: t.id, address: t.tuskfish.siteAddress })
        : null;
    const dist = centroid && coords ? Math.round(haversineMiles(centroid, coords) * 100) / 100 : 0;
    if (dist > maxRadiusMiles) continue;

    indoorSwapCandidates.push({
      taskId: t.id,
      projectId: t.tuskfish?.projectId || t.id,
      title: t.name,
      customerId: t.tuskfish?.customerId || '',
      siteId: matchedSite?.id || t.tuskfish?.siteId || '',
      siteName: matchedSite?.name || t.tuskfish?.siteName || t.name,
      siteAddress: matchedSite?.address || t.tuskfish?.siteAddress || '',
      distanceFromCentroidMiles: dist,
      status: t.tuskfish?.status || t.status,
      trade: t.trade || 'general',
    });
  }

  indoorSwapCandidates.sort((a, b) => a.distanceFromCentroidMiles - b.distanceFromCentroidMiles);

  return {
    impactedVisitIds,
    impactedTaskIds,
    impactedSiteIds,
    polygonCentroid: centroid,
    indoorSwapCandidates,
  };
}

// ---------------------------------------------------------------------------
// 4. Local RRULE Recurrence & Weather/Event Trigger Engine (`recurrence.ts`)
// ---------------------------------------------------------------------------

export function parseRRule(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  if (clean.startsWith('EVENT:')) {
    return {
      freq: 'SEASONAL',
      interval: 1,
      byDay: [],
      eventTrigger: clean.slice('EVENT:'.length).trim(),
      raw: String(raw || ''),
    };
  }
  const tokens = clean.split(';').map((t) => t.trim()).filter(Boolean);
  let freq = 'WEEKLY';
  let interval = 1;
  let byDay = [];
  let byMonthDay;
  let count;
  let until;

  for (const tok of tokens) {
    const [k, v = ''] = tok.split('=');
    if (k === 'FREQ' && ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'SEASONAL'].includes(v)) {
      freq = v;
    } else if (k === 'INTERVAL') {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 1) interval = Math.floor(n);
    } else if (k === 'BYDAY') {
      byDay = v.split(',').map((d) => DAY_CODES[d.trim()]).filter((n) => n !== undefined);
    } else if (k === 'BYMONTHDAY') {
      const d = Number(v);
      if (Number.isFinite(d) && d >= 1 && d <= 31) byMonthDay = d;
    } else if (k === 'COUNT') {
      const c = Number(v);
      if (Number.isFinite(c) && c >= 1) count = Math.floor(c);
    } else if (k === 'UNTIL') {
      if (isIsoDay(v)) until = v;
      else if (/^\d{8}/.test(v)) until = `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
    }
  }

  return { freq, interval, byDay, byMonthDay, count, until, raw: String(raw || '') };
}

function matchesRRuleDate(rule, anchorIso, dateIso) {
  if (dateIso < anchorIso) return false;
  if (rule.until && dateIso > rule.until) return false;
  const anchor = isoToDate(anchorIso);
  const target = isoToDate(dateIso);
  if (!anchor || !target) return false;

  const diffDays = Math.round((target.getTime() - anchor.getTime()) / 86_400_000);
  if (rule.freq === 'DAILY') return diffDays % rule.interval === 0;

  if (rule.freq === 'WEEKLY' || rule.freq === 'BIWEEKLY') {
    const stepWeeks = rule.freq === 'BIWEEKLY' ? rule.interval * 2 : rule.interval;
    const anchorSun = new Date(anchor.getTime() - anchor.getUTCDay() * 86_400_000);
    const targetSun = new Date(target.getTime() - target.getUTCDay() * 86_400_000);
    const diffWeeks = Math.round((targetSun.getTime() - anchorSun.getTime()) / (7 * 86_400_000));
    if (diffWeeks % stepWeeks !== 0) return false;
    const allowedDays = rule.byDay.length > 0 ? rule.byDay : [anchor.getUTCDay()];
    return allowedDays.includes(target.getUTCDay());
  }

  if (rule.freq === 'MONTHLY' || rule.freq === 'SEASONAL') {
    const monthStep = rule.freq === 'SEASONAL' ? rule.interval * 3 : rule.interval;
    const monthDiff = (target.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + (target.getUTCMonth() - anchor.getUTCMonth());
    if (monthDiff < 0 || monthDiff % monthStep !== 0) return false;
    const desiredDay = rule.byMonthDay ?? anchor.getUTCDate();
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    return target.getUTCDate() === Math.min(desiredDay, lastDay);
  }
  return false;
}

export function generateRecurringVisits(schedules = [], rangeStartIso, rangeEndIso, existingVisits = []) {
  const existingKeys = new Set(existingVisits.map((v) => `${v.scheduleId}::${v.visitDate}`));
  const generated = [];

  for (const sched of schedules) {
    if (!sched?.active) continue;
    const rule = parseRRule(sched.rrule);
    if (rule.eventTrigger || String(sched.rrule || '').toUpperCase().startsWith('EVENT:')) continue;

    let countGenerated = existingVisits.filter((v) => v.scheduleId === sched.id).length;
    let cursor = rangeStartIso;
    let safety = 0;

    while (cursor <= rangeEndIso && safety < 1500) {
      safety++;
      if (rule.count !== undefined && countGenerated >= rule.count) break;
      const anchor = sched.nextDueDate || rangeStartIso;
      if (matchesRRuleDate(rule, anchor, cursor)) {
        const key = `${sched.id}::${cursor}`;
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          countGenerated++;
          generated.push({
            id: `visit-${sched.id}-${cursor}`,
            scheduleId: sched.id,
            siteId: sched.siteId || '',
            siteName: sched.siteName || sched.title || '',
            customerId: sched.customerId || '',
            title: sched.title || 'Scheduled Service Visit',
            trade: sched.trade || 'general',
            dayZoneId: sched.dayZoneId || '',
            visitDate: cursor,
            triggerType: 'rrule',
            triggerEventName: '',
            status: 'scheduled',
            completedChecklist: [],
            checklist: Array.isArray(sched.checklist) ? sched.checklist : [],
            hoursSpent: 0,
            estimatedHours: Number(sched.estimatedHours) || 1,
            rate: sched.billingMode === 'time_and_materials' ? (sched.hourlyRate || 0) : (sched.perVisitRate || 0),
            extraItems: [],
            crewNotes: sched.crewNotes || '',
          });
        }
      }
      cursor = addDaysToISO(cursor, 1);
    }
  }

  return generated;
}

export function triggerEventVisits({ schedules = [], eventCode, eventLabel = '', visitDate = today(), existingVisits = [] } = {}) {
  const code = String(eventCode || '').trim().toUpperCase();
  if (!code) return [];
  const existingKeys = new Set(
    existingVisits.map((v) => `${v.scheduleId}::${v.visitDate}::${String(v.triggerEventName || '').toUpperCase()}`)
  );
  const created = [];

  for (const sched of schedules) {
    if (!sched?.active) continue;
    const rule = parseRRule(sched.rrule);
    const trig = String(sched.triggerEvent || rule.eventTrigger || '').trim().toUpperCase();
    if (!trig || trig !== code) continue;
    const key = `${sched.id}::${visitDate}::${code}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);

    created.push({
      id: `visit-${sched.id}-${visitDate}-${code.toLowerCase()}`,
      scheduleId: sched.id,
      siteId: sched.siteId || '',
      siteName: sched.siteName || sched.title || '',
      customerId: sched.customerId || '',
      title: sched.title || eventLabel || code,
      trade: sched.trade || 'landscaping',
      dayZoneId: sched.dayZoneId || '',
      visitDate,
      triggerType: 'weather_event',
      triggerEventName: eventLabel || code,
      status: 'scheduled',
      completedChecklist: [],
      checklist: Array.isArray(sched.checklist) ? sched.checklist : [],
      hoursSpent: 0,
      estimatedHours: Number(sched.estimatedHours) || 1,
      rate: sched.billingMode === 'time_and_materials' ? (sched.hourlyRate || 0) : (sched.perVisitRate || 0),
      extraItems: [],
      crewNotes: sched.crewNotes || '',
    });
  }

  return created;
}

// ---------------------------------------------------------------------------
// 5. Calendar Range Summary & Earliest Available Slot Finder
// ---------------------------------------------------------------------------

export function buildScheduleCalendarRange({
  tasks = [],
  visits = [],
  trucks = [],
  crew = [],
  vendors = [],
  startDate = today(),
  endDate = addDaysToISO(today(), 13),
  holidayDates = [],
} = {}) {
  const holidaySet = new Set(holidayDates);
  const days = {};
  let cursor = startDate;
  let guard = 0;

  while (cursor <= endDate && guard < 366) {
    guard++;
    days[cursor] = {
      date: cursor,
      isHoliday: holidaySet.has(cursor),
      tasks: [],
      visits: [],
      byTruck: {},
      byCrew: {},
      byTrade: {},
    };
    cursor = addDaysToISO(cursor, 1);
  }

  for (const t of tasks) {
    if (t.taskType === 'section') continue;
    const s = t.dateStarted || t.targetDateStart;
    if (!isIsoDay(s)) continue;
    const e = (t.dateFinished || t.targetDateFinish) >= s ? (t.dateFinished || t.targetDateFinish) : s;
    const cStart = s < startDate ? startDate : s;
    const cEnd = e > endDate ? endDate : e;
    let d = cStart;
    let inner = 0;
    while (d <= cEnd && inner < 366) {
      inner++;
      const bucket = days[d];
      if (bucket) {
        bucket.tasks.push(t);
        const truckId = t.tuskfish?.assignedTruckId;
        if (truckId) {
          bucket.byTruck[truckId] = bucket.byTruck[truckId] || [];
          bucket.byTruck[truckId].push(t.id);
        }
        for (const cid of t.tuskfish?.assignedCrewIds || []) {
          bucket.byCrew[cid] = bucket.byCrew[cid] || [];
          bucket.byCrew[cid].push(t.id);
        }
        const tr = t.trade || 'general';
        bucket.byTrade[tr] = bucket.byTrade[tr] || [];
        bucket.byTrade[tr].push(t.id);
      }
      d = addDaysToISO(d, 1);
    }
  }

  for (const v of visits) {
    if (isIsoDay(v.visitDate) && days[v.visitDate]) {
      days[v.visitDate].visits.push(v);
    }
  }

  const conflicts = detectScheduleConflicts([...tasks, ...visits], { crew, trucks, vendors });

  return {
    schema: SCHEMAS.SCHEDULE_CALENDAR,
    startDate,
    endDate,
    days,
    conflicts,
    conflictCount: conflicts.length,
  };
}

/**
 * Find the earliest conflict-free scheduling slot(s) for a new job/work-order
 * across active trucks, crew members, or a vendor.
 */
export function findAvailableScheduleSlots({
  tasks = [],
  trucks = [],
  durationDays = 1,
  estimatedHoursPerDay = 4,
  requiredSkills = [],
  truckId = null,
  crewMemberIds = [],
  vendorId = null,
  startAfter = today(),
  maxSearchDays = 30,
  maxSlots = 3,
  skipWeekends = true,
  holidayDates = [],
} = {}) {
  const dur = Math.max(1, Math.trunc(Number(durationDays) || 1));
  const reqSkills = requiredSkills.map(normalizeTrade);
  const holidays = new Set(holidayDates);

  const candidateTrucks = truckId
    ? trucks.filter((t) => t.id === truckId && t.active !== false)
    : trucks.filter((t) => {
        if (t.active === false) return false;
        if (reqSkills.length === 0) return true;
        const tSkills = (t.skills || t.trades || []).map(normalizeTrade);
        return tSkills.length === 0 || reqSkills.every((r) => tSkills.includes(r));
      });

  const targets = candidateTrucks.length > 0 ? candidateTrucks : [{ id: truckId || null, name: 'Any', maxHoursPerDay: 8, crewMemberIds }];
  const slots = [];

  for (const truck of targets) {
    let cursor = startAfter;
    for (let offset = 0; offset < maxSearchDays && slots.length < maxSlots; offset++) {
      const start = nextWorkDay(cursor, { skipWeekends, holidayDates });
      const end = dur > 1 ? shiftIsoByWorkdays(start, dur - 1, { skipWeekends, holidayDates }) : start;
      cursor = addDaysToISO(start, 1);
      if (holidays.has(start)) continue;

      const probe = {
        id: '__slot_probe__',
        name: 'Proposed Job',
        taskType: 'task',
        status: 'Not Started',
        targetDateStart: start,
        targetDateFinish: end,
        vendorId: vendorId || null,
        tuskfish: {
          status: 'booked',
          assignedTruckId: truck.id || null,
          assignedCrewIds: crewMemberIds.length > 0 ? crewMemberIds : (truck.crewMemberIds || []),
          estimatedHours: estimatedHoursPerDay,
        },
      };

      const conflicts = detectScheduleConflicts([...tasks, probe], { trucks });
      const hitsProbe = conflicts.some((c) => c.itemId === '__slot_probe__' || c.otherItemId === '__slot_probe__');
      if (!hitsProbe) {
        slots.push({
          startDate: start,
          endDate: end,
          durationDays: dur,
          truckId: truck.id || null,
          truckName: truck.name || null,
          crewMemberIds: probe.tuskfish.assignedCrewIds,
        });
      }
    }
  }

  return slots.sort((a, b) => a.startDate.localeCompare(b.startDate)).slice(0, maxSlots);
}
