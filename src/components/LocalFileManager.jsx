import React, { useState, useEffect, useRef } from 'react';
import {
  openLocalProjectFile,
  saveToLocalProjectFile,
  saveAsLocalProjectFile,
  exportBackupDownload,
  importBackupFromFile,
  subscribeFileStatus,
} from '../api/client.js';

export default function LocalFileManager({ onDataReload }) {
  const [fileStatus, setFileStatus] = useState({
    hasActiveFile: false,
    fileName: 'Browser Storage (IndexedDB)',
    supportsFSA: false,
  });
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [statusMessage, setStatusMessage] = useState('');
  const fileInputRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    const unsub = subscribeFileStatus((status) => {
      setFileStatus(status);
    });

    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);

    const handleOutsideClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);

    return () => {
      unsub();
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, []);

  const flashMessage = (msg) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(''), 3000);
  };

  const handleOpenLocalFile = async () => {
    try {
      setIsMenuOpen(false);
      const res = await openLocalProjectFile();
      flashMessage(`Loaded ${res.fileName}`);
      if (onDataReload) onDataReload();
    } catch (err) {
      if (err.name !== 'AbortError') {
        alert('Could not open file: ' + err.message);
      }
    }
  };

  const handleSaveAs = async () => {
    try {
      setIsMenuOpen(false);
      const savedName = await saveAsLocalProjectFile();
      if (savedName) {
        flashMessage(`Saved to ${savedName}`);
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        alert('Could not save file: ' + err.message);
      }
    }
  };

  const handleQuickSave = async () => {
    try {
      const savedName = await saveToLocalProjectFile();
      flashMessage(`Saved to ${savedName}`);
    } catch (err) {
      if (err.name !== 'AbortError') {
        alert('Could not save file: ' + err.message);
      }
    }
  };

  const handleExportBackup = async () => {
    try {
      setIsMenuOpen(false);
      const filename = await exportBackupDownload();
      flashMessage(`Exported ${filename}`);
    } catch (err) {
      alert('Export failed: ' + err.message);
    }
  };

  const handleImportBackup = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    (async () => {
      try {
        await importBackupFromFile(file);
        flashMessage(`Restored from ${file.name}`);
        if (onDataReload) onDataReload();
      } catch (err) {
        alert('Failed to restore backup: ' + err.message);
      }
    })();
    e.target.value = '';
    setIsMenuOpen(false);
  };

  const handleInstallPWA = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  return (
    <div className="file-manager" ref={menuRef}>
      <input
        type="file"
        ref={fileInputRef}
        accept=".json"
        style={{ display: 'none' }}
        onChange={handleImportBackup}
      />

      {fileStatus.saveError && (
        <span role="alert" className="file-manager-error">{fileStatus.saveError}</span>
      )}

      <button
        type="button"
        onClick={() => setIsMenuOpen((prev) => !prev)}
        className={`btn-storage-trigger ${fileStatus.hasActiveFile ? 'is-linked' : ''}`}
        title="Manage local file storage, backups, and app installation"
        aria-expanded={isMenuOpen}
      >
        <span aria-hidden="true">{fileStatus.hasActiveFile ? '📂' : '💾'}</span>
        <span className="btn-storage-name">{fileStatus.fileName}</span>
        <span className="btn-storage-caret" aria-hidden="true">▼</span>
      </button>

      {fileStatus.hasActiveFile && (
        <button
          type="button"
          onClick={handleQuickSave}
          className="btn btn-ghost btn-sm"
          title="Save changes to active local file"
        >
          💾 Save
        </button>
      )}

      {installPrompt && (
        <button
          type="button"
          onClick={handleInstallPWA}
          className="btn btn-primary btn-sm"
          title="Install Bigfin Squid where supported by your browser"
        >
          📲 Install App
        </button>
      )}

      {statusMessage && (
        <span className="file-manager-status" role="status">
          ✓ {statusMessage}
        </span>
      )}

      {isMenuOpen && (
        <div className="storage-dropdown-menu" role="menu">
          <div className="storage-dropdown-heading">Local File System</div>

          <button type="button" onClick={handleOpenLocalFile} className="storage-dropdown-item" role="menuitem">
            <span>📂</span>
            <div>
              <div>Open Local Project File</div>
              <div className="storage-dropdown-sub">Load .json from your hard drive</div>
            </div>
          </button>

          <button type="button" onClick={handleSaveAs} className="storage-dropdown-item" role="menuitem">
            <span>💾</span>
            <div>
              <div>Save As Local File…</div>
              <div className="storage-dropdown-sub">Save &amp; link to a file on your disk</div>
            </div>
          </button>

          <div className="storage-dropdown-divider" />

          <div className="storage-dropdown-heading">Backups &amp; Portability</div>

          <button type="button" onClick={handleExportBackup} className="storage-dropdown-item" role="menuitem">
            <span>⬇️</span>
            <div>
              <div>Export Backup File (.json)</div>
              <div className="storage-dropdown-sub">Download complete backup</div>
            </div>
          </button>

          <button type="button" onClick={() => fileInputRef.current?.click()} className="storage-dropdown-item" role="menuitem">
            <span>⬆️</span>
            <div>
              <div>Restore from Backup (.json)</div>
              <div className="storage-dropdown-sub">Restore project from backup</div>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}
