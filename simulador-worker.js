// Lutas do simulador de PvP num processo à parte: recebe times prontos e devolve os pontos luta a luta.
const { parentPort } = require('node:worker_threads');
const { carregarMotor, pontosDe } = require('./simulador');

const { lutar } = carregarMotor();
const grupos = {}; // nome -> times adversários
parentPort.on('message', m => {
  if (m.grupo) return void (grupos[m.grupo] = m.times);
  parentPort.postMessage(pontosDe(lutar, m.time, grupos[m.contra], m.inicio, m.n));
});
