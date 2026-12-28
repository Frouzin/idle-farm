// Ponte com a conexão do jogo (só nas 4 contas), numa direção só: o app lê as mensagens que o servidor manda para a
// página. Não existe caminho de volta: os termos do PokeIdle proíbem programa de fora mandando comandos.
const { contextBridge, ipcRenderer } = require('electron');

// conta que estava sem tela na 1.8.0: a sessão (com o token que o servidor renovou) volta antes de o jogo abrir
const { volta, convite } = ipcRenderer.sendSync('ponte-sessao', location.origin);
if (volta) {
  localStorage.setItem('sessao', volta[0]);
  if (volta[1]) localStorage.setItem('id-dispositivo', volta[1]);
}
// conta sem login e sem convite abre pelo link do app. Só na primeira página da aba (history): recarregar na volta do
// login com Discord perderia a sessão que o jogo acabou de entregar
if (convite && history.length === 1 && location.pathname === '/app' && !location.search
  && !localStorage.getItem('sessao') && !localStorage.getItem('pokeidle_ref')) location.replace(convite);

contextBridge.executeInMainWorld({
  args: [raw => ipcRenderer.send('ponte', raw)],
  func: paraApp => {
    // só o que avisos e PvP usam; o resto (campo, chat, ranking…) nem sai da página
    const TIPOS = new Set(['welcome', 'estado', 'batalha', 'market', 'captcha.pedir', 'captcha.ok', 'pvp']);
    const send = WebSocket.prototype.send;
    let ws = null;
    // o jogo manda o "hello" assim que conecta: o primeiro envio da página revela o socket, e o app passa a ouvi-lo
    WebSocket.prototype.send = function (dados) {
      if (ws !== this && new URL(this.url).host === location.host) {
        const sock = ws = this;
        sock.addEventListener('message', ev => {
          try { if (TIPOS.has(JSON.parse(ev.data).t)) paraApp(ev.data); } catch {}
        });
        sock.addEventListener('close', ev => {
          if (ws === sock) paraApp(JSON.stringify({ t: '__fechou', code: ev.code, reason: ev.reason }));
        });
      }
      return send.call(this, dados);
    };
  },
});
