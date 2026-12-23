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

const PRECO_MIN = { gold: 2, orb: 2 }; // com a taxa de 15% do jogo, 2 é o menor preço que rende 1 ao vendedor
const PRECO_MIN_GOLD = PRECO_MIN.gold;
const MOEDAS = ['gold', 'orb']; // orb = gemas
const SEMANA_MS = 7 * 86400000;
const VENDAS_VALEM_MS = 30 * 60000; // histórico de vendas de cada item é relido a cada 30 min
const BAIXAR_APOS_MS = 6 * 3600000; // anúncio parado há 6 h (desde que foi criado ou baixado) pode descer de preço
const LEILAO_CADA_MS = 10 * 60000;
const MAX_QTD_LOTE = 1_000_000;
const ESPACO_MERCADO_MS = 6000;
const CICLO_MS = 3 * 60000;
const CONTAS = [1, 2, 3, 4];
const MAX_OPONENTES = 8; // cada luta do Treino espera o intervalo dele: 8 adversários por formação já dão o retrato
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

// ---- preço pelas vendas de verdade (histórico global do Mercado)
// "5× Cocoon Stone" vendido por 73500 = [14700 cada, 5 unidades]
function precoDaVenda(l) {
  const qtd = Number(/^(\d+)\s*×/.exec(l?.descricao ?? '')?.[1] ?? 1);
  return l?.bruto > 0 && qtd > 0 ? [l.bruto / qtd, qtd] : null;
}
// rápido, justo e alto: preços até os quais saíram 1/4, 1/2 e 3/4 das unidades vendidas (cada venda pesa a quantidade
// dela: 1 pedra vendida cara não vale o mesmo que um lote de 100 mil). Não se mexem com uma venda absurda, como a média
// se mexe. Recebe [preço, quantidade] ou só o preço. Com menos de 5 vendas não dá retrato.
function faixasDePreco(vendas) {
  const v = vendas.map(x => (Array.isArray(x) ? x : [x, 1])).filter(([p, q]) => p > 0 && q > 0).sort((a, b) => a[0] - b[0]);
  if (v.length < 5) return null;
  const total = v.reduce((s, [, q]) => s + q, 0);
  const ate = f => { let soma = 0; for (const [p, q] of v) if ((soma += q) >= f * total) return Math.round(p); };
  return { rapido: ate(0.25), justo: ate(0.5), alto: ate(0.75), vendas: v.length };
}
// anúncio parado há 6 h com alguém mais barato: desce para 1 abaixo do menor, nunca abaixo do piso nem do mínimo do jogo.
// O jogo só deixa editar depois de editavelEm.
function precoParaBaixar(a, { menor, piso = 0, minimo = 2, desde, agora = Date.now() }) {
  if (Number(a.editavelEm) > agora || agora - (desde ?? a.criadoEm) < BAIXAR_APOS_MS) return null;
  if (!(menor > 0) || menor >= a.preco) return null;
  const novo = Math.max(piso, minimo, menor - 1);
  return novo < a.preco ? novo : null;
}
// a ficha de um anúncio ou venda de pokémon; sem nome nela, o nome sai da descrição ("Dragonite Nv 122")
const fichaDe = l => ({ ...l?.ficha, nome: l?.ficha?.nome ?? /^(.+?)\s+Nv\b/i.exec(l?.descricao ?? '')?.[1] ?? '' });
const mesmoNome = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
// anúncio de pokémon que a regra de compra aceita (a ficha é a do anúncio)
const pokemonParaComprar = (f, r) => mesmoNome(f?.nome, r.especie) && f.level >= r.nivelMin && (f.nota ?? 0) >= r.notaMin
  && (r.shiny === 'tanto' || f.shiny === (r.shiny === 'sim'));
// pokémon do depot que a regra de venda pode anunciar: nunca shiny, inicial, com apelido, refino, TM ou item segurado
const pokemonParaVender = (p, r, travados) => p?.slot == null && !travados.has(Number(p.id)) && mesmoNome(p.nome, r.especie)
  && !p.shiny && !p.starter && !p.apelido && !(p.refinoTotal > 0) && !p.tmElemental && !p.tmAoe && p.heldItemId == null
  && p.level <= r.nivelMax && (p.nota ?? 0) <= r.notaMax;

// ---- PvP: as lutas são do Treino do próprio jogo (o motor de verdade, no servidor); aqui só se escolhe quem luta
// cópia de um pokémon do time de um adversário, no formato dos pokémon de teste do Treino.
// shortcut: refino e bônus de ginásio do adversário não entram (o Treino não aceita), então a cópia sai um pouco mais fraca
function copiaDoPokemon(pk) {
  if (pk?.speciesId == null) return null;
  return {
    speciesId: pk.speciesId, level: pk.level, qualidade: pk.quality ?? pk.qualidade, potencia: pk.potencia, shiny: !!pk.shiny,
    ivs: { ...pk.ivs }, tmElemental: pk.tmElemental ?? null, tmFisico: pk.tmFisico === true,
  };
}
const mesmaFormacao = (a, b) => a.ids.length === b.ids.length
  && a.ids.every(id => b.ids.includes(id) && String(a.casas[id] ?? '') === String(b.casas[id] ?? ''));
// quem luta: as formações salvas no jogo e o time do ranqueado, se ele não for uma delas
function candidatosPvp(formacoes, time, casas) {
  const ids = [].concat(time ?? []).map(p => p?.id ?? p).filter(id => id != null);
  const atual = { chave: 'atual', slot: null, nome: 'Time do ranqueado', ids, casas: casas ?? {}, real: null, emUso: true };
  const lista = [].concat(formacoes ?? []).filter(f => f?.ids?.length).map(f => {
    const c = { chave: `f${f.slot}`, slot: f.slot, nome: String(f.nome || `Formação ${f.slot}`), ids: f.ids, casas: f.casas ?? {},
      real: { v: (f.v ?? 0) + (f.cv ?? 0), d: (f.d ?? 0) + (f.cd ?? 0) } };
    return { ...c, emUso: mesmaFormacao(c, atual) };
  });
  if (ids.length && !lista.some(f => f.emUso)) lista.unshift(atual);
  return lista;
}
// vitórias de cada formação no Treino, a melhor primeiro (empate: a que ganha mais no ranqueado de verdade)
function placarPvp(candidatos, placar) {
  const taxa = r => (r && r.v + r.d ? r.v / (r.v + r.d) : 0);
  return candidatos.map(c => {
    const lutas = Object.values(placar[c.chave] ?? {}).filter(v => typeof v === 'boolean');
    return { ...c, lutas: lutas.length, vitorias: lutas.filter(Boolean).length };
  }).sort((a, b) => (b.lutas ? b.vitorias / b.lutas : -1) - (a.lutas ? a.vitorias / a.lutas : -1) || taxa(b.real) - taxa(a.real));
}

// troca automática: só para formação salva que ganhou mais no Treino que a que está em uso (empate fica como está)
const taxaTreino = c => (c?.lutas ? c.vitorias / c.lutas : -1);
function trocaPvp(ordem, placar) {
  const melhor = ordem[0], emUso = ordem.find(c => c.emUso);
  return melhor && melhor.slot != null && !melhor.emUso && melhor.lutas > 0 && !placar[melhor.chave]?.erro
    && taxaTreino(melhor) > taxaTreino(emUso) ? melhor : null;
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
const umDe = (v, lista) => (lista.includes(v) ? v : lista[0]);
const contaDe = v => (CONTAS.includes(+v) ? +v : 1);
const especieDe = v => String(v ?? '').trim().slice(0, 40);
function limparMercado(v) {
  const compradores = new Set();
  const regras = [].concat(v?.regras ?? []).slice(0, 40).flatMap(g => {
    const itemId = typeof g?.itemId === 'number' ? g.itemId : String(g?.itemId ?? '').slice(0, 64);
    if (itemId === '') return [];
    const moeda = umDe(g.moeda, MOEDAS);
    // um item numa moeda, uma conta compradora: a segunda regra de compra igual vira só venda
    const comprar = g.comprar === true && !compradores.has(`${itemId}:${moeda}`);
    if (comprar) compradores.add(`${itemId}:${moeda}`);
    return [{
      itemId, nome: String(g.nome ?? itemId).slice(0, 60), conta: contaDe(g.conta), moeda,
      comprar, ate: inteiro(g.ate, MAX_QTD_LOTE), precoMax: inteiro(g.precoMax), comprarAte: umDe(g.comprarAte, ['fixo', 'rapido', 'justo']),
      vender: g.vender === true, guardar: inteiro(g.guardar, MAX_QTD_LOTE), piso: inteiro(g.piso),
      ajuste: Math.min(100, Math.max(-50, Math.round(+g.ajuste) || 0)), venderPor: umDe(g.venderPor, ['media', 'rapido', 'justo', 'alto']),
      baixar: g.baixar === true,
    }];
  });
  const pk = v?.pokemon ?? {};
  const comprarPk = [].concat(pk.comprar ?? []).slice(0, 20).flatMap(r => (especieDe(r?.especie) ? [{
    conta: contaDe(r.conta), especie: especieDe(r.especie), nivelMin: inteiro(r.nivelMin, 1e5), notaMin: Math.min(10, Math.max(0, +r.notaMin || 0)),
    shiny: umDe(r.shiny, ['tanto', 'sim', 'nao']), moeda: umDe(r.moeda, MOEDAS), precoMax: inteiro(r.precoMax), quantos: inteiro(r.quantos, 100),
    comprarAte: umDe(r.comprarAte, ['fixo', 'rapido', 'justo']), comprar: r.comprar !== false, avisar: r.avisar === true, // regras da 1.6.0 compravam
  }] : []));
  const venderPk = [].concat(pk.vender ?? []).slice(0, 20).flatMap(r => (especieDe(r?.especie) ? [{
    conta: contaDe(r.conta), especie: especieDe(r.especie), nivelMax: inteiro(r.nivelMax, 1e5), notaMax: Math.min(10, Math.max(0, +r.notaMax || 0)),
    moeda: umDe(r.moeda, MOEDAS), preco: inteiro(r.preco), dias: Math.min(7, Math.max(1, inteiro(r.dias) || 1)), renovar: r.renovar === true,
  }] : []));
  const L = v?.leilao ?? {};
  return {
    ligado: v?.ligado === true, simular: v?.simular !== false, reservaGold: inteiro(v?.reservaGold), reservaOrb: inteiro(v?.reservaOrb), regras,
    pokemon: { comprar: comprarPk, vender: venderPk },
    leilao: { ligado: L.ligado === true, nomes: [].concat(L.nomes ?? []).join('\n').split(/[,\n]/).map(especieDe).filter(Boolean).slice(0, 30), lanceMax: inteiro(L.lanceMax) },
  };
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
    const precos = {}, M = cfg.mercado;
    for (const g of M.regras) {
      const menor = mercado.resumo[g.itemId]?.[campoMenor(g.moeda)] ?? null, m = mercado.medias[g.itemId]?.[g.moeda];
      precos[`${g.itemId}:${g.moeda}`] = { menor, media: m?.media ?? null, unidades: m?.unidades ?? 0, estimativa: estimativa(menor, m?.media),
        faixas: vendas[`${g.itemId}:${g.moeda}`]?.faixas ?? null };
    }
    // a tela acha os números de cada linha pelas mesmas chaves (espécie e moeda; conta, espécie e moeda)
    const pokemon = { faixas: {}, comprados: cfg.pkComprados };
    for (const r of M.pokemon.comprar) pokemon.faixas[chaveFaixasPk(r, true)] = faixasPk(r, true);
    for (const r of M.pokemon.vender) pokemon.faixas[chaveFaixasPk(r, false)] = faixasPk(r, false);
    return {
      contas: CONTAS.map(n => {
        const c = contas[n];
        return { n, nick: c.nick, gold: c.gold, orbs: c.orbs, online: c.online, motivo: c.motivo, semTela: cfg.semTela.includes(n),
          derrotados: c.derrotados ?? 0, capturas: c.capturas ?? 0, ultimaLuta: c.ultimaLuta ?? null, qtd: Object.fromEntries(cfg.mercado.regras.map(g => [g.itemId, Number(c.items?.[g.itemId] ?? 0)])) };
      }),
      mercadoEm: mercado.em, precos, pokemon, diario, pvp: estadoPvp(),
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
  // pokémon da conta (é deles que saem os do depot para vender): a lista vem inteira e depois em pedaços
  function absorverPokemons(c, e) {
    if (e.cheio || !c.pks || e.pokemons) c.pks = new Map([].concat(e.pokemons ?? []).map(p => [p.id, p]));
    for (const p of e.pkMud ?? []) c.pks.set(p.id, p);
    for (const p of e.pkParcial ?? []) if (c.pks.has(p?.id)) c.pks.set(p.id, { ...c.pks.get(p.id), ...p });
    for (const id of e.pkFora ?? []) c.pks.delete(id);
    // os da coleção ficam travados para venda: nunca saem do depot por aqui
    if (e.automation) c.travados = new Set([].concat(e.automation.pokemonTravado ?? []).map(Number));
  }
  function aoMensagem(n, m, direto = false) {
    const c = contas[n];
    if (m.t === 'welcome') {
      for (const i of m.itensNossos ?? []) if (i?.id != null) catalogo.set(i.id, String(i.nome ?? i.id));
      for (const k of CAMPOS) c[k] = m.estado?.[k];
      absorverPokemons(c, { ...m.estado, cheio: true });
      Object.assign(c, { online: true, motivo: null, caiuEm: null, avisouQueda: false, taxaDiaria: m.mercado?.taxaDiaria ?? 100000 });
    } else if (m.t === 'estado' && m.estado) {
      for (const k of CAMPOS) if (m.estado.cheio || m.estado[k] !== undefined) c[k] = m.estado[k];
      absorverPokemons(c, m.estado);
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
    } else if (m.t === 'pvp' && n === lab.n) {
      absorverPvp(m);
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
      const txt = e.qtd > 0 ? `comprou ${e.qtd}× ${nome} por ${e.total} ${e.moeda === 'orb' ? 'gemas' : 'gold'}` : `compra de ${nome} não feita${e.motivo ? `: ${e.motivo}` : ''}`;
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
  const nomeMoeda = m => (m === 'orb' ? 'gemas' : 'gold');
  const campoMenor = m => (m === 'orb' ? 'minOrb' : 'minGold');
  const livreEm = (c, moeda) => (moeda === 'orb' ? (c.orbs ?? 0) - cfg.mercado.reservaOrb : (c.gold ?? 0) - cfg.mercado.reservaGold);
  // recusa do jogo (ex.: item que trava depois de comprado) vale por 1 hora: nada de repetir o pedido a cada ciclo
  const recusas = {};
  const recusou = (n, g) => Date.now() - (recusas[`${n}:${g.itemId}:${g.moeda}`] ?? 0) < 3600000;
  const anotarRecusa = (n, g, r, oque) => { recusas[`${n}:${g.itemId}:${g.moeda}`] = Date.now(); anotar(n, `${oque} de ${g.nome} recusado pelo jogo: ${r.msg ?? r.chave}. Tenta de novo em 1 hora.`); };
  const vendas = {}; // "item:moeda" -> { em, faixas }; "pk:espécie:moeda" -> { em, linhas } das vendas da última semana
  const chavePk = r => `pk:${r.especie.toLowerCase()}:${r.moeda}`;
  // pokémon variam muito (um shiny vale 1000 comuns): o retrato de cada regra só usa vendas do que ela compraria ou venderia.
  // A tela acha cada linha pela mesma chave.
  const chaveFaixasPk = (r, compra) => [compra ? 'c' : 'v', r.especie.toLowerCase(), r.moeda, ...(compra ? [r.nivelMin, r.notaMin, r.shiny] : [r.nivelMax, r.notaMax])].join(':');
  const faixasPk = (r, compra) => faixasDePreco((vendas[chavePk(r)]?.linhas ?? []).filter(l => (compra ? pokemonParaComprar(l.ficha, r)
    : !l.ficha.shiny && l.ficha.level <= r.nivelMax && (l.ficha.nota ?? 0) <= r.notaMax)).map(l => l.bruto));
  const baixados = {}, renovados = {}; // id do anúncio -> quando foi baixado ou renovado de verdade
  // simulação anota cada coisa uma vez; recusado pelo jogo não é tentado de novo nesta sessão; lote do leilão avisa uma vez
  const jaSimulado = new Set(), recusados = new Set(), avisados = new Set();
  const simulou = (k, texto, n) => { if (!jaSimulado.has(k)) { jaSimulado.add(k); anotar(n, `[simulação] ${texto}`); } };
  // compras de pokémon por regra: fica fora das regras para salvar o Mercado pela tela não zerar a conta
  cfg.pkComprados ??= {};
  const chaveCompraPk = r => `${r.conta}:${r.especie.toLowerCase()}:${r.moeda}`;

  async function cicloMercado() {
    const M = cfg.mercado, prontas = CONTAS.filter(pronta);
    const temRegra = M.regras.length || M.pokemon.comprar.length || M.pokemon.vender.length || M.leilao.ligado;
    if (rodando || !temRegra || !prontas.length) return;
    rodando = true;
    try {
      const leitor = prontas[0];
      if (M.regras.length) {
        const r = await pedido(leitor, { t: 'market.itens' }, m => m.t === 'market' && m.aba === 'itens');
        if (r?.t !== 'market') return anotar(leitor, `não deu para ler o Mercado${r?.msg ? `: ${r.msg}` : ''}`);
        Object.assign(mercado, { resumo: r.resumo ?? {}, medias: r.medias ?? {}, em: Date.now() });
        mudou();
      }
      await lerVendas(leitor);
      if (M.leilao.ligado) await olharLeilao(leitor);
      for (const r of M.pokemon.comprar) if (pronta(r.conta)) await olharPokemon(r.conta, r);
      if (!M.ligado) return;
      for (const n of prontas) {
        let meus;
        const lerMeusUmaVez = async () => (meus ??= await lerMeus(n));
        for (const g of M.regras.filter(g => g.conta === n)) {
          if (!pronta(n)) break;
          if (g.comprar) await comprar(n, g);
          if (g.vender && Number(contas[n].items?.[g.itemId] ?? 0) > g.guardar && await lerMeusUmaVez()) await vender(n, g, meus);
          if (g.vender && g.baixar && await lerMeusUmaVez()) await baixar(n, g, meus);
        }
        const vendePk = M.pokemon.vender.filter(r => r.conta === n);
        if (vendePk.length && pronta(n) && await lerMeusUmaVez()) await venderPokemons(n, vendePk, meus);
      }
    } finally { rodando = false; }
  }
  // histórico global de vendas: até 3 páginas (90 vendas) da última semana por item e moeda, relido a cada 30 min
  async function lerVendas(n) {
    const M = cfg.mercado;
    const pedidos = [
      ...M.regras.map(g => ({ chave: `${g.itemId}:${g.moeda}`, filtro: { tipo: 'item', itemId: g.itemId, moeda: g.moeda } })),
      ...[...M.pokemon.comprar, ...M.pokemon.vender].map(r => ({ chave: chavePk(r), filtro: { tipo: 'pokemon', busca: r.especie, moeda: r.moeda }, especie: r.especie })),
    ];
    for (const p of pedidos) {
      if (Date.now() - (vendas[p.chave]?.em ?? 0) < VENDAS_VALEM_MS || !pronta(n)) continue;
      vendas[p.chave] = { ...vendas[p.chave], em: Date.now() };
      const linhas = [];
      for (let pagina = 0; pagina < 3; pagina++) {
        const s = ++seq;
        const r = await pedido(n, { t: 'market.historicoGlobal', pagina, seq: s, ...p.filtro }, m => m.t === 'market' && m.aba === 'historicoGlobal' && m.seq === s);
        if (r?.t !== 'market') break;
        const semana = (r.linhas ?? []).filter(l => Date.now() - l.em < SEMANA_MS);
        linhas.push(...semana.filter(l => !l.moeda || l.moeda === p.filtro.moeda));
        if (!r.temMais || semana.length < (r.linhas ?? []).length) break;
      }
      if (p.especie) vendas[p.chave].linhas = linhas.map(l => ({ bruto: l.bruto, ficha: fichaDe(l) })).filter(l => l.bruto > 0 && mesmoNome(l.ficha.nome, p.especie));
      else vendas[p.chave].faixas = faixasDePreco(linhas.map(precoDaVenda).filter(Boolean));
      mudou();
    }
  }
  // teto de compra: o preço máximo da regra, ou o preço rápido/justo das vendas reais sem passar dele
  const tetoDeCompra = g => (g.comprarAte === 'fixo' ? g.precoMax : Math.min(g.precoMax, vendas[`${g.itemId}:${g.moeda}`]?.faixas?.[g.comprarAte] ?? 0));
  async function comprar(n, g) {
    const M = cfg.mercado, c = contas[n], teto = tetoDeCompra(g);
    const falta = Math.min(MAX_QTD_LOTE, g.ate - Number(c.items?.[g.itemId] ?? 0));
    const menor = mercado.resumo[g.itemId]?.[campoMenor(g.moeda)], livre = livreEm(c, g.moeda);
    if (falta <= 0 || !(menor > 0) || menor > teto || livre < menor || recusou(n, g)) return; // nada no preço: nem pede cotação
    const s = ++seq;
    const cot = await pedido(n, { t: 'market.cotarLote', tipo: 'item', itemId: g.itemId, moeda: g.moeda, qtd: falta, seq: s },
      m => m.t === 'market' && m.aba === 'cotacaoLote' && m.seq === s);
    if (cot?.t !== 'market') return anotar(n, `cotação de ${g.nome} falhou${cot?.msg ? `: ${cot.msg}` : ''}`);
    const p = planoDeCompra(cot.faixas ?? [], { teto, falta, livre });
    if (!p) return;
    const txt = `${p.qtd}× ${g.nome} a até ${p.precoMax} ${nomeMoeda(g.moeda)} (total ${p.total})`;
    if (M.simular) return anotar(n, `[simulação] compraria ${txt}`);
    const r = await pedido(n, { t: 'market.comprarLote', tipo: 'item', itemId: g.itemId, moeda: g.moeda, qtd: p.qtd, precoMax: p.precoMax, totalMax: p.total },
      m => m.t === 'batalha' && m.ev?.some(e => e.k === 'marketCompradoLote'));
    if (r?.t === 'erro') anotarRecusa(n, g, r, 'pedido de compra');
    else if (!r) anotar(n, `pediu ${txt}`);
  }
  async function lerMeus(n) {
    const r = await pedido(n, { t: 'market.meus' }, m => m.t === 'market' && m.aba === 'meus');
    return r?.t === 'market' ? r.linhas ?? [] : null;
  }
  // base da venda: média de 7 dias do jogo, ou o preço rápido/justo/alto das vendas reais
  const baseDeVenda = g => (g.venderPor === 'media' ? mercado.medias[g.itemId]?.[g.moeda]?.media : vendas[`${g.itemId}:${g.moeda}`]?.faixas?.[g.venderPor]);
  async function vender(n, g, meus) {
    if (meus.some(a => mesmoItem(a.itemId, g.itemId) && a.moeda === g.moeda) || recusou(n, g)) return; // já anunciado: espera vender
    const qtd = Number(contas[n].items?.[g.itemId] ?? 0) - g.guardar;
    const preco = precoDeVenda(baseDeVenda(g), g);
    if (!preco) return anotar(n, `${g.nome}: sem vendas na semana e sem piso, não anunciou`);
    const txt = `${qtd}× ${g.nome} a ${preco} ${nomeMoeda(g.moeda)} cada`;
    if (cfg.mercado.simular) return anotar(n, `[simulação] anunciaria ${txt}`);
    const r = await pedido(n, { t: 'market.criar', tipo: 'item', itemId: g.itemId, pokemonId: null, casaId: null, bicicletaId: null, qtd, preco, moeda: g.moeda, dias: null, dm: false },
      () => false, 5000); // sem erro em 5 s = anunciado
    if (r?.t === 'erro') anotarRecusa(n, g, r, 'anúncio');
    else anotar(n, `anunciou ${txt}`);
  }
  // anúncio de item parado há 6 h com alguém mais barato: desce de preço, nunca abaixo do piso (item não vence no jogo)
  async function baixar(n, g, meus) {
    const menor = mercado.resumo[g.itemId]?.[campoMenor(g.moeda)];
    for (const a of meus.filter(a => a.tipo === 'item' && mesmoItem(a.itemId, g.itemId) && a.moeda === g.moeda && a.estado === 'aberto')) {
      const novo = precoParaBaixar(a, { menor, piso: g.piso, minimo: PRECO_MIN[g.moeda], desde: baixados[a.id] });
      if (!novo || !pronta(n)) continue;
      const txt = `${g.nome} de ${a.preco} para ${novo} ${nomeMoeda(g.moeda)} (o menor anúncio estava a ${menor})`;
      if (cfg.mercado.simular) { simulou(`b${a.id}:${novo}`, `baixaria ${txt}`, n); continue; }
      baixados[a.id] = Date.now();
      const r = await pedido(n, { t: 'market.editar', id: a.id, preco: novo, moeda: a.moeda }, () => false, 5000);
      anotar(n, r?.t === 'erro' ? `baixar ${g.nome} recusado pelo jogo: ${r.msg ?? r.chave}` : `baixou ${txt}`);
    }
  }
  // teto de pokémon: o preço máximo, ou o preço rápido/justo das vendas de pokémon como os da regra (sem passar do máximo, se houver)
  const tetoPk = r => {
    if (r.comprarAte === 'fixo') return r.precoMax;
    const f = faixasPk(r, true)?.[r.comprarAte] ?? 0;
    return r.precoMax > 0 ? Math.min(f, r.precoMax) : f;
  };
  const hora = t => new Date(Number(t)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  // pokémon: avisa cada anúncio no teto ou abaixo (uma vez) e compra o mais barato, um por ciclo, até a quantidade da regra.
  // Avisar só lê o Mercado, então vale com a automação desligada; comprar precisa de preço máximo.
  async function olharPokemon(n, r) {
    const M = cfg.mercado, c = contas[n], k = chaveCompraPk(r), teto = tetoPk(r);
    const compra = M.ligado && r.comprar && r.precoMax > 0 && (cfg.pkComprados[k] ?? 0) < r.quantos;
    if (!(teto > 0) || !(compra || r.avisar)) return;
    const lista = await pedido(n, {
      t: 'market.listar', tipo: 'pokemon', moeda: r.moeda, busca: r.especie, ordem: 'baratos', criterios: [], elementos: [], tiposUnidos: true, categoria: '',
      soShiny: r.shiny === 'sim', soP5: false, soMega: false, soLendario: false, soTmElemental: false, soTmAoe: false, semOutland: false, pagina: 0, especieId: 0,
    }, m => m.t === 'market' && m.aba === 'vitrine');
    if (lista?.t !== 'market') return;
    const agora = Date.now();
    const bons = (lista.linhas ?? []).filter(a => a.estado === 'aberto' && a.tipo === 'pokemon' && a.moeda === r.moeda && a.preco <= teto
      && pokemonParaComprar(fichaDe(a), r)).sort((a, b) => a.preco - b.preco);
    const texto = a => { const f = fichaDe(a); return `${f.nome} nv ${f.level}${f.shiny ? ' shiny' : ''} (nota ${f.nota ?? '?'}) por ${a.preco} ${nomeMoeda(r.moeda)}`; };
    if (r.avisar) {
      const justo = faixasPk(r, true)?.justo;
      for (const a of bons.filter(a => !avisados.has(`pk${a.id}`)).slice(0, 5)) { // o resto avisa no ciclo seguinte
        avisados.add(`pk${a.id}`);
        const txt = `${texto(a)}${justo ? ` (justo das vendas: ${justo})` : ''}${Number(a.compravelEm) > agora ? ` · pode comprar às ${hora(a.compravelEm)}` : ''}`;
        anotar(n, `abaixo do preço: ${txt}`);
        avisar('Pokémon abaixo do preço', `${txt} (${quem(n)})`, 'moneybag');
      }
    }
    if (!compra) return;
    const livre = livreEm(c, r.moeda);
    const alvo = bons.find(a => !recusados.has(`c${a.id}`) && !(Number(a.compravelEm) > agora) && a.preco <= livre);
    if (!alvo) return;
    const txt = texto(alvo);
    if (M.simular) return simulou(`c${alvo.id}`, `compraria ${txt}`, n);
    cfg.pkComprados[k] = (cfg.pkComprados[k] ?? 0) + 1; // conta antes: se a resposta se perder, não compra dois
    salvarCfg();
    const res = await pedido(n, { t: 'market.comprar', id: alvo.id, qtd: 1, preco: alvo.preco, moeda: r.moeda, sorteioUi: 1 },
      m => m.t === 'batalha' && m.ev?.some(e => e.k === 'marketComprado'));
    if (res?.t === 'erro') {
      cfg.pkComprados[k]--;
      recusados.add(`c${alvo.id}`); // o mesmo anúncio não é tentado de novo (ex.: é seu, ou já foi vendido)
      salvarCfg();
      anotar(n, `compra de ${txt} recusada pelo jogo: ${res.msg ?? res.chave}`);
    } else if (!res) anotar(n, `pediu ${txt}`);
  }
  // pokémon do depot: renova os anúncios que vencem em menos de 1 h e anuncia um pokémon por regra a cada ciclo.
  // A estadia (taxa diária do jogo) sai do gold.
  async function venderPokemons(n, regras, meus) {
    const M = cfg.mercado, c = contas[n], agora = Date.now(), diaria = c.taxaDiaria ?? 100000;
    const podePagar = custo => (c.gold ?? 0) - M.reservaGold >= custo;
    for (const a of meus.filter(a => a.tipo === 'pokemon' && a.estado === 'aberto' && a.expiraEm && a.expiraEm - agora < 3600000)) {
      const r = regras.find(r => r.renovar && a.moeda === r.moeda && mesmoNome(fichaDe(a).nome, r.especie));
      if (!r || agora - (renovados[a.id] ?? 0) < 3600000 || !pronta(n)) continue;
      const custo = diaria * r.dias, txt = `${fichaDe(a).nome} nv ${fichaDe(a).level} por mais ${r.dias} dia(s) (estadia ${custo} gold)`;
      if (!podePagar(custo)) { renovados[a.id] = agora; anotar(n, `não renovou ${txt}: falta gold acima da reserva`); continue; }
      if (M.simular) { simulou(`r${a.id}`, `renovaria ${txt}`, n); continue; }
      renovados[a.id] = agora;
      const res = await pedido(n, { t: 'market.estender', id: a.id, dias: r.dias }, () => false, 5000);
      anotar(n, res?.t === 'erro' ? `renovação recusada pelo jogo: ${res.msg ?? res.chave}` : `renovou ${txt}`);
    }
    const anunciados = new Set(meus.filter(a => a.tipo === 'pokemon').map(a => Number(a.pokemonId)));
    for (const r of regras) {
      if (!(r.preco >= PRECO_MIN[r.moeda]) || !pronta(n)) continue;
      const p = [...(c.pks?.values() ?? [])].find(p => !anunciados.has(Number(p.id)) && !recusados.has(`v${p.id}`)
        && pokemonParaVender(p, r, c.travados ?? new Set()));
      if (!p) continue;
      anunciados.add(Number(p.id));
      const custo = diaria * r.dias, txt = `${p.nome} nv ${p.level} (nota ${p.nota ?? '?'}) por ${r.preco} ${nomeMoeda(r.moeda)}, ${r.dias} dia(s), estadia ${custo} gold`;
      if (!podePagar(custo)) continue;
      if (M.simular) { simulou(`v${p.id}`, `anunciaria ${txt}`, n); continue; }
      const res = await pedido(n, { t: 'market.criar', tipo: 'pokemon', itemId: null, pokemonId: p.id, casaId: null, bicicletaId: null, qtd: 1, preco: r.preco, moeda: r.moeda, dias: r.dias, dm: false },
        () => false, 5000);
      if (res?.t === 'erro') recusados.add(`v${p.id}`); // recusado: não insiste com o mesmo pokémon nesta sessão
      anotar(n, res?.t === 'erro' ? `anúncio de ${p.nome} recusado pelo jogo: ${res.msg ?? res.chave}` : `anunciou ${txt}`);
    }
  }
  // leilão: só avisa. Lote com nome da lista e lance até o máximo, uma vez por lote, a cada 10 min.
  let leilaoEm = 0;
  async function olharLeilao(n) {
    const L = cfg.mercado.leilao;
    if (!L.nomes.length || Date.now() - leilaoEm < LEILAO_CADA_MS) return;
    leilaoEm = Date.now();
    const r = await pedido(n, { t: 'leilao.listar', pagina: 0 }, m => m.t === 'market' && m.aba === 'leilao');
    for (const lote of r?.linhas ?? []) {
      const nome = String(lote.ficha?.nome ?? lote.nome ?? lote.descricao ?? '');
      const lance = Number(lote.lanceAtual) || 0;
      if (avisados.has(lote.id) || !L.nomes.some(x => nome.toLowerCase().includes(x.toLowerCase())) || (L.lanceMax && lance > L.lanceMax)) continue;
      avisados.add(lote.id);
      const fecha = lote.fechaEm ? ` · fecha às ${hora(lote.fechaEm)}` : '';
      const txt = `${nome}${lote.ficha?.level ? ` nv ${lote.ficha.level}` : ''} · ${lance ? `lance ${lance} gemas` : 'sem lances'}${fecha}`;
      anotar(0, `leilão: ${txt}`);
      avisar('Leilão', txt, 'hammer');
    }
  }
  // a cada ~3 min, com folga aleatória para as leituras não caírem sempre no mesmo segundo
  (function agendar() { setTimeout(() => cicloMercado().finally(agendar), CICLO_MS + Math.random() * 30000); })();

  // ---- PvP: cada formação salva luta no Treino do jogo contra cópias dos times de quem a conta enfrentou por último
  // (a faixa de pontos em que ela joga). Uma luta por vez, no intervalo que o próprio Treino manda esperar.
  const lab = { n: null, rank: null, posicao: null, formacoes: [], time: [], casas: {}, oponentes: [], placar: {}, em: 0, trocar: false,
    ...cfg.pvp, rodando: false, feitas: 0, total: 0, proximaEm: 0, msg: '' };
  const guardarLab = () => {
    const { n, rank, posicao, formacoes, time, casas, oponentes, placar, em, trocar } = lab;
    cfg.pvp = { n, rank, posicao, formacoes, time, casas, oponentes, placar, em, trocar };
    salvarCfg();
  };
  const nickDe = o => (typeof o === 'string' ? o : o?.nick ?? '');
  function absorverPvp(m) {
    if (m.rank !== undefined) lab.rank = m.rank;
    if (m.posicao !== undefined) lab.posicao = m.posicao;
    const time = m.timeSalvo ?? m.time, casas = m.timeSalvo !== undefined ? m.casasSalvas : m.casas;
    if (time !== undefined) lab.time = [].concat(time ?? []).map(p => (p && typeof p === 'object' ? p.id : p)); // o servidor manda só os ids
    if (casas !== undefined) lab.casas = casas ?? {};
    if (m.formacoes !== undefined) lab.formacoes = [].concat(m.formacoes ?? []);
    if (m.partida) { // partida do ranqueado que acabou: pontos e posição novos
      lab.rank = { ...lab.rank, pontos: m.partida.pontos ?? lab.rank?.pontos };
      lab.posicao = m.partida.posicao ?? lab.posicao;
    }
  }
  const avisoPvp = msg => { lab.msg = msg; mudou(); return { erro: msg }; };
  async function pvpLer(n) {
    if (lab.rodando) return avisoPvp('Pare o teste antes de ler de novo.');
    if (!pronta(n)) return avisoPvp(`A conta ${n} precisa estar conectada.`);
    if (lab.n !== n) Object.assign(lab, { n, rank: null, posicao: null, formacoes: [], time: [], casas: {}, oponentes: [], placar: {} });
    lab.msg = 'lendo o PvP…';
    mudou();
    const info = await pedido(n, { t: 'pvp.info' }, m => m.t === 'pvp' && m.historico !== undefined);
    if (info?.t !== 'pvp') return avisoPvp('O jogo não mandou os dados do PvP.');
    await pedido(n, { t: 'pvp.formacoes' }, m => m.t === 'pvp' && m.formacoes !== undefined);
    const oponentes = [], vistos = new Set();
    for (const h of info.historico ?? []) {
      const nick = nickDe(h.oponente);
      if (oponentes.length >= MAX_OPONENTES || !pronta(n)) break;
      if (!nick || vistos.has(nick)) continue;
      vistos.add(nick);
      lab.msg = `lendo o time de ${nick}…`;
      mudou();
      const r = await pedido(n, { t: 'pvp.partida.ficha', id: h.id }, m => m.t === 'pvp' && Number(m.ficha?.id) === Number(h.id));
      const equipe = [].concat(r?.ficha?.equipeAtual ?? []);
      const time = equipe.map(copiaDoPokemon).filter(Boolean);
      if (time.length) oponentes.push({ nick, pontos: h.oponentePontos ?? null, time, nomes: equipe.map(p => String(p.nome ?? '?')) });
    }
    Object.assign(lab, { oponentes, placar: {}, em: Date.now() });
    lab.msg = oponentes.length ? `${oponentes.length} adversários lidos.` : 'Nenhum adversário no histórico: jogue umas partidas no ranqueado antes.';
    guardarLab();
    mudou();
    return {};
  }
  async function lutaNoTreino(n, c, o) {
    for (let i = 0; i < 5; i++) {
      while (lab.rodando && Date.now() < lab.proximaEm) await dormir(1000);
      if (!lab.rodando) return null;
      if (!pronta(n)) return { erro: 'A conta saiu do ar: teste parado.' };
      lab.msg = `lutando: ${c.nome} × ${o.nick}`;
      mudou();
      const r = await pedido(n, {
        t: 'treino.lutar',
        a: c.ids.map(id => ({ meu: id, casa: c.casas[id] ?? null })),
        b: o.time.map(teste => ({ teste, casa: null })), // sem casa: o jogo arruma o adversário no tabuleiro
      }, m => m.t === 'treino', 30000);
      if (!r) return { erro: 'O Treino não respondeu: teste parado.' };
      if (r.t === 'erro') return { recusa: r.msg ?? 'erro do jogo' };
      if (r.recusa?.restaMs > 0) { lab.proximaEm = Date.now() + r.recusa.restaMs + 1000; continue; }
      if (r.recusa || !r.resultado) return { recusa: String(r.recusa?.chave ?? 'sem resultado').replace(/^treino\.recusa\./, '') };
      lab.proximaEm = Date.now() + (r.resultado.cooldownMs ?? 60000) + 1000;
      return { venceu: r.resultado.venceuA === true };
    }
    return { erro: 'O Treino pediu para esperar 5 vezes seguidas: teste parado.' };
  }
  async function pvpTestar() {
    const n = lab.n, cands = candidatosPvp(lab.formacoes, lab.time, lab.casas);
    if (lab.rodando) return {};
    if (!n || !pronta(n)) return avisoPvp('Leia o PvP de uma conta conectada antes.');
    if (!cands.length || !lab.oponentes.length) return avisoPvp('Leia o PvP antes: faltam formações ou adversários.');
    Object.assign(lab, { rodando: true, placar: {}, feitas: 0, total: cands.length * lab.oponentes.length });
    anotar(n, `PvP: testando ${cands.length} formações contra ${lab.oponentes.length} adversários no Treino`);
    try {
      for (const c of cands) {
        const p = lab.placar[c.chave] = {};
        for (const o of lab.oponentes) {
          const r = await lutaNoTreino(n, c, o);
          if (!r) return {};
          if (r.erro) { anotar(n, `PvP: ${r.erro}`); return avisoPvp(r.erro); }
          lab.feitas++;
          if (r.recusa) { // a formação não entra no Treino (pokémon que saiu da conta, por exemplo): pula para a próxima
            p.erro = r.recusa;
            lab.feitas += lab.oponentes.length - Object.keys(p).length;
            break;
          }
          p[o.nick] = r.venceu;
          guardarLab();
          mudou();
        }
      }
      const melhor = placarPvp(cands, lab.placar)[0];
      let msg = `Teste pronto. Melhor: ${melhor.nome} (${melhor.vitorias}/${melhor.lutas}).`;
      anotar(n, `PvP: ${msg}`);
      if (lab.trocar) {
        // o time pode ter mudado no jogo durante o teste: decide pelo que está em uso agora
        const ordem = placarPvp(candidatosPvp(lab.formacoes, lab.time, lab.casas), lab.placar), nova = trocaPvp(ordem, lab.placar);
        if (nova) {
          const r = await pvpUsar(nova.slot);
          msg += r.erro ? ` ${r.erro}` : ` Trocou o ranqueado para "${nova.nome}".`;
        } else msg += ordem[0]?.emUso ? ' A formação em uso já é a melhor.' : ' Não trocou: a formação em uso ganhou tanto quanto a melhor.';
      }
      lab.msg = msg;
      return {};
    } finally {
      lab.rodando = false;
      guardarLab();
      mudou();
    }
  }
  async function pvpUsar(slot) {
    const n = lab.n, f = lab.formacoes.find(x => x.slot === slot);
    if (!f || !n || !pronta(n)) return avisoPvp('A conta precisa estar conectada.');
    const r = await pedido(n, { t: 'pvp.formacao.usar', slot }, m => m.t === 'pvp' && !!(m.formacaoOk || m.formacaoRecusa || m.recusa));
    if (!r || r.t === 'erro' || r.formacaoRecusa || r.recusa) return avisoPvp(`Não trocou: ${r ? r.formacaoRecusa?.msg ?? r.recusa?.msg ?? r.msg : 'o jogo não respondeu'}`);
    anotar(n, `PvP: passou a usar "${f.nome}" no ranqueado`);
    avisoPvp(`"${f.nome}" passou a ser o time do ranqueado.`);
    return {};
  }
  function pvpTrocar(v) { lab.trocar = v; guardarLab(); mudou(); return {}; }
  function estadoPvp() {
    const cands = candidatosPvp(lab.formacoes, lab.time, lab.casas);
    return {
      n: lab.n, pontos: lab.rank?.pontos ?? null, vitorias: lab.rank?.vitorias ?? null, derrotas: lab.rank?.derrotas ?? null, posicao: lab.posicao,
      oponentes: lab.oponentes.map(o => ({ nick: o.nick, pontos: o.pontos, nomes: o.nomes })),
      linhas: placarPvp(cands, lab.placar).map(c => ({ ...c, resultados: lab.placar[c.chave] ?? {} })),
      rodando: lab.rodando, feitas: lab.feitas, total: lab.total, proximaEm: lab.proximaEm, msg: lab.msg, em: lab.em, trocar: lab.trocar,
    };
  }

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
    pvpLer, pvpTestar, pvpUsar, pvpTrocar, pvpParar: () => { lab.rodando = false; lab.msg = 'Teste parado.'; mudou(); },
    limparAvisos: v => limparAvisos(v, cfg.avisos),
    limparMercado,
    fecharTudo: () => Promise.all(CONTAS.map(desconectar)),
  };
}

module.exports = { criarAutomacao, estimativa, planoDeCompra, precoDeVenda, limparMercado, limparAvisos,
  precoDaVenda, faixasDePreco, fichaDe, precoParaBaixar, pokemonParaComprar, pokemonParaVender, copiaDoPokemon, candidatosPvp, placarPvp, trocaPvp };
