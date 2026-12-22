// Automação: avisos no celular (ntfy), Mercado (estimativa, compra e venda) e contas sem tela.
// As mensagens do servidor do jogo chegam de duas fontes iguais: a ponte dentro da página de cada conta e, nas
// contas sem tela, uma conexão aberta aqui. Os termos do PokeIdle permitem automação no jogo e no Mercado desde
// que respeite as travas, retenções e limites, então:
// - cada item tem no máximo uma conta compradora: as 4 contas nunca disputam o mesmo anúncio
// - o Mercado é lido a cada poucos minutos, e nunca mais rápido que 6 s por conta (o jogo pede 5 s)
// - verificação humana e sessão aberta em outro lugar pausam a conta e avisam: quem responde é você
const { net, safeStorage } = require('electron');
const crypto = require('crypto');
const fs = require('fs');

const PRECO_MIN_GOLD = 2; // com a taxa de 15% do jogo, 2 é o menor preço que rende 1 gold ao vendedor
const MAX_QTD_LOTE = 1_000_000;
const ESPACO_MERCADO_MS = 6000;
const CICLO_MS = 3 * 60000;
const CONTAS = [1, 2, 3, 4];
const dormir = ms => new Promise(r => setTimeout(r, ms));
const inteiro = (v, max = 1e12) => Math.min(max, Math.max(0, Math.floor(Number(v)) || 0));
const mesmoItem = (a, b) => String(a) === String(b);

// ---- contas da mais simples: números que dá para testar sem o jogo
// menor preço anunciado agora contra a média de venda dos últimos 7 dias (o número que o próprio jogo mostra)
function estimativa(menor, media) {
  if (!(menor > 0) || !(media > 0)) return null;
  const r = menor / media;
  return { r: Math.round(r * 100) / 100, rotulo: r <= 0.85 ? 'Bom momento para comprar' : r > 1.1 ? 'Caro agora' : 'Preço normal' };
}
// unidades das faixas da cotação (mais baratas primeiro) sem passar do teto por unidade nem do gold livre
function planoDeCompra(faixas, { teto, falta, livre }) {
  let qtd = 0, total = 0, precoMax = 0;
  for (const f of [...faixas].sort((a, b) => a.preco - b.preco)) {
    if (!(f.preco > 0) || f.preco > teto) break;
    const k = Math.min(f.qtd, falta - qtd, Math.floor((livre - total) / f.preco));
    if (k <= 0) break;
    qtd += k; total += k * f.preco; precoMax = f.preco;
  }
  return qtd ? { qtd, total, precoMax } : null;
}
// média de 7 dias + ajuste, nunca abaixo do piso nem do mínimo do jogo; sem vendas na semana, só o piso
function precoDeVenda(media, { piso = 0, ajuste = 0 } = {}) {
  if (!(media > 0)) return piso >= PRECO_MIN_GOLD ? piso : null;
  return Math.max(PRECO_MIN_GOLD, piso, Math.round(media * (1 + ajuste / 100)));
}

// ---- validação do que vem da tela
const limparAvisos = (v, atual = {}) => ({
  ligado: v?.ligado === true,
  servidor: /^(https:\/\/[\w.-]+|http:\/\/(127\.0\.0\.1|localhost))(:\d+)?$/.test(v?.servidor) ? v.servidor : 'https://ntfy.sh',
  // o tópico é o "endereço" dos avisos: quem souber o nome lê, então nasce aleatório e longo
  topico: /^[\w-]{12,64}$/.test(v?.topico) ? v.topico : atual.topico || `idlefarm-${crypto.randomBytes(9).toString('base64url')}`,
  shiny: v?.shiny !== false,
  colecao: v?.colecao !== false,
  mercado: v?.mercado !== false,
  contas: v?.contas !== false,
  itens: [].concat(v?.itens ?? []).join('\n').split(/[,\n]/).map(s => s.trim().slice(0, 40)).filter(Boolean).slice(0, 30),
});
function limparMercado(v) {
  const compradores = new Set();
  const regras = [].concat(v?.regras ?? []).slice(0, 40).flatMap(g => {
    const itemId = typeof g?.itemId === 'number' ? g.itemId : String(g?.itemId ?? '').slice(0, 64);
    if (itemId === '') return [];
    // um item, uma conta compradora: a segunda regra de compra do mesmo item vira só venda
    const comprar = g.comprar === true && !compradores.has(String(itemId));
    if (comprar) compradores.add(String(itemId));
    return [{
      itemId, nome: String(g.nome ?? itemId).slice(0, 60), conta: CONTAS.includes(+g.conta) ? +g.conta : 1,
      comprar, ate: inteiro(g.ate, MAX_QTD_LOTE), precoMax: inteiro(g.precoMax),
      vender: g.vender === true, guardar: inteiro(g.guardar, MAX_QTD_LOTE), piso: inteiro(g.piso),
      ajuste: Math.min(100, Math.max(-50, Math.round(+g.ajuste) || 0)),
    }];
  });
  return { ligado: v?.ligado === true, simular: v?.simular !== false, reservaGold: inteiro(v?.reservaGold), regras };
}

function criarAutomacao({ cfg, salvarCfg, wsJogo, origemJogo, guests, arquivoSessoes, paraTela }) {
  cfg.avisos = limparAvisos(cfg.avisos, cfg.avisos);
  cfg.mercado = limparMercado(cfg.mercado);
  const contas = Object.fromEntries(CONTAS.map(n => [n, { n, online: false, motivo: null }]));
  const catalogo = new Map(); // id do item -> nome
  const mercado = { resumo: {}, medias: {}, em: 0 };
  const diario = [];
  const quem = n => contas[n].nick || `Conta ${n}`;

  let mudouTimer = null;
  const mudou = () => { mudouTimer ??= setTimeout(() => { mudouTimer = null; paraTela('auto', estado()); }, 500); };
  function anotar(n, texto) {
    diario.unshift({ em: Date.now(), n, texto });
    diario.length = Math.min(diario.length, 60);
    mudou();
  }
  function estado() {
    const precos = {};
    for (const g of cfg.mercado.regras) {
      const menor = mercado.resumo[g.itemId]?.minGold ?? null, m = mercado.medias[g.itemId]?.gold;
      precos[g.itemId] = { menor, media: m?.media ?? null, unidades: m?.unidades ?? 0, estimativa: estimativa(menor, m?.media) };
    }
    return {
      contas: CONTAS.map(n => {
        const c = contas[n];
        return { n, nick: c.nick, gold: c.gold, orbs: c.orbs, online: c.online, motivo: c.motivo, semTela: cfg.semTela.includes(n),
          derrotados: c.derrotados ?? 0, capturas: c.capturas ?? 0, ultimaLuta: c.ultimaLuta ?? null, qtd: Object.fromEntries(cfg.mercado.regras.map(g => [g.itemId, Number(c.items?.[g.itemId] ?? 0)])) };
      }),
      mercadoEm: mercado.em, precos, diario,
    };
  }

  // ---- avisos no celular: o app ntfy assina o tópico; vários avisos juntos viram um só (no máximo 1 a cada 20 s)
  const fila = [];
  let ultimoAviso = 0, avisoTimer = null;
  async function postar(titulo, texto, tags) {
    const A = cfg.avisos;
    // JSON no corpo: títulos com acento e emoji não cabem em cabeçalho HTTP
    const r = await net.fetch(A.servidor, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: A.topico, title: titulo, message: texto, tags: [tags] }),
    });
    if (!r.ok) throw new Error(`o ntfy respondeu ${r.status}`);
  }
  function avisar(titulo, texto, tags = 'bell') {
    if (!cfg.avisos.ligado) return;
    fila.push({ titulo, texto, tags });
    avisoTimer ??= setTimeout(async () => {
      avisoTimer = null;
      ultimoAviso = Date.now();
      const lote = fila.splice(0), um = lote.length === 1 && lote[0];
      try {
        await postar(um ? um.titulo : `Idle Farm: ${lote.length} avisos`, um ? um.texto : lote.map(a => `${a.titulo}: ${a.texto}`).join('\n'), um ? um.tags : 'bell');
      } catch (e) { anotar(0, `aviso não enviado: ${e.message}`); }
    }, Math.max(0, ultimoAviso + 20000 - Date.now()));
  }
  const bateNome = nome => cfg.avisos.itens.some(i => String(nome ?? '').toLowerCase().includes(i.toLowerCase()));

  // ---- mensagens do servidor do jogo
  const esperas = new Set();
  const CAMPOS = ['nick', 'gold', 'orbs', 'items'];
  function aoMensagem(n, m, direto = false) {
    const c = contas[n];
    if (m.t === 'welcome') {
      for (const i of m.itensNossos ?? []) if (i?.id != null) catalogo.set(i.id, String(i.nome ?? i.id));
      for (const k of CAMPOS) c[k] = m.estado?.[k];
      Object.assign(c, { online: true, motivo: null, caiuEm: null, avisouQueda: false });
    } else if (m.t === 'estado' && m.estado) {
      for (const k of CAMPOS) if (m.estado.cheio || m.estado[k] !== undefined) c[k] = m.estado[k];
    } else if (m.t === 'batalha') {
      for (const e of m.ev ?? []) aoEvento(n, e);
    } else if (m.t === 'captcha.pedir') {
      c.motivo = 'verificação humana';
      anotar(n, 'o jogo pediu verificação humana: automação pausada nesta conta');
      if (cfg.avisos.contas) avisar('Verificação humana', `${quem(n)}: abra a conta e responda`, 'warning');
      if (direto) definirSemTela(n, false); // sem tela não dá para responder: a página volta
    } else if (m.t === 'captcha.ok') {
      c.motivo = null;
    } else if (m.t === '__fechou') {
      aoFechar(n, m.code, m.reason);
    }
    for (const w of esperas) if (w.n === n && w.ok(m)) { esperas.delete(w); w.res(m); }
    mudou();
  }
  function aoEvento(n, e) {
    const A = cfg.avisos, c = contas[n];
    // contagem desde que o app abriu: é como se vê que uma conta sem tela continua farmando
    if (e.k === 'morte' || e.k === 'capturado') {
      c.ultimaLuta = Date.now();
      if (e.k === 'morte') c.derrotados = (c.derrotados ?? 0) + 1;
      else c.capturas = (c.capturas ?? 0) + 1;
    }
    if (e.k === 'capturado' && e.pokemon) {
      const p = e.pokemon, txt = `${p.nome} nv ${p.level} (${quem(n)})`;
      if (p.shiny && A.shiny) avisar('Shiny capturado!', txt, 'sparkles');
      else if (e.paraDepot === false && !e.vendidoAuto && A.colecao) avisar('Novo na coleção', txt, 'star');
    } else if (e.k === 'morte') {
      for (const d of e.drops ?? []) if (bateNome(d.nome)) avisar('Item', `${d.nome} ×${d.qtd ?? 1} (${quem(n)})`, 'gem');
    } else if (e.k === 'marketVendido') {
      const txt = `${e.descricao ?? 'anúncio'} por ${e.valor} ${e.moeda === 'orb' ? 'gemas' : 'gold'}`;
      anotar(n, `vendeu ${txt}`);
      if (A.mercado) avisar('Vendido no Mercado', `${txt} (${quem(n)})`, 'moneybag');
    } else if (e.k === 'marketCompradoLote') {
      const nome = catalogo.get(e.itemId) ?? e.itemId;
      const txt = e.qtd > 0 ? `comprou ${e.qtd}× ${nome} por ${e.total} gold` : `compra de ${nome} não feita${e.motivo ? `: ${e.motivo}` : ''}`;
      anotar(n, txt);
      if (A.mercado && e.qtd > 0) avisar('Comprado no Mercado', `${txt} (${quem(n)})`, 'shopping_cart');
    } else if (e.k === 'marketComprado') {
      anotar(n, `compra: ${e.descricao ?? 'anúncio'}${e.sorteio ? ' (sorteio)' : ''}`);
    }
  }
  function aoFechar(n, code, reason) {
    const c = contas[n];
    c.online = false;
    if (code === 4001) {
      c.motivo = 'aberta em outro lugar';
      if (cfg.avisos.contas) avisar('Conta aberta em outro lugar', `${quem(n)}: o app parou de usar esta conta até você recarregá-la`, 'warning');
    } else if (code === 4003 || reason === 'rede-cheia') {
      c.motivo = code === 4003 ? 'bloqueada pelo jogo' : 'limite de contas na rede';
      if (cfg.avisos.contas) avisar('Conta recusada pelo jogo', `${quem(n)}: ${c.motivo}`, 'no_entry');
    } else c.caiuEm ??= Date.now();
  }
  // conta que caiu e não voltou em 5 min (a página e a conexão direta tentam sozinhas antes)
  setInterval(() => {
    for (const c of Object.values(contas)) {
      if (!c.caiuEm || c.avisouQueda || Date.now() - c.caiuEm < 5 * 60000 || !c.nick) continue;
      c.avisouQueda = true;
      if (cfg.avisos.contas) avisar('Conta caiu', `${quem(c.n)} está fora há 5 min`, 'warning');
    }
  }, 60000);

  // ---- envio: pela conexão direta, se a conta estiver sem tela; senão pela ponte da página
  function enviar(n, msg) {
    const s = sockets[n];
    if (s) return s.ws.readyState === 1 && (s.ws.send(JSON.stringify(msg)), true);
    const wc = guests[n];
    return !!wc && !wc.isDestroyed() && (wc.send('ponte-enviar', JSON.stringify(msg)), true);
  }
  const proximo = {}; // conta -> quando pode falar com o Mercado de novo
  async function pedido(n, msg, ok, ms = 15000) {
    const espera = (proximo[n] ?? 0) - Date.now();
    proximo[n] = Math.max(Date.now(), proximo[n] ?? 0) + ESPACO_MERCADO_MS;
    if (espera > 0) await dormir(espera);
    return new Promise(res => {
      const w = { n, ok: m => m.t === 'erro' || ok(m), res };
      esperas.add(w);
      if (!enviar(n, msg)) { esperas.delete(w); return res(null); }
      setTimeout(() => { if (esperas.delete(w)) res(null); }, ms);
    });
  }
  const pronta = n => contas[n].online && !contas[n].motivo;

  // ---- Mercado
  let seq = 0, rodando = false;
  // recusa do jogo (ex.: item que trava depois de comprado) vale por 1 hora: nada de repetir o pedido a cada ciclo
  const recusas = {};
  const recusou = (n, g) => Date.now() - (recusas[`${n}:${g.itemId}`] ?? 0) < 3600000;
  const anotarRecusa = (n, g, r, oque) => { recusas[`${n}:${g.itemId}`] = Date.now(); anotar(n, `${oque} de ${g.nome} recusado pelo jogo: ${r.msg ?? r.chave}. Tenta de novo em 1 hora.`); };
  async function cicloMercado() {
    const M = cfg.mercado, prontas = CONTAS.filter(pronta);
    if (rodando || !M.regras.length || !prontas.length) return;
    rodando = true;
    try {
      const r = await pedido(prontas[0], { t: 'market.itens' }, m => m.t === 'market' && m.aba === 'itens');
      if (r?.t !== 'market') return anotar(prontas[0], `não deu para ler o Mercado${r?.msg ? `: ${r.msg}` : ''}`);
      Object.assign(mercado, { resumo: r.resumo ?? {}, medias: r.medias ?? {}, em: Date.now() });
      mudou();
      if (!M.ligado) return;
      for (const n of prontas) {
        let meus;
        for (const g of M.regras.filter(g => g.conta === n)) {
          if (!pronta(n)) break;
          if (g.comprar) await comprar(n, g);
          if (!g.vender || Number(contas[n].items?.[g.itemId] ?? 0) <= g.guardar) continue;
          meus ??= await lerMeus(n);
          if (meus) await vender(n, g, meus);
        }
      }
    } finally { rodando = false; }
  }
  async function comprar(n, g) {
    const M = cfg.mercado, c = contas[n];
    const falta = Math.min(MAX_QTD_LOTE, g.ate - Number(c.items?.[g.itemId] ?? 0));
    const menor = mercado.resumo[g.itemId]?.minGold, livre = (c.gold ?? 0) - M.reservaGold;
    if (falta <= 0 || !(menor > 0) || menor > g.precoMax || livre < menor || recusou(n, g)) return; // nada no preço: nem pede cotação
    const s = ++seq;
    const cot = await pedido(n, { t: 'market.cotarLote', tipo: 'item', itemId: g.itemId, moeda: 'gold', qtd: falta, seq: s },
      m => m.t === 'market' && m.aba === 'cotacaoLote' && m.seq === s);
    if (cot?.t !== 'market') return anotar(n, `cotação de ${g.nome} falhou${cot?.msg ? `: ${cot.msg}` : ''}`);
    const p = planoDeCompra(cot.faixas ?? [], { teto: g.precoMax, falta, livre });
    if (!p) return;
    const txt = `${p.qtd}× ${g.nome} a até ${p.precoMax} gold (total ${p.total})`;
    if (M.simular) return anotar(n, `[simulação] compraria ${txt}`);
    const r = await pedido(n, { t: 'market.comprarLote', tipo: 'item', itemId: g.itemId, moeda: 'gold', qtd: p.qtd, precoMax: p.precoMax, totalMax: p.total },
      m => m.t === 'batalha' && m.ev?.some(e => e.k === 'marketCompradoLote'));
    if (r?.t === 'erro') anotarRecusa(n, g, r, 'pedido de compra');
    else if (!r) anotar(n, `pediu ${txt}`);
  }
  async function lerMeus(n) {
    const r = await pedido(n, { t: 'market.meus' }, m => m.t === 'market' && m.aba === 'meus');
    return r?.t === 'market' ? r.linhas ?? [] : null;
  }
  async function vender(n, g, meus) {
    if (meus.some(a => mesmoItem(a.itemId, g.itemId)) || recusou(n, g)) return; // já anunciado: espera vender ou expirar
    const qtd = Number(contas[n].items?.[g.itemId] ?? 0) - g.guardar;
    const preco = precoDeVenda(mercado.medias[g.itemId]?.gold?.media, g);
    if (!preco) return anotar(n, `${g.nome}: sem vendas na semana e sem piso, não anunciou`);
    const txt = `${qtd}× ${g.nome} a ${preco} gold cada`;
    if (cfg.mercado.simular) return anotar(n, `[simulação] anunciaria ${txt}`);
    const r = await pedido(n, { t: 'market.criar', tipo: 'item', itemId: g.itemId, pokemonId: null, casaId: null, bicicletaId: null, qtd, preco, moeda: 'gold', dias: null, dm: false },
      () => false, 5000); // sem erro em 5 s = anunciado
    if (r?.t === 'erro') anotarRecusa(n, g, r, 'anúncio');
    else anotar(n, `anunciou ${txt}`);
  }
  // a cada ~3 min, com folga aleatória para as leituras não caírem sempre no mesmo segundo
  (function agendar() { setTimeout(() => cicloMercado().finally(agendar), CICLO_MS + Math.random() * 30000); })();

  // ---- contas sem tela (experimental): a conta fala com o servidor daqui, sem a página do jogo.
  // O que a página faria sozinha (extensões, anti-fraude, captcha) não roda: o jogo pode pedir revisão humana.
  const sockets = {}; // conta -> { ws, parar }
  const lerSessoes = () => {
    try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(arquivoSessoes))); } catch { return {}; }
  };
  const sessoes = lerSessoes(); // conta -> { sessao, dispositivo }: o token fica cifrado pelo Windows
  const guardarSessoes = () => fs.writeFileSync(arquivoSessoes, safeStorage.encryptString(JSON.stringify(sessoes)));

  function conectar(n, tentativa = 0) {
    const s = sessoes[n];
    let sessao;
    try { sessao = JSON.parse(s.sessao); } catch { return; }
    const ws = new WebSocket(wsJogo, { headers: { Origin: origemJogo } });
    const sock = sockets[n] = { ws, parar: false };
    let ultimo = Date.now(), chegou = false;
    const ping = setInterval(() => {
      if (Date.now() - ultimo > 60000) return ws.close(); // servidor mudo: reconecta
      if (ws.readyState === 1) ws.send('{"t":"ping"}');
    }, 25000);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', nick: sessao.nick, token: sessao.token, delta: 2, dispositivo: s.dispositivo }));
    ws.onmessage = ev => {
      ultimo = Date.now();
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'sessao.renovada' && m.token) { // o token novo volta para a página quando a tela voltar
        s.sessao = JSON.stringify({ ...sessao, token: m.token });
        sessao = JSON.parse(s.sessao);
        guardarSessoes();
      }
      if (m.t === 'welcome') chegou = true;
      aoMensagem(n, m, true);
    };
    ws.onerror = () => {};
    ws.onclose = ev => {
      clearInterval(ping);
      if (sockets[n] === sock) delete sockets[n];
      if (sock.parar) return sock.fechou?.();
      aoMensagem(n, { t: '__fechou', code: ev.code, reason: ev.reason }, true);
      if (contas[n].motivo || !cfg.semTela.includes(n)) return; // 4001, 4003, rede cheia: não insiste
      const t = chegou ? 0 : tentativa + 1;
      setTimeout(() => cfg.semTela.includes(n) && !sockets[n] && conectar(n, t), Math.min(300000, 5000 * 2 ** t));
    };
  }
  function desconectar(n) {
    const s = sockets[n];
    if (!s) return Promise.resolve();
    s.parar = true;
    return new Promise(ok => { s.fechou = ok; s.ws.close(1000); setTimeout(ok, 5000); });
  }
  async function definirSemTela(n, ligar) {
    if (!CONTAS.includes(n) || ligar === cfg.semTela.includes(n)) return {};
    if (ligar) {
      if (!safeStorage.isEncryptionAvailable()) return { erro: 'O Windows não ofereceu onde guardar a sessão com segurança.' };
      const wc = guests[n];
      const [sessao, dispositivo] = wc && !wc.isDestroyed()
        ? await wc.executeJavaScript('[localStorage.getItem("sessao"), localStorage.getItem("id-dispositivo")]').catch(() => [])
        : [];
      let ok = false;
      try { const v = JSON.parse(sessao); ok = !!(v?.nick && v?.token); } catch {}
      if (!ok) return { erro: 'Entre na conta antes de deixá-la sem tela.' };
      sessoes[n] = { sessao, dispositivo };
      guardarSessoes();
      cfg.semTela = [...cfg.semTela, n];
      salvarCfg();
      Object.assign(contas[n], { online: false, motivo: null });
      // a página sai primeiro; só então a conexão daqui abre (duas ao mesmo tempo = "sessão tomada")
      const saiu = new Promise(ok => (wc && !wc.isDestroyed() ? wc.once('destroyed', ok) : ok()));
      paraTela('sem-tela', cfg.semTela);
      await Promise.race([saiu, dormir(10000)]);
      await dormir(1500);
      if (cfg.semTela.includes(n)) conectar(n);
    } else {
      cfg.semTela = cfg.semTela.filter(x => x !== n);
      salvarCfg();
      await desconectar(n);
      contas[n].online = false;
      paraTela('sem-tela', cfg.semTela); // a página volta e pega a sessão em entregarSessao
    }
    mudou();
    return {};
  }
  // chamado pela página da conta antes do jogo abrir: devolve a sessão (com o token renovado) que estava aqui
  function entregarSessao(n) {
    if (cfg.semTela.includes(n) || !sessoes[n]) return null;
    const s = sessoes[n];
    delete sessoes[n];
    guardarSessoes();
    return [s.sessao, s.dispositivo];
  }
  // ao abrir o app: contas sem tela sem sessão guardada voltam a ter tela
  cfg.semTela = [].concat(cfg.semTela ?? []).filter(n => CONTAS.includes(n) && sessoes[n]);
  cfg.semTela.forEach(n => conectar(n));

  return {
    aoMensagem, definirSemTela, entregarSessao, estado,
    catalogo: () => [...catalogo].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome)),
    testarAvisos: () => postar('Idle Farm', 'Teste: os avisos do Idle Farm estão chegando.', 'white_check_mark').then(() => ({}), e => ({ erro: e.message })),
    lerMercadoAgora: () => cicloMercado(),
    limparAvisos: v => limparAvisos(v, cfg.avisos),
    limparMercado,
    fecharTudo: () => Promise.all(CONTAS.map(desconectar)),
  };
}

module.exports = { criarAutomacao, estimativa, planoDeCompra, precoDeVenda, limparMercado, limparAvisos };
