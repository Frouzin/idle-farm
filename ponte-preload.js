// Ponte com a conexão do jogo (só nas 4 contas). Roda antes da página e, no mundo dela, observa o envio do
// WebSocket do jogo: o app passa a enxergar as mensagens que o servidor manda e a mandar as da automação pela
// mesma conexão, como a tela do jogo faz. Nada da página é alterado além disso.
const { contextBridge, ipcRenderer } = require('electron');

// conta que estava sem tela: a sessão (com o token que o servidor renovou) volta antes de o jogo abrir
const volta = ipcRenderer.sendSync('ponte-sessao', location.origin);
if (volta) {
  localStorage.setItem('sessao', volta[0]);
  if (volta[1]) localStorage.setItem('id-dispositivo', volta[1]);
}

const enviar = contextBridge.executeInMainWorld({
  args: [raw => ipcRenderer.send('ponte', raw)],
  func: paraApp => {
    // só o que avisos, Mercado e PvP usam; o resto (campo, chat, ranking…) nem sai da página
    const TIPOS = new Set(['welcome', 'estado', 'batalha', 'market', 'erro', 'captcha.pedir', 'captcha.ok', 'pvp', 'treino']);
    const send = WebSocket.prototype.send;
    let ws = null;
    // o jogo manda o "hello" assim que conecta e um ping a cada 25 s: o primeiro envio revela o socket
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
    return msg => (ws?.readyState === 1 ? (send.call(ws, msg), true) : false);
  },
});
ipcRenderer.on('ponte-enviar', (_, msg) => enviar(msg));
