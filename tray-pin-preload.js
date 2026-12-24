'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trayPinTip', {
  onState: (cb) => {
    const handler = (_event, state) => cb(state);
    ipcRenderer.on('tray-pin-tip-state', handler);
    return () => ipcRenderer.removeListener('tray-pin-tip-state', handler);
  },
  resize: (height) => ipcRenderer.send('tray-pin-tip:resize', height),
  dismiss: (dontShow) => ipcRenderer.invoke('tray-pin-tip:dismiss', Boolean(dontShow)),
  openSettings: (dontShow) => ipcRenderer.invoke('tray-pin-tip:open-settings', Boolean(dontShow)),
  requestState: () => ipcRenderer.send('tray-pin-tip:request-state')
});
