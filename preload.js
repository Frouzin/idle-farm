const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('farm', {
  config: () => ipcRenderer.invoke('config'),
  salvar: cfg => ipcRenderer.invoke('salvar', cfg),
  onStatus: cb => ipcRenderer.on('status', (_, s) => cb(s)),
});
