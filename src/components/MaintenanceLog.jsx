import React, { useState, useMemo, useCallback } from 'react';
import { today, formatDate } from '../utils/dateUtils.js';
import { getLeafTasks } from '../utils/treeUtils.js';
import { EVENT_LOG_TEMPLATES } from '../utils/starterTemplates.js';
import EmptyState from './EmptyState.jsx';

const EMPTY_ENTRY = {
  description: '',
  taskId: '',
  dateOfRepair: today(),
  dateWhenFixed: today(),
  newInstallation: false,
  newInstallationDate: '',
  notes: '',
  isMilestone: false,
  milestoneText: '',
  sectionName: '',
  sectionId: '',
};

export default function MaintenanceLog({ entries = [], onAdd, onUpdate, onDelete, tasks = [], readOnly = false }) {
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState({ ...EMPTY_ENTRY });
  const [collapsedSections, setCollapsedSections] = useState(new Set());

  /* Section tasks from project (top-level sections) */
  const sectionTasks = useMemo(
    () => tasks.filter(t => !t.parentId && t.taskType === 'section'),
    [tasks]
  );

  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const leafTasks = useMemo(() => getLeafTasks(tasks), [tasks]);

  /* Task name lookup in O(1) */
  const getTaskName = useCallback(
    (taskId) => {
      if (!taskId) return '—';
      const t = taskById.get(taskId);
      return t ? t.name : '—';
    },
    [taskById]
  );

  /* Sort entries newest first */
  const sorted = useMemo(() => {
    // 1. Map manual entries (from maintenance.json)
    const manual = entries.map(e => ({ ...e, isDerived: false }));

    // 2. Map derived entries from completed tasks (O(1) per hop with cycle guard)
    const getSectionName = (taskId, visited = new Set()) => {
      if (!taskId || visited.has(taskId)) return '';
      visited.add(taskId);
      const t = taskById.get(taskId);
      if (!t) return '';
      if (!t.parentId) return t.name;
      return getSectionName(t.parentId, visited);
    };

    const derived = [];
    tasks.forEach(t => {
      if (t.status === 'Completed' && (t.isMilestone || t.isHardware)) {
        const secName = getSectionName(t.id);
        const secId = t.parentId || '';
        const dateStr = t.dateFinished || t.targetDateFinish || today();

        if (t.isMilestone) {
          derived.push({
            id: `derived-milestone-${t.id}`,
            description: t.milestoneText || `Milestone achieved: ${t.name}`,
            taskId: t.id,
            dateOfRepair: dateStr,
            dateWhenFixed: dateStr,
            newInstallation: false,
            newInstallationDate: '',
            notes: t.notes || '',
            isMilestone: true,
            milestoneText: t.milestoneText || '',
            sectionName: secName,
            sectionId: secId,
            isDerived: true
          });
        }

        if (t.isHardware) {
          derived.push({
            id: `derived-hardware-${t.id}`,
            description: t.hardwareText || `Hardware installed for ${t.name}`,
            taskId: t.id,
            dateOfRepair: dateStr,
            dateWhenFixed: dateStr,
            newInstallation: true,
            newInstallationDate: dateStr,
            notes: t.notes || '',
            isMilestone: false,
            milestoneText: '',
            sectionName: secName,
            sectionId: secId,
            isDerived: true
          });
        }
      }
    });

    // 3. Combine and sort
    const all = [...manual, ...derived];
    return all.sort((a, b) => (b.dateOfRepair || '').localeCompare(a.dateOfRepair || ''));
  }, [entries, tasks, taskById]);

  /* Group entries by section */
  const sections = useMemo(() => {
    const map = new Map();
    for (const entry of sorted) {
      const key = entry.sectionName || 'General';
      if (!map.has(key)) map.set(key, { name: key, repairs: [], milestones: [] });
      if (entry.isMilestone) map.get(key).milestones.push(entry);
      else map.get(key).repairs.push(entry);
    }
    const projectOrder = sectionTasks.map(s => s.name);
    return [...map.values()].sort((a, b) => {
      if (a.name === 'General') return 1;
      if (b.name === 'General') return -1;
      const ai = projectOrder.indexOf(a.name);
      const bi = projectOrder.indexOf(b.name);
      if (ai === -1 && bi === -1) return a.name.localeCompare(b.name);
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
  }, [sorted, sectionTasks]);

  /* Form field change */
  function setField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  /* Open add form */
  function openAdd() {
    setForm({ ...EMPTY_ENTRY, dateOfRepair: today(), dateWhenFixed: today() });
    setEditId(null);
    setShowForm(true);
  }

  /* Open edit */
  function openEdit(entry) {
    setForm({
      description: entry.description || '',
      taskId: entry.taskId || '',
      dateOfRepair: entry.dateOfRepair || '',
      dateWhenFixed: entry.dateWhenFixed || '',
      newInstallation: entry.newInstallation || false,
      newInstallationDate: entry.newInstallationDate || '',
      notes: entry.notes || '',
      isMilestone: entry.isMilestone || false,
      milestoneText: entry.milestoneText || '',
      sectionName: entry.sectionName || '',
      sectionId: entry.sectionId || '',
    });
    setEditId(entry.id);
    setShowForm(true);
  }

  /* Submit */
  async function handleSubmit(e) {
    e.preventDefault();
    try {
      if (editId) {
        if (onUpdate) await onUpdate(editId, form);
      } else {
        if (onAdd) await onAdd(form);
      }
      setShowForm(false);
      setEditId(null);
      setForm({ ...EMPTY_ENTRY });
    } catch (err) {
      console.error('Maintenance save failed:', err);
    }
  }

  /* Delete */
  async function handleDelete(id) {
    if (!window.confirm('Delete this maintenance entry?')) return;
    try {
      if (onDelete) await onDelete(id);
    } catch (err) {
      console.error('Maintenance delete failed:', err);
    }
  }

  /* Cancel */
  function handleCancel() {
    setShowForm(false);
    setEditId(null);
    setForm({ ...EMPTY_ENTRY });
  }

  /* Toggle section collapse */
  function toggleSection(name) {
    setCollapsedSections(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  }

  return (
    <div>
      {/* Header */}
      <div className="section-header view-header-row">
        <h2 className="section-title" style={{ marginBottom: 0 }}>📝 Event Log &amp; Milestones</h2>
        {!readOnly && <button type="button" className="btn btn-primary btn-md" onClick={openAdd}>+ Add Entry</button>}
      </div>

      {/* Add/Edit Form */}
      {showForm && (
        <div className="glass-panel fade-in-up" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
          <h3 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '1rem' }}>
            {editId ? 'Edit Entry' : 'New Event Entry'}
          </h3>
          <form className="modal-form" onSubmit={handleSubmit}>

            {/* Milestone toggle */}
            <div className="form-checkbox-row" style={{ marginBottom: '0.75rem' }}>
              <input type="checkbox" className="form-checkbox" id="formIsMilestone"
                checked={form.isMilestone} onChange={e => setField('isMilestone', e.target.checked)} />
              <label htmlFor="formIsMilestone" className="form-label" style={{ marginBottom: 0, color: 'var(--accent-gold, #f5c842)' }}>
                🏆 This is a Project Milestone
              </label>
            </div>

            {form.isMilestone ? (
              <div className="form-group fade-in-up" style={{ padding: '0.75rem 1rem', background: 'rgba(245,200,66,0.08)', border: '1px solid rgba(245,200,66,0.3)', borderRadius: '8px', marginBottom: '0.75rem' }}>
                <label className="form-label" style={{ color: 'var(--accent-gold, #f5c842)' }}>Milestone Achievement Text</label>
                <input className="form-input" type="text" value={form.milestoneText}
                  onChange={e => setField('milestoneText', e.target.value)}
                  placeholder='e.g. "AC Pads ready for Units"' required />
              </div>
            ) : (
              <div className="form-group">
                <label className="form-label">Description</label>
                <textarea className="form-textarea" value={form.description}
                  onChange={e => setField('description', e.target.value)} required />
              </div>
            )}

            {/* Section */}
            <div className="form-group">
              <label className="form-label">Area / Section</label>
              <select className="form-select" value={form.sectionName}
                onChange={e => {
                  const sec = sectionTasks.find(s => s.name === e.target.value);
                  setField('sectionName', e.target.value);
                  setField('sectionId', sec?.id || '');
                }}>
                <option value="">General</option>
                {sectionTasks.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
              </select>
            </div>

            {/* Linked Task */}
            <div className="form-group">
              <label className="form-label">Linked Task</label>
              <select className="form-select" value={form.taskId} onChange={e => setField('taskId', e.target.value)}>
                <option value="">None</option>
                {leafTasks.map(t => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Date of Repair</label>
                <input type="date" className="form-input" value={form.dateOfRepair} onChange={e => setField('dateOfRepair', e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label">Date When Fixed</label>
                <input type="date" className="form-input" value={form.dateWhenFixed} onChange={e => setField('dateWhenFixed', e.target.value)} />
              </div>
            </div>

            {!form.isMilestone && (
              <>
                <div className="form-checkbox-row">
                  <input type="checkbox" className="form-checkbox" id="newInstallation"
                    checked={form.newInstallation} onChange={e => setField('newInstallation', e.target.checked)} />
                  <label htmlFor="newInstallation" className="form-label" style={{ marginBottom: 0 }}>New Installation</label>
                </div>
                {form.newInstallation && (
                  <div className="form-group fade-in-up">
                    <label className="form-label">Installation Date</label>
                    <input type="date" className="form-input" value={form.newInstallationDate} onChange={e => setField('newInstallationDate', e.target.value)} />
                  </div>
                )}
              </>
            )}

            <div className="form-group">
              <label className="form-label">Notes</label>
              <textarea className="form-textarea" value={form.notes} onChange={e => setField('notes', e.target.value)} />
            </div>

            <div className="modal-actions">
              <button type="button" className="btn btn-ghost btn-md" onClick={handleCancel}>Cancel</button>
              <button type="submit" className="btn btn-primary btn-md">{editId ? 'Save Changes' : 'Add Entry'}</button>
            </div>
          </form>
        </div>
      )}

      {/* Empty state */}
      {sections.length === 0 && !showForm && (
        <EmptyState
          icon="📝"
          title="No event entries yet"
          purpose="Record repairs, equipment installations, inspections, and project milestones organized by area."
          primaryAction={!readOnly ? { label: '+ Add Event Entry', onClick: openAdd } : null}
          templates={
            !readOnly
              ? EVENT_LOG_TEMPLATES.map((tpl) => ({
                  label: tpl.label,
                  onClick: () => {
                    setForm({
                      ...EMPTY_ENTRY,
                      ...tpl.data,
                      dateOfRepair: today(),
                      dateWhenFixed: today(),
                      newInstallationDate: tpl.data.newInstallation ? today() : '',
                    });
                    setEditId(null);
                    setShowForm(true);
                  },
                }))
              : []
          }
          samplePreview={
            <div className="empty-sample-preview">
              <span><strong>Tip:</strong> Completed tasks marked as Milestone or Hardware also appear here automatically.</span>
            </div>
          }
        />
      )}

      {/* Section Cards */}
      {sections.map(sec => {
        const isCollapsed = collapsedSections.has(sec.name);
        return (
          <div key={sec.name} className="glass-panel fade-in-up" style={{ marginBottom: '1.25rem', overflow: 'hidden' }}>
            {/* Section Header */}
            <div
              onClick={() => toggleSection(sec.name)}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.9rem 1.25rem', cursor: 'pointer', background: 'rgba(255,255,255,0.04)', borderBottom: isCollapsed ? 'none' : '1px solid rgba(255,255,255,0.08)', userSelect: 'none' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <span style={{ fontSize: '1.1rem' }}>{sec.name === 'General' ? '📋' : '🏠'}</span>
                <span style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--text-primary)' }}>{sec.name}</span>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', background: 'rgba(255,255,255,0.08)', padding: '0.15rem 0.5rem', borderRadius: '999px' }}>
                  {sec.repairs.length} repair{sec.repairs.length !== 1 ? 's' : ''} · {sec.milestones.length} milestone{sec.milestones.length !== 1 ? 's' : ''}
                </span>
              </div>
              <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem', display: 'inline-block', transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}>▼</span>
            </div>

            {!isCollapsed && (
              <div style={{ padding: '1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

                {/* Milestones Panel */}
                {sec.milestones.length > 0 && (
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
                      <span>🏆</span>
                      <span style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--accent-gold, #f5c842)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Milestones</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      {sec.milestones.map(m => (
                        <div key={m.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.4rem 0.75rem', background: 'rgba(245,200,66,0.04)', border: '1px solid rgba(245,200,66,0.15)', borderRadius: '6px', fontSize: '0.85rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
                            <span style={{ color: 'var(--accent-gold, #f5c842)', fontWeight: 600, flexShrink: 0 }}>{formatDate(m.dateOfRepair)}</span>
                            <span style={{ color: 'var(--text-muted)', flexShrink: 0 }}>·</span>
                            <span style={{ fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.milestoneText || m.description}</span>
                            {m.taskId && (
                              <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem', overflow: 'hidden', textOverflow: 'ellipsis', opacity: 0.8 }}>
                                &nbsp;({getTaskName(m.taskId)})
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', gap: '4px', justifyContent: 'flex-end', marginLeft: '0.5rem' }}>
                            {!m.isDerived ? (
                              !readOnly && (
                                <>
                                  <button type="button" className="btn-icon" onClick={() => openEdit(m)} title="Edit entry">✏️</button>
                                  <button type="button" className="btn-icon danger" onClick={() => handleDelete(m.id)} title="Delete entry">🗑️</button>
                                </>
                              )
                            ) : (
                              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', opacity: 0.6 }}>🔒 Auto</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Repairs & Installations */}
                {sec.repairs.length > 0 && (
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
                      <span>🔧</span>
                      <span style={{ fontWeight: 700, fontSize: '0.85rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Repairs &amp; Installations</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                      {sec.repairs.map(r => (
                        <div key={r.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.4rem 0.75rem', background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '6px', fontSize: '0.85rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
                            <span style={{ color: 'var(--text-secondary)', fontWeight: 600, flexShrink: 0 }}>{formatDate(r.dateOfRepair)}</span>
                            <span style={{ color: 'var(--text-muted)', flexShrink: 0 }}>·</span>
                            <span style={{ color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {r.description || r.notes || 'No notes'}
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: '4px', justifyContent: 'flex-end', marginLeft: '0.5rem' }}>
                            {!r.isDerived ? (
                              !readOnly && (
                                <>
                                  <button type="button" className="btn-icon" onClick={() => openEdit(r)} title="Edit entry">✏️</button>
                                  <button type="button" className="btn-icon danger" onClick={() => handleDelete(r.id)} title="Delete entry">🗑️</button>
                                </>
                              )
                            ) : (
                              <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', opacity: 0.6 }}>🔒 Auto</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

