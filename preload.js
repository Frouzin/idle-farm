const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('farm', {
  config: () => ipcRenderer.invoke('config'),
  salvar: cfg => ipcRenderer.invoke('salvar', cfg),
  entrarGoogle: n => ipcRenderer.invoke('entrar-google', n),
  zoom: (n, f) => ipcRenderer.invoke('zoom', n, f),
  onStatus: cb => ipcRenderer.on('status', (_, s) => cb(s)),
  onZoom: cb => ipcRenderer.on('zoom', (_, z) => cb(z)),
});
