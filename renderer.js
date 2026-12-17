const JOGO = 'https://pokeidle.io/app';
const FPS_LEVE = 1;
const $ = s => document.querySelector(s);
const grid = $('#grid');
const gridTw = $('#twitch');
const resumo = $('#resumo');
const form = $('#form');
let cfg = { canais: [], recarregarMin: 0, leve: false };
let status = { ram: '0', cpu: 0 };

// Roda dentro da página do jogo. No modo leve a conta se comporta como uma aba em segundo plano:
// document.hidden = true (o próprio jogo economiza), animações a 1 quadro/s e nada é desenhado.
// O farm continua porque o jogo é guiado pelo servidor (WebSocket); o rAF ali só anima a tela.
const LEVE = on => `(() => {
  const st = window.__leve || (window.__leve = (() => {
    const s = { on: false, frame: -1, next: 0, seq: 0, ids: new Map() };
    const raf = requestAnimationFrame.bind(window), caf = cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = cb => {
      const id = ++s.seq;
      const tick = t => {
        if (s.on && t !== s.frame) {
          if (t < s.next) return s.ids.set(id, raf(tick));
          s.frame = t; s.next = t + ${1000 / FPS_LEVE};
        }
        s.ids.delete(id);
        cb(t);
      };
      s.ids.set(id, raf(tick));
      return id;
    };
    window.cancelAnimationFrame = id => { caf(s.ids.has(id) ? s.ids.get(id) : id); s.ids.delete(id); };
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => s.on });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s.on ? 'hidden' : 'visible' });
    return s;
  })());
  if (st.on === ${on}) return;
  st.on = ${on};
  document.documentElement.style.visibility = st.on ? 'hidden' : '';
  document.dispatchEvent(new Event('visibilitychange'));
})()`;

// ---------- contas do jogo ----------
const contas = [1, 2, 3, 4].map(n => {
  const tile = document.createElement('section');
  tile.innerHTML = `<div class="barra"><i></i>
    <button class="nome" aria-pressed="false" title="Focar / voltar à grade">Conta ${n}</button>
    <span class="plataforma jogo" hidden></span>
    <span class="estado"></span>
    <span class="paineis"></span>
    <button class="google" title="O login acontece no Chrome e a conta volta para cá">Entrar com Google</button>
    <span class="zoom" role="group" aria-label="Zoom da conta ${n}">
      <button class="menos" aria-label="Diminuir zoom" title="Diminuir zoom (Ctrl − ou Ctrl + roda do mouse)">−</button>
      <button class="pct" title="Voltar a 100% (Ctrl 0)">100%</button>
      <button class="mais" aria-label="Aumentar zoom" title="Aumentar zoom (Ctrl +)">+</button></span>
    <button class="recarregar" aria-label="Recarregar conta ${n}" title="Recarregar">⟳</button></div>
    <div class="aviso"></div>`;
  grid.append(tile);
  const c = { n, tile, wv: null, pronta: false };
  c.marcar = (estado, texto) => {
    if (tile.dataset.estado !== estado) c.desde = Date.now();
    tile.dataset.estado = estado;
    tile.querySelector('.estado').textContent = texto;
    atualizarResumo();
  };
  c.recarregar = () => {
    if (!c.wv) return;
    c.pronta = false;
    c.marcar('carregando', 'carregando');
    c.wv.reload();
  };
  tile.querySelector('.recarregar').onclick = c.recarregar;
  tile.querySelector('.nome').onclick = () => focar(c);
  tile.querySelector('.google').onclick = () => entrarComGoogle(c);
  // zoom menor = o jogo enxerga uma tela maior e janelas como o Market cabem no quadro
  c.zoom = 1;
  c.mostrarZoom = f => { c.zoom = f; tile.style.setProperty('--s', f); tile.querySelector('.pct').textContent = `${Math.round(f * 100)}%`; };
  tile.querySelector('.menos').onclick = () => farm.zoom(n, c.zoom - 0.1);
  tile.querySelector('.mais').onclick = () => farm.zoom(n, c.zoom + 0.1);
  tile.querySelector('.pct').onclick = () => farm.zoom(n, 1);
  return c;
});

// O Google bloqueia login dentro do app: o login acontece no Chrome e só a sessão do jogo vem para cá
async function entrarComGoogle(c) {
  const botao = c.tile.querySelector('.google');
  if (!c.pronta) return c.marcar(c.tile.dataset.estado, 'espere a conta carregar e tente de novo');
  botao.disabled = true;
  c.marcar('login', 'faça o login com Google na janela do Chrome…');
  const r = await farm.entrarGoogle(c.n);
  botao.disabled = false;
  if (r.erro) return c.marcar('caiu', r.erro);
  // pares [chave, valor] lidos do localStorage do pokeidle.io no Chrome; JSON vira literal JS seguro
  await c.wv.executeJavaScript(`${JSON.stringify(r.pares)}.forEach(([k, v]) => v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v))`);
  c.recarregar();
}

// cada conta pode rodar outro jogo idle de navegador (Configurações); sem escolha, o PokeIdle
const jogoDa = n => cfg.jogos?.[n] || JOGO;
function montarConta(c) {
  const url = jogoDa(c.n), host = new URL(url).host.replace(/^www\./, '');
  const etiqueta = c.tile.querySelector('.jogo');
  etiqueta.hidden = host === 'pokeidle.io';
  etiqueta.textContent = host;
  c.tile.querySelector('.google').hidden = host !== 'pokeidle.io'; // o login com Google copia a sessão do PokeIdle
  if (c.wv) {
    if (c.jogo === url) return;
    c.jogo = url;
    c.pronta = false;
    c.marcar('carregando', 'carregando');
    return c.wv.loadURL(url).catch(() => {}); // falha de carga cai no did-fail-load
  }
  c.jogo = url;
  const wv = c.wv = document.createElement('webview');
  wv.setAttribute('partition', `persist:conta${c.n}`); // sessão isolada: cada conta com seu login
  wv.setAttribute('allowpopups', ''); // login com Discord abre popup
  wv.setAttribute('src', url);
  let tentando = false;
  const caiu = () => {
    if (tentando || c.wv !== wv) return;
    tentando = true;
    c.pronta = false;
    c.marcar('caiu', 'caiu, tentando de novo em 30s');
    setTimeout(() => { tentando = false; if (c.wv === wv) c.recarregar(); }, 30000);
  };
  wv.addEventListener('dom-ready', () => { c.pronta = true; c.marcar('ok', 'rodando'); aplicarLeve(c); });
  wv.addEventListener('render-process-gone', caiu);
  wv.addEventListener('did-fail-load', e => { if (e.isMainFrame && e.errorCode !== -3) caiu(); });
  const palco = document.createElement('div'); // o zoom da conta (--s do quadro) vale no palco, como nas lives
  palco.className = 'palco';
  palco.append(wv);
  c.tile.append(palco);
  c.marcar('carregando', 'carregando');
}

const emLeve = c => cfg.leve && !c.tile.classList.contains('foco');
function aplicarLeve(c) {
  if (!c.wv) return;
  c.tile.classList.toggle('leve', emLeve(c));
  c.tile.querySelector('.aviso').textContent = `Modo leve: farmando sem desenhar o jogo. Clique em "Conta ${c.n}" para ver.`;
  if (c.pronta) c.wv.executeJavaScript(LEVE(emLeve(c))).catch(() => {});
}

function focar(c) {
  const sair = c.tile.classList.contains('foco');
  contas.forEach(o => { o.tile.classList.remove('foco'); o.tile.querySelector('.nome').ariaPressed = 'false'; });
  grid.classList.toggle('modo-foco', !sair);
  if (!sair) { c.tile.classList.add('foco'); c.tile.querySelector('.nome').ariaPressed = 'true'; }
  contas.forEach(aplicarLeve);
}

// conta presa carregando (página travou sem dar erro) é recarregada;
// recarga agendada pula a conta em foco (você pode estar mexendo nela)
let ultimaRecarga = Date.now();
setInterval(() => {
  contas.filter(c => c.tile.dataset.estado === 'carregando' && Date.now() - c.desde > 120000).forEach(c => c.recarregar());
  if (!cfg.recarregarMin || Date.now() - ultimaRecarga < cfg.recarregarMin * 60000) return;
  ultimaRecarga = Date.now();
  contas.filter(c => !c.tile.classList.contains('foco')).forEach(c => c.recarregar());
}, 60000);

// ---------- multi cam da Twitch ----------
const CLICAR_BAU = `(() => {
  const b = document.querySelector('.claimable-bonus__icon, button[aria-label="Claim Bonus"]');
  b?.click();
  return !!b;
})()`;
// o player da Twitch lê a qualidade daqui quando abre; true = mudou e precisa recarregar
const QUALIDADE_160 = `(() => {
  const v = JSON.stringify({ default: '160p30' });
  if (localStorage.getItem('video-quality') === v) return false;
  localStorage.setItem('video-quality', v);
  return true;
})()`;
const hoje = () => new Date().toDateString();
const lives = new Map(); // canal -> { tile, wv, pronta, baus, dia }

// a Twitch esconde o chat (e o baú) em telas estreitas: a live é desenhada com 1280px e reduzida por CSS
// (o zoom do Chromium era desfeito quando a Twitch navegava por dentro)
const escala = new ResizeObserver(itens => itens.forEach(({ target }) =>
  target.style.setProperty('--s', Math.min(1, target.clientWidth / 1280) || 1)));

async function qualidadeLeve(l) {
  // shortcut: a Kick não guarda a qualidade no navegador e o menu do player não abriu por script; fica na que ela escolher
  if (cfg.leve && l.pronta && !l.kick && await l.wv.executeJavaScript(QUALIDADE_160).catch(() => false)) l.wv.reload();
}

function montarTwitch() {
  for (const [canal, l] of lives) {
    if (cfg.canais.includes(canal)) continue;
    escala.unobserve(l.tile.querySelector('.palco'));
    l.tile.remove();
    lives.delete(canal);
  }
  for (const canal of cfg.canais) {
    if (lives.has(canal)) continue;
    const kick = canal.startsWith('kick:'), nome = kick ? canal.slice(5) : canal;
    const tile = document.createElement('section');
    // canal já vem limpo do main (só letras, números, _ e -)
    tile.innerHTML = `<div class="barra"><i></i><b>${nome}</b><span class="plataforma">${kick ? 'Kick' : 'Twitch'}</span><span class="estado">carregando</span>
      <button class="som" aria-pressed="false" aria-label="Som da live de ${nome}" title="Som">🔇</button>
      <button class="recarregar" aria-label="Recarregar live de ${nome}" title="Recarregar">⟳</button></div>`;
    const wv = document.createElement('webview');
    wv.setAttribute('partition', kick ? 'persist:kick' : 'persist:twitch'); // login de cada site separado das contas do jogo
    wv.setAttribute('src', kick ? `https://kick.com/${nome}` : `https://www.twitch.tv/${canal}`);
    const palco = document.createElement('div');
    palco.className = 'palco';
    palco.append(wv);
    tile.append(palco);
    gridTw.append(tile);
    escala.observe(palco);
    const l = { tile, wv, kick, pronta: false, baus: 0, dia: hoje() };
    l.marcar = (estado, texto) => { tile.dataset.estado = estado; tile.querySelector('.estado').textContent = texto; };
    l.assistindo = () => l.marcar('ok', kick ? 'assistindo' : `assistindo · ${l.baus} baús hoje`);
    wv.addEventListener('dom-ready', () => { l.pronta = true; l.assistindo(); qualidadeLeve(l); });
    wv.addEventListener('render-process-gone', () => { l.pronta = false; l.marcar('caiu', 'caiu, voltando em 30s'); setTimeout(() => wv.reload(), 30000); });
    tile.querySelector('.recarregar').onclick = () => { l.pronta = false; wv.reload(); };
    tile.querySelector('.som').onclick = e => {
      const on = e.currentTarget.ariaPressed !== 'true';
      e.currentTarget.ariaPressed = String(on);
      e.currentTarget.textContent = on ? '🔊' : '🔇';
      wv.setAudioMuted(!on);
    };
    lives.set(canal, l);
  }
  gridTw.dataset.n = cfg.canais.length;
  $('#abaTwitch').textContent = `Lives (${cfg.canais.length})`;
}

setInterval(() => lives.forEach(async l => {
  if (l.dia !== hoje()) Object.assign(l, { dia: hoje(), baus: 0 });
  if (l.kick || !l.pronta || !await l.wv.executeJavaScript(CLICAR_BAU).catch(() => false)) return;
  l.baus++;
  l.assistindo();
  atualizarResumo();
}), 10000);

// ---------- topo, abas e configurações ----------
function atualizarResumo() {
  const ok = contas.filter(c => c.tile.dataset.estado === 'ok').length;
  const baus = [...lives.values()].reduce((s, l) => s + l.baus, 0);
  const n = cfg.canais.length, temTwitch = cfg.canais.some(c => !c.startsWith('kick:'));
  const tw = n
    ? `${n} live${n > 1 ? 's' : ''}${temTwitch ? ` · ${baus} baús hoje (+${baus * 50} pts)` : ''}`
    : 'Lives: adicione canais em Configurações';
  resumo.textContent = `${ok}/4 contas rodando · ${tw} · CPU ${status.cpu}% · RAM ${status.ram} GB`;
}

function mostrarAba(nome) {
  for (const [aba, vista] of [['#abaContas', grid], ['#abaTwitch', gridTw]]) {
    const ativa = vista.id === nome;
    $(aba).ariaSelected = String(ativa);
    vista.classList.toggle('ativa', ativa);
  }
}
$('#abaContas').onclick = () => mostrarAba('grid');
$('#abaTwitch').onclick = () => mostrarAba('twitch');

function aplicarConfig() {
  form.elements.canais.value = cfg.canais.map(c => c.replace(/^kick:/, 'kick.com/')).join(' ');
  form.elements.recarregarMin.value = cfg.recarregarMin;
  form.elements.semGpu.checked = cfg.semGpu;
  for (const n of [1, 2, 3, 4]) form.elements[`jogo${n}`].value = cfg.jogos?.[n] ?? '';
  montarExtensoes();
  $('#leve').ariaPressed = String(cfg.leve);
  contas.forEach(montarConta);
  contas.forEach(aplicarLeve);
  montarTwitch();
  lives.forEach(qualidadeLeve);
  atualizarResumo();
}
async function salvar(parte) {
  cfg = { ...cfg, ...await farm.salvar(parte) };
  aplicarConfig();
}

$('#leve').onclick = () => salvar({ leve: !cfg.leve });
form.onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(form);
  const semGpu = form.elements.semGpu.checked;
  const reabrir = semGpu !== cfg.semGpu;
  const jogos = Object.fromEntries([1, 2, 3, 4].map(n => [n, f.get(`jogo${n}`)]));
  await salvar({ canais: f.get('canais'), recarregarMin: f.get('recarregarMin'), semGpu, jogos });
  form.closest('details').open = false;
  if (reabrir && confirm('A troca da aceleração de vídeo só vale com o app reaberto. Reabrir agora? As contas voltam sozinhas.')) farm.reiniciar();
};
// ---------- extensões: botões 1–4 ligam/desligam cada conta ----------
const extMsg = $('#extMsg');
function montarExtensoes() {
  // botão no quadro da conta para extensões com página própria (o que seria o ícone na barra do Chrome)
  for (const c of contas) {
    c.tile.querySelector('.paineis').replaceChildren(...cfg.extensoes.filter(e => e.pagina && e.contas.includes(c.n)).map(e => {
      const b = document.createElement('button');
      b.textContent = e.curto;
      b.title = `Abrir ${e.nome} da conta ${c.n}`;
      b.onclick = () => farm.abrirPainel(c.n, e.id);
      return b;
    }));
  }
  $('#extLista').replaceChildren(...cfg.extensoes.map(e => {
    const li = document.createElement('li');
    const nome = document.createElement('span'); // nome vem do manifesto da extensão: só textContent
    nome.className = 'nome';
    nome.textContent = e.nome;
    nome.title = `${e.nome} ${e.versao}`;
    li.append(nome);
    for (const n of [1, 2, 3, 4]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = n;
      b.ariaPressed = String(e.contas.includes(n));
      b.ariaLabel = `${e.nome} na conta ${n}`;
      b.onclick = () => salvar({ extensoes: cfg.extensoes.map(x => x.id !== e.id ? x
        : { ...x, contas: x.contas.includes(n) ? x.contas.filter(c => c !== n) : [...x.contas, n] }) });
      li.append(b);
    }
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '✕';
    rm.ariaLabel = rm.title = `Remover ${e.nome}`;
    rm.onclick = () => salvar({ extensoes: cfg.extensoes.filter(x => x.id !== e.id) });
    li.append(rm);
    return li;
  }));
}
$('#extAdd').onclick = async () => {
  const campo = form.elements.extLink;
  $('#extAdd').disabled = true;
  extMsg.textContent = 'baixando da Chrome Web Store…';
  const r = await farm.adicionarExtensao(campo.value);
  $('#extAdd').disabled = false;
  cfg = await farm.config();
  montarExtensoes();
  extMsg.textContent = r.erro || `${r.ok.nome} ${r.ok.versao} instalada. As contas marcadas recarregam para ela entrar.`;
  if (!r.erro) campo.value = '';
};
form.elements.extLink.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#extAdd').click(); } };
farm.onRecarregar(ns => ns.forEach(n => contas[n - 1].recarregar()));

farm.onStatus(s => { status = s; atualizarResumo(); });
farm.onZoom(({ n, f }) => contas[n - 1].mostrarZoom(f));
farm.config().then(c => {
  cfg = c;
  contas.forEach(c => c.mostrarZoom(cfg.zoom?.[c.n] ?? 1));
  aplicarConfig();
  if (!cfg.canais.length) form.closest('details').open = true;
});
