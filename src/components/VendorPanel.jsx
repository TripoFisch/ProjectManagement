/* ═══════════════════════════════════════════════════════════════
   VendorPanel — Vendor List and Tile Views
   ═══════════════════════════════════════════════════════════════ */

import React, { useState } from 'react';
import VendorDetail from './VendorDetail.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import EmptyState from './EmptyState.jsx';
import { VENDOR_SAMPLE } from '../utils/starterTemplates.js';
import { createVendor, updateVendor, deleteVendor, fetchVendors } from '../api/client.js';

export default function VendorPanel({
  vendors = [],
  onVendorsChange,
  tasks = [],
  onCreateTask,
  readOnly = false,
}) {
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'tile'
  const [selectedVendorId, setSelectedVendorId] = useState(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newForm, setNewForm] = useState({ name: '', company: '', category: '', phone: '', email: '', address: '', accountNumber: '', onlineAccess: '', username: '', password: '' });
  const [addSaving, setAddSaving] = useState(false);

  /* ── Sort vendors alphabetically by company then name ──── */
  const sorted = [...vendors].sort((a, b) => {
    const ca = (a.company || '').toLowerCase();
    const cb = (b.company || '').toLowerCase();
    if (ca !== cb) return ca.localeCompare(cb);
    return (a.name || '').toLowerCase().localeCompare((b.name || '').toLowerCase());
  });

  /* ── Selected vendor detail view ───────────────────────── */
  const selectedVendor = selectedVendorId ? vendors.find(v => v.id === selectedVendorId) : null;

  /* ── Create vendor ──────────────────────────────────────── */
  const handleCreate = async () => {
    if (!newForm.name.trim() && !newForm.company.trim()) return;
    setAddSaving(true);
    try {
      const created = await createVendor(newForm);
      onVendorsChange([...vendors, created]);
      setShowAddForm(false);
      setNewForm({ name: '', company: '', email: '', phone: '', address: '', accountNumber: '', notes: '', onlineAccess: '', username: '', password: '' });
      setSelectedVendorId(created.id);
    } finally {
      setAddSaving(false);
    }
  };

  /* ── Update vendor ──────────────────────────────────────── */
  const handleUpdate = async (id, updates) => {
    const updated = await updateVendor(id, updates);
    onVendorsChange(vendors.map(v => v.id === id ? { ...v, ...updated } : v));
  };

  /* ── Delete vendor ──────────────────────────────────────── */
  const handleDelete = async (id) => {
    await deleteVendor(id);
    onVendorsChange(vendors.filter(v => v.id !== id));
    setSelectedVendorId(null);
  };

  /* ── If a vendor is selected, show detail view ──────────── */
  if (selectedVendor) {
    return (
      <VendorDetail
        vendor={selectedVendor}
        onUpdate={async (id, updates) => {
          await handleUpdate(id, updates);
          // Refresh local copy so detail view re-renders with new values
          try {
            const resp = await fetchVendors();
            const refreshed = resp?.vendors ?? resp;
            onVendorsChange(refreshed);
          } catch (e) {
            console.warn('Vendor refresh after save failed, using local merge:', e.message);
            // Fallback: merge updates locally instead of re-fetching
            onVendorsChange(vendors.map(v => v.id === id ? { ...v, ...updates } : v));
          }
        }}
        onDelete={handleDelete}
        onBack={() => setSelectedVendorId(null)}
        onCreateTask={onCreateTask}
        tasks={tasks}
      />
    );
  }

  return (
    <div className="vendor-panel">
      {/* Header */}
      <div className="vendor-panel-header">
        <h2 className="vendor-panel-title">📇 Vendors</h2>
        <div className="vendor-panel-controls">
          <div className="vendor-view-toggle">
            <button
              className={`vendor-toggle-btn ${viewMode === 'list' ? 'active' : ''}`}
              onClick={() => setViewMode('list')}
              title="List view"
            >
              ☰
            </button>
            <button
              className={`vendor-toggle-btn ${viewMode === 'tile' ? 'active' : ''}`}
              onClick={() => setViewMode('tile')}
              title="Tile view"
            >
              ⊞
            </button>
          </div>
          {!readOnly && (
            <button type="button" className="btn btn-primary btn-md" onClick={() => setShowAddForm(p => !p)}>
              + Add Vendor
            </button>
          )}
        </div>
      </div>

      {/* Add vendor inline form */}
      {showAddForm && (
        <div className="vendor-add-form glass-panel">
          <div className="vendor-add-form-title">New Vendor</div>
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">Company</label>
              <input className="form-input" value={newForm.company} onChange={e => setNewForm(p => ({ ...p, company: e.target.value }))} placeholder="ABC Contractors" autoFocus />
            </div>
            <div className="form-group">
              <label className="form-label">Category</label>
              <input className="form-input" value={newForm.category} onChange={e => setNewForm(p => ({ ...p, category: e.target.value }))} placeholder="e.g. house appraiser, painter" />
            </div>
            <div className="form-group">
              <label className="form-label">Name</label>
              <input className="form-input" value={newForm.name} onChange={e => setNewForm(p => ({ ...p, name: e.target.value }))} placeholder="Contact name" />
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">Phone</label>
              <input className="form-input" value={newForm.phone} onChange={e => setNewForm(p => ({ ...p, phone: e.target.value }))} placeholder="808-555-1234" />
            </div>
            <div className="form-group">
              <label className="form-label">Email</label>
              <input className="form-input" type="email" value={newForm.email} onChange={e => setNewForm(p => ({ ...p, email: e.target.value }))} placeholder="email@example.com" />
            </div>
            <div className="form-group">
              <label className="form-label">Account #</label>
              <input className="form-input" value={newForm.accountNumber} onChange={e => setNewForm(p => ({ ...p, accountNumber: e.target.value }))} placeholder="Optional" />
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">Address</label>
            <input className="form-input" value={newForm.address} onChange={e => setNewForm(p => ({ ...p, address: e.target.value }))} placeholder="Street, City, State" />
          </div>
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">Online Access Point</label>
              <input className="form-input" value={newForm.onlineAccess} onChange={e => setNewForm(p => ({ ...p, onlineAccess: e.target.value }))} placeholder="https://..." />
            </div>
            <div className="form-group">
              <label className="form-label">Username</label>
              <input className="form-input" value={newForm.username} onChange={e => setNewForm(p => ({ ...p, username: e.target.value }))} placeholder="Username" />
            </div>
            <div className="form-group">
              <label className="form-label">Password/PIN</label>
              <input className="form-input" value={newForm.password} onChange={e => setNewForm(p => ({ ...p, password: e.target.value }))} placeholder="Password or PIN" />
            </div>
          </div>
          <div className="vendor-add-form-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => setShowAddForm(false)}>Cancel</button>
            <button className="btn btn-primary btn-sm" onClick={handleCreate} disabled={addSaving || (!newForm.name.trim() && !newForm.company.trim() && !newForm.category.trim())}>
              {addSaving ? 'Creating…' : '✅ Create Vendor'}
            </button>
          </div>
        </div>
      )}

      {/* Empty state */}
      {sorted.length === 0 && !showAddForm && (
        <EmptyState
          icon="📇"
          title="No vendors or contractors yet"
          purpose="Keep contact info, account numbers, login links, and communication logs for subcontractors and suppliers in one place."
          primaryAction={!readOnly ? { label: '+ Add Vendor', onClick: () => setShowAddForm(true) } : null}
          templates={
            !readOnly
              ? [
                  {
                    label: '✨ Prefill Sample Contractor',
                    onClick: () => {
                      setNewForm({ ...VENDOR_SAMPLE, onlineAccess: '', username: '', password: '' });
                      setShowAddForm(true);
                    },
                  },
                ]
              : []
          }
          samplePreview={
            <div className="empty-sample-preview">
              <span><strong>Example:</strong> Aloha Plumbing &amp; Mechanical · 808-555-0188 · Linked to plumbing &amp; HVAC tasks</span>
            </div>
          }
        />
      )}

      {/* ── LIST VIEW ──────────────────────────────────────── */}
      {viewMode === 'list' && sorted.length > 0 && (
        <div className="vendor-list">
          <table className="vendor-list-table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Category</th>
                <th>Name</th>
                <th>Phone</th>
                <th style={{ width: 150, maxWidth: 150 }}>Email</th>
                <th style={{ width: 60 }}>Tasks</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map(v => {
                const taskCount = tasks.filter(t => t.vendorId === v.id).length;
                return (
                  <tr
                    key={v.id}
                    className="vendor-list-row"
                    onClick={() => setSelectedVendorId(v.id)}
                    title="Click to view details"
                  >
                    <td className="vendor-list-company">{v.company || '—'}</td>
                    <td className="vendor-list-category">{v.category || '—'}</td>
                    <td className="vendor-list-name">{v.name || '—'}</td>
                    <td className="vendor-list-phone">{v.phone || '—'}</td>
                    <td className="vendor-list-email" style={{ maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={v.email || ''}>{v.email || '—'}</td>
                    <td className="vendor-list-tasks">
                      {taskCount > 0 && <span className="vendor-task-count">{taskCount}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ── TILE VIEW ──────────────────────────────────────── */}
      {viewMode === 'tile' && sorted.length > 0 && (
        <div className="vendor-tile-grid">
          {sorted.map(v => {
            const taskCount = tasks.filter(t => t.vendorId === v.id).length;
            const interactionCount = (v.interactions || []).length;
            return (
              <div
                key={v.id}
                className="vendor-tile"
                onClick={() => setSelectedVendorId(v.id)}
                title="Click to view details"
              >
                <div className="vendor-tile-company">{v.company || v.name || 'Vendor'}</div>
                {v.category && <div className="vendor-tile-category" style={{ fontSize: '0.85em', opacity: 0.8, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{v.category}</div>}
                {v.company && v.name && <div className="vendor-tile-name">{v.name}</div>}
                {v.phone && <div className="vendor-tile-phone">📞 {v.phone}</div>}
                {v.email && <div className="vendor-tile-email" style={{ fontSize: '0.85em', opacity: 0.8, marginBottom: '0.25rem' }}>📧 {v.email}</div>}
                {v.address && <div className="vendor-tile-address">📍 {v.address}</div>}
                {v.accountNumber && <div className="vendor-tile-account">Acct: {v.accountNumber}</div>}
                <div className="vendor-tile-meta">
                  {taskCount > 0 && <span className="vendor-task-count">{taskCount} task{taskCount !== 1 ? 's' : ''}</span>}
                  {interactionCount > 0 && <span className="vendor-log-count">{interactionCount} log{interactionCount !== 1 ? 's' : ''}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
