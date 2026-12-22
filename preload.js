const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('farm', {
  config: () => ipcRenderer.invoke('config'),
  salvar: cfg => ipcRenderer.invoke('salvar', cfg),
  entrarGoogle: n => ipcRenderer.invoke('entrar-google', n),
  zoom: (n, f) => ipcRenderer.invoke('zoom', n, f),
  reiniciar: () => ipcRenderer.invoke('reiniciar'),
  adicionarExtensao: link => ipcRenderer.invoke('ext-adicionar', link),
  abrirPainel: (n, id) => ipcRenderer.invoke('ext-painel', n, id),
  onRecarregar: cb => ipcRenderer.on('recarregar', (_, contas) => cb(contas)),
  onStatus: cb => ipcRenderer.on('status', (_, s) => cb(s)),
  onZoom: cb => ipcRenderer.on('zoom', (_, z) => cb(z)),
  semTela: (n, ligar) => ipcRenderer.invoke('sem-tela', n, ligar),
  estadoAuto: () => ipcRenderer.invoke('auto-estado'),
  catalogo: () => ipcRenderer.invoke('catalogo'),
  testarAvisos: () => ipcRenderer.invoke('avisos-testar'),
  lerMercado: () => ipcRenderer.invoke('mercado-ler'),
  onAuto: cb => ipcRenderer.on('auto', (_, s) => cb(s)),
  onSemTela: cb => ipcRenderer.on('sem-tela', (_, l) => cb(l)),
});
