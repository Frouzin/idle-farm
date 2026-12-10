const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('farm', {
  config: () => ipcRenderer.invoke('config'),
  salvar: cfg => ipcRenderer.invoke('salvar', cfg),
  entrarGoogle: n => ipcRenderer.invoke('entrar-google', n),
  onStatus: cb => ipcRenderer.on('status', (_, s) => cb(s)),
});
