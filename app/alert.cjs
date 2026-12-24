// Created by anvex2012
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('avviso', {
  data: () => ipcRenderer.invoke('alert:data'),
  size: (h) => ipcRenderer.send('alert:size', h),
  answer: (a) => ipcRenderer.send('alert:answer', a),
  onWaiting: (fn) => { const f = (_e, n) => fn(n); ipcRenderer.on('alert:waiting', f); return () => ipcRenderer.removeListener('alert:waiting', f); },
});
