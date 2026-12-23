// contas do Mercado e validação das regras: node --test testes/
const test = require('node:test');
const assert = require('node:assert');
const { estimativa, planoDeCompra, precoDeVenda, limparMercado, limparAvisos,
  precoDaVenda, faixasDePreco, fichaDe, precoParaBaixar, pokemonParaComprar, pokemonParaVender } = require('../automacao');

test('estimativa compara o menor preço com a média de 7 dias', () => {
  assert.equal(estimativa(80, 100).rotulo, 'Bom momento para comprar');
  assert.equal(estimativa(100, 100).rotulo, 'Preço normal');
  assert.equal(estimativa(120, 100).rotulo, 'Caro agora');
  assert.equal(estimativa(null, 100), null);
  assert.equal(estimativa(50, 0), null);
});

test('compra só abaixo do teto, até o que falta e sem passar do gold livre', () => {
  const faixas = [{ preco: 12, qtd: 5 }, { preco: 10, qtd: 3 }, { preco: 20, qtd: 9 }];
  assert.deepEqual(planoDeCompra(faixas, { teto: 12, falta: 100, livre: 1e9 }), { qtd: 8, total: 90, precoMax: 12 });
  assert.deepEqual(planoDeCompra(faixas, { teto: 12, falta: 4, livre: 1e9 }), { qtd: 4, total: 42, precoMax: 12 });
  assert.deepEqual(planoDeCompra(faixas, { teto: 50, falta: 100, livre: 55 }), { qtd: 5, total: 54, precoMax: 12 });
  assert.equal(planoDeCompra(faixas, { teto: 9, falta: 100, livre: 1e9 }), null);
  assert.equal(planoDeCompra(faixas, { teto: 12, falta: 0, livre: 1e9 }), null);
});

test('venda pela média com ajuste, nunca abaixo do piso nem do mínimo do jogo', () => {
  assert.equal(precoDeVenda(100, { ajuste: 10 }), 110);
  assert.equal(precoDeVenda(100, { piso: 150 }), 150);
  assert.equal(precoDeVenda(1, {}), 2);
  assert.equal(precoDeVenda(null, { piso: 40 }), 40);
  assert.equal(precoDeVenda(undefined, {}), null);
});

test('um item compra por uma conta só e os números são saneados', () => {
  const m = limparMercado({ ligado: true, regras: [
    { itemId: 7, nome: 'Rare Candy', conta: 2, comprar: true, ate: '50', precoMax: -3, ajuste: 900 },
    { itemId: '7', conta: 9, comprar: true, vender: true },
    { itemId: '' },
  ] });
  assert.equal(m.simular, true);
  assert.equal(m.regras.length, 2);
  assert.deepEqual([m.regras[0].comprar, m.regras[0].ate, m.regras[0].precoMax, m.regras[0].ajuste], [true, 50, 0, 100]);
  assert.deepEqual([m.regras[1].comprar, m.regras[1].vender, m.regras[1].conta], [false, true, 1]);
  // em gemas o mesmo item tem outro comprador; valores fora da lista voltam ao padrão
  const g = limparMercado({ regras: [{ itemId: 7, comprar: true }, { itemId: 7, comprar: true, moeda: 'orb', venderPor: 'x', comprarAte: 'justo' }] });
  assert.deepEqual(g.regras.map(r => [r.moeda, r.comprar, r.venderPor, r.comprarAte]), [['gold', true, 'media', 'fixo'], ['orb', true, 'media', 'justo']]);
  const pk = limparMercado({ pokemon: { comprar: [{ especie: ' Dragonite ', shiny: 'talvez', notaMin: 99 }, { especie: '' }], vender: [{ especie: 'Rattata', dias: 30 }] },
    leilao: { ligado: true, nomes: 'Dragonite\n\nRare House', lanceMax: -1 } });
  assert.deepEqual([pk.pokemon.comprar.length, pk.pokemon.comprar[0].especie, pk.pokemon.comprar[0].shiny, pk.pokemon.comprar[0].notaMin], [1, 'Dragonite', 'tanto', 10]);
  // regra antiga (sem os campos novos) continua comprando, sem avisar, pelo preço máximo
  assert.deepEqual([pk.pokemon.comprar[0].comprar, pk.pokemon.comprar[0].avisar, pk.pokemon.comprar[0].comprarAte], [true, false, 'fixo']);
  assert.equal(pk.pokemon.vender[0].dias, 7);
  assert.deepEqual([pk.leilao.nomes, pk.leilao.lanceMax], [['Dragonite', 'Rare House'], 0]);
});

test('vendas reais: preço por unidade e faixas rápido/justo/alto', () => {
  assert.deepEqual(precoDaVenda({ descricao: '5× Cocoon Stone', bruto: 73500 }), [14700, 5]);
  assert.deepEqual(precoDaVenda({ descricao: 'Dragonite Nv 122', bruto: 900 }), [900, 1]);
  assert.equal(precoDaVenda({ descricao: '3× x', bruto: 0 }), null);
  assert.equal(faixasDePreco([10, 20, 30, null]), null); // menos de 5 vendas
  assert.deepEqual(faixasDePreco([50, 10, 30, 20, 40, 1e9, 0]), { rapido: 20, justo: 30, alto: 50, vendas: 6 });
  // o lote grande a 2 manda; as vendas avulsas caras não puxam o preço justo (no jogo real: média 12, mediana sem peso 60)
  assert.deepEqual(faixasDePreco([[2, 1000], [3, 1], [60, 1], [241, 1], [100, 1]]), { rapido: 2, justo: 2, alto: 2, vendas: 5 });
  assert.equal(fichaDe({ descricao: 'Mr. Mime Nv 40', ficha: { level: 40 } }).nome, 'Mr. Mime');
  assert.equal(fichaDe({ ficha: { nome: 'Abra' } }).nome, 'Abra');
});

test('baixar: só anúncio parado há 6 h, editável, com alguém mais barato, nunca abaixo do piso', () => {
  const agora = 100 * 3600000, velho = { preco: 100, criadoEm: agora - 7 * 3600000, editavelEm: 0 };
  assert.equal(precoParaBaixar(velho, { menor: 80, agora }), 79);
  assert.equal(precoParaBaixar(velho, { menor: 80, piso: 90, agora }), 90);
  assert.equal(precoParaBaixar(velho, { menor: 80, piso: 100, agora }), null);
  assert.equal(precoParaBaixar(velho, { menor: 120, agora }), null);
  assert.equal(precoParaBaixar({ ...velho, criadoEm: agora - 3600000 }, { menor: 80, agora }), null);
  assert.equal(precoParaBaixar(velho, { menor: 80, desde: agora - 3600000, agora }), null); // já baixou há 1 h
  assert.equal(precoParaBaixar({ ...velho, editavelEm: agora + 1 }, { menor: 80, agora }), null);
});

test('pokémon: o que a regra compra e o que pode sair do depot', () => {
  const r = { especie: 'dragonite', nivelMin: 100, notaMin: 3, shiny: 'nao' };
  assert.equal(pokemonParaComprar({ nome: 'Dragonite', level: 120, nota: 4, shiny: false }, r), true);
  assert.equal(pokemonParaComprar({ nome: 'Dragonite', level: 120, nota: 4, shiny: true }, r), false);
  assert.equal(pokemonParaComprar({ nome: 'Dragonite', level: 90, nota: 4, shiny: false }, r), false);
  assert.equal(pokemonParaComprar({ nome: 'Dragonair', level: 120, nota: 4, shiny: false }, r), false);
  const v = { especie: 'Rattata', nivelMax: 50, notaMax: 3 }, travados = new Set([9]);
  const p = { id: 1, nome: 'Rattata', slot: null, level: 20, nota: 2, shiny: false, heldItemId: null };
  assert.equal(pokemonParaVender(p, v, travados), true);
  for (const muda of [{ slot: 0 }, { id: 9 }, { shiny: true }, { starter: true }, { apelido: 'Rato' }, { refinoTotal: 1 }, { tmAoe: true },
    { tmElemental: 'FIRE' }, { heldItemId: 5 }, { level: 51 }, { nota: 4 }, { nome: 'Raticate' }]) {
    assert.equal(pokemonParaVender({ ...p, ...muda }, v, travados), false, JSON.stringify(muda));
  }
});

test('avisos: tópico aleatório, servidor só https ou localhost', () => {
  const a = limparAvisos({ servidor: 'http://evil.example' });
  assert.match(a.topico, /^idlefarm-[\w-]{12}$/);
  assert.equal(a.servidor, 'https://ntfy.sh');
  assert.equal(limparAvisos({ servidor: 'http://127.0.0.1:9999' }).servidor, 'http://127.0.0.1:9999');
  assert.equal(limparAvisos({ topico: 'curto' }, { topico: 'idlefarm-guardado123' }).topico, 'idlefarm-guardado123');
  assert.deepEqual(limparAvisos({ itens: 'Rare Candy, Master Ball\n\n' }).itens, ['Rare Candy', 'Master Ball']);
});

const { copiaDoPokemon, candidatosPvp, placarPvp, trocaPvp } = require('../automacao');

test('cópia do adversário vai no formato de pokémon de teste do Treino', () => {
  const pk = { id: 5, nome: 'Kyogre', speciesId: 382, level: 100, quality: 80, potencia: 3, shiny: 1, ivs: { hp: 10, atk: 9 }, tmElemental: 'WATER', tmFisico: true, refino: 4 };
  assert.deepEqual(copiaDoPokemon(pk), { speciesId: 382, level: 100, qualidade: 80, potencia: 3, shiny: true, ivs: { hp: 10, atk: 9 }, tmElemental: 'WATER', tmFisico: true });
  assert.equal(copiaDoPokemon({ nome: 'sem espécie' }), null);
});

test('formações salvas lutam, e o time do ranqueado entra só se não for uma delas', () => {
  const formacoes = [{ slot: 1, nome: 'Dragões', ids: [11, 12], casas: { 11: 'a1', 12: 'b2' }, v: 5, d: 5, cv: 1, cd: 0 }, { slot: 2, ids: [] }];
  const igual = candidatosPvp(formacoes, [{ id: 11 }, { id: 12 }], { 11: 'a1', 12: 'b2' });
  assert.deepEqual(igual.map(c => [c.chave, c.emUso]), [['f1', true]]);
  assert.deepEqual(igual[0].real, { v: 6, d: 5 });
  const outra = candidatosPvp(formacoes, [{ id: 11 }, { id: 12 }], { 11: 'a1', 12: 'b3' });
  assert.deepEqual(outra.map(c => [c.chave, c.emUso]), [['atual', true], ['f1', false]]);
  assert.deepEqual(candidatosPvp([], [], {}), []);
});

test('placar: mais vitórias no Treino primeiro; quem não lutou vai para o fim', () => {
  const cands = candidatosPvp([
    { slot: 1, nome: 'A', ids: [1], v: 9, d: 1 }, { slot: 2, nome: 'B', ids: [2] }, { slot: 3, nome: 'C', ids: [3], v: 1, d: 9 },
  ], [], {});
  const r = placarPvp(cands, { f1: { x: true, y: false }, f2: { x: true, y: true }, f3: { erro: 'pokemon' } });
  assert.deepEqual(r.map(c => [c.nome, c.vitorias, c.lutas]), [['B', 2, 2], ['A', 1, 2], ['C', 0, 0]]);
});

test('troca automática: só para formação salva que ganhou mais que a em uso', () => {
  const f = [{ slot: 1, nome: 'A', ids: [1] }, { slot: 2, nome: 'B', ids: [2] }];
  const ordem = (time, placar) => placarPvp(candidatosPvp(f, time, {}), placar);
  // A em uso ganhou 1 de 2, B ganhou 2 de 2: troca para B
  assert.equal(trocaPvp(ordem([1], { f1: { x: true, y: false }, f2: { x: true, y: true } }), {})?.slot, 2);
  // empate: fica como está
  assert.equal(trocaPvp(ordem([1], { f1: { x: true, y: true }, f2: { x: true, y: true } }), {}), null);
  // a melhor já está em uso
  assert.equal(trocaPvp(ordem([2], { f1: { x: false }, f2: { x: true } }), {}), null);
  // time do ranqueado que não é formação salva e ganhou mais: não há o que trocar
  assert.equal(trocaPvp(ordem([9], { atual: { x: true }, f1: { x: false }, f2: { x: false } }), {}), null);
  // melhor que parou com erro no Treino não vale
  const p = { f1: { x: false }, f2: { x: true, erro: 'pokemon' } };
  assert.equal(trocaPvp(ordem([1], p), p), null);
});
