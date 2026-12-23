const FPS_LEVE = 1;
const $ = s => document.querySelector(s);
const grid = $('#grid');
const gridTw = $('#twitch');
const resumo = $('#resumo');
const form = $('#form');
let cfg = { canais: [], recarregarMin: 0, leve: false, semTela: [] };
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
    <button class="semtela" aria-pressed="false" title="Experimental: a conta farma sem a página do jogo, pela conexão direta (menos RAM)">Sem tela</button>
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
  tile.querySelector('.semtela').onclick = async e => {
    const b = e.currentTarget; // depois do await o evento já não aponta para o botão
    b.disabled = true;
    try {
      const r = await farm.semTela(n, !cfg.semTela.includes(n));
      if (r?.erro) c.marcar(tile.dataset.estado, r.erro);
    } finally { b.disabled = false; }
  };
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
  const sem = cfg.semTela.includes(c.n);
  const b = c.tile.querySelector('.semtela');
  b.textContent = sem ? 'Com tela' : 'Sem tela';
  b.ariaPressed = String(sem);
  c.tile.classList.toggle('semtela', sem);
  if (sem) { // a página sai; a conta segue pela conexão direta do app (automacao.js)
    if (c.wv) { c.wv.parentElement.remove(); c.wv = null; c.pronta = false; }
    c.tile.classList.remove('leve');
    if (c.tile.dataset.estado !== 'ok') c.marcar('semtela', 'sem tela · conectando');
    return pintarSemTela(c);
  }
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

// conta presa carregando (página travou sem dar erro) é recarregada;
// recarga agendada pula a conta em foco (você pode estar mexendo nela)
let ultimaRecarga = Date.now();
setInterval(() => {
  contas.filter(c => c.tile.dataset.estado === 'carregando' && Date.now() - c.desde > 120000).forEach(c => c.recarregar());
  if (!cfg.recarregarMin || Date.now() - ultimaRecarga < cfg.recarregarMin * 60000) return;
  ultimaRecarga = Date.now();
  // conta aberta em outro lugar fica quieta: recarregar tomaria a sessão de volta
  contas.filter(c => !c.tile.classList.contains('foco') && motivoDe(c.n) !== 'aberta em outro lugar').forEach(c => c.recarregar());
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
  for (const [aba, vista] of [['#abaContas', grid], ['#abaTwitch', gridTw], ['#abaAuto', $('#auto')]]) {
    const ativa = vista.id === nome;
    $(aba).ariaSelected = String(ativa);
    vista.classList.toggle('ativa', ativa);
  }
}
$('#abaContas').onclick = () => mostrarAba('grid');
$('#abaTwitch').onclick = () => mostrarAba('twitch');
$('#abaAuto').onclick = () => mostrarAba('auto');

function aplicarConfig() {
  form.elements.canais.value = cfg.canais.map(c => c.replace(/^kick:/, 'kick.com/')).join(' ');
  form.elements.recarregarMin.value = cfg.recarregarMin;
  form.elements.semGpu.checked = cfg.semGpu;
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
  await salvar({ canais: f.get('canais'), recarregarMin: f.get('recarregarMin'), semGpu });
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
  montarAuto();
  pintarAuto(await farm.estadoAuto());
  if (!cfg.canais.length) form.closest('details').open = true;
});

// ---------- automação: contas sem tela, avisos no celular e Mercado (a lógica fica em automacao.js) ----------
let auto = { contas: [], precos: {}, diario: [] };
const fmt = v => (v == null ? '—' : Number(v).toLocaleString('pt-BR'));
const motivoDe = n => auto.contas.find(a => a.n === n)?.motivo;
const atividade = a => (a.ultimaLuta ? ` · ${fmt(a.derrotados)} derrotados, ${fmt(a.capturas)} capturas · última luta ${new Date(a.ultimaLuta).toLocaleTimeString('pt-BR')}` : '');
function pintarSemTela(c) {
  const a = auto.contas.find(a => a.n === c.n);
  if (!cfg.semTela.includes(c.n) || !a) return;
  if (a.online) c.marcar('ok', 'sem tela · conectada');
  else if (a.motivo) c.marcar('caiu', `sem tela · ${a.motivo}`);
  c.tile.querySelector('.aviso').textContent = `Sem tela (experimental): ${a.online ? `conectada${a.nick ? ` como ${a.nick}` : ''} · ${fmt(a.gold)} gold${atividade(a)}` : 'conectando…'}. "Com tela" traz a página de volta.`;
}
// as 4 linhas de contas são criadas uma vez: o estado chega várias vezes por segundo e recriar os botões perderia cliques
const linhasConta = contas.map(c => {
  const li = document.createElement('li');
  const txt = document.createElement('span');
  const b = document.createElement('button');
  b.type = 'button';
  b.onclick = () => c.tile.querySelector('.semtela').click();
  li.append(txt, b);
  $('#autoContas').append(li);
  return { li, txt, b };
});
let ultimoDiario = '';
function pintarAuto(s) {
  if (s) auto = s;
  for (const a of auto.contas) {
    const l = linhasConta[a.n - 1];
    l.txt.textContent = `Conta ${a.n}${a.nick ? ` · ${a.nick}` : ''} · ${a.online ? 'conectada' : 'fora'}${a.motivo ? ` · ${a.motivo}` : ''}${a.gold != null ? ` · ${fmt(a.gold)} gold` : ''}${atividade(a)}`;
    l.b.textContent = a.semTela ? 'Com tela' : 'Sem tela';
    l.b.ariaLabel = `${l.b.textContent}: conta ${a.n}`;
  }
  contas.forEach(pintarSemTela);
  pintarPvp();
  for (const tr of $('#mkRegras').children) {
    const id = JSON.parse(tr.dataset.item), g = lerLinha(tr), p = auto.precos[`${id}:${g.moeda}`] ?? {}, conta = g.conta;
    tr.querySelector('.bolsa').textContent = fmt(auto.contas.find(a => a.n === conta)?.qtd?.[id]);
    tr.querySelector('.menor').textContent = fmt(p.menor);
    tr.querySelector('.media').textContent = p.media ? `${fmt(Math.round(p.media))} (${fmt(p.unidades)} vendidos)` : '—';
    const est = tr.querySelector('.est');
    est.textContent = p.estimativa ? `${p.estimativa.rotulo} (${Math.round(p.estimativa.r * 100)}%)` : '—';
    est.dataset.r = !p.estimativa ? '' : p.estimativa.r <= 0.85 ? 'bom' : p.estimativa.r > 1.1 ? 'caro' : 'normal';
    tr.querySelector('.faixas').textContent = textoFaixas(p.faixas);
  }
  // mesmas chaves de automacao.js: o retrato de preço é de cada regra (vendas do que ela compraria ou venderia)
  for (const [corpo, compra] of [['#pkCompra', true], ['#pkVenda', false]]) for (const tr of $(corpo).children) {
    const r = lerLinha(tr), especie = r.especie.trim().toLowerCase();
    const chave = [compra ? 'c' : 'v', especie, r.moeda, ...(compra ? [r.nivelMin, r.notaMin, r.shiny] : [r.nivelMax, r.notaMax])].join(':');
    tr.querySelector('.faixas').textContent = textoFaixas(auto.pokemon?.faixas[chave]);
    if (compra) tr.querySelector('.comprados').textContent = fmt(auto.pokemon?.comprados[`${r.conta}:${especie}:${r.moeda}`] ?? 0);
  }
  const chave = auto.diario.length + (auto.diario[0]?.em ?? '');
  if (chave === ultimoDiario) return;
  ultimoDiario = chave;
  $('#mkDiario').replaceChildren(...auto.diario.map(d => {
    const li = document.createElement('li');
    li.textContent = `${new Date(d.em).toLocaleTimeString('pt-BR')} · ${d.n ? `Conta ${d.n}` : 'App'}: ${d.texto}`;
    return li;
  }));
}
farm.onAuto(pintarAuto);

// ---------- PvP: formações no Treino do jogo (a lógica fica em automacao.js) ----------
for (const n of [1, 2, 3, 4]) $('#pvpConta').add(new Option(`Conta ${n}`, n));
const relogio = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const td = (texto, titulo, tag = 'td') => {
  const c = document.createElement(tag);
  c.textContent = texto; // nicks e nomes vêm do jogo: só textContent
  if (titulo) c.title = titulo;
  return c;
};
let tabelaPvp = '';
function pintarPvp() {
  const p = auto.pvp;
  if (!p) return;
  for (const a of auto.contas) $('#pvpConta').options[a.n - 1].text = `Conta ${a.n}${a.nick ? ` · ${a.nick}` : ''}`;
  if (p.n && document.activeElement !== $('#pvpConta')) $('#pvpConta').value = p.n;
  $('#pvpTestar').textContent = p.rodando ? 'Parar teste' : 'Testar formações';
  $('#pvpLer').disabled = p.rodando;
  if (document.activeElement !== $('#pvpTrocar')) $('#pvpTrocar').checked = !!p.trocar;
  const meta = p.posicao == null ? '' : p.posicao <= 1000 ? ' · dentro do top 1000' : ` · faltam ${fmt(p.posicao - 1000)} posições para o top 1000`;
  $('#pvpRank').textContent = p.n && p.pontos != null
    ? `Conta ${p.n}: ${fmt(p.pontos)} pontos${p.posicao != null ? ` · posição ${fmt(p.posicao)}` : ''}${p.vitorias != null ? ` · ${fmt(p.vitorias)}V ${fmt(p.derrotas)}D` : ''}${meta}` : '';
  pintarMsgPvp();
  const chave = JSON.stringify([p.oponentes, p.linhas, p.rodando]);
  if (chave === tabelaPvp) return; // o estado chega várias vezes por segundo: recriar os botões perderia cliques
  tabelaPvp = chave;
  $('#pvpCab').replaceChildren(td('Formação', '', 'th'), td('Ranqueado', 'vitórias e derrotas de verdade com esta formação', 'th'),
    ...p.oponentes.map(o => td(o.nick, `${o.nomes.join(', ')}${o.pontos != null ? ` · ${fmt(o.pontos)} pontos` : ''}`, 'th')), td('Treino', '', 'th'), td('', '', 'th'));
  $('#pvpLinhas').replaceChildren(...p.linhas.map((l, i) => {
    const tr = document.createElement('tr');
    tr.append(td(`${i === 0 && l.lutas ? '★ ' : ''}${l.nome}`), td(l.real && l.real.v + l.real.d ? `${Math.round(100 * l.real.v / (l.real.v + l.real.d))}% (${fmt(l.real.v)}V ${fmt(l.real.d)}D)` : '—'));
    if (l.resultados.erro) {
      const c = td(`não entrou no Treino: ${l.resultados.erro}`);
      c.colSpan = p.oponentes.length;
      tr.append(c);
    } else tr.append(...p.oponentes.map(o => td({ true: '✔', false: '✘' }[l.resultados[o.nick]] ?? '·', `${l.nome} × ${o.nick}`)));
    tr.append(td(l.lutas ? `${l.vitorias}/${l.lutas} (${Math.round(100 * l.vitorias / l.lutas)}%)` : '—'));
    const acao = tr.appendChild(document.createElement('td'));
    if (!l.emUso) {
      const b = acao.appendChild(document.createElement('button'));
      b.type = 'button';
      b.textContent = 'Usar no ranqueado';
      b.ariaLabel = `Usar ${l.nome} no ranqueado`;
      b.disabled = p.rodando;
      b.onclick = () => { b.disabled = true; farm.pvpUsar(l.slot); }; // a resposta chega como mensagem do painel
    } else acao.textContent = 'em uso';
    return tr;
  }));
}
function pintarMsgPvp() {
  const p = auto.pvp;
  if (!p?.rodando) return void ($('#pvpMsg').textContent = p?.msg ?? '');
  const falta = p.proximaEm - Date.now();
  $('#pvpMsg').textContent = `Luta ${Math.min(p.feitas + 1, p.total)} de ${p.total}${falta > 1000 ? ` · próxima em ${relogio(falta)}` : ` · ${p.msg}`}`;
}
setInterval(() => auto.pvp?.rodando && pintarMsgPvp(), 1000);
// as respostas chegam como mensagem do painel (auto.pvp.msg), que a atualização seguinte não apaga
$('#pvpLer').onclick = async () => {
  $('#pvpLer').disabled = true;
  await farm.pvpLer(Number($('#pvpConta').value));
  $('#pvpLer').disabled = false;
};
$('#pvpTestar').onclick = () => (auto.pvp?.rodando ? farm.pvpParar() : farm.pvpTestar());
$('#pvpTrocar').onchange = e => farm.pvpTrocar(e.target.checked);
farm.onSemTela(lista => { cfg.semTela = lista; contas.forEach(montarConta); contas.forEach(aplicarLeve); atualizarResumo(); });

const CONTAS_OP = [1, 2, 3, 4].map(n => [n, `Conta ${n}`]);
const MOEDAS_OP = [['gold', 'gold'], ['orb', 'gemas']];
const textoFaixas = f => (f ? `${fmt(f.rapido)} / ${fmt(f.justo)} / ${fmt(f.alto)} (${fmt(f.vendas)} vendas)` : '—');
// uma linha editável: [chave, rótulo, tipo] vira campo com data-k (tipo: number, checkbox, text ou lista de [valor, texto])
function linhaEditavel(g, nome, campos, infos) {
  const tr = document.createElement('tr');
  const cel = el => { const td = document.createElement('td'); td.append(el); tr.append(td); return el; };
  for (const [k, rotulo, tipo = 'number'] of campos) {
    let i;
    if (Array.isArray(tipo)) {
      i = document.createElement('select');
      for (const [v, t] of tipo) i.add(new Option(t, v, false, String(g[k]) === String(v)));
      if (typeof tipo[0][0] === 'string') i.dataset.texto = '1';
    } else {
      i = document.createElement('input');
      i.type = tipo;
      if (tipo === 'checkbox') i.checked = !!g[k]; else i.value = g[k] ?? '';
      if (tipo === 'number') i.min = k === 'ajuste' ? '-50' : '0';
      if (tipo === 'text') i.dataset.texto = '1';
    }
    i.dataset.k = k;
    i.ariaLabel = `${rotulo}: ${nome}`;
    cel(i);
  }
  for (const k of infos) cel(document.createElement('span')).className = k;
  const rm = cel(document.createElement('button'));
  rm.type = 'button';
  rm.textContent = 'Excluir';
  rm.ariaLabel = `Excluir ${nome} do Mercado`;
  rm.onclick = () => { tr.remove(); $('#mkMsg').textContent = 'Removido. Salve o Mercado para valer.'; };
  return tr;
}
function lerLinha(tr) {
  const g = {};
  for (const el of tr.querySelectorAll('[data-k]')) g[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.dataset.texto ? el.value : Number(el.value);
  return g;
}
function linhaRegra(g) {
  const tr = linhaEditavel(g, g.nome, [['conta', 'Conta que negocia', CONTAS_OP], ['moeda', 'Moeda', MOEDAS_OP],
    ['comprar', 'Comprar', 'checkbox'], ['ate', 'Comprar até ter'], ['precoMax', 'Preço máximo'],
    ['comprarAte', 'Teto de compra', [['fixo', 'preço máx.'], ['rapido', 'rápido'], ['justo', 'justo']]],
    ['vender', 'Vender', 'checkbox'], ['guardar', 'Guardar'], ['piso', 'Piso'],
    ['venderPor', 'Vender por', [['media', 'média 7 dias'], ['rapido', 'rápido'], ['justo', 'justo'], ['alto', 'alto']]],
    ['ajuste', 'Ajuste %'], ['baixar', 'Baixar anúncio parado', 'checkbox']], ['bolsa', 'menor', 'media', 'faixas', 'est']);
  tr.prepend(td(g.nome)); // nome vem do jogo: só textContent
  tr.dataset.item = JSON.stringify(g.itemId);
  tr.dataset.nome = g.nome;
  return tr;
}
const SHINY_OP = [['tanto', 'tanto faz'], ['sim', 'só shiny'], ['nao', 'sem shiny']];
const linhaCompraPk = r => linhaEditavel(r, r.especie || 'nova compra', [['especie', 'Espécie', 'text'], ['conta', 'Conta que compra', CONTAS_OP],
  ['moeda', 'Moeda', MOEDAS_OP], ['nivelMin', 'Nível mínimo'], ['notaMin', 'Nota mínima'], ['shiny', 'Shiny', SHINY_OP],
  ['comprarAte', 'Teto', [['fixo', 'preço máx.'], ['rapido', 'rápido'], ['justo', 'justo']]], ['precoMax', 'Preço máximo'],
  ['avisar', 'Avisar no celular', 'checkbox'], ['comprar', 'Comprar', 'checkbox'], ['quantos', 'Quantos comprar']], ['comprados', 'faixas']);
const linhaVendaPk = r => linhaEditavel(r, r.especie || 'nova venda', [['especie', 'Espécie', 'text'], ['conta', 'Conta que vende', CONTAS_OP],
  ['moeda', 'Moeda', MOEDAS_OP], ['nivelMax', 'Nível máximo'], ['notaMax', 'Nota máxima'], ['preco', 'Preço'], ['dias', 'Dias anunciado'],
  ['renovar', 'Renovar', 'checkbox']], ['faixas']);
const lerRegras = () => [...$('#mkRegras').children].map(tr => ({ itemId: JSON.parse(tr.dataset.item), nome: tr.dataset.nome, ...lerLinha(tr) }));
const lerAvisos = () => ({
  ligado: $('#avLigado').checked, topico: cfg.avisos.topico, servidor: $('#avServidor').value.trim(),
  shiny: $('#avShiny').checked, colecao: $('#avColecao').checked, mercado: $('#avMercado').checked, contas: $('#avContas').checked,
  itens: $('#avItens').value,
});
// preenche os campos a partir da config salva (no começo e depois de salvar: não apaga o que está sendo digitado)
function montarAuto() {
  const A = cfg.avisos, M = cfg.mercado;
  $('#avLigado').checked = A.ligado;
  $('#avTopico').value = A.topico;
  $('#avServidor').value = A.servidor;
  for (const k of ['shiny', 'colecao', 'mercado', 'contas']) $(`#av${k[0].toUpperCase()}${k.slice(1)}`).checked = A[k];
  $('#avItens').value = A.itens.join('\n');
  $('#mkLigado').checked = M.ligado;
  $('#mkSimular').checked = M.simular;
  $('#mkReserva').value = M.reservaGold;
  $('#mkReservaOrb').value = M.reservaOrb;
  $('#mkRegras').replaceChildren(...M.regras.map(linhaRegra));
  $('#pkCompra').replaceChildren(...M.pokemon.comprar.map(linhaCompraPk));
  $('#pkVenda').replaceChildren(...M.pokemon.vender.map(linhaVendaPk));
  $('#lnLigado').checked = M.leilao.ligado;
  $('#lnLance').value = M.leilao.lanceMax;
  $('#lnNomes').value = M.leilao.nomes.join('\n');
  pintarAuto();
}
$('#avTopico').onfocus = e => e.target.select();
$('#avCopiar').onclick = () => navigator.clipboard.writeText(cfg.avisos.topico).then(
  () => { $('#avMsg').textContent = 'Tópico copiado.'; }, () => $('#avTopico').select());
$('#avSalvar').onclick = async () => {
  await salvar({ avisos: lerAvisos() });
  montarAuto();
  $('#avMsg').textContent = cfg.avisos.ligado ? 'Salvo. Os avisos estão ligados.' : 'Salvo. Os avisos estão desligados.';
};
$('#avTestar').onclick = async () => {
  await salvar({ avisos: lerAvisos() });
  montarAuto();
  $('#avMsg').textContent = 'mandando…';
  const r = await farm.testarAvisos();
  $('#avMsg').textContent = r.erro ? `O teste não foi: ${r.erro}` : 'Teste enviado: confira o celular.';
};
let catalogo = [];
$('#mkItem').onfocus = async () => {
  catalogo = await farm.catalogo();
  $('#mkCatalogo').replaceChildren(...catalogo.map(i => new Option(i.nome)));
};
$('#mkAdd').onclick = () => {
  const nome = $('#mkItem').value.trim().toLowerCase();
  const it = catalogo.find(i => i.nome.toLowerCase() === nome);
  if (!it) {
    $('#mkMsg').textContent = catalogo.length ? 'Escolha um item da lista.' : 'A lista de itens aparece quando alguma conta estiver conectada.';
    return;
  }
  $('#mkRegras').append(linhaRegra({ itemId: it.id, nome: it.nome, conta: 1, moeda: 'gold', comprar: false, ate: 0, precoMax: 0, comprarAte: 'fixo',
    vender: false, guardar: 0, piso: 0, venderPor: 'media', ajuste: 0, baixar: false }));
  $('#mkItem').value = '';
  $('#mkMsg').textContent = 'Item adicionado. Ajuste os campos e salve o Mercado.';
};
$('#pkAddCompra').onclick = () => {
  $('#pkCompra').append(linhaCompraPk({ especie: '', conta: 1, moeda: 'gold', nivelMin: 0, notaMin: 0, shiny: 'tanto', comprarAte: 'fixo', precoMax: 0,
    avisar: true, comprar: false, quantos: 1 }));
  $('#mkMsg').textContent = 'Escreva a espécie como o jogo mostra, ajuste os campos e salve o Mercado.';
};
$('#pkAddVenda').onclick = () => {
  $('#pkVenda').append(linhaVendaPk({ especie: '', conta: 1, moeda: 'gold', nivelMax: 100, notaMax: 5, preco: 0, dias: 1, renovar: false }));
  $('#mkMsg').textContent = 'Escreva a espécie como o jogo mostra, ajuste os campos e salve o Mercado.';
};
$('#mkSalvar').onclick = async () => {
  const regras = lerRegras(), ligado = $('#mkLigado').checked, simular = $('#mkSimular').checked;
  if (ligado && !simular && !(cfg.mercado.ligado && !cfg.mercado.simular)
    && !confirm('A automação vai comprar e vender de verdade com o gold e as gemas das contas. Continuar?')) return;
  await salvar({ mercado: {
    ligado, simular, reservaGold: Number($('#mkReserva').value), reservaOrb: Number($('#mkReservaOrb').value), regras,
    pokemon: { comprar: [...$('#pkCompra').children].map(lerLinha), vender: [...$('#pkVenda').children].map(lerLinha) },
    leilao: { ligado: $('#lnLigado').checked, lanceMax: Number($('#lnLance').value), nomes: $('#lnNomes').value },
  } });
  montarAuto();
  const cortadas = regras.filter(g => g.comprar).length - cfg.mercado.regras.filter(g => g.comprar).length;
  $('#mkMsg').textContent = cortadas > 0 ? 'Salvo. Cada item compra por uma conta só: a compra repetida virou só venda.' : 'Salvo.';
};
$('#mkLer').onclick = async () => {
  $('#mkMsg').textContent = 'lendo os preços…';
  await farm.lerMercado();
  pintarAuto(await farm.estadoAuto());
  $('#mkMsg').textContent = auto.mercadoEm ? `Preços lidos às ${new Date(auto.mercadoEm).toLocaleTimeString('pt-BR')}.` : 'Nenhuma conta conectada para ler o Mercado.';
};
