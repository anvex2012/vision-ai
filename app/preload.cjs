// Created by anvex2012
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('vision', {
  platform: process.platform,
  call: (name, args) => ipcRenderer.invoke('vision:call', name, args),
  onChange: (fn) => { const f = (_e, what) => fn(what); ipcRenderer.on('vision:change', f); return () => ipcRenderer.removeListener('vision:change', f); },
  onOpen: (fn) => { const f = (_e, view) => fn(view); ipcRenderer.on('vision:open', f); return () => ipcRenderer.removeListener('vision:open', f); },
});
