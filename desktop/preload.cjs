'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Bridge setup/unlock hanya untuk halaman lokal (file://)
if (window.location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('wakuSetup', {
    getDefaults: () => ipcRenderer.invoke('waku:get-setup-defaults'),
    testPostgres: (payload) => ipcRenderer.invoke('waku:test-postgres', payload),
    saveAndStart: (payload) => ipcRenderer.invoke('waku:save-and-start', payload),
    unlockVault: (payload) => ipcRenderer.invoke('waku:unlock-vault', payload),
  });
}

// Bridge updater desktop hanya untuk aplikasi lokal loopback (127.0.0.1)
if (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost') {
  contextBridge.exposeInMainWorld('wakuApp', {
    getVersion: () => ipcRenderer.invoke('waku:get-version'),
    checkForUpdates: () => ipcRenderer.invoke('waku:check-updates'),
    getUpdateStatus: () => ipcRenderer.invoke('waku:get-update-status'),
    downloadUpdate: () => ipcRenderer.invoke('waku:download-update'),
    applyUpdate: () => ipcRenderer.invoke('waku:apply-update'),
    onUpdateProgress: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('waku:update-progress', listener);
      return () => ipcRenderer.removeListener('waku:update-progress', listener);
    },
    showNotification: (payload) => ipcRenderer.invoke('waku:show-notification', payload),
    onNotificationClicked: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('waku:notification-clicked', listener);
      return () => ipcRenderer.removeListener('waku:notification-clicked', listener);
    },
  });
}
