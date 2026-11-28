'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Hanya ekspos bridge setup saat memuat halaman setup lokal (file://)
if (window.location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('wakuSetup', {
    getDefaults: () => ipcRenderer.invoke('waku:get-setup-defaults'),
    saveAndStart: (payload) => ipcRenderer.invoke('waku:save-and-start', payload),
  });
}
