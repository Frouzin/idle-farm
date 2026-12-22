// contas do Mercado e validação das regras: node --test testes/
const test = require('node:test');
const assert = require('node:assert');
const { estimativa, planoDeCompra, precoDeVenda, limparMercado, limparAvisos } = require('../automacao');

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
});

test('avisos: tópico aleatório, servidor só https ou localhost', () => {
  const a = limparAvisos({ servidor: 'http://evil.example' });
  assert.match(a.topico, /^idlefarm-[\w-]{12}$/);
  assert.equal(a.servidor, 'https://ntfy.sh');
  assert.equal(limparAvisos({ servidor: 'http://127.0.0.1:9999' }).servidor, 'http://127.0.0.1:9999');
  assert.equal(limparAvisos({ topico: 'curto' }, { topico: 'idlefarm-guardado123' }).topico, 'idlefarm-guardado123');
  assert.deepEqual(limparAvisos({ itens: 'Rare Candy, Master Ball\n\n' }).itens, ['Rare Candy', 'Master Ball']);
});
