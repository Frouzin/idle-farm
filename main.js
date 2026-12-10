const { app, BrowserWindow, Tray, Menu, ipcMain, powerSaveBlocker, session } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

if (!app.requestSingleInstanceLock()) app.exit(0);

// sem isso o Chromium desacelera contas fora de foco/minimizadas e o farm para
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// o mesmo user agent do Chromium que o app usa, sem o "Electron/..." que alguns sites e o player da Twitch recusam
app.userAgentFallback = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`;

const JOGO = 'https://pokeidle.io/app';
const ICONE = path.join(__dirname, 'icon.png');
const CFG = path.join(app.getPath('userData'), 'config.json');
const cfg = { canais: [], recarregarMin: 0, leve: false, zoom: {} };
try { Object.assign(cfg, JSON.parse(fs.readFileSync(CFG, 'utf8'))); } catch {}
if (cfg.canal && !cfg.canais.length) cfg.canais = [cfg.canal]; // config da versão com 1 canal só
for (const velho of ['canal', 'contaTwitch', 'chrome']) delete cfg[velho];
const salvarCfg = () => fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));

// ---- zoom por conta: em quadros pequenos as janelas do jogo (Market etc.) não cabem
const guests = {}; // conta -> webContents do jogo
function aplicarZoom(n, f) {
  const wc = guests[n];
  if (!wc || wc.isDestroyed() || !Number.isFinite(f)) return;
  f = Math.round(Math.min(1.5, Math.max(0.5, f)) * 10) / 10;
  wc.setZoomFactor(f);
  cfg.zoom = { ...cfg.zoom, [n]: f };
  salvarCfg();
  win.webContents.send('zoom', { n, f });
}
function prepararConta(wc) {
  const n = [1, 2, 3, 4].find(i => wc.session === session.fromPartition(`persist:conta${i}`));
  if (!n) return; // lives da Twitch não têm zoom
  guests[n] = wc;
  wc.on('dom-ready', () => { wc.setZoomFactor(cfg.zoom[n] ?? 1); wc.executeJavaScript(ATALHOS_ZOOM).catch(() => {}); });
  wc.on('console-message', (e, ...antigo) => {
    const p = /^__idlefarm_zoom([+\-0])$/.exec(e.message ?? antigo[1])?.[1];
    if (p) aplicarZoom(n, p === '0' ? 1 : wc.getZoomFactor() + (p === '+' ? 0.1 : -0.1));
  });
}
// Ctrl +/−/0 e Ctrl+roda dentro do jogo: o teclado de uma conta não passa pelo app, então a página avisa pelo console
// (pior caso, o site força um zoom na própria conta)
const ATALHOS_ZOOM = `window.__zoomIdle || (window.__zoomIdle = true,
  addEventListener('keydown', e => {
    const p = e.ctrlKey && { '=': '+', '+': '+', '-': '-', '0': '0' }[e.key];
    if (p) { e.preventDefault(); e.stopImmediatePropagation(); console.debug('__idlefarm_zoom' + p); }
  }, true),
  addEventListener('wheel', e => {
    if (e.ctrlKey && e.deltaY) { e.preventDefault(); console.debug('__idlefarm_zoom' + (e.deltaY < 0 ? '+' : '-')); }
  }, { capture: true, passive: false }))`;

const ARGS_LOGIN = app.isPackaged ? ['--oculto'] : [app.getAppPath(), '--oculto'];
let win, tray, saindo = false;

// ---- login com Google: o Google bloqueia login dentro de apps embutidos (Electron).
// O login acontece no Chrome de verdade e depois só a sessão do jogo vem para o app.
const NAVEGADOR = [
  path.join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || '', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
].find(p => fs.existsSync(p));
// mesmo perfil da versão 1.1: quem já logou por lá é trazido sem precisar logar de novo
const perfilGoogle = n => path.join(app.getPath('userData'), 'chrome', `conta${n}`);
const CHAVES_SESSAO = ['sessao', 'nick', 'id-dispositivo']; // o jogo manda os três ao conectar
const loginsAbertos = new Set();

function avaliar(wsUrl, expression) {
  return new Promise((ok, falha) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id === 1) { ws.close(); ok(m.result?.result?.value); } };
    ws.onerror = falha;
  });
}

// lê a sessão do jogo nas páginas do pokeidle.io abertas no Chrome (nunca toca nas páginas do Google)
async function lerSessao(porta) {
  const alvos = await (await fetch(`http://127.0.0.1:${porta}/json/list`)).json();
  for (const t of alvos.filter(t => t.type === 'page' && t.url.startsWith('https://pokeidle.io/'))) {
    const pares = JSON.parse(await avaliar(t.webSocketDebuggerUrl, `JSON.stringify(${JSON.stringify(CHAVES_SESSAO)}.map(k => [k, localStorage.getItem(k)]))`));
    const s = JSON.parse(pares[0][1] || 'null');
    if (s?.nick && s?.token) return pares;
  }
  return null;
}

async function entrarComGoogle(n) {
  if (![1, 2, 3, 4].includes(n)) return { erro: 'Conta inválida.' };
  if (!NAVEGADOR) return { erro: 'Instale o Chrome para entrar com Google.' };
  const perfil = perfilGoogle(n);
  if (fs.existsSync(path.join(perfil, 'lockfile'))) return { erro: 'Feche a janela do Chrome desta conta e tente de novo.' };
  const portaArq = path.join(perfil, 'DevToolsActivePort'); // o Chrome escreve aqui a porta que escolheu
  fs.rmSync(portaArq, { force: true });
  const p = spawn(NAVEGADOR, [
    `--user-data-dir=${perfil}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', `--app=${JOGO}`,
  ], { stdio: 'ignore' });
  loginsAbertos.add(p);
  try {
    for (const fim = Date.now() + 15 * 60000; p.exitCode === null && Date.now() < fim;) {
      await new Promise(r => setTimeout(r, 1500));
      const porta = fs.existsSync(portaArq) && fs.readFileSync(portaArq, 'utf8').split('\n')[0];
      const pares = porta && await lerSessao(porta).catch(() => null);
      if (pares) return { pares };
    }
    return { erro: 'A janela do Chrome fechou antes do login.' };
  } finally {
    p.kill();
    loginsAbertos.delete(p);
  }
}

app.on('web-contents-created', (_, wc) => {
  wc.setBackgroundThrottling(false);
  wc.setAudioMuted(true); // muta o navegador, não o player: a Twitch continua contando
});

function criarJanela() {
  win = new BrowserWindow({
    width: 1400, height: 900, title: 'Idle Farm', icon: ICONE, autoHideMenuBar: true,
    show: !process.argv.includes('--oculto'),
    backgroundColor: '#0f1115',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), webviewTag: true, backgroundThrottling: false },
  });
  // contas e lives carregam sites de fora: nunca deixar uma webview ganhar preload ou acesso ao Node
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    if (!/^persist:(conta[1-4]|twitch)$/.test(params.partition)) return e.preventDefault();
    delete prefs.preload;
    Object.assign(prefs, { nodeIntegration: false, contextIsolation: true, sandbox: true });
  });
  win.webContents.on('did-attach-webview', (_, wc) => prepararConta(wc));  win.loadFile('index.html');
  win.on('close', e => { if (!saindo) { e.preventDefault(); win.hide(); } });
}

function criarTray() {
  tray = new Tray(ICONE);
  tray.setToolTip('Idle Farm');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir', click: () => win.show() },
    {
      label: 'Iniciar com o Windows', type: 'checkbox',
      checked: app.getLoginItemSettings({ args: ARGS_LOGIN }).openAtLogin,
      click: item => app.setLoginItemSettings({ openAtLogin: item.checked, args: ARGS_LOGIN }),
    },
    { type: 'separator' },
    { label: 'Sair (para o farm)', click: () => app.quit() },
  ]));
  tray.on('click', () => win.show());
}

// valida cada campo que chega da tela; campo ausente fica como está
const limpar = {
  // aceita "canal", "@canal" ou o link inteiro (com ?ref=... e afins), separados por espaço/vírgula
  canais: v => [...new Set(String([].concat(v ?? []).join(' ')).split(/[\s,;]+/)
    .map(c => c.replace(/^.*twitch\.tv\//i, '').replace(/^@/, '').match(/^\w*/)[0].toLowerCase())
    .filter(Boolean))].slice(0, 4),
  recarregarMin: v => Math.max(0, Math.floor(+v) || 0),
  leve: v => v === true,
};
ipcMain.handle('config', () => cfg);
ipcMain.handle('salvar', (_, novo) => {
  for (const k in limpar) if (k in novo) cfg[k] = limpar[k](novo[k]);
  salvarCfg();
  return cfg;
});
ipcMain.handle('entrar-google', (_, n) => entrarComGoogle(Number(n)));
ipcMain.handle('zoom', (_, n, f) => aplicarZoom(Number(n), Number(f)));

app.on('second-instance', () => { win.show(); win.focus(); });
app.on('before-quit', () => { saindo = true; loginsAbertos.forEach(p => p.kill()); });

app.whenReady().then(() => {
  powerSaveBlocker.start('prevent-app-suspension'); // PC não dorme enquanto o app estiver aberto
  criarJanela();
  criarTray();
  const nucleos = os.cpus().length;
  setInterval(() => {
    const m = app.getAppMetrics();
    win.webContents.send('status', {
      // memória privada (como o Gerenciador de Tarefas); o working set conta memória compartilhada várias vezes
      ram: (m.reduce((s, p) => s + (p.memory.privateBytes ?? p.memory.workingSetSize), 0) / 1024 / 1024).toFixed(1),
      cpu: Math.round(m.reduce((s, p) => s + p.cpu.percentCPUUsage, 0) / nucleos),
    });
  }, 5000);
});
