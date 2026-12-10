const JOGO = 'https://pokeidle.io/app';
const FPS_LEVE = 1;
const $ = s => document.querySelector(s);
const grid = $('#grid');
const gridTw = $('#twitch');
const resumo = $('#resumo');
const form = $('#form');
let cfg = { canais: [], chrome: [], recarregarMin: 0, leve: false };
let status = { ram: '0', cpu: 0, chrome: {} };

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
    <span class="estado"></span>
    <button class="recarregar" aria-label="Recarregar conta ${n}" title="Recarregar">⟳</button></div>
    <div class="aviso"></div>`;
  grid.append(tile);
  const c = { n, tile, wv: null, pronta: false };
  c.marcar = (estado, texto) => {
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
  return c;
});

function montarConta(c) {
  const noChrome = cfg.chrome.includes(c.n);
  c.tile.classList.toggle('no-chrome', noChrome);
  c.tile.querySelector('.recarregar').hidden = noChrome;
  if (noChrome) {
    if (c.wv) { c.wv.remove(); c.wv = null; c.pronta = false; }
    const rodando = status.chrome[c.n];
    c.tile.querySelector('.aviso').textContent = cfg.navegador
      ? `Esta conta roda numa janela própria do ${cfg.navegador}, onde o login com Google funciona. Se você fechar a janela, ela reabre sozinha.`
      : 'Chrome/Edge não encontrado: instale o Chrome para usar o login com Google.';
    c.marcar(rodando ? 'ok' : 'carregando', rodando ? `rodando no ${cfg.navegador}` : 'abrindo…');
    return;
  }
  if (c.wv) return;
  const wv = c.wv = document.createElement('webview');
  wv.setAttribute('partition', `persist:conta${c.n}`); // sessão isolada: cada conta com seu login
  wv.setAttribute('allowpopups', '');                  // login com Discord abre popup
  wv.setAttribute('src', JOGO);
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
  c.tile.append(wv);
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

// recarga agendada: pula a conta em foco (você pode estar mexendo nela)
let ultimaRecarga = Date.now();
setInterval(() => {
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

// a Twitch esconde o chat (e o baú) em janelas estreitas: diminui o zoom para a página achar que tem 1280px
const ajustarZoom = l => { if (l.pronta) l.wv.setZoomFactor(Math.max(0.25, Math.min(1, l.wv.clientWidth / 1280)) || 1); };
new ResizeObserver(() => lives.forEach(ajustarZoom)).observe(gridTw);

async function qualidadeLeve(l) {
  if (cfg.leve && l.pronta && await l.wv.executeJavaScript(QUALIDADE_160).catch(() => false)) l.wv.reload();
}

function montarTwitch() {
  for (const [canal, l] of lives) if (!cfg.canais.includes(canal)) { l.tile.remove(); lives.delete(canal); }
  for (const canal of cfg.canais) {
    if (lives.has(canal)) continue;
    const tile = document.createElement('section');
    // canal já vem limpo do main (só letras, números e _)
    tile.innerHTML = `<div class="barra"><i></i><b>${canal}</b><span class="estado">carregando</span>
      <button class="som" aria-pressed="false" aria-label="Som da live de ${canal}" title="Som">🔇</button>
      <button class="recarregar" aria-label="Recarregar live de ${canal}" title="Recarregar">⟳</button></div>`;
    const wv = document.createElement('webview');
    wv.setAttribute('partition', 'persist:twitch'); // login da Twitch separado das contas do jogo
    wv.setAttribute('src', `https://www.twitch.tv/${canal}`);
    tile.append(wv);
    gridTw.append(tile);
    const l = { tile, wv, pronta: false, baus: 0, dia: hoje() };
    l.marcar = (estado, texto) => { tile.dataset.estado = estado; tile.querySelector('.estado').textContent = texto; };
    wv.addEventListener('dom-ready', () => { l.pronta = true; l.marcar('ok', `assistindo · ${l.baus} baús hoje`); ajustarZoom(l); qualidadeLeve(l); });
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
  $('#abaTwitch').textContent = `Twitch (${cfg.canais.length})`;
}

setInterval(() => lives.forEach(async l => {
  if (l.dia !== hoje()) Object.assign(l, { dia: hoje(), baus: 0 });
  ajustarZoom(l); // a Twitch navega por dentro e o Chromium às vezes desfaz o zoom
  if (!l.pronta || !await l.wv.executeJavaScript(CLICAR_BAU).catch(() => false)) return;
  l.baus++;
  l.marcar('ok', `assistindo · ${l.baus} baús hoje`);
  atualizarResumo();
}), 10000);

// ---------- topo, abas e configurações ----------
function atualizarResumo() {
  const ok = contas.filter(c => c.tile.dataset.estado === 'ok').length;
  const baus = [...lives.values()].reduce((s, l) => s + l.baus, 0);
  const tw = cfg.canais.length
    ? `${cfg.canais.length} live${cfg.canais.length > 1 ? 's' : ''} · ${baus} baús hoje (+${baus * 50} pts)`
    : 'Twitch: adicione canais em Configurações';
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
  form.elements.canais.value = cfg.canais.join(' ');
  form.elements.recarregarMin.value = cfg.recarregarMin;
  form.querySelectorAll('[name=chrome]').forEach(b => { b.checked = cfg.chrome.includes(+b.value); });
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
  await salvar({ canais: f.get('canais'), chrome: f.getAll('chrome'), recarregarMin: f.get('recarregarMin') });
  form.closest('details').open = false;
};
farm.onStatus(s => {
  status = s;
  contas.filter(c => cfg.chrome.includes(c.n)).forEach(montarConta);
  atualizarResumo();
});
farm.config().then(c => {
  cfg = c;
  aplicarConfig();
  if (!cfg.canais.length) form.closest('details').open = true;
});
