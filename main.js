const { app, BrowserWindow, Tray, Menu, ipcMain, powerSaveBlocker } = require('electron');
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
const cfg = { canais: [], chrome: [], recarregarMin: 0, leve: false };
try { Object.assign(cfg, JSON.parse(fs.readFileSync(CFG, 'utf8'))); } catch {}
if (cfg.canal && !cfg.canais.length) cfg.canais = [cfg.canal]; // config da versão com 1 canal só
delete cfg.canal;
delete cfg.contaTwitch;

const ARGS_LOGIN = app.isPackaged ? ['--oculto'] : [app.getAppPath(), '--oculto'];
let win, tray, saindo = false;

// ---- contas no Chrome de verdade: o Google bloqueia login dentro de apps embutidos (Electron)
const NAVEGADOR = [
  path.join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || '', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
].find(p => fs.existsSync(p));
const abertos = {}; // processos de navegador que este app abriu, por conta
const perfilChrome = n => path.join(app.getPath('userData'), 'chrome', `conta${n}`);
// o Chrome deixa o arquivo "lockfile" aberto enquanto o perfil está em uso e ele some ao fechar
const chromeRodando = n => fs.existsSync(path.join(perfilChrome(n), 'lockfile'));

function vigiarChrome() {
  for (const n of [1, 2, 3, 4]) {
    if (!cfg.chrome.includes(n)) { abertos[n]?.kill(); delete abertos[n]; continue; }
    if (!NAVEGADOR || chromeRodando(n) || abertos[n]?.exitCode === null) continue;
    abertos[n] = spawn(NAVEGADOR, [
      `--user-data-dir=${perfilChrome(n)}`, '--no-first-run', '--no-default-browser-check',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      '--mute-audio', `--app=${JOGO}`,
    ], { stdio: 'ignore' });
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
  win.loadFile('index.html');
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
  chrome: v => [...new Set([].concat(v ?? []).map(Number))].filter(n => [1, 2, 3, 4].includes(n)),
  recarregarMin: v => Math.max(0, Math.floor(+v) || 0),
  leve: v => v === true,
};
ipcMain.handle('config', () => ({ ...cfg, navegador: NAVEGADOR ? path.basename(NAVEGADOR, '.exe') : null }));
ipcMain.handle('salvar', (_, novo) => {
  for (const k in limpar) if (k in novo) cfg[k] = limpar[k](novo[k]);
  fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));
  vigiarChrome();
  return cfg;
});

app.on('second-instance', () => { win.show(); win.focus(); });
app.on('before-quit', () => { saindo = true; Object.values(abertos).forEach(p => p.kill()); });

app.whenReady().then(() => {
  powerSaveBlocker.start('prevent-app-suspension'); // PC não dorme enquanto o app estiver aberto
  criarJanela();
  criarTray();
  vigiarChrome();
  const nucleos = os.cpus().length;
  setInterval(() => {
    vigiarChrome();
    const m = app.getAppMetrics();
    win.webContents.send('status', {
      // memória privada (como o Gerenciador de Tarefas); o working set conta memória compartilhada várias vezes
      ram: (m.reduce((s, p) => s + (p.memory.privateBytes ?? p.memory.workingSetSize), 0) / 1024 / 1024).toFixed(1),
      cpu: Math.round(m.reduce((s, p) => s + p.cpu.percentCPUUsage, 0) / nucleos),
      chrome: Object.fromEntries(cfg.chrome.map(n => [n, chromeRodando(n)])),
    });
  }, 5000);
});
