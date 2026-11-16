/* ═══════════════════════════════════════════════════════════════
   Starter Templates — Bigfin Squid Project Management
   Sample/template builders for helpful empty states
   ═══════════════════════════════════════════════════════════════ */

import { addDaysToISO, today } from './dateUtils.js';

export function buildRenovationStarterData() {
  const start = today();
  const sec1Id = crypto.randomUUID ? crypto.randomUUID() : `sec-1-${Date.now()}`;
  const sec2Id = crypto.randomUUID ? crypto.randomUUID() : `sec-2-${Date.now()}`;
  const t1Id = crypto.randomUUID ? crypto.randomUUID() : `task-1-${Date.now()}`;
  const t2Id = crypto.randomUUID ? crypto.randomUUID() : `task-2-${Date.now()}`;
  const t3Id = crypto.randomUUID ? crypto.randomUUID() : `task-3-${Date.now()}`;
  const t4Id = crypto.randomUUID ? crypto.randomUUID() : `task-4-${Date.now()}`;

  const owner1Id = crypto.randomUUID ? crypto.randomUUID() : `own-1-${Date.now()}`;
  const vendor1Id = crypto.randomUUID ? crypto.randomUUID() : `ven-1-${Date.now()}`;

  const owners = [
    {
      id: owner1Id,
      name: 'Gavin',
      email: 'gavin@example.com',
      phone: '808-555-0142',
      notes: 'Project Lead',
    },
  ];

  const vendors = [
    {
      id: vendor1Id,
      company: 'Pacific Island Builders',
      name: 'Kai Nakamura',
      category: 'General Contractor',
      phone: '808-555-0199',
      email: 'kai@pacificbuilders.example.com',
      address: 'Kailua-Kona, HI',
      accountNumber: 'PIB-104',
      notes: 'Primary framing and inspection contact',
      interactions: [],
    },
  ];

  const tasks = [
    {
      id: sec1Id,
      parentId: null,
      order: 0,
      name: '1. Planning & Permits',
      taskType: 'section',
      status: 'In Progress',
      percentComplete: 50,
      notes: 'Initial site measurements, drawings, and county permits',
      supplies: [],
    },
    {
      id: t1Id,
      parentId: sec1Id,
      order: 0,
      name: 'Site inspection & scope checklist',
      taskType: 'task',
      status: 'Completed',
      percentComplete: 100,
      targetDateStart: addDaysToISO(start, -7),
      targetDateFinish: addDaysToISO(start, -2),
      dateStarted: addDaysToISO(start, -7),
      dateFinished: addDaysToISO(start, -2),
      duration: 5,
      ownerId: owner1Id,
      vendorId: vendor1Id,
      isMilestone: true,
      milestoneText: 'Site scope approved',
      notes: 'Initial walkthrough complete',
      supplies: [],
    },
    {
      id: t2Id,
      parentId: sec1Id,
      order: 1,
      name: 'Submit electrical & plumbing permit packet',
      taskType: 'task',
      status: 'In Progress',
      percentComplete: 40,
      dependsOnTaskId: t1Id,
      dependency: 'Site inspection & scope checklist',
      targetDateStart: addDaysToISO(start, -1),
      targetDateFinish: addDaysToISO(start, 6),
      dateStarted: addDaysToISO(start, -1),
      duration: 7,
      ownerId: owner1Id,
      vendorId: vendor1Id,
      notes: 'Include panel upgrade load calculation',
      supplies: [
        { id: `sup-1-${Date.now()}`, name: '200A Main Breaker Panel', qty: '1', cost: 420, checkedOff: false },
      ],
    },
    {
      id: sec2Id,
      parentId: null,
      order: 1,
      name: '2. Interior & Mechanical',
      taskType: 'section',
      status: 'Not Started',
      percentComplete: 0,
      notes: 'Rough-in mechanical, HVAC, and interior finishes',
      supplies: [],
    },
    {
      id: t3Id,
      parentId: sec2Id,
      order: 0,
      name: 'Order mini-split AC condenser & line sets',
      taskType: 'task',
      status: 'Not Started',
      percentComplete: 0,
      targetDateStart: addDaysToISO(start, 2),
      targetDateFinish: addDaysToISO(start, 9),
      duration: 7,
      ownerId: owner1Id,
      vendorId: vendor1Id,
      isHardware: true,
      hardwareText: 'Mini-split HVAC system ordered',
      supplies: [
        { id: `sup-2-${Date.now()}`, name: 'Insulated Copper Line Set (50ft)', qty: '2', cost: 185, checkedOff: false },
      ],
    },
    {
      id: t4Id,
      parentId: sec2Id,
      order: 1,
      name: 'Rough-in AC pads & exterior conduit',
      taskType: 'task',
      status: 'Not Started',
      percentComplete: 0,
      dependsOnTaskId: t3Id,
      dependency: 'Order mini-split AC condenser & line sets',
      targetDateStart: addDaysToISO(start, 10),
      targetDateFinish: addDaysToISO(start, 16),
      duration: 6,
      ownerId: owner1Id,
      vendorId: vendor1Id,
      supplies: [],
    },
  ];

  const maintenance = [
    {
      id: `maint-1-${Date.now()}`,
      description: 'Baseline roof & moisture inspection passed',
      dateOfRepair: addDaysToISO(start, -2),
      dateWhenFixed: addDaysToISO(start, -2),
      isMilestone: true,
      milestoneText: 'Baseline inspection passed',
      sectionName: '1. Planning & Permits',
      sectionId: sec1Id,
      notes: 'No structural moisture detected in lanai rafters.',
    },
  ];

  return { tasks, vendors, owners, maintenance };
}

export const EVENT_LOG_TEMPLATES = [
  {
    label: '🏆 Permit / Inspection Milestone',
    data: {
      isMilestone: true,
      milestoneText: 'County Rough-In Inspection Passed',
      description: 'Inspector signed off on framing and electrical rough-in.',
      notes: 'Permit card signed and archived.',
    },
  },
  {
    label: '🔧 Repair / Fix Entry',
    data: {
      isMilestone: false,
      description: 'Replaced corroded shut-off valve under kitchen sink',
      notes: 'Quarter-turn brass ball valve installed; leak test passed.',
    },
  },
  {
    label: '📦 New Hardware Installation',
    data: {
      isMilestone: false,
      newInstallation: true,
      description: 'Installed smart thermostat & surge protector',
      notes: 'Verified Wi-Fi telemetry and breaker label.',
    },
  },
];

export const VENDOR_SAMPLE = {
  company: 'Aloha Plumbing & Mechanical',
  name: 'Elena Kealoha',
  category: 'Plumbing & HVAC',
  phone: '808-555-0188',
  email: 'service@alohamechanical.example.com',
  address: 'Hilo, HI',
  accountNumber: 'AM-204',
  notes: 'Licensed plumber and HVAC technician',
};

export const OWNER_SAMPLE = {
  name: 'Gavin',
  email: 'gavin@example.com',
  phone: '808-555-0142',
  notes: 'Homeowner & Project Coordinator',
};
