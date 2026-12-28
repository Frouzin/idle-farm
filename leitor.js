// Leitor: avisos no celular (ntfy) e simulador de PvP, feitos com as mensagens que o servidor do jogo já manda para a
// página de cada conta. Daqui NÃO SAI NADA para o jogo: desde 27/12/2026 os termos do PokeIdle (seção 5, "Automação")
// proíbem todo programa de fora que jogue, clique, negocie ou mande comandos no lugar da pessoa. Quem age é você, na
// tela do jogo. testes/leitor.test.js reprova se alguma função de envio voltar.
const { net, safeStorage } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const simulador = require('./simulador');

const CONTAS = [1, 2, 3, 4];
const ANUNCIO_VALE_MS = 3600000; // anúncio do RMT visto há mais de 1 hora pode já ter saído
const MAX_ANUNCIOS = 500;

// quem dá para comparar: as formações salvas no jogo e o time do ranqueado, se ele não for uma delas
const mesmaFormacao = (a, b) => a.ids.length === b.ids.length
  && a.ids.every(id => b.ids.includes(id) && String(a.casas[id] ?? '') === String(b.casas[id] ?? ''));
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
// a ficha de um anúncio de pokémon; sem nome nela, o nome sai da descrição ("Dragonite Nv 122")
const fichaDe = l => ({ ...l?.ficha, nome: l?.ficha?.nome ?? /^(.+?)\s+Nv\b/i.exec(l?.descricao ?? '')?.[1] ?? '' });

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

function criarLeitor({ cfg, salvarCfg, origemJogo, arquivoSessoes, paraTela }) {
  cfg.avisos = limparAvisos(cfg.avisos, cfg.avisos);
  const contas = Object.fromEntries(CONTAS.map(n => [n, { n, online: false, motivo: null, anuncios: new Map() }]));
  const diario = [];
  const quem = n => contas[n].nick || `Conta ${n}`;

  let mudouTimer = null;
  const mudou = () => { mudouTimer ??= setTimeout(() => { mudouTimer = null; paraTela('leitor', estado()); }, 500); };
  function anotar(n, texto) {
    diario.unshift({ em: Date.now(), n, texto });
    diario.length = Math.min(diario.length, 60);
    mudou();
  }
  const estado = () => ({
    contas: CONTAS.map(n => {
      const { nick, gold, online, motivo, derrotados = 0, capturas = 0, ultimaLuta = null } = contas[n];
      return { n, nick, gold, online, motivo, derrotados, capturas, ultimaLuta };
    }),
    diario, pvp: estadoPvp(), sim: estadoSim(),
  });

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
  const CAMPOS = ['nick', 'gold', 'orbs'];
  // pokémon da conta (é com eles que o simulador monta times): a lista vem inteira e depois em pedaços
  function absorverPokemons(c, e) {
    if (e.cheio || !c.pks || e.pokemons) c.pks = new Map([].concat(e.pokemons ?? []).map(p => [p.id, p]));
    for (const p of e.pkMud ?? []) c.pks.set(p.id, p);
    for (const p of e.pkParcial ?? []) if (c.pks.has(p?.id)) c.pks.set(p.id, { ...c.pks.get(p.id), ...p });
    for (const id of e.pkFora ?? []) c.pks.delete(id);
  }
  function aoMensagem(n, m) {
    const c = contas[n];
    if (m.t === 'welcome') {
      for (const k of CAMPOS) c[k] = m.estado?.[k];
      absorverPokemons(c, { ...m.estado, cheio: true });
      Object.assign(c, { online: true, motivo: null, caiuEm: null, avisouQueda: false });
    } else if (m.t === 'estado' && m.estado) {
      for (const k of CAMPOS) if (m.estado.cheio || m.estado[k] !== undefined) c[k] = m.estado[k];
      absorverPokemons(c, m.estado);
    } else if (m.t === 'batalha') {
      for (const e of m.ev ?? []) aoEvento(n, e);
    } else if (m.t === 'captcha.pedir') {
      c.motivo = 'verificação humana';
      anotar(n, 'o jogo pediu verificação humana: abra a conta e responda');
      if (cfg.avisos.contas) avisar('Verificação humana', `${quem(n)}: abra a conta e responda`, 'warning');
    } else if (m.t === 'captcha.ok') {
      c.motivo = null;
    } else if (m.t === '__fechou') {
      aoFechar(n, m.code, m.reason);
    } else if (m.t === 'pvp') {
      absorverPvp(n, m);
    } else if (m.t === 'market' && m.aba === 'vitrine') { // página do RMT que você abriu no jogo
      for (const l of m.linhas ?? []) {
        if (l?.tipo !== 'pokemon') continue;
        c.anuncios.delete(l.id); // volta para o fim da fila: quem sai primeiro é o visto há mais tempo
        if (l.estado === 'aberto') c.anuncios.set(l.id, { l, em: Date.now() });
      }
      for (const id of c.anuncios.keys()) { if (c.anuncios.size <= MAX_ANUNCIOS) break; c.anuncios.delete(id); }
    }
    mudou();
  }
  function aoEvento(n, e) {
    const A = cfg.avisos, c = contas[n];
    // contagem desde que o app abriu: no modo leve, é como se vê que a conta continua farmando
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
      const txt = `${e.descricao ?? 'anúncio'} por ${e.valor} ${nomeMoeda(e.moeda)}`;
      anotar(n, `vendeu ${txt}`);
      if (A.mercado) avisar('Vendido no Mercado', `${txt} (${quem(n)})`, 'moneybag');
    }
  }
  function aoFechar(n, code, reason) {
    const c = contas[n];
    c.online = false;
    if (code === 4001) {
      c.motivo = 'aberta em outro lugar';
      if (cfg.avisos.contas) avisar('Conta aberta em outro lugar', `${quem(n)}: recarregue a conta no app para voltar a usá-la aqui`, 'warning');
    } else if (code === 4003 || reason === 'rede-cheia') {
      c.motivo = code === 4003 ? 'bloqueada pelo jogo' : 'limite de contas na rede';
      if (cfg.avisos.contas) avisar('Conta recusada pelo jogo', `${quem(n)}: ${c.motivo}`, 'no_entry');
    } else c.caiuEm ??= Date.now();
  }
  // conta que caiu e não voltou em 5 min (a página do jogo tenta sozinha antes)
  setInterval(() => {
    for (const c of Object.values(contas)) {
      if (!c.caiuEm || c.avisouQueda || Date.now() - c.caiuEm < 5 * 60000 || !c.nick) continue;
      c.avisouQueda = true;
      if (cfg.avisos.contas) avisar('Conta caiu', `${quem(c.n)} está fora há 5 min`, 'warning');
    }
  }, 60000);
  const nomeMoeda = m => (m === 'orb' ? 'gemas' : 'gold');

  // ---- PvP: o que o jogo mostrou de cada conta quando você abriu o PvP nela, e as posições montadas no tabuleiro
  const P = cfg.pvp ?? {}; // até a 1.8.0 guardava uma conta só, sem "contas"
  const lab = {
    n: P.n ?? 1, posicoes: P.posicoes ?? [], simulado: P.simulado ?? {},
    contas: P.contas ?? (P.n ? { [P.n]: { rank: P.rank, posicao: P.posicao, formacoes: P.formacoes, time: P.time, casas: P.casas } } : {}),
  };
  const guardarLab = () => { cfg.pvp = lab; salvarCfg(); };
  const eu = () => lab.contas[lab.n] ?? {};
  function absorverPvp(n, m) {
    const c = lab.contas[n] ??= {};
    if (m.rank !== undefined) c.rank = m.rank;
    if (m.posicao !== undefined) c.posicao = m.posicao;
    const time = m.timeSalvo ?? m.time, casas = m.timeSalvo !== undefined ? m.casasSalvas : m.casas;
    if (time !== undefined) c.time = [].concat(time ?? []).map(p => (p && typeof p === 'object' ? p.id : p)); // o servidor manda só os ids
    if (casas !== undefined) c.casas = casas ?? {};
    if (m.formacoes !== undefined) c.formacoes = [].concat(m.formacoes ?? []);
    if (m.regras?.nivelMin) c.nivelMin = m.regras.nivelMin;
    if (m.partida) { // partida do ranqueado que acabou: pontos e posição novos
      c.rank = { ...c.rank, pontos: m.partida.pontos ?? c.rank?.pontos };
      c.posicao = m.partida.posicao ?? c.posicao;
    }
    if (time !== undefined || m.formacoes !== undefined) guardarLab();
  }
  // ids e casas viram o time em campo ([{ e, casa }]); null = pokémon que saiu da conta, espécie nova ou motor ainda não carregado
  const timeDe = (ids, casas) => {
    const es = motor ? [].concat(ids ?? []).map(id => simulador.doJogo(motor, contas[lab.n].pks?.get(id))) : [];
    return es.length && es.every(Boolean) ? simulador.timeDoJogo(motor, es, ids.map(id => casas?.[id])) : null;
  };
  const sigDe = time => time.map(x => `${x.e.id}:${x.casa}`).sort().join(); // a mesma posição tem a mesma assinatura, venha de onde vier
  // tudo que dá para comparar: formações do jogo, time do ranqueado e as posições montadas no tabuleiro
  const candidatosDaConta = () => [...candidatosPvp(eu().formacoes, eu().time, eu().casas),
    ...lab.posicoes.filter(p => p.n === lab.n).map(p => ({ ...p, slot: null, real: null, emUso: false }))].map(c => {
    const time = timeDe(c.ids, c.casas), sig = time && sigDe(time);
    return { ...c, time, sig, sim: lab.simulado[sig] ?? null };
  });
  // o que a tela mandou: { chave } de um cartão ou { ids, casas } do tabuleiro, que entra na lista se ainda não estiver nela
  function candidatoDe({ chave, ids, casas, nome = 'Posição' } = {}) {
    const lista = candidatosDaConta();
    if (chave) return lista.find(c => c.chave === chave);
    const time = timeDe(ids, casas);
    if (!time) return null;
    const igual = lista.find(c => c.sig === sigDe(time));
    if (igual) return igual;
    const usados = lista.map(c => c.nome);
    let k = 1;
    while (usados.includes(`${nome} ${k}`)) k++;
    const nova = { chave: `p${Date.now()}`, n: lab.n, nome: `${nome} ${k}`, ids: time.map(x => x.e.id), casas: Object.fromEntries(time.map(x => [x.e.id, x.casa])) };
    lab.posicoes.push(nova);
    guardarLab();
    mudou();
    return candidatosDaConta().find(c => c.chave === nova.chave);
  }
  function pvpConta(n) {
    if (!CONTAS.includes(n) || n === lab.n) return {};
    if (sim.rodando) return dizer('Espere a simulação terminar, ou pare ela, antes de trocar de conta.');
    lab.n = n;
    Object.assign(sim, { msg: '', time: null, res: null, ofertas: [], grupos: null });
    guardarLab();
    mudou();
    return {};
  }
  function pvpRemover(chave) {
    lab.posicoes = lab.posicoes.filter(p => p.chave !== chave);
    guardarLab();
    mudou();
    return {};
  }
  function estadoPvp() {
    const c = eu(), pecas = time => time && time.map(({ e, casa }) => ({ id: e.id, nome: e.nome, nivel: e.nivel, shiny: e.shiny, especie: e.especie, casa }));
    // em uso primeiro; o resto, do que ganha mais no simulador para o que ganha menos
    const linhas = candidatosDaConta().map(({ time, ...l }) => ({ ...l, pecas: pecas(time) }))
      .sort((a, b) => b.emUso - a.emUso || (b.sim?.taxa ?? -1) - (a.sim?.taxa ?? -1));
    return { n: lab.n, lido: !!c.time, pontos: c.rank?.pontos ?? null, vitorias: c.rank?.vitorias ?? null, derrotas: c.rank?.derrotas ?? null, posicao: c.posicao ?? null, linhas };
  }

  // ---- simulador: o motor roda aqui no PC (simulador.js) e a busca testa a conta inteira. Quem muda o time ou compra é você, no jogo
  const sim = { rodando: false, msg: '', time: null, res: null, ofertas: [], grupos: null };
  let motor = null, pool = null;
  const dizer = msg => { sim.msg = msg; mudou(); return { erro: msg }; };
  const pct = v => `${Math.round(v * 1000) / 10}%`.replace('.', ',');
  const vivo = () => { if (!pool) throw new Error('parado'); };
  const avaliar = async (times, ...a) => { vivo(); return pool.avaliar(times.map(t => simulador.unidades(motor, t)), ...a); };
  async function comSimulador(fazer) {
    if (sim.rodando) return dizer('O simulador já está rodando: espere ou pare antes.');
    if (!contas[lab.n].pks) return dizer(`A conta ${lab.n} precisa estar conectada.`);
    if (!eu().time?.length) return dizer(`Abra o PvP na conta ${lab.n}, dentro do jogo, para o app ver o seu time.`);
    sim.rodando = true;
    try {
      motor ??= simulador.carregarMotor();
      pool = simulador.criarPool();
      return await fazer();
    } catch (e) {
      return dizer(e.message === 'parado' ? 'Simulação parada.' : `Não deu para simular: ${e.message}`);
    } finally {
      sim.rodando = false;
      pool?.parar();
      pool = null;
      mudou();
    }
  }
  // adversários: times do top 2000 perto dos pontos da conta e quem ela enfrentou por último (histórico público, o Tracker).
  // Valem por 1 hora
  async function lerGrupos() {
    if (!sim.grupos || Date.now() - sim.grupos.em > 3600000) {
      dizer('lendo os adversários no histórico público…');
      const buscar = url => net.fetch(url, { signal: AbortSignal.timeout(30000) });
      const [ranking, recentes] = await Promise.all([
        buscar(simulador.RANKING).then(r => (r.ok ? r.json() : null)).catch(() => null),
        simulador.partidasRecentes(motor, buscar, origemJogo, contas[lab.n].nick).catch(() => []),
      ]);
      const perto = simulador.pertoDe(ranking?.jogadores, recentes[0]?.pontos ?? eu().rank?.pontos ?? 0, CONTAS.map(i => contas[i].nick));
      const em = Date.now(), times = perto.map(j => j.time.filter(e => motor.U.SPECIES.has(motor.U.currentId(e.especie)))).filter(t => t.length);
      if (times.length + recentes.length < 10) throw new Error('o histórico público não respondeu ou a conta ainda não tem partidas');
      sim.grupos = { em, recentes, busca: times.filter((_, i) => i % 2), confere: [...times.filter((_, i) => i % 2 === 0), ...recentes.map(r => r.ele)] };
      if (!sim.grupos.busca.length) sim.grupos.busca = recentes.map(r => r.ele); // sem o ranking, treina e confere nos mesmos
    }
    vivo();
    for (const g of ['busca', 'confere']) pool.grupo(g, sim.grupos[g].map(es => simulador.unidades(motor, simulador.montarTime(motor, es))));
  }
  // o simulador contra o que aconteceu de verdade nas últimas partidas em que a conta usou este time
  async function conferir(time) {
    const especies = l => [...l].map(Number).sort().join();
    const iguais = sim.grupos.recentes.filter(r => especies(r.eu) === especies(time.map(x => x.e.especie)));
    if (!iguais.length) return null;
    pool.grupo('recentes', iguais.map(r => simulador.unidades(motor, simulador.montarTime(motor, r.ele))));
    const [p] = await avaliar([time], 'recentes', iguais.length * 40, 0);
    const certos = iguais.filter((r, i) => (simulador.taxa(p.filter((_, k) => k % iguais.length === i)) > 0.5) === r.venceu).length;
    return { certos, total: iguais.length };
  }
  // todos jogam as mesmas lutas, com os mesmos sorteios: dá para comparar a taxa de uma posição com a das outras
  async function medir(atual, time) {
    const total = sim.grupos.confere.length, em = Date.now();
    const [a, b] = await avaliar([atual, time], 'confere', total * 12, 7e7), d = simulador.diferenca(a, b, total);
    lab.simulado[sigDe(time)] = { taxa: simulador.taxa(b), ganho: d.media, margem: d.margem, em };
    lab.simulado[sigDe(atual)] = { taxa: simulador.taxa(a), ganho: 0, margem: 0, em };
    guardarLab();
    return { antes: simulador.taxa(a), depois: simulador.taxa(b), ganho: d.media, margem: d.margem, total, em };
  }
  // uma posição do tabuleiro (ou um cartão) contra o time que está no ranqueado
  const pvpSimPosicao = alvo => comSimulador(async () => {
    const c = candidatoDe(alvo), atual = timeDe(eu().time, eu().casas);
    if (!c?.time || !atual) return dizer('Não reconheci todos os pokémon: abra o PvP de novo no jogo.');
    await lerGrupos();
    dizer(`simulando "${c.nome}"…`);
    const r = await medir(atual, c.time);
    if (sigDe(atual) === c.sig) return dizer(`"${c.nome}" é o time do ranqueado: ganha ${pct(r.depois)} das lutas simuladas.`);
    dizer(`"${c.nome}" ganha ${pct(r.depois)}; o do ranqueado, ${pct(r.antes)}. ${Math.abs(r.ganho) <= r.margem ? 'A diferença está dentro da margem: para o simulador, são iguais.' : r.ganho > 0 ? 'É melhor.' : 'É pior.'}`);
    return {};
  });
  const pvpSimular = () => comSimulador(async () => {
    const c = eu();
    const colecao = [...contas[lab.n].pks.values()].map(p => simulador.doJogo(motor, p)).filter(e => e && e.nivel >= (c.nivelMin ?? 1));
    const doTime = c.time.map(id => colecao.find(e => e.id === id)).filter(Boolean);
    if (doTime.length < c.time.length) return dizer('Não reconheci todos os pokémon do time do ranqueado: abra o PvP de novo no jogo.');
    const completa = simulador.fortes(motor, colecao.filter(e => !doTime.includes(e)), 5 - doTime.length, 0); // time com menos de 5
    const atual = simulador.timeDoJogo(motor, doTime, doTime.map(e => c.casas?.[e.id]));
    const inicio = simulador.montarTime(motor, [...doTime, ...completa], atual.map(x => x.casa));
    await lerGrupos();
    dizer('conferindo o simulador com as suas últimas partidas…');
    const conferencia = await conferir(atual);
    const melhor = await simulador.melhorTime(motor, { atual: inicio, colecao, avaliar,
      aoAndar: (r, de) => dizer(`procurando o melhor time entre ${colecao.length} pokémon: rodada ${r} de até ${de}…`) });
    dizer('medindo contra times que a busca não viu…');
    const r = await medir(atual, melhor), ganha = r.ganho > r.margem;
    const faltam = (de, em) => de.filter(x => !em.some(y => y.e.id === x.e.id)).map(x => `${x.e.nome} nv ${x.e.nivel}`);
    Object.assign(sim, { time: ganha ? melhor : atual, ofertas: [], res: { ...r, conferencia, entram: ganha ? faltam(melhor, atual) : [], saem: ganha ? faltam(atual, melhor) : [],
      chave: ganha ? candidatoDe({ ids: melhor.map(x => x.e.id), casas: Object.fromEntries(melhor.map(x => [x.e.id, x.casa])), nome: 'Simulador' }).chave : null } });
    const msg = ganha ? `Achei um time melhor: de ${pct(r.antes)} para ${pct(r.depois)} de vitórias (ganho com margem de ± ${pct(r.margem)}).`
      : `Não achei time com vantagem clara: o de agora ganha ${pct(r.antes)} das lutas simuladas.`;
    anotar(lab.n, `Simulador: ${msg}`);
    dizer(msg);
    return {};
  });
  // reforços: só os anúncios das páginas do RMT que você abriu nesta conta na última hora e que cabem no saldo dela
  const vistos = () => [...contas[lab.n].anuncios.values()].filter(a => Date.now() - a.em < ANUNCIO_VALE_MS).map(a => a.l);
  const pvpReforcos = () => comSimulador(async () => {
    if (!sim.time) return dizer('Ache o melhor time antes: os reforços são medidos a partir dele.');
    const c = contas[lab.n], lista = vistos();
    if (!lista.length) return dizer(`Abra o RMT na conta ${lab.n}, dentro do jogo, e passe pelas páginas de pokémon: o app compara os anúncios que você viu.`);
    const pagaveis = lista.filter(l => l.preco <= ((l.moeda === 'orb' ? c.orbs : c.gold) ?? 0));
    const ofertas = pagaveis.map(l => ({ id: l.id, e: simulador.doJogo(motor, { ...fichaDe(l), id: `anuncio-${l.id}` }), preco: l.preco, moeda: l.moeda, compravelEm: Number(l.compravelEm) || 0 })).filter(o => o.e);
    if (!ofertas.length) return dizer(pagaveis.length ? `Vi ${lista.length} anúncios, mas nenhum veio com os dados que o simulador precisa.` : `Vi ${lista.length} anúncios, e nenhum cabe no saldo da conta.`);
    await lerGrupos();
    dizer(`simulando ${ofertas.length} anúncios no seu time…`);
    sim.ofertas = await simulador.melhoresOfertas(motor, { time: sim.time, ofertas, avaliar, adversarios: sim.grupos.confere.length });
    const b = sim.ofertas[0];
    const msg = `${ofertas.length} de ${lista.length} anúncios vistos cabem no saldo. ${b ? `O melhor é ${b.e.nome} nv ${b.e.nivel} por ${b.preco.toLocaleString('pt-BR')} ${nomeMoeda(b.moeda)} (+${pct(b.ganho)}, margem ± ${pct(b.margem)}).` : 'Nenhum melhora o time.'}`;
    anotar(lab.n, `Simulador: ${msg}`);
    dizer(msg);
    return {};
  });
  const estadoSim = () => ({
    rodando: sim.rodando, msg: sim.msg, res: sim.res, vistos: vistos().length,
    ofertas: sim.ofertas.map(o => ({ id: o.id, nome: o.e.nome, nivel: o.e.nivel, shiny: o.e.shiny, especie: o.e.especie, zmove: o.e.zmove, preco: o.preco, moeda: o.moeda, compravelEm: o.compravelEm,
      sai: sim.time[o.vaga].e.nome, casa: o.casa, ganho: o.ganho, margem: o.margem })),
  });

  // o desenho de cada espécie, da folha de sprites pública do jogo. A aba PvP pede ao abrir, junto com o motor:
  // quem não usa o PvP não paga a memória de nenhum dos dois
  let arte = null;
  async function pvpArte() {
    motor ??= simulador.carregarMotor();
    mudou();
    if (arte) return arte;
    const ler = async f => { const r = await net.fetch(`${origemJogo}/assets/${f}.json`, { signal: AbortSignal.timeout(30000) }); return r.ok ? r.json() : {}; };
    try {
      const [folha, visuais, ...listas] = await Promise.all(['site/assets/maps/marker-atlas', 'creatures-sprites-lab', 'creatures', 'creatures-novos', 'creatures-outland-novos', 'creatures-formas'].map(ler));
      const slots = {};
      for (const c of [...listas.flatMap(l => l.creatures ?? []), ...(visuais.patches ?? [])]) {
        const s = folha.slots?.[c.looktype];
        if (s) slots[c.pokeId] = s.map(Number);
      }
      for (const e of motor.U.SPECIES.values()) if (/^Mega /.test(e.n)) slots[e.id] ??= slots[e.id % 1000]; // sem desenho próprio na folha: usa o da forma normal
      if (!/^\/assets\/[\w./-]+(\?v=\w+)?$/.test(folha.image)) return null;
      return arte = { url: folha.image, cols: folha.cols, rows: folha.rows, slots };
    } catch { return null; } // sem desenho a tela mostra as iniciais
  }

  // ---- até a 1.8.0 uma conta podia ficar "sem tela", e a sessão dela (com o token que o servidor renovou) ficava aqui,
  // cifrada pelo Windows. A página da conta recebe de volta uma vez, antes de o jogo abrir, e ela sai do arquivo
  let sessoes = {};
  try { sessoes = JSON.parse(safeStorage.decryptString(fs.readFileSync(arquivoSessoes))); } catch {}
  function entregarSessao(n) {
    const s = sessoes[n];
    if (!s) return null;
    delete sessoes[n];
    if (Object.keys(sessoes).length) fs.writeFileSync(arquivoSessoes, safeStorage.encryptString(JSON.stringify(sessoes)));
    else fs.rmSync(arquivoSessoes, { force: true });
    return [s.sessao, s.dispositivo];
  }

  return {
    aoMensagem, entregarSessao, estado,
    testarAvisos: () => postar('Idle Farm', 'Teste: os avisos do Idle Farm estão chegando.', 'white_check_mark').then(() => ({}), e => ({ erro: e.message })),
    limparAvisos: v => limparAvisos(v, cfg.avisos),
    pvpArte, pvpConta, pvpRemover, pvpSimular, pvpSimPosicao, pvpReforcos, pvpSimParar: () => { const p = pool; pool = null; return p?.parar(); },
  };
}

module.exports = { criarLeitor, limparAvisos, candidatosPvp, fichaDe };
