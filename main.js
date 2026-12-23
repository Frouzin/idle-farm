const { app, BrowserWindow, Tray, Menu, ipcMain, powerSaveBlocker, session, shell, webContents } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { criarAutomacao } = require('./automacao');

if (!app.requestSingleInstanceLock()) app.exit(0);

// sem isso o Chromium desacelera contas fora de foco/minimizadas e o farm para
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// o mesmo user agent do Chromium que o app usa, sem o "Electron/..." que alguns sites e o player da Twitch recusam
app.userAgentFallback = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`;

// IDLEFARM_JOGO: só para testes, aponta as contas para um servidor do jogo de mentira nesta máquina
const JOGO = /^http:\/\/(127\.0\.0\.1|localhost):\d+\/app$/.test(process.env.IDLEFARM_JOGO ?? '') ? process.env.IDLEFARM_JOGO : 'https://pokeidle.io/app';
const ORIGEM_JOGO = new URL(JOGO).origin;
const ICONE = path.join(__dirname, 'icon.png');
const CFG = path.join(app.getPath('userData'), 'config.json');
const cfg = { canais: [], recarregarMin: 0, leve: false, zoom: {}, semGpu: true, extensoes: [], avisos: {}, mercado: {}, semTela: [] };
try { Object.assign(cfg, JSON.parse(fs.readFileSync(CFG, 'utf8'))); } catch {}
if (cfg.canal && !cfg.canais.length) cfg.canais = [cfg.canal]; // config da versão com 1 canal só
for (const velho of ['canal', 'contaTwitch', 'chrome']) delete cfg[velho];
const salvarCfg = () => fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));
// o jogo desenha em canvas 2D: sem GPU o processo de vídeo cai de ~1,6 GB para ~40 MB e a CPU quase não muda
// (o custo aparece em lives da Twitch em qualidade alta, decodificadas pelo processador)
if (cfg.semGpu) app.disableHardwareAcceleration();

// ---- extensões da Chrome Web Store, ligadas conta por conta
// shortcut: não atualiza sozinha; adicionar o mesmo link de novo baixa a versão nova
const PASTA_EXT = path.join(app.getPath('userData'), 'extensoes');
const TAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'); // vem no Windows 10+
const carregadas = {}; // "conta:id da loja" -> id que o Electron deu
async function baixarExtensao(id) {
  const r = await fetch(`https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${process.versions.chrome}&acceptformat=crx2,crx3&x=id%3D${id}%26uc`);
  if (!r.ok) throw new Error(`a Chrome Web Store respondeu ${r.status}`);
  const crx = Buffer.from(await r.arrayBuffer());
  if (crx.toString('latin1', 0, 4) !== 'Cr24') throw new Error('o link não aponta para uma extensão');
  // .crx = cabeçalho com assinaturas + zip; o tamanho do cabeçalho muda entre as versões 2 e 3
  const inicio = crx.readUInt32LE(4) === 3 ? 12 + crx.readUInt32LE(8) : 16 + crx.readUInt32LE(8) + crx.readUInt32LE(12);
  const destino = path.join(PASTA_EXT, id);
  fs.rmSync(destino, { recursive: true, force: true });
  fs.mkdirSync(destino, { recursive: true });
  const zip = `${destino}.zip`;
  fs.writeFileSync(zip, crx.subarray(inicio));
  try {
    // o tar do Windows recusa caminhos absolutos e "..", então nada sai da pasta da extensão
    await new Promise((ok, falha) => execFile(TAR, ['-xf', zip, '-C', destino], e => (e ? falha(e) : ok())));
  } finally {
    fs.rmSync(zip, { force: true });
  }
  const m = JSON.parse(fs.readFileSync(path.join(destino, 'manifest.json'), 'utf8'));
  const texto = s => typeof s === 'string' && !s.startsWith('__MSG_'); // __MSG_ = nome traduzido, que não resolvemos
  const nome = [m.name, m.short_name].find(texto) || id;
  const curto = [m.short_name, m.name].find(texto) || id;
  // o app não tem a barra do Chrome: quem tem botão lá ganha um botão no quadro da conta que abre a página dela
  // (o popup; senão as opções; senão a página que o service worker abre no clique, como o Cockpit da Rotom Sniper;
  // senão a única página .html)
  const botao = m.action || m.browser_action;
  const htmls = fs.readdirSync(destino).filter(f => f.endsWith('.html'));
  const sw = m.background?.service_worker;
  const abre = typeof sw === 'string' && /^[\w\-./]+$/.test(sw) && !sw.includes('..') && fs.existsSync(path.join(destino, sw))
    ? [...new Set([...fs.readFileSync(path.join(destino, sw), 'utf8').matchAll(/getURL\(\s*['"]([\w\-./]+\.html)['"]/g)].map(x => x[1]))]
    : [];
  let pagina = botao ? botao.default_popup || m.options_ui?.page || m.options_page || (abre.length === 1 ? abre[0] : htmls.length === 1 ? htmls[0] : null) : null;
  if (pagina && (!/^[\w\-./]+$/.test(pagina) || pagina.includes('..'))) pagina = null;
  return { id, nome: nome.slice(0, 80), curto: curto.slice(0, 24), versao: String(m.version || ''), pagina };
}
// carrega/descarrega para bater com cfg.extensoes; devolve as contas que precisam recarregar a página
async function sincronizarExtensoes() {
  const mudou = new Set();
  const quer = new Set(cfg.extensoes.flatMap(e => e.contas.map(n => `${n}:${e.id}`)));
  for (const chave of Object.keys(carregadas)) {
    if (quer.has(chave)) continue;
    const n = Number(chave.split(':')[0]);
    if (paineis[chave] && !paineis[chave].isDestroyed()) paineis[chave].close();
    session.fromPartition(`persist:conta${n}`).extensions.removeExtension(carregadas[chave]);
    delete carregadas[chave];
    mudou.add(n);
  }
  for (const chave of quer) {
    if (carregadas[chave]) continue;
    const [n, id] = chave.split(':');
    try {
      carregadas[chave] = (await session.fromPartition(`persist:conta${n}`).extensions.loadExtension(path.join(PASTA_EXT, id))).id;
      mudou.add(Number(n));
    } catch (e) {
      console.error(`extensão ${id} na conta ${n}:`, e.message);
    }
  }
  for (const pasta of fs.existsSync(PASTA_EXT) ? fs.readdirSync(PASTA_EXT) : []) {
    if (!cfg.extensoes.some(e => e.id === pasta)) fs.rmSync(path.join(PASTA_EXT, pasta), { recursive: true, force: true });
  }
  return [...mudou];
}
const recarregarContas = contas => contas.length && win?.webContents.send('recarregar', contas);
// página da extensão (ex.: Cockpit da Rotom) numa janela com a sessão da conta: ela enxerga o jogo e o
// armazenamento daquela conta, como enxergaria a aba do pokeidle.io no Chrome
const paineis = {}; // "conta:id" -> janela
function abrirPainel(n, id) {
  const chave = `${n}:${id}`;
  const e = cfg.extensoes.find(x => x.id === id && x.contas.includes(n) && x.pagina);
  if (!e || !carregadas[chave]) return;
  if (paineis[chave] && !paineis[chave].isDestroyed()) return paineis[chave].show();
  const p = paineis[chave] = new BrowserWindow({
    width: 1160, height: 760, title: `${e.curto} · Conta ${n}`, icon: ICONE, autoHideMenuBar: true, backgroundColor: '#0f1115',
    webPreferences: { session: session.fromPartition(`persist:conta${n}`), sandbox: true, contextIsolation: true },
  });
  p.on('page-title-updated', ev => ev.preventDefault()); // o título diz de qual conta é
  p.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url); // links (Discord, site) no navegador
    return { action: 'deny' };
  });
  p.loadURL(`chrome-extension://${carregadas[chave]}/${e.pagina}`);
}

// ---- zoom por conta: em quadros pequenos as janelas do jogo (Market etc.) não cabem.
// O quadro aplica o zoom por CSS (como nas lives): o zoom do Chromium em <webview> às vezes travava o tamanho
// da página e valia dobrado depois de recarregar (70% virava 49%)
const guests = {}; // conta -> webContents do jogo
function aplicarZoom(n, f) {
  if (![1, 2, 3, 4].includes(n) || !Number.isFinite(f)) return;
  f = Math.round(Math.min(1.5, Math.max(0.5, f)) * 10) / 10;
  cfg.zoom = { ...cfg.zoom, [n]: f };
  salvarCfg();
  win.webContents.send('zoom', { n, f });
}
// no modo leve as contas guardam imagens já desenhadas e lixo de JS: o aviso de "memória acabando" do Chromium
// faz cada página soltar isso (~75 MB por conta); o jogo redesenha o que precisar quando voltar a aparecer
async function liberarMemoria() {
  for (const wc of webContents.getAllWebContents().filter(w => w.getType() === 'webview')) { // contas e lives
    try {
      if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
      await wc.debugger.sendCommand('Memory.simulatePressureNotification', { level: 'critical' });
      await wc.debugger.sendCommand('HeapProfiler.collectGarbage');
    } catch {} finally {
      if (wc.debugger.isAttached()) wc.debugger.detach();
    }
  }
}
setInterval(() => { if (cfg.leve) liberarMemoria(); }, 5 * 60000);

const contaDe = wc => [1, 2, 3, 4].find(i => wc.session === session.fromPartition(`persist:conta${i}`));
function prepararConta(wc) {
  const n = contaDe(wc);
  if (!n) return; // lives não têm zoom
  guests[n] = wc;
  wc.on('dom-ready', () => wc.executeJavaScript(ATALHOS_ZOOM).catch(() => {}));
  wc.on('console-message', (e, ...antigo) => {
    const p = /^__idlefarm_zoom([+\-0])$/.exec(e.message ?? antigo[1])?.[1];
    if (p) aplicarZoom(n, p === '0' ? 1 : (cfg.zoom[n] ?? 1) + (p === '+' ? 0.1 : -0.1));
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
    webPreferences: { preload: path.join(__dirname, 'preload.js'), webviewTag: true, backgroundThrottling: false, spellcheck: false },
  });
  // contas e lives carregam sites de fora: nada de Node; só as contas ganham a ponte com a conexão do jogo
  // (spellcheck desligado: o corretor baixa e carrega dicionários que o jogo não usa)
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    if (!/^persist:(conta[1-4]|twitch|kick)$/.test(params.partition)) return e.preventDefault();
    delete prefs.preload;
    if (params.partition.startsWith('persist:conta')) prefs.preload = path.join(__dirname, 'ponte-preload.js');
    Object.assign(prefs, { nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: false });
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
  // Twitch: "canal", "@canal" ou o link inteiro (com ?ref=... e afins); Kick: o link (kick.com/canal) ou "kick:canal",
  // guardado como "kick:canal". Separados por espaço/vírgula, até 4 lives no total
  canais: v => [...new Set(String([].concat(v ?? []).join(' ')).split(/[\s,;]+/).map(c => {
    if (!/kick\.com|^kick:/i.test(c)) return c.replace(/^.*twitch\.tv\//i, '').replace(/^@/, '').match(/^\w*/)[0].toLowerCase();
    const slug = /(?:kick\.com\/|^kick:)@?([\w-]+)/i.exec(c)?.[1];
    return slug ? 'kick:' + slug.toLowerCase() : '';
  }).filter(Boolean))].slice(0, 4),
  recarregarMin: v => Math.max(0, Math.floor(+v) || 0),
  leve: v => v === true,
  semGpu: v => v === true,
  // só liga/desliga contas ou remove extensões já baixadas; adicionar passa por 'ext-adicionar'
  avisos: v => auto.limparAvisos(v),
  mercado: v => auto.limparMercado(v),
  extensoes: v => [].concat(v ?? []).flatMap(e => {
    const atual = cfg.extensoes.find(x => x.id === e?.id);
    return atual ? [{ ...atual, contas: [1, 2, 3, 4].filter(n => [].concat(e.contas ?? []).includes(n)) }] : [];
  }),
};
ipcMain.handle('config', () => ({ ...cfg, jogo: JOGO }));
ipcMain.handle('salvar', async (_, novo) => {
  const ligouLeve = novo.leve === true && !cfg.leve;
  for (const k in limpar) if (k in novo) cfg[k] = limpar[k](novo[k]);
  salvarCfg();
  if (ligouLeve) setTimeout(liberarMemoria, 20000); // depois que as contas pararam de desenhar
  if ('extensoes' in novo) recarregarContas(await sincronizarExtensoes());
  return cfg;
});
ipcMain.handle('ext-adicionar', async (_, link) => {
  const id = /\b([a-p]{32})\b/.exec(String(link))?.[1];
  if (!id) return { erro: 'Cole o link da extensão na Chrome Web Store.' };
  const antiga = cfg.extensoes.find(x => x.id === id);
  if (antiga) { // de novo = atualizar: descarrega antes de trocar os arquivos
    cfg.extensoes = cfg.extensoes.filter(x => x !== antiga);
    await sincronizarExtensoes();
  }
  try {
    const e = await baixarExtensao(id);
    cfg.extensoes = [...cfg.extensoes, { ...e, contas: antiga?.contas ?? [1, 2, 3, 4] }];
    return { ok: e };
  } catch (err) {
    return { erro: `Não deu para baixar a extensão: ${err.message}` };
  } finally {
    salvarCfg();
    recarregarContas(await sincronizarExtensoes());
  }
});
// trocar a GPU só vale com o app reaberto
ipcMain.handle('reiniciar', () => { app.relaunch(); app.quit(); });
ipcMain.handle('entrar-google', (_, n) => entrarComGoogle(Number(n)));
ipcMain.handle('ext-painel', (_, n, id) => { abrirPainel(Number(n), String(id)); });
ipcMain.handle('zoom', (_, n, f) => aplicarZoom(Number(n), Number(f)));

// ---- automação (automacao.js): a ponte de cada conta manda as mensagens do servidor do jogo para cá.
// Nasce no ready: o cofre do Windows (safeStorage) com as sessões das contas sem tela só abre depois dele
let auto;
// só vale o que vem da página do jogo: se a conta navegar para outro site, ele não fala pela ponte
const daPaginaDoJogo = e => { try { return new URL(e.sender.getURL()).origin === ORIGEM_JOGO; } catch { return false; } };
ipcMain.on('ponte', (e, raw) => {
  const n = contaDe(e.sender);
  if (!n || !daPaginaDoJogo(e) || typeof raw !== 'string' || raw.length > 8e6) return;
  try { auto.aoMensagem(n, JSON.parse(raw)); } catch {}
});
ipcMain.on('ponte-sessao', (e, origem) => {
  const n = contaDe(e.sender);
  e.returnValue = n && origem === ORIGEM_JOGO && auto ? auto.entregarSessao(n) : null;
});
ipcMain.handle('sem-tela', (_, n, ligar) => auto.definirSemTela(Number(n), ligar === true));
ipcMain.handle('auto-estado', () => auto.estado());
ipcMain.handle('catalogo', () => auto.catalogo());
ipcMain.handle('avisos-testar', () => auto.testarAvisos());
ipcMain.handle('mercado-ler', () => auto.lerMercadoAgora());
ipcMain.handle('pvp-ler', (_, n) => auto.pvpLer(Number(n)));
ipcMain.handle('pvp-testar', () => auto.pvpTestar());
ipcMain.handle('pvp-parar', () => auto.pvpParar());
ipcMain.handle('pvp-usar', (_, slot) => auto.pvpUsar(Number(slot)));
ipcMain.handle('pvp-trocar', (_, v) => auto.pvpTrocar(v === true));

app.on('second-instance', () => { win.show(); win.focus(); });
app.on('before-quit', () => { saindo = true; loginsAbertos.forEach(p => p.kill()); });

// Nas lives, iframe de fora da Twitch/Kick é anúncio, rastreador ou pagamento (pubmatic, gumgum, criteo, stripe…):
// cada um vira um processo de ~25 MB, e na Twitch chegam a 25 por vez. Live, chat, baú e pontos ficam no domínio
// do site; captchas do login passam.
const IFRAME_LIVE = /(^|\.)(twitch\.tv|ttvnw\.net|jtvnw\.net|twitchcdn\.net|twitchsvc\.net|kick\.com|arkoselabs\.com|funcaptcha\.com|hcaptcha\.com|recaptcha\.net|challenges\.cloudflare\.com)$/;
const iframeDeFora = d => d.resourceType === 'subFrame' && !IFRAME_LIVE.test(new URL(d.url).hostname)
  && !(new URL(d.url).hostname === 'www.google.com' && new URL(d.url).pathname.startsWith('/recaptcha/'));

app.whenReady().then(async () => {
  powerSaveBlocker.start('prevent-app-suspension'); // PC não dorme enquanto o app estiver aberto
  for (const p of ['persist:twitch', 'persist:kick']) session.fromPartition(p).webRequest.onBeforeRequest((d, cb) => cb({ cancel: iframeDeFora(d) }));
  await sincronizarExtensoes(); // antes das contas abrirem: os scripts das extensões entram no começo da página
  auto = criarAutomacao({
    cfg, salvarCfg, guests, wsJogo: ORIGEM_JOGO.replace(/^http/, 'ws'), origemJogo: ORIGEM_JOGO,
    arquivoSessoes: path.join(app.getPath('userData'), 'sem-tela.bin'),
    paraTela: (canal, dados) => win && !win.isDestroyed() && win.webContents.send(canal, dados),
  });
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
