/**
 * Silent TuskFish / Bay Scallop / Bigfin Squid Shared Integration Contract.
 *
 * Keeps all cross-app hooks, schemas, trade mappings, and security allowlists
 * strictly programmatic (zero visible UI in the standalone homeowner edition).
 */

export const APP_ID = 'bigfin-squid';
export const API_VERSION = '1.0.0';
export const BRIDGE_CHANNEL = 'tripo-bridge-v1';
export const BROADCAST_CHANNEL_NAME = 'tripofisch-building-bridge-v1';

export const SCHEMAS = {
  API: 'bigfin-squid-api-v1',
  SNAPSHOT: 'bigfin-squid-snapshot-v1',
  RFP: 'tuskfish-rfp-v1',
  SCALLOP_TAKEOFF: 'tuskfish-takeoff-v1',
  SCALLOP_PLAN: 'glb-floorplan',
  DISPATCH_PLAN: 'tuskfish-dispatch-plan-v1',
  SCHEDULE_CALENDAR: 'tuskfish-schedule-calendar-v1',
};

export const META_KEYS = {
  SCALLOP_TAKEOFF: 'scallop_takeoff_v1',
  DISPATCH_FLEET: 'dispatch_fleet_v1',
  DISPATCH_PLANS: 'dispatch_plans_v1',
  RECURRING_SCHEDULES: 'recurring_schedules_v1',
  SERVICE_VISITS: 'service_visits_v1',
  DAY_ZONES: 'day_zones_v1',
  TUSKFISH_CONTEXT: 'tuskfish_context_v1',
};

export const DEFAULT_ALLOWED_ORIGINS = [
  'https://tuskfish.us',
  'https://www.tuskfish.us',
  'https://floorplan.11mosswood.us',
  'https://projectmanager.11mosswood.us',
  'https://floorplan.tripofisch.com',
  'https://projectmanager.tripofisch.com',
  'https://tuskfish.tripofisch.com',
  'https://tripofisch.com',
  'https://www.tripofisch.com',
];

export const TRADE_METADATA = {
  electrical: { id: 'electrical', label: 'Electrical', order: 1, category: 'Electrical' },
  plumbing: { id: 'plumbing', label: 'Plumbing', order: 2, category: 'Plumbing' },
  hvac: { id: 'hvac', label: 'HVAC & Mechanical', order: 3, category: 'HVAC' },
  drywall: { id: 'drywall', label: 'Drywall & Walls', order: 4, category: 'Drywall' },
  'trim-carpentry': { id: 'trim-carpentry', label: 'Trim & Carpentry', order: 5, category: 'Carpentry' },
  painting: { id: 'painting', label: 'Painting', order: 6, category: 'Painting' },
  flooring: { id: 'flooring', label: 'Flooring', order: 7, category: 'Flooring' },
  roofing: { id: 'roofing', label: 'Roofing & Exterior', order: 8, category: 'Roofing' },
  landscaping: { id: 'landscaping', label: 'Landscaping & Grounds', order: 9, category: 'Landscaping' },
  marine: { id: 'marine', label: 'Marine & Vessel', order: 10, category: 'Marine' },
  handyman: { id: 'handyman', label: 'Handyman & Service', order: 11, category: 'Handyman' },
  general: { id: 'general', label: 'General & Coordination', order: 99, category: 'General Contractor' },
};

const TRADE_ALIASES = {
  paint: 'painting',
  painter: 'painting',
  painting: 'painting',
  residential: 'painting',
  commercial: 'painting',
  drywall: 'drywall',
  sheetrock: 'drywall',
  trim: 'trim-carpentry',
  carpentry: 'trim-carpentry',
  'trim-carpentry': 'trim-carpentry',
  trimcarpentry: 'trim-carpentry',
  millwork: 'trim-carpentry',
  floor: 'flooring',
  flooring: 'flooring',
  tile: 'flooring',
  electric: 'electrical',
  electrical: 'electrical',
  electrician: 'electrical',
  plumb: 'plumbing',
  plumbing: 'plumbing',
  plumber: 'plumbing',
  hvac: 'hvac',
  mechanical: 'hvac',
  ac: 'hvac',
  cooling: 'hvac',
  heating: 'hvac',
  roof: 'roofing',
  roofing: 'roofing',
  landscape: 'landscaping',
  landscaping: 'landscaping',
  lawn: 'landscaping',
  irrigation: 'landscaping',
  snow: 'landscaping',
  marine: 'marine',
  vessel: 'marine',
  boat: 'marine',
  handyman: 'handyman',
  maintenance: 'handyman',
  service: 'handyman',
  general: 'general',
  gc: 'general',
  'general contractor': 'general',
};

/**
 * Normalize trade strings from Bay Scallop, TuskFish, or free-text vendor categories.
 */
export function normalizeTrade(raw) {
  if (!raw) return 'general';
  const cleaned = String(raw).trim().toLowerCase().replace(/[_\s]+/g, ' ');
  if (TRADE_ALIASES[cleaned]) return TRADE_ALIASES[cleaned];
  const compact = cleaned.replace(/[\s-]+/g, '');
  if (TRADE_ALIASES[compact]) return TRADE_ALIASES[compact];
  for (const [alias, canonical] of Object.entries(TRADE_ALIASES)) {
    if (alias.length >= 4 && cleaned.includes(alias)) return canonical;
  }
  return cleaned.replace(/\s+/g, '-') || 'general';
}

export function extractVendorTrades(vendor) {
  const out = new Set();
  if (Array.isArray(vendor?.trades)) {
    for (const t of vendor.trades) {
      if (t) out.add(normalizeTrade(t));
    }
  }
  if (vendor?.category) {
    for (const part of String(vendor.category).split(/[,/&]+/)) {
      const trimmed = part.trim();
      if (trimmed) out.add(normalizeTrade(trimmed));
    }
  }
  if (out.size === 0) out.add('general');
  return [...out];
}

/**
 * Map TuskFish ProjectStatus ('lead'|'proposed'|'booked'|'in-progress'|'on-hold'|'complete'|'cancelled')
 * into Bigfin Squid's standard task status values.
 */
export function mapTuskFishStatusToSquid(tfStatus) {
  const s = String(tfStatus || '').trim().toLowerCase();
  switch (s) {
    case 'in-progress':
    case 'in_progress':
    case 'active':
      return 'In Progress';
    case 'complete':
    case 'completed':
      return 'Completed';
    case 'on-hold':
    case 'on_hold':
    case 'rain_delayed':
    case 'cancelled':
    case 'skipped':
      return 'On Hold';
    case 'lead':
    case 'proposed':
    case 'booked':
    case 'scheduled':
    case 'backlog':
    default:
      return 'Not Started';
  }
}

export function mapSquidStatusToTuskFish(squidStatus, existingTfStatus = null) {
  const s = String(squidStatus || '').trim().toLowerCase();
  if (s === 'completed') return 'complete';
  if (s === 'in progress') return 'in-progress';
  if (s === 'on hold') return existingTfStatus === 'cancelled' ? 'cancelled' : 'on-hold';
  if (existingTfStatus && ['lead', 'proposed', 'booked'].includes(existingTfStatus)) {
    return existingTfStatus;
  }
  return 'booked';
}

/**
 * Check whether an incoming postMessage origin is trusted for co-installed IPC.
 */
export function isTrustedOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false;
  if (typeof window !== 'undefined' && window.location?.origin && origin === window.location.origin) {
    return true;
  }

  // Local dev / Electron co-installed origins
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }
  // Electron file:// shell when co-installed locally (null origin only if explicitly opted in)
  const cfg = typeof window !== 'undefined' ? window.__TUSKFISH_CONFIG__ : null;
  if (origin === 'null' && cfg?.allowFileOrigin === true) {
    return true;
  }

  if (DEFAULT_ALLOWED_ORIGINS.includes(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.tripofisch\.com$/i.test(origin)) return true;

  if (Array.isArray(cfg?.allowedOrigins)) {
    for (const allowed of cfg.allowedOrigins) {
      if (allowed === origin) return true;
    }
  }
  return false;
}

const HOOK_CALLBACK_MAP = {
  'squid-ready': 'onSquidReady',
  'project-updated': 'onProjectUpdated',
  'task-created': 'onTaskCreated',
  'task-updated': 'onTaskUpdated',
  'task-deleted': 'onTaskDeleted',
  'vendor-created': 'onVendorCreated',
  'vendor-updated': 'onVendorUpdated',
  'vendor-deleted': 'onVendorDeleted',
  'vendor-synced': 'onVendorSynced',
  'vendor-interaction': 'onVendorInteraction',
  'maintenance-created': 'onMaintenanceCreated',
  'scallop-takeoff-imported': 'onTakeoffImported',
  'dispatch-planned': 'onDispatchPlanned',
  'schedule-changed': 'onScheduleChanged',
  'contractor-scope-requested': 'onContractorScope',
};

/**
 * Silent programmatic hook dispatcher — mirrors Bay Scallop's `dispatchTuskFishHook`
 * pattern without rendering any visible UI.
 */
export function dispatchTuskFishHook(action, detail = {}) {
  const payload = {
    source: APP_ID,
    apiVersion: API_VERSION,
    action,
    timestamp: new Date().toISOString(),
    ...detail,
  };

  let hookResult;
  if (typeof window !== 'undefined') {
    const hookMap = window.__TUSKFISH_HOOKS__;
    if (hookMap && typeof hookMap === 'object') {
      const named = HOOK_CALLBACK_MAP[action];
      try {
        if (named && typeof hookMap[named] === 'function') {
          hookResult = hookMap[named](payload);
        } else if (typeof hookMap.onEvent === 'function') {
          hookResult = hookMap.onEvent(action, payload);
        }
      } catch (err) {
        console.warn(`[Bigfin Squid] TuskFish hook "${action}" threw:`, err);
      }
    }

    if (typeof CustomEvent !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try {
        window.dispatchEvent(new CustomEvent(`tuskfish:${action}`, { detail: payload }));
        window.dispatchEvent(new CustomEvent(`bigfin-squid:${action}`, { detail: payload }));
      } catch (_) {
        // Ignore non-browser environments
      }
    }
  }

  return { dispatched: true, action, detail: payload, hookResult };
}
