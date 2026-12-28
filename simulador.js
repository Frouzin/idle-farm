// Simulador de PvP: o motor de luta de briaoAle e Robert Cristiano (MIT, pasta simulador/) roda aqui no PC, então dá
// para testar milhares de lutas por minuto, contra 1 a cada 5 minutos no Treino do jogo.
// - seus pokémon entram com os números exatos do jogo; os adversários vêm do histórico público de partidas, que mostra
//   espécie, nível, shiny e HP: qualidade e IV deles são estimados, e as casas também
// - a busca treina contra um grupo de times e o resultado mostrado é medido contra OUTRO grupo, que a busca nunca viu
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

// top 2000 do ranqueado já lido do histórico público do jogo, publicado junto com o simulador deles
const RANKING = process.env.IDLEFARM_RANKING || 'https://robertcristianoo.github.io/multi-pokeidle-io/simulador/adversarios.json';
const STATS = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
const PERTO = 300; // times do ranking em volta dos pontos da conta: metade treina a busca, metade confere
const IV_TIPICO = 28;
const dormir = ms => new Promise(r => setTimeout(r, ms));
const soma = v => v.reduce((s, x) => s + x, 0);

// os arquivos de simulador/ foram feitos para página: recebem um "window" só deles, sem sujar o do app
function carregarMotor() {
  const w = {};
  for (const f of ['especies', 'passivas', 'pve-power', 'tabuleiro', 'units', 'motor']) {
    new Function('window', 'self', 'module', fs.readFileSync(path.join(__dirname, 'simulador', `${f}.js`), 'utf8'))(w, w);
  }
  const porNome = new Map([...w.SimUnits.SPECIES.values()].map(e => [e.n.toLowerCase(), e.id]));
  return { lutar: w.PokeIdleMotor.lutar, T: w.PokeIdleTabuleiro, U: w.SimUnits, calcular: w.PokeIdlePvePower.calcular, porNome };
}

// luta k: contra o adversário k % total, com o mesmo sorteio para todos os times comparados e metade de cada lado do tabuleiro
function pontosDe(lutar, time, contra, inicio, n) {
  const pontos = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const k = inicio + i, b = contra[k % contra.length], semente = (Math.imul(k, 7919) + 12345) >>> 0;
    const trocado = (k + Math.floor(k / contra.length)) % 2 === 1;
    const r = trocado ? lutar(b, time, semente) : lutar(time, b, semente);
    pontos[i] = r.empate ? 0.5 : r.venceuA !== trocado ? 1 : 0;
  }
  return pontos;
}

// ---- pokémon no formato do motor
// da conta ou de um anúncio do Mercado: números exatos. null = falta dado ou a espécie ainda não está no catálogo
function doJogo({ U, porNome }, pk) {
  const especie = Number(pk?.speciesId ?? porNome.get(String(pk?.nome).toLowerCase())); // anúncio pode vir só com o nome
  if (!U.SPECIES.has(U.currentId(especie)) || !pk.ivs) return null;
  const e = {
    id: pk.id ?? null, nome: String(pk.nome ?? ''), especie, nivel: Math.round(pk.level), shiny: !!pk.shiny,
    potencia: Math.round(pk.potencia ?? 1), qualidade: Number(pk.quality ?? pk.qualidade), ivs: STATS.map(k => Math.round(pk.ivs[k])),
    refino: STATS.map(k => Math.max(0, Math.round(Number(pk.refino?.[k]) || 0))),
    zmove: pk.tmElemental ? String(pk.tmElemental).toUpperCase() : null, fisico: pk.tmFisico === true, zInicial: pk.zmoveInicial === true,
  };
  return U.statsOf(e, U.battleLevel(e.nivel)) ? e : null;
}
// do histórico público: o HP da luta é exato e sai da fórmula do jogo; com um IV típico, sobra a qualidade que dá aquele HP
function doTracker({ U, calcular }, pk, zmove = null) {
  const s = U.SPECIES.get(U.currentId(pk?.id));
  if (!s || !(pk.nivel > 0) || !(pk.hp > 0)) return null;
  const nivel = pk.nivel <= 150 ? pk.nivel : Math.round(150 * (pk.nivel / 150) ** (1 / 0.45)); // o PvP comprime o nível
  const teste = calcular({ level: 100, potencia: 1, quality: 1, shiny: false, ivs: Object.fromEntries(STATS.map(k => [k, 10])), refino: {} }, s);
  const lendario = Math.round(teste.stats.hp / (s.b[0] + 20));
  const k = pk.hp / 18 / ((s.b[0] + 2 * IV_TIPICO) * (U.battleLevel(nivel) / 100) * (pk.shiny ? 3 : 1) * lendario);
  const mult = [1, 1.05, 1.1, 1.25, 2];
  let p = 0;
  while (p < 4 && (k / mult[p]) ** (1 / 0.95) > 1.8) p++;
  const e = {
    especie: pk.id, nivel, shiny: !!pk.shiny, potencia: p + 1, qualidade: Math.min(1.8, Math.max(0.8, (k / mult[p]) ** (1 / 0.95))),
    ivs: STATS.map(() => IV_TIPICO), refino: STATS.map(() => 0), zmove, fisico: false,
  };
  const st = U.statsOf(e, U.battleLevel(nivel));
  return st && { ...e, fisico: st.atk > st.spAtk };
}
// um time é uma lista de { e: pokémon, casa: 0 a 29 }; quem vem sem casa vai para onde o papel dele pede
function montarTime({ T, U }, es, casas = []) {
  const pedidas = es.map((_, i) => casas[i] ?? null);
  const c = T.posicionar(pedidas, es.map(e => U.baseStats(e)));
  return es.map((e, i) => ({ e, casa: c[i] }));
}
// como o jogo põe o time em campo: quem está sem casa vai para a casa automática dele
function timeDoJogo({ T, U }, es, casas = []) {
  const c = T.automaticas(es.map((_, i) => casas[i] ?? null), es.map(e => T.alcance(U.baseStats(e))));
  return es.map((e, i) => ({ e, casa: c[i] }));
}
const unidades = ({ U }, time) => time.map(({ e, casa }) => U.toUnit(e, casa));
const forca = ({ U }, e) => { const s = U.statsOf(e, U.battleLevel(e.nivel)); return s.hp * (s.def + s.spDef) * Math.max(s.atk, s.spAtk); };
// só os que têm chance: os mais fortes no nível do PvP e os mais fortes entre os que têm passiva (espécies fracas no papel)
function fortes(motor, lista, nForca, nPassiva) {
  const ordem = lista.map(x => [forca(motor, x.e ?? x), x]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
  return [...new Set([...ordem.slice(0, nForca), ...ordem.filter(x => motor.U.passiveIdOf(x.e ?? x)).slice(0, nPassiva)])];
}

// ---- comparação de dois times que jogaram as mesmas lutas
// a margem é entre adversários (e não entre lutas): repetir luta contra os mesmos times não deixa o número mais certo do que é
function diferenca(a, b, adversarios) {
  const por = Array.from({ length: adversarios }, () => [0, 0]);
  a.forEach((v, k) => { const x = por[k % adversarios]; x[0] += b[k] - v; x[1]++; });
  const d = por.filter(x => x[1]).map(x => x[0] / x[1]), media = soma(d) / d.length;
  const dp = Math.sqrt(soma(d.map(v => (v - media) ** 2)) / Math.max(1, d.length - 1));
  return { media, margem: 1.96 * dp / Math.sqrt(d.length) };
}
const taxa = pontos => soma(pontos) / pontos.length;

// ---- busca
const comCasas = (time, casas) => time.map((x, i) => ({ ...x, casa: casas[i] }));
function mudancasDeCasa(time) {
  const casas = time.map(x => x.casa), out = [];
  casas.forEach((_, i) => { for (let k = 0; k < 30; k++) if (!casas.includes(k)) out.push(comCasas(time, casas.with(i, k))); });
  for (let i = 0; i < casas.length; i++) for (let j = i + 1; j < casas.length; j++) out.push(comCasas(time, casas.with(i, casas[j]).with(j, casas[i])));
  return out;
}
// e entra no lugar de cada um, na mesma casa e na casa que combina com o papel dele
function entradas(motor, time, e) {
  if (e.id != null && time.some(x => x.e.id === e.id)) return [];
  return time.flatMap((sai, i) => {
    const mesma = time.with(i, { e, casa: sai.casa });
    const papel = montarTime(motor, mesma.map(x => x.e), mesma.map((x, j) => (j === i ? null : x.casa)));
    return papel[i].casa === sai.casa ? [mesma] : [mesma, papel];
  });
}
// todos jogam pouco, os melhores jogam mais; só ganha do atual quem passa da margem do sorteio
async function melhorEntre(atual, cands, avaliar, rodada) {
  let resta = cands;
  for (const [i, n, fica] of [[1, 50, 24], [2, 200, 4]]) {
    const pts = await avaliar(resta, 'busca', n, rodada * 1e6 + i * 1e5 + (rodada % 2) * 50);
    resta = resta.map((c, j) => [soma(pts[j]), c]).sort((a, b) => b[0] - a[0]).slice(0, fica).map(x => x[1]);
  }
  const [base, ...pts] = await avaliar([atual, ...resta], 'busca', 600, rodada * 1e6 + 5e5);
  const j = pts.reduce((m, p, i) => (soma(p) > soma(pts[m]) ? i : m), 0);
  const d = diferenca(base, pts[j], base.length); // cada luta por si: aqui a dúvida é só o sorteio
  return d.media > d.margem ? resta[j] : null;
}
// sobe trocando pokémon e casas até nada mais melhorar. shortcut: sobe degrau a degrau, então pode parar num bom time que
// não é o melhor possível; começar também de times sorteados se isso aparecer na prática
async function melhorTime(motor, { atual, colecao, avaliar, aoAndar = () => {}, rodadas = 6 }) {
  const reservas = fortes(motor, colecao, 28, 8);
  let time = atual;
  for (let r = 1; r <= rodadas; r++) {
    aoAndar(r, rodadas);
    const novo = await melhorEntre(time, [...reservas.flatMap(e => entradas(motor, time, e)), ...mudancasDeCasa(time)], avaliar, r);
    if (!novo) break;
    time = novo;
  }
  return time;
}
// quanto cada anúncio faria o time ganhar a mais, no melhor lugar para ele. ofertas: [{ e, ...anúncio }]
async function melhoresOfertas(motor, { time, ofertas, avaliar, adversarios, quantas = 8 }) {
  let resta = fortes(motor, ofertas, 60, 15).flatMap(o => entradas(motor, time, o.e).map(t => ({ o, time: t })));
  if (!resta.length) return [];
  for (const [i, n, fica] of [[1, 50, 60], [2, 200, Infinity]]) {
    const pts = await avaliar(resta.map(x => x.time), 'busca', n, 5e7 + i * 1e5);
    resta = resta.map((x, j) => [soma(pts[j]), x]).sort((a, b) => b[0] - a[0]).slice(0, fica).map(x => x[1]);
  }
  const melhores = [...new Map(resta.toReversed().map(x => [x.o, x])).values()].toReversed().slice(0, quantas); // a melhor vaga de cada anúncio
  const [base, ...pts] = await avaliar([time, ...melhores.map(x => x.time)], 'confere', adversarios * 12, 6e7);
  return melhores.map((x, i) => {
    const d = diferenca(base, pts[i], adversarios), vaga = x.time.findIndex(y => y.e === x.o.e);
    return { ...x.o, vaga, casa: x.time[vaga].casa, ganho: d.media, margem: d.margem };
  }).filter(x => x.ganho > 0).sort((a, b) => b.ganho - a.ganho);
}

// ---- processos: metade dos núcleos, para o jogo e as lives seguirem lisos
function criarPool(n = Math.max(1, Math.floor(os.availableParallelism() / 2))) {
  const ws = Array.from({ length: n }, () => new Worker(path.join(__dirname, 'simulador-worker.js')));
  const livres = [...ws], fila = [];
  let erro = null;
  const parar = (motivo = new Error('parado')) => {
    erro ??= motivo;
    for (const f of [...fila.splice(0), ...ws.map(w => w.vez).filter(Boolean)]) f.rej(erro);
    return Promise.all(ws.map(w => w.terminate()));
  };
  const andar = () => {
    while (livres.length && fila.length) { const w = livres.pop(); w.vez = fila.shift(); w.postMessage(w.vez.msg); }
  };
  for (const w of ws) {
    w.on('message', r => { const v = w.vez; w.vez = null; livres.push(w); v.res(r); andar(); });
    w.on('error', parar);
  }
  const lutas = msg => new Promise((res, rej) => { if (erro) return rej(erro); fila.push({ msg, res, rej }); andar(); });
  return {
    parar,
    grupo: (nome, times) => ws.forEach(w => w.postMessage({ grupo: nome, times })),
    // pontos luta a luta de cada time, contra o grupo de adversários
    avaliar: (times, contra, n, inicio) => Promise.all(times.map(async time => {
      const partes = [];
      for (let i = 0; i < n; i += 100) partes.push(lutas({ time, contra, inicio: inicio + i, n: Math.min(100, n - i) }));
      return (await Promise.all(partes)).flatMap(p => [...p]);
    })),
  };
}

// ---- adversários
const zMoves = (d, lado) => {
  const z = {};
  for (const g of d.golpes ?? []) { const m = d.tabelaGolpes?.[g[4]]; if (g[1] === lado && /^Z-Move /.test(m?.nome)) z[g[2]] ??= String(m.tipo).toUpperCase(); }
  return z;
};
const doLado = (motor, d, lado) => {
  const z = zMoves(d, lado);
  return [].concat((lado ? d.ele : d.eu)?.pks ?? []).slice(0, 5).map((pk, i) => doTracker(motor, pk, z[i])).filter(Boolean);
};
// as últimas partidas da conta: quem ela enfrenta de verdade, e o resultado para conferir o simulador
async function partidasRecentes(motor, buscar, origem, nick) {
  const json = async (rota, p) => { const r = await buscar(`${origem}/tracker/api/${rota}?${new URLSearchParams(p)}`); if (!r.ok) throw new Error(`o histórico respondeu ${r.status}`); return r.json(); };
  const lista = (await json('partidas', { nick })).partidas ?? [], out = [];
  for (const p of lista.slice(0, 20)) {
    await dormir(300);
    const d = await json('partida', { nick, em: p.em }).catch(() => null), ele = d && doLado(motor, d, 1);
    if (ele?.length) out.push({ venceu: d.venci === true, nick: p.oponente?.nick, eu: d.eu.pks.map(x => x.id), pontos: p.antes + p.delta, ele });
  }
  return out;
}
// times do top 2000 em volta dos pontos da conta (abaixo dele, os últimos da lista)
function pertoDe(jogadores, pontos, fora = []) {
  const j = [].concat(jogadores ?? []).filter(x => x?.time?.length && !fora.includes(x.nick)).sort((a, b) => b.pontos - a.pontos);
  const i = j.findIndex(x => x.pontos <= pontos), meio = i < 0 ? j.length : i;
  const de = Math.max(0, Math.min(j.length - PERTO, meio - PERTO / 2));
  return j.slice(de, de + PERTO);
}

module.exports = { RANKING, carregarMotor, pontosDe, doJogo, doTracker, montarTime, timeDoJogo, unidades, fortes, diferenca, taxa,
  mudancasDeCasa, entradas, melhorTime, melhoresOfertas, criarPool, partidasRecentes, pertoDe };
