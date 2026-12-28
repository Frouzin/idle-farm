const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('farm', {
  config: () => ipcRenderer.invoke('config'),
  salvar: cfg => ipcRenderer.invoke('salvar', cfg),
  entrarGoogle: n => ipcRenderer.invoke('entrar-google', n),
  zoom: (n, f) => ipcRenderer.invoke('zoom', n, f),
  adicionarExtensao: link => ipcRenderer.invoke('ext-adicionar', link),
  abrirPainel: (n, id) => ipcRenderer.invoke('ext-painel', n, id),
  onRecarregar: cb => ipcRenderer.on('recarregar', (_, contas) => cb(contas)),
  reiniciar: () => ipcRenderer.invoke('reiniciar'),
  onStatus: cb => ipcRenderer.on('status', (_, s) => cb(s)),
  onZoom: cb => ipcRenderer.on('zoom', (_, z) => cb(z)),
  estadoLeitor: () => ipcRenderer.invoke('leitor-estado'),
  onLeitor: cb => ipcRenderer.on('leitor', (_, s) => cb(s)),
  testarAvisos: () => ipcRenderer.invoke('avisos-testar'),
  pvpArte: () => ipcRenderer.invoke('pvp-arte'),
  pvpConta: n => ipcRenderer.invoke('pvp-conta', n),
  pvpRemover: chave => ipcRenderer.invoke('pvp-remover', chave),
  simTime: () => ipcRenderer.invoke('sim-time'),
  simReforcos: () => ipcRenderer.invoke('sim-reforcos'),
  simPosicao: alvo => ipcRenderer.invoke('sim-posicao', alvo),
  simParar: () => ipcRenderer.invoke('sim-parar'),
});
