// avisos, formações do PvP e a regra de não mandar nada ao jogo: node --test testes/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { limparAvisos, candidatosPvp, fichaDe } = require('../leitor');

// o app não joga, não clica, não negocia nem manda comandos; o que clica é só extensão de hunt, que o dono do jogo liberou
test('nada do app manda mensagem, clique ou tecla para o jogo', () => {
  const ler = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.doesNotMatch(ler('leitor.js'), /WebSocket|\.send\(|executeJavaScript|sendInputEvent|guests/);
  assert.doesNotMatch(ler('main.js'), /sendInputEvent|ponte-enviar/);
  const hunt = /const HUNT = \{([^}]*)\}/.exec(ler('main.js'))[1];
  assert.deepEqual(hunt.match(/\b[a-p]{32}\b/g), ['mhnplloljgchpfpcpbhmcokmnefodjnh', 'nmnmikdlepoojnbfdeebpacjifnglpep']);
  const ponte = ler('ponte-preload.js');
  assert.doesNotMatch(ponte, /ipcRenderer\.on|\.click\(|dispatchEvent/);
  assert.equal(ponte.match(/send\.call\(/g).length, 1); // só repassa o que a própria página mandou
});

test('convite: só na primeira página de uma conta sem login e sem outro convite', () => {
  const codigo = fs.readFileSync(path.join(__dirname, '..', 'ponte-preload.js'), 'utf8');
  const abrir = ({ guardado = {}, url = 'https://pokeidle.io/app', paginas = 1, resposta = { volta: null, convite: 'LINK' } } = {}) => {
    let foi = null;
    const electron = { ipcRenderer: { sendSync: () => resposta }, contextBridge: { executeInMainWorld() {} } };
    const { origin, pathname, search } = new URL(url);
    new Function('require', 'location', 'history', 'localStorage', codigo)(() => electron,
      { origin, pathname, search, replace: u => { foi = u; } }, { length: paginas },
      { getItem: k => guardado[k] ?? null, setItem: (k, v) => { guardado[k] = v; } });
    return foi;
  };
  assert.equal(abrir(), 'LINK');
  assert.equal(abrir({ url: 'https://pokeidle.io/app?ref=YSKGLR5' }), null); // não entra em laço
  assert.equal(abrir({ guardado: { sessao: '{}' } }), null);
  assert.equal(abrir({ guardado: { pokeidle_ref: 'outra-pessoa' } }), null);
  assert.equal(abrir({ paginas: 3 }), null); // volta do login com Discord
  assert.equal(abrir({ resposta: { volta: ['{}', 'disp'], convite: 'LINK' } }), null); // sessão guardada pela 1.8.0
  assert.equal(abrir({ url: 'https://discord.com/app', resposta: {} }), null); // outro site: o app não responde
});

test('avisos: tópico aleatório, servidor só https ou localhost', () => {
  const a = limparAvisos({ servidor: 'http://evil.example' });
  assert.match(a.topico, /^idlefarm-[\w-]{12}$/);
  assert.equal(a.servidor, 'https://ntfy.sh');
  assert.equal(limparAvisos({ servidor: 'http://127.0.0.1:9999' }).servidor, 'http://127.0.0.1:9999');
  assert.equal(limparAvisos({ topico: 'curto' }, { topico: 'idlefarm-guardado123' }).topico, 'idlefarm-guardado123');
  assert.deepEqual(limparAvisos({ itens: 'Rare Candy, Master Ball\n\n' }).itens, ['Rare Candy', 'Master Ball']);
});

test('formações salvas entram na comparação, e o time do ranqueado só se não for uma delas', () => {
  const formacoes = [{ slot: 1, nome: 'Dragões', ids: [11, 12], casas: { 11: 'a1', 12: 'b2' }, v: 5, d: 5, cv: 1, cd: 0 }, { slot: 2, ids: [] }];
  const igual = candidatosPvp(formacoes, [{ id: 11 }, { id: 12 }], { 11: 'a1', 12: 'b2' });
  assert.deepEqual(igual.map(c => [c.chave, c.emUso]), [['f1', true]]);
  assert.deepEqual(igual[0].real, { v: 6, d: 5 });
  const outra = candidatosPvp(formacoes, [{ id: 11 }, { id: 12 }], { 11: 'a1', 12: 'b3' });
  assert.deepEqual(outra.map(c => [c.chave, c.emUso]), [['atual', true], ['f1', false]]);
  assert.deepEqual(candidatosPvp([], [], {}), []);
});

test('anúncio sem nome na ficha: o nome sai da descrição', () => {
  assert.equal(fichaDe({ descricao: 'Dragonite Nv 122', ficha: { level: 122 } }).nome, 'Dragonite');
  assert.equal(fichaDe({ ficha: { nome: 'Mew' } }).nome, 'Mew');
  assert.equal(fichaDe(null).nome, '');
});
