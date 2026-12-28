// Turns simulator entries ({especie, nivel, shiny, potencia, qualidade, ivs, refino, zmove, fisico, aoe}) into the units the
// battle engine (js/motor.js, run by js/luta-worker.js) asks for. The rules here are the ones of the original simulator by
// briaoAle (MIT): stats at the PvP battle level, the passive of each species and the Mega-or-has-a-Mega rule of the passives.
(function (root) {
  'use strict';
  const KEYS = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
  const SPECIES = new Map(root.PI_ESPECIES.map((e) => [e.id, e]));
  const PASSIVE = new Map(Object.entries(root.PI_PASSIVAS || {}).flatMap(([p, ids]) => ids.map((id) => [id, p])));
  const OUTLAND_PREFIXES = ['Brave ', 'Tribal ', 'Ancient ', 'War ', 'Furious ', 'Charged ', 'Magnetic ', 'Evil ', 'Freezing ', 'Psy ', 'Heavy ', 'Milch-', 'Roll ', 'Hard ', 'Brute ', 'Enraged ', 'Dark ', 'Trickmaster ', 'Banshee ', 'Taekwondo ', 'Enigmatic ', 'Magma ', 'Toxic '];

  const battleLevel = (n) => (n <= 150 ? n : Math.round(150 * Math.pow(n / 150, 0.45)));
  // the old Hoenn numbers (13000 + n) fight as the current species n
  const currentId = (id) => (id >= 13000 && id < 14000 && SPECIES.has(id - 13000) ? id - 13000 : id);

  let withMega = null;
  function isOrHasMega(e) {
    if (!withMega) {
      withMega = new Set();
      for (const x of SPECIES.values()) if (/^Mega /.test(x.n)) withMega.add(x.n.replace(/^Mega /, '').replace(/ [XYZ]$/, ''));
    }
    if (/^Mega /.test(e.n)) return true;
    let n = e.n;
    if (e.id >= 2001 && e.id < 2059) {
      const p = OUTLAND_PREFIXES.find((x) => n.startsWith(x));
      if (p) n = n.slice(p.length);
    }
    return withMega.has(n);
  }

  function statsOf(pk, level) {
    const e = SPECIES.get(currentId(pk.especie));
    const r = root.PokeIdlePvePower.calcular({
      level, potencia: pk.potencia, quality: pk.qualidade, shiny: pk.shiny,
      ivs: Object.fromEntries(KEYS.map((k, i) => [k, pk.ivs[i]])), refino: Object.fromEntries(KEYS.map((k, i) => [k, pk.refino[i]])),
    }, e);
    return r ? r.stats : null;
  }

  // the unit the engine fights with, standing on `casa` (0-29, counted on its own side)
  function toUnit(pk, casa) {
    const e = SPECIES.get(currentId(pk.especie));
    const level = battleLevel(pk.nivel);
    return {
      nome: e.n, especie: e.id, casa, alcance: root.PokeIdleTabuleiro.alcance(e.b), nivel: level, nivelReal: pk.nivel,
      stats: statsOf(pk, level), ivSpeed: pk.ivs[5], baseSpeed: e.b[5], tipos: e.t, golpes: e.m || [], zmove: pk.zmove || null,
      fisico: pk.fisico === true, zInicial: pk.zInicial === true, passiva: passiveIdOf(pk), bst: isOrHasMega(e) ? 999 : e.b.reduce((s, v) => s + v, 0),
    };
  }

  // the passive id of a species (only species with base stats up to 500 have one), or null
  const passiveOf = (especie) => PASSIVE.get(currentId(especie)) || null;
  // a custom entry carries its own passive (null when none); the others take the passive of their species
  const passiveIdOf = (pk) => (pk.source === 'custom' ? pk.passiva || null : passiveOf(pk.especie));

  root.SimUnits = { KEYS, SPECIES, battleLevel, statsOf, toUnit, passiveOf, passiveIdOf, currentId, baseStats: (pk) => SPECIES.get(currentId(pk.especie)).b };
})(window);
