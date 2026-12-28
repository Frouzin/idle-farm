// contas do simulador de PvP (o motor em si é de terceiros e fica como veio): node --test testes/
const test = require('node:test');
const assert = require('node:assert');
const S = require('../simulador');

const M = S.carregarMotor();
const pk = (id, speciesId, level, extra = {}) => ({ id, nome: `pk${id}`, speciesId, level, quality: 1.3, potencia: 1, shiny: false,
  ivs: { hp: 28, atk: 28, def: 28, spAtk: 28, spDef: 28, speed: 28 }, refino: null, tmElemental: null, ...extra });
const time = (...es) => S.montarTime(M, es.map(p => S.doJogo(M, p)));

test('pokémon do jogo sem os dados que o motor pede fica de fora', () => {
  assert.equal(S.doJogo(M, pk(1, 999999, 50)), null);
  assert.equal(S.doJogo(M, { ...pk(1, 6, 50), ivs: null }), null);
  assert.equal(S.doJogo(M, pk(1, 6, 50, { quality: 80 })), null);
  assert.equal(S.doJogo(M, pk(1, 6, 50, { tmElemental: 'fire' })).zmove, 'FIRE');
  assert.equal(S.doJogo(M, pk(1, undefined, 50, { nome: 'Mega Tyranitar' })).especie, 3248);
});

test('do histórico público, o HP da luta devolve a qualidade do pokémon', () => {
  for (const [especie, extra] of [[6, {}], [150, {}], [65, { shiny: true }], [248, { potencia: 5, quality: 1.7 }]]) {
    const e = S.doJogo(M, pk(1, especie, 3000, extra)), nivel = M.U.battleLevel(3000);
    const r = S.doTracker(M, { id: especie, nivel, shiny: e.shiny, hp: Math.round(M.U.statsOf(e, nivel).hp * 18) }, 'FIRE');
    const st = M.U.statsOf(r, M.U.battleLevel(r.nivel));
    assert.ok(Math.abs(st.hp / M.U.statsOf(e, nivel).hp - 1) < 0.01, `${especie}: ${st.hp}`);
    assert.equal(r.zmove, 'FIRE');
  }
  assert.equal(S.doTracker(M, { id: 6, nivel: 500, hp: 0 }), null);
});

test('time ocupa casas diferentes e quem já tem casa fica nela', () => {
  const t = S.montarTime(M, [6, 65, 211, 392, 3248].map((s, i) => S.doJogo(M, pk(i, s, 500))), [3, null, null, 7]);
  assert.equal(new Set(t.map(x => x.casa)).size, 5);
  assert.deepEqual([t[0].casa, t[3].casa], [3, 7]);
  for (const m of [...S.mudancasDeCasa(t), ...S.entradas(M, t, S.doJogo(M, pk(9, 150, 500)))]) assert.equal(new Set(m.map(x => x.casa)).size, 5);
  assert.equal(S.mudancasDeCasa(t).length, 5 * 25 + 10);
  assert.deepEqual(S.entradas(M, t, t[2].e), []); // já está no time
});

test('mesmo time dos dois lados dá perto de meio a meio, e o mais forte ganha', () => {
  const a = time(pk(1, 6, 500), pk(2, 65, 500), pk(3, 143, 500)), forte = time(pk(1, 6, 5000), pk(2, 65, 5000), pk(3, 143, 5000));
  const contra = [S.unidades(M, a)];
  const igual = S.taxa(S.pontosDe(M.lutar, S.unidades(M, a), contra, 0, 100));
  assert.ok(igual > 0.3 && igual < 0.7, igual);
  assert.equal(S.taxa(S.pontosDe(M.lutar, S.unidades(M, forte), contra, 0, 20)), 1);
});

test('margem conta adversários, não lutas repetidas', () => {
  const a = new Array(400).fill(0), b = a.map((_, k) => (k % 4 < 2 ? 1 : 0)); // 4 adversários: ganha dois, perde dois
  const d = S.diferenca(a, b, 4);
  assert.equal(d.media, 0.5);
  assert.ok(d.margem > 0.5, d.margem);
});

test('adversários: os mais próximos em pontos, sem as próprias contas', () => {
  const j = Array.from({ length: 2000 }, (_, i) => ({ nick: `j${i}`, pontos: 9000 - i, time: [1] }));
  const p = S.pertoDe(j, 8000, ['j1000']);
  assert.equal(p.length, 300);
  assert.ok(!p.some(x => x.nick === 'j1000') && p[0].pontos > 8100 && p.at(-1).pontos < 7900);
  assert.equal(S.pertoDe(j, 10).at(-1).nick, 'j1999');
  assert.deepEqual(S.pertoDe(null, 10), []);
});

test('time em campo: respeita as casas pedidas e põe o resto na casa automática, sem repetir', () => {
  const es = [6, 65, 143].map((id, i) => S.doJogo(M, pk(i, id, 100)));
  const c = S.timeDoJogo(M, es, [7, undefined, 7]).map(x => x.casa);
  assert.equal(c[0], 7);
  assert.equal(new Set(c).size, 3);
  assert.ok(c.every(x => x >= 0 && x < 30));
});

test('busca coloca o forte da reserva no time e oferta ruim não aparece', async () => {
  // avaliador de mentira: quem soma mais nível ganha mais
  const avaliar = async (ts, _, n) => ts.map(t => new Array(n).fill(0).map((__, k) => (k % 100 < t.reduce((s, x) => s + x.e.nivel, 0) / 100 ? 1 : 0)));
  const es = [500, 500, 500, 500, 500].map((l, i) => S.doJogo(M, pk(i, 6, l)));
  const atual = S.montarTime(M, es), forte = S.doJogo(M, pk(50, 6, 4000)), fraco = S.doJogo(M, pk(51, 6, 100));
  const t = await S.melhorTime(M, { atual, colecao: [...es, forte, fraco], avaliar });
  assert.ok(t.some(x => x.e === forte) && !t.some(x => x.e === fraco));
  const of = await S.melhoresOfertas(M, { time: atual, avaliar, adversarios: 100, ofertas: [{ id: 'a', e: forte, preco: 5 }, { id: 'b', e: fraco, preco: 1 }] });
  assert.deepEqual(of.map(o => o.id), ['a']);
  assert.ok(of[0].ganho > 0.3);
});
