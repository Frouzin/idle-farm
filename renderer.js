const FPS_LEVE = 1;
const $ = s => document.querySelector(s);
const grid = $('#grid');
const gridTw = $('#twitch');
const resumo = $('#resumo');
const form = $('#form');
let cfg = { canais: [], leve: false };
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

function montarConta(c) {
  if (c.wv) return;
  const wv = c.wv = document.createElement('webview');
  wv.setAttribute('partition', `persist:conta${c.n}`); // sessão isolada: cada conta com seu login
  wv.setAttribute('allowpopups', ''); // login com Discord abre popup
  wv.setAttribute('src', cfg.jogo);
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

// página presa carregando (travou sem dar erro) é aberta de novo, como quando ela não abre
setInterval(() => contas.filter(c => c.tile.dataset.estado === 'carregando' && Date.now() - c.desde > 120000).forEach(c => c.recarregar()), 60000);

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
  for (const [aba, vista] of [['#abaContas', grid], ['#abaTwitch', gridTw], ['#abaAvisos', $('#avisos')], ['#abaPvp', $('#pvp')]]) {
    const ativa = vista.id === nome;
    $(aba).ariaSelected = String(ativa);
    vista.classList.toggle('ativa', ativa);
  }
}
$('#abaContas').onclick = () => mostrarAba('grid');
$('#abaTwitch').onclick = () => mostrarAba('twitch');
$('#abaAvisos').onclick = () => mostrarAba('avisos');
$('#abaPvp').onclick = () => { mostrarAba('pvp'); lerArte(); };

function aplicarConfig() {
  form.elements.canais.value = cfg.canais.map(c => c.replace(/^kick:/, 'kick.com/')).join(' ');
  form.elements.semGpu.checked = cfg.semGpu;
  $('#leve').ariaPressed = String(cfg.leve);
  montarExtensoes();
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
  const semGpu = form.elements.semGpu.checked;
  const reabrir = semGpu !== cfg.semGpu;
  await salvar({ canais: form.elements.canais.value, semGpu });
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
    rm.textContent = 'Excluir';
    rm.className = 'excluir';
    rm.ariaLabel = rm.title = `Excluir ${e.nome}`;
    rm.onclick = () => confirm(`Excluir a extensão "${e.nome}"? Ela sai de todas as contas e os arquivos são apagados.`)
      && salvar({ extensoes: cfg.extensoes.filter(x => x.id !== e.id) });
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
farm.config().then(async c => {
  cfg = c;
  contas.forEach(c => c.mostrarZoom(cfg.zoom?.[c.n] ?? 1));
  aplicarConfig();
  montarAvisos();
  pintarLeitor(await farm.estadoLeitor());
  if (!cfg.canais.length) form.closest('details').open = true;
});

// ---------- contas e avisos no celular (a lógica fica em leitor.js, que só lê o jogo) ----------
let leitor = { contas: [], diario: [] };
const fmt = v => (v == null ? '—' : Number(v).toLocaleString('pt-BR'));
const atividade = a => (a.ultimaLuta ? ` · ${fmt(a.derrotados)} derrotados, ${fmt(a.capturas)} capturas · última luta ${new Date(a.ultimaLuta).toLocaleTimeString('pt-BR')}` : '');
let ultimoDiario = '';
function pintarLeitor(s) {
  leitor = s;
  $('#avisosContas').replaceChildren(...leitor.contas.map(a => el('li', {}, `Conta ${a.n}${a.nick ? ` · ${a.nick}` : ''} · ${a.online ? 'conectada' : 'fora'}${a.motivo ? ` · ${a.motivo}` : ''}${a.gold != null ? ` · ${fmt(a.gold)} gold` : ''}${atividade(a)}`)));
  pintarPvp();
  pintarSim();
  const chave = leitor.diario.length + (leitor.diario[0]?.em ?? '');
  if (chave === ultimoDiario) return;
  ultimoDiario = chave;
  $('#diario').replaceChildren(...leitor.diario.map(d => el('li', {}, `${new Date(d.em).toLocaleTimeString('pt-BR')} · ${d.n ? `Conta ${d.n}` : 'App'}: ${d.texto}`)));
}
farm.onLeitor(pintarLeitor);

// ---------- PvP: tabuleiro e simulador (a lógica fica em simulador.js e leitor.js) ----------
for (const n of [1, 2, 3, 4]) $('#pvpConta').add(new Option(`Conta ${n}`, n));
const pct = v => `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const pontosPct = v => `${v > 0 ? '+' : ''}${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}`;
// nicks e nomes vêm do jogo: só textContent (é o que append faz com texto)
const el = (tag, props = {}, ...filhos) => { const e = Object.assign(document.createElement(tag), props); e.append(...filhos); return e; };
const Tab = window.PokeIdleTabuleiro;
const lugar = c => { const k = Tab.CASAS[c], f = Tab.FILEIRAS[k.fileira]; return `fileira ${k.fileira + 1}${k.fileira ? '' : ' (frente)'}, ${k.cx - f.de + 1}ª casa de ${f.ate - f.de + 1}`; };

let arte = null;
async function lerArte() {
  if (arte) return;
  arte = await farm.pvpArte();
  chavePvp = chaveSim = '';
  pintarPvp();
  pintarSim();
  pintarMesa();
}
function sprite(p, px) {
  const s = el('span', { className: `poke${p.shiny ? ' brilha' : ''}` }), slot = arte?.slots[p.especie];
  s.style.width = s.style.height = `${px}px`;
  if (slot) Object.assign(s.style, { backgroundImage: `url("https://pokeidle.io${arte.url}")`, backgroundSize: `${arte.cols * px}px ${arte.rows * px}px`, backgroundPosition: `${-slot[0] * px}px ${-slot[1] * px}px` });
  else s.textContent = p.nome.replace(/^Mega /, '').slice(0, 3);
  return s;
}
const naGrade = (e, c) => { e.style.gridArea = `${Tab.CASAS[c].fileira + 1} / ${Tab.CASAS[c].cx - Tab.colunas[0] + 1}`; return e; };

// ---- tabuleiro: mesa é o time em edição ([{ id, nome, nivel, shiny, especie, casa }])
let mesa = null, origem = '', escolhido = null, contaMesa = null, achadoEm = null;
const sigDe = pecas => pecas.map(p => `${p.id}:${p.casa}`).sort().join();
const linhaPvp = chave => leitor.pvp.linhas.find(l => l.chave === chave && l.pecas);
const daMesa = () => ({ ids: mesa.map(p => p.id), casas: Object.fromEntries(mesa.map(p => [p.id, p.casa])) });
function porNaMesa(chave) {
  const l = linhaPvp(chave);
  if (!l) return;
  mesa = l.pecas.map(p => ({ ...p }));
  origem = chave;
  escolhido = null;
  pintarMesa();
}
function mover(id, casa) {
  const p = mesa.find(x => x.id === id), outro = mesa.find(x => x.casa === casa);
  if (outro) outro.casa = p.casa;
  p.casa = casa;
  escolhido = null;
  pintarMesa();
  $(`#mesa [data-casa="${casa}"]`).focus();
}
function pintarMesa() {
  let arrastado = null;
  $('#mesa').replaceChildren(...Tab.CASAS.map(({ casa }) => {
    const p = mesa?.find(x => x.casa === casa);
    const b = naGrade(el('button', { type: 'button', className: `casa${p ? ' cheia' : ''}`, draggable: !!p, ariaLabel: `${p ? `${p.nome} nível ${p.nivel}` : 'Vazia'}: ${lugar(casa)}`, title: `${p ? `${p.shiny ? '✨ ' : ''}${p.nome} nv ${p.nivel} · ` : ''}${lugar(casa)}` }), casa);
    b.dataset.casa = casa;
    if (p) {
      b.ariaPressed = String(escolhido === p.id);
      b.append(sprite(p, 38), el('small', {}, p.nome));
    }
    b.onclick = () => {
      if (escolhido != null) return mover(escolhido, casa);
      if (!p) return;
      escolhido = p.id;
      b.ariaPressed = 'true';
    };
    b.ondragstart = e => { arrastado = p.id; e.dataTransfer.effectAllowed = 'move'; };
    b.ondragover = e => { if (arrastado != null) { e.preventDefault(); b.classList.add('alvo'); } };
    b.ondragleave = () => b.classList.remove('alvo');
    b.ondrop = e => { e.preventDefault(); if (arrastado != null) mover(arrastado, casa); };
    b.ondragend = () => { arrastado = null; };
    return b;
  }));
  pintarMesaInfo();
}
const textoSim = s => `${pct(s.taxa)}${s.margem ? ` (${pontosPct(s.ganho)} ± ${pontosPct(s.margem).replace('+', '')})` : ''}`;
function pintarMesaInfo() {
  if (!mesa) return;
  const p = leitor.pvp, l = p.linhas.find(x => x.sig === sigDe(mesa)), simulando = leitor.sim.rodando;
  $('#mesaInfo').textContent = !l ? 'Posição nova: ainda não testada.' : [`"${l.nome}"`, l.sim ? `simulador ${textoSim(l.sim)}` : 'ainda não testada'].join(' · ');
  $('#mesaDesfazer').disabled = !linhaPvp(origem) || sigDe(linhaPvp(origem).pecas) === sigDe(mesa);
  $('#mesaSimular').disabled = simulando;
  if ($('#mesaTime').value !== origem) $('#mesaTime').value = origem;
}
$('#mesaTime').onchange = e => porNaMesa(e.target.value);
$('#mesaDesfazer').onclick = () => porNaMesa(origem);
$('#mesaSimular').onclick = () => farm.simPosicao(daMesa());

// ---- cartões: ranqueado e simulador de cada formação e posição, lado a lado
function medida(nome, taxa, texto, dica = '') {
  const b = el('b');
  b.style.width = `${Math.round(100 * (taxa ?? 0))}%`;
  b.dataset.r = taxa >= 0.55 ? 'bom' : taxa >= 0.45 ? 'meio' : 'ruim';
  return el('div', { title: dica }, el('dt', {}, nome), el('dd', {}, taxa == null ? '—' : texto), el('span', { className: 'barrinha' }, b));
}
function cartao(l, estrela) {
  const botao = (texto, fazer, desligado = false) => el('button', { type: 'button', textContent: texto, ariaLabel: `${texto}: ${l.nome}`, disabled: desligado, onclick: e => { e.target.disabled = true; fazer(); } });
  const reais = l.real ? l.real.v + l.real.d : 0, taxaReal = reais ? l.real.v / reais : null;
  const mini = el('div', { className: 'casas mini', ariaHidden: 'true' }, ...Tab.CASAS.map(({ casa }) => {
    const x = l.pecas?.find(y => y.casa === casa);
    return naGrade(el('i', {}, ...(x ? [sprite(x, 20)] : [])), casa);
  }));
  const c = el('article', { className: 'cartao' },
    el('h3', {}, `${estrela ? '★ ' : ''}${l.nome}`, el('em', {}, l.emUso ? 'em uso' : l.slot == null && l.chave !== 'atual' ? 'só no app' : '')),
    el('div', { className: 'corpo' }, mini, el('dl', { className: 'medidas' },
      medida('Ranqueado', taxaReal, `${pct(taxaReal)} · ${fmt(l.real?.v)}V ${fmt(l.real?.d)}D`, 'partidas de verdade com esta formação'),
      medida('Simulador', l.sim?.taxa, l.sim && textoSim(l.sim), l.sim ? `diferença para o time do ranqueado, com a margem · ${new Date(l.sim.em).toLocaleString('pt-BR')}` : ''))));
  Object.assign(c.dataset, { chave: l.chave, uso: l.emUso });
  if (!l.pecas) c.append(el('small', {}, 'O app não reconheceu todos os pokémon desta formação: confira se ainda estão na conta.'));
  c.append(el('span', { className: 'linha' },
    botao('Pôr no tabuleiro', () => { porNaMesa(l.chave); chavePvp = ''; pintarPvp(); $('#pvpTabuleiro').scrollIntoView({ behavior: 'smooth' }); }, !l.pecas),
    botao('Simular', () => farm.simPosicao({ chave: l.chave }), !l.pecas || leitor.sim.rodando),
    ...(l.slot == null && l.chave !== 'atual' ? [botao('Remover', () => farm.pvpRemover(l.chave))] : [])));
  return c;
}
let chavePvp = '';
function pintarPvp() {
  const p = leitor.pvp;
  if (!p) return;
  for (const a of leitor.contas) $('#pvpConta').options[a.n - 1].text = `Conta ${a.n}${a.nick ? ` · ${a.nick}` : ''}`;
  if (p.n !== contaMesa) { // conta trocada agora: o tabuleiro começa pelo time do ranqueado dela
    contaMesa = p.n;
    mesa = null;
    $('#pvpConta').value = p.n;
  }
  const meta = p.posicao == null ? '' : p.posicao <= 1000 ? ' · dentro do top 1000' : ` · faltam ${fmt(p.posicao - 1000)} posições para o top 1000`;
  $('#pvpRank').textContent = !p.lido ? `Abra o PvP na conta ${p.n}, dentro do jogo: o app lê o time quando a janela abre.`
    : p.pontos == null ? '' : `${fmt(p.pontos)} pontos${p.posicao != null ? ` · posição ${fmt(p.posicao)}` : ''}${p.vitorias != null ? ` · ${fmt(p.vitorias)}V ${fmt(p.derrotas)}D` : ''}${meta}`;
  $('#pvpConta').disabled = leitor.sim.rodando;
  const chave = JSON.stringify([p.n, p.linhas, leitor.sim.rodando]);
  if (chave === chavePvp) return; // o estado chega várias vezes por segundo: recriar os botões perderia cliques
  chavePvp = chave;
  const noTabuleiro = p.linhas.filter(l => l.pecas), melhor = p.linhas.reduce((m, l) => ((l.sim?.taxa ?? 0) > (m?.sim?.taxa ?? 0) ? l : m), null);
  $('#mesaTime').replaceChildren(...noTabuleiro.map(l => new Option(`${l.nome}${l.emUso && l.chave !== 'atual' ? ' (em uso)' : ''}`, l.chave)));
  if (mesa && !linhaPvp(origem)) origem = (noTabuleiro.find(l => l.sig === sigDe(mesa)) ?? noTabuleiro.find(l => l.emUso))?.chave ?? ''; // removida
  if (!mesa && noTabuleiro.length) porNaMesa((noTabuleiro.find(l => l.emUso) ?? noTabuleiro[0]).chave);
  $('#pvpTabuleiro').hidden = !mesa;
  $('#pvpComparar').hidden = !p.linhas.length;
  $('#pvpCartoes').replaceChildren(...p.linhas.map(l => cartao(l, l === melhor)));
  pintarMesaInfo();
}
$('#pvpConta').onchange = e => farm.pvpConta(Number(e.target.value));

// ---- simulador
let chaveSim = '';
function pintarSim() {
  const s = leitor.sim;
  if (!s) return;
  for (const id of ['#simTime', '#simReforcos']) $(id).disabled = s.rodando;
  $('#simParar').hidden = !s.rodando;
  $('#simVistos').textContent = s.vistos ? `${fmt(s.vistos)} anúncios de pokémon vistos no RMT na última hora.` : '';
  $('#simMsg').textContent = s.msg;
  if (s.res?.chave && s.res.em !== achadoEm && linhaPvp(s.res.chave)) { // time novo achado: vai para o tabuleiro, menos por cima do que você está montando
    achadoEm = s.res.em;
    if (!mesa || sigDe(mesa) === sigDe(linhaPvp(origem)?.pecas ?? [])) porNaMesa(s.res.chave);
  }
  const chave = JSON.stringify([s.res, s.ofertas]);
  if (chave === chaveSim) return;
  chaveSim = chave;
  const c = s.res?.conferencia;
  $('#simConf').textContent = !s.res ? '' : [s.res.entram.length && `Entram: ${s.res.entram.join(', ')}. Saem: ${s.res.saem.join(', ')}.`, `Medido contra ${s.res.total} times.`,
    c ? `Nas suas últimas ${c.total} partidas com o time de agora, o simulador acertou quem ganhou em ${c.certos}.` : 'Sem partidas recentes com o time de agora para conferir o simulador.'].filter(Boolean).join(' ');
  $('#simOfertasTab').hidden = !s.ofertas.length;
  $('#simOfertas').replaceChildren(...s.ofertas.map(o => el('tr', {},
    el('td', {}, el('span', { className: 'item' }, sprite(o, 26), `${o.shiny ? '✨ ' : ''}${o.nome}${o.zmove ? ` · Z-Move ${o.zmove}` : ''}`)), el('td', {}, fmt(o.nivel)), el('td', {}, `${fmt(o.preco)} ${o.moeda === 'orb' ? 'gemas' : 'gold'}`),
    el('td', { title: 'pontos percentuais de vitória, com a margem de 95%' }, `${pontosPct(o.ganho)} pontos (± ${pontosPct(o.margem).replace('+', '')})`), el('td', {}, o.sai), el('td', {}, lugar(o.casa)),
    el('td', {}, [o.ganho > o.margem ? '' : 'dentro da margem', o.compravelEm > Date.now() ? `pode comprar às ${new Date(o.compravelEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''].filter(Boolean).join(' · ')))));
}
$('#simTime').onclick = () => farm.simTime();
$('#simReforcos').onclick = () => farm.simReforcos();
$('#simParar').onclick = () => farm.simParar();

// ---------- formulário dos avisos ----------
const lerAvisos = () => ({
  ligado: $('#avLigado').checked, topico: cfg.avisos.topico, servidor: $('#avServidor').value.trim(),
  shiny: $('#avShiny').checked, colecao: $('#avColecao').checked, mercado: $('#avMercado').checked, contas: $('#avContas').checked,
  itens: $('#avItens').value,
});
// preenche os campos a partir da config salva (no começo e depois de salvar: não apaga o que está sendo digitado)
function montarAvisos() {
  const A = cfg.avisos;
  $('#avLigado').checked = A.ligado;
  $('#avTopico').value = A.topico;
  $('#avServidor').value = A.servidor;
  for (const k of ['shiny', 'colecao', 'mercado', 'contas']) $(`#av${k[0].toUpperCase()}${k.slice(1)}`).checked = A[k];
  $('#avItens').value = A.itens.join('\n');
}
$('#avTopico').onfocus = e => e.target.select();
$('#avCopiar').onclick = () => navigator.clipboard.writeText(cfg.avisos.topico).then(
  () => { $('#avMsg').textContent = 'Tópico copiado.'; }, () => $('#avTopico').select());
$('#avSalvar').onclick = async () => {
  await salvar({ avisos: lerAvisos() });
  montarAvisos();
  $('#avMsg').textContent = cfg.avisos.ligado ? 'Salvo. Os avisos estão ligados.' : 'Salvo. Os avisos estão desligados.';
};
$('#avTestar').onclick = async () => {
  await salvar({ avisos: lerAvisos() });
  montarAvisos();
  $('#avMsg').textContent = 'mandando…';
  const r = await farm.testarAvisos();
  $('#avMsg').textContent = r.erro ? `O teste não foi: ${r.erro}` : 'Teste enviado: confira o celular.';
};
