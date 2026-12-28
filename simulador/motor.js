// Motor de luta do PvP Ranqueado no tabuleiro, versão 8 (03/12/2026), para o Simulador do Tools. Roda no navegador (num
// Web Worker, js/luta-worker.js) e no Node. Refeito a partir de 1.372 lutas gravadas no Treinamento do jogo: com os
// sorteios da própria gravação (atraso do 1º golpe, dano, falha da Paralyze, alvo sorteado das passivas), estas regras
// refazem as 1.372 lutas idênticas, instante a instante (casa, HP, golpes e ativações de passiva):
//  - relógio de 250 ms; ordem fixa e intercalada: no instante par age A1, B1, A2, B2…; no ímpar, B1, A1, B2, A2…; cada
//    um já vê o que os anteriores fizeram (quem cai não bate mais);
//  - alvo: o inimigo vivo mais perto entre os que algum golpe dele atinge; empate (regra do jogo desde 12/12/2026, ~13h):
//    o alvo que ele já tinha (o de qualquer instante anterior, andando ou batendo), depois o mais perto em linha reta,
//    depois sorteio. 92.389 desempates nas fitas do Ranqueado depois da mudança: 99,7% batem (antes era o de menor
//    número, 100%; fica na opção alvo:'v8');
//  - passo: 1 casa, pela busca em largura até a 1ª casa de onde algum inimigo atingível fica no alcance (vizinhos em
//    ordem fixa no mapa); andáveis: as casas e a fileira do treinador; 500 ms entre passos;
//  - golpe: o de maior ((2·nível/5+2)·power·ATK/DEF/50 + 2) × STAB 1,5 × eficácia^1,5 entre os prontos que o alvo não
//    anula; só golpes já aprendidos no nível; Z-Move só de um tipo da espécie; sem golpe pronto, Investida;
//  - dano = floor(floor(((2·nível/5+2)·power·A/D/50 + 2) × STAB 1,5 × eficácia × sorteio de 0,85 a 1) × (1 + passivas));
//  - Investida a cada 2.000 − 10 × IV de Speed ms (× 0,9 com Rain Dance); recarga dos golpes com o desconto da Speed;
//  - fim: um lado sem ninguém de pé, mais 4 s; no limite de 600 s vence a maior fração do HP do time (empate: lado A);
//  - passivas (espécies de BST até 500; catalogo/passivas.js): reforços no começo da luta, as de ciclo no segundo 0 e a
//    cada vez que o Pokémon usa todos os golpes do moveset, Recover quando alguém chega a 50% do HP; Paralyze atrasa as
//    recargas e deixa o Pokémon lento; Fear, Whirlwind e Charm movem o alvo pelas regras do jogo.
// Cada Pokémon: {nome, tipos, nivel (PvP), nivelReal, stats, golpes, zmove, fisico, casa, alcance, ivSpeed, baseSpeed,
// passiva (id ou null), bst}. opts liga e desliga regras, para medir cada uma.
(function(root){
 'use strict';
 const SE={FIRE:['GRASS','ICE','BUG','STEEL'],WATER:['FIRE','GROUND','ROCK'],ELECTRIC:['WATER','FLYING'],GRASS:['WATER','GROUND','ROCK'],ICE:['GRASS','GROUND','FLYING','DRAGON'],FIGHTING:['NORMAL','ICE','ROCK','DARK','STEEL'],POISON:['GRASS','FAIRY'],GROUND:['FIRE','ELECTRIC','POISON','ROCK','STEEL'],FLYING:['GRASS','FIGHTING','BUG'],PSYCHIC:['FIGHTING','POISON'],BUG:['GRASS','PSYCHIC','DARK'],ROCK:['FIRE','ICE','FLYING','BUG'],GHOST:['PSYCHIC','GHOST'],DRAGON:['DRAGON'],DARK:['PSYCHIC','GHOST'],STEEL:['ICE','ROCK','FAIRY'],FAIRY:['FIGHTING','DRAGON','DARK']};
 const NVE={NORMAL:['ROCK','STEEL'],FIRE:['FIRE','WATER','ROCK','DRAGON'],WATER:['WATER','GRASS','DRAGON'],ELECTRIC:['ELECTRIC','GRASS','DRAGON'],GRASS:['FIRE','GRASS','POISON','FLYING','BUG','DRAGON','STEEL'],ICE:['FIRE','WATER','ICE','STEEL'],FIGHTING:['POISON','FLYING','PSYCHIC','BUG','FAIRY'],POISON:['POISON','GROUND','ROCK','GHOST'],GROUND:['GRASS','BUG'],FLYING:['ELECTRIC','ROCK','STEEL'],PSYCHIC:['PSYCHIC','STEEL'],BUG:['FIRE','FIGHTING','POISON','FLYING','GHOST','STEEL','FAIRY'],ROCK:['FIGHTING','GROUND','STEEL'],GHOST:['DARK'],DRAGON:['STEEL'],DARK:['FIGHTING','DARK','FAIRY'],STEEL:['FIRE','WATER','ELECTRIC','STEEL'],FAIRY:['FIRE','POISON','STEEL']};
 const IMUNE={NORMAL:['GHOST'],FIGHTING:['GHOST'],ELECTRIC:['GROUND'],POISON:['STEEL'],GROUND:['FLYING'],PSYCHIC:['DARK'],GHOST:['NORMAL'],DRAGON:['FAIRY']};
 const MULT={'-2':1/6,'-1':1/3,0:1,1:2.5,2:5.5};
 const PASSO=250,ANDAR=500,LIMITE=600000,FIM_EXTRA=4000,BST_MAX=500;
 const degraus=(g,def)=>Math.max(-2,Math.min(2,def.reduce((s,t)=>s+(SE[g]?.includes(t)?1:0)-(NVE[g]?.includes(t)?1:0),0)));
 const imune=(g,def)=>def.some(t=>IMUNE[g]?.includes(t));
 // Casas (lado 0; o lado 1 é girado: 29−cx, 25−cy). Andáveis: as casas dos dois lados e a fileira do treinador
 // (cy 18, cx 13–16; espelhada no lado de cima). Fitas: 7.280 passos.
 const FILEIRAS=[{cy:13,de:12,ate:17},{cy:14,de:11,ate:18},{cy:15,de:11,ate:18},{cy:16,de:13,ate:16},{cy:17,de:13,ate:16}];
 const CASAS=[];FILEIRAS.forEach(f=>{for(let cx=f.de;cx<=f.ate;cx++)CASAS.push({cx,cy:f.cy});});
 const noMapa=(casa,lado)=>{const c=CASAS[casa];return lado===1?{cx:29-c.cx,cy:25-c.cy}:{cx:c.cx,cy:c.cy};};
 const ANDAVEL=new Set(),CASA=new Set();
 [...FILEIRAS,{cy:18,de:13,ate:16}].forEach(f=>{for(let cx=f.de;cx<=f.ate;cx++){ANDAVEL.add(cx*64+f.cy);ANDAVEL.add((29-cx)*64+25-f.cy);}});
 FILEIRAS.forEach(f=>{for(let cx=f.de;cx<=f.ate;cx++){CASA.add(cx*64+f.cy);CASA.add((29-cx)*64+25-f.cy);}});
 const cheb=(a,b)=>Math.max(Math.abs(a.cx-b.cx),Math.abs(a.cy-b.cy));
 function desconto(baseSpd,ivSpd){const pot=Math.min(7,baseSpd<=120?baseSpd/20:6+(baseSpd-120)/40);return pot*Math.min(32,Math.max(1,ivSpd))/32/100;}
 function sorteador(semente){let s=semente>>>0||1;return()=>{s^=s<<13;s>>>=0;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296;};}
 const PASSIVAS={rocky_helmet:{inicio:1},rain_dance:{inicio:1},swarm:{inicio:1},intimidate:{inicio:1},iron_defense:{inicio:1},
  burn:{ciclo:1},poison:{ciclo:1},freeze:{ciclo:1},paralyze:{ciclo:1},leech_seed:{ciclo:1},dig:{ciclo:1},confusion:{ciclo:1},fear:{ciclo:1},
  rock_smash:{ciclo:1},whirlwind:{ciclo:1},assurance:{ciclo:1},charm:{ciclo:1},recover:{cura:1}};

 function unidade(p,lado,idx){
  const u={lado,idx,slot:lado*5+idx,nome:p.nome,tipos:p.tipos,nivel:p.nivel,stats:p.stats,alcance:p.alcance,hpMax:Math.round(p.stats.hp*12*1.5),
   pos:noMapa(p.casa,lado),desconto:desconto(p.baseSpeed??0,p.ivSpeed??1),intervalo:(p.ivSpeed??1)>=15?750:1000,investidaIntervalo:(p.ivSpeed??1)>=25?1750:2000,
   passiva:p.passiva||null,bst:p.bst??999,fslot:p.slot,investidaCd:2000-10*Math.min(32,Math.max(0,p.ivSpeed??1))};
  u.hp=u.hpMax;u.vivo=true;
  u.golpes=(p.golpes||[]).filter(m=>(m[5]??1)<=(p.nivelReal??9999)).map(m=>({nome:m[0],tipo:m[1],fisico:m[2]!==1,power:m[3],cd:m[4],pronto:0}));
  // Z-Move: o do disco (item) tem power 1.800 no PvP. O TM do inicial (300.000 abates) fica no mesmo campo do jogo
  // (tmElemental, o tipo) com a marca zmoveInicial: chama "TM <tipo>" e tem metade do dano, 900 (jogo: tm-elemental.mjs,
  // habilidades-inicial.mjs). p.zInicial só vem true com essa marca do jogo; nunca é deduzido.
  if(p.zmove&&p.tipos.includes(p.zmove)){const ini=p.zInicial===true;u.golpes.push({nome:`${ini?'TM':'Z-Move'} ${p.zmove}`,tipo:p.zmove,fisico:!!p.fisico,power:ini?900:1800,cd:60000,pronto:0,z:true});}
  u.investida={nome:'Investida',tipo:p.tipos[0],fisico:true,power:30,inv:true};
  u.investidaDe=(alvo)=>imune(p.tipos[0],alvo.tipos)&&p.tipos[1]?{...u.investida,tipo:p.tipos[1]}:u.investida;
  u.investidaPronta=0;
  u.tiposGolpe=[...new Set([...u.golpes.map(g=>g.tipo),u.investida.tipo])];
  // Efeitos de passiva no Pokémon: soma no dano causado, soma na DEF/SP.DEF, multiplicador da recarga, status.
  u.ef={dano:0,defesa:0,chuva:false,congelado:0,medo:0,paralisia:-1,rockSmash:0,confuso:null,cavou:false};
  u.dots=[];u.usados=new Set();u.alvoAtual=null;
  // est: só contabilidade (não entra em nenhuma regra). tipos = dano recebido de golpe, pelo tipo do golpe; efeitos = dano
  // recebido que o tipo não muda (fitas e partidas: sempre a mesma fração, com eficácia 100), pelo id do efeito: burn,
  // poison, leech_seed, rocky_helmet, whirlwind, assurance, charm e confusion (o golpe do aliado confuso).
  u.est={dano:0,recebido:0,abates:0,caiu:0,tipos:{},efeitos:{},golpes:{},primeiro:null,morte:null};
  return u;
 }
 // Escolha do golpe: o maior ((2·nível/5+2)·power·ATK/DEF/50 + 2) × STAB × eficácia^1,5 entre os prontos que o alvo não
 // anula (fitas: 52.641 de 52.641 escolhas com 2+ golpes prontos; sem o +2, 99,97%).
 const valorGolpe=(a,d,g)=>((2*a.nivel/5+2)*g.power*(g.fisico?a.stats.atk/Math.max(1,d.stats.def):a.stats.spAtk/Math.max(1,d.stats.spDef))/50+2)*Math.pow(MULT[degraus(g.tipo,d.tipos)],1.5)*(a.tipos.includes(g.tipo)?1.5:1);
 const ATRASO=[[.182,750],[.479,1000],[.750,1250],[1,1500]];
 // opção atraso:'v8': 600 + U·900 ms arredondado para cima ao instante (1/6, 5/18, 5/18, 5/18). Fitas, sem o viés de quem perde o alvo
 // antes de bater (r10b): 16,8 / 28,5 / 27,3 / 27,2% em 10.012 Pokémon.
 const ATRASO8=[[1/6,750],[4/9,1000],[13/18,1250],[1,1500]];

 function lutar(ladoA,ladoB,semente=1,registro=null,opts={}){
  const O={alvo:'v9',parAtraso:'lento',parSoma:true,chuvaPendente:true,recoverVarios:true,recoverCruza:true,recoverMorte:true,recoverSemMorte:true,charmLado:true,charmPasso:true,iniOrdem:true,confImune:true,sementeFim:true,medoJa:true,digConfuso:true,intimAliado:true,intim:0.10,chuvaDano:0.20,dotRenova:'fase',charmAlvo:'v9',guarda:'sem0',passoGolpe:'separado',ordem:'jogo',dano:'pokemon',caminho:'multi',fimExtra:true,passivas:true,paralisia:'v7',limite:'pct',medo:'v7',charm:'v7',vento:'v7',gelo:'v8',recover:'v8',investida:'v8',parTique:'v8',parFim:'incl',parInv:'prog',parGolpe:'prog',parNova:'v8',recargaExata:true,atraso:'v7',...opts};
  const rnd=sorteador(semente),A=ladoA.map((p,i)=>unidade(p,0,i)),B=ladoB.map((p,i)=>unidade(p,1,i)),us=[...A,...B];
  const time=l=>l===0?A:B;
  const orac=O.oraculo||null; // conferência: sorteios tirados de uma luta gravada
  for(const u of us){const r=rnd();u.golpePronto=orac?750:(O.atraso==='v8'?ATRASO8:ATRASO).find(([c])=>r<c)[1];u.passoPronto=ANDAR;u.ultimoGolpe=-Infinity;}
  const ocupada=(x,y,eu)=>us.some(o=>o!==eu&&o.vivo&&o.pos.cx===x&&o.pos.cy===y);
  const ordens=[[],[]];for(let k=0;k<Math.max(A.length,B.length);k++){if(A[k])ordens[0].push(A[k]);if(B[k])ordens[0].push(B[k]);if(B[k])ordens[1].push(B[k]);if(A[k])ordens[1].push(A[k]);}
  const P=O.passivas;
  // Reforços de equipe calculados no começo.
  const insetos=[A.filter(u=>u.tipos.includes('BUG')).length,B.filter(u=>u.tipos.includes('BUG')).length];
  const dragoes=[A.filter(u=>u.tipos.includes('DRAGON')).length,B.filter(u=>u.tipos.includes('DRAGON')).length];
  const intimidado=[false,false];
  // Multiplicador da recarga: (1 − desconto da Speed) × (1 + soma das passivas: Rain −10%, Paralyze +30%), piso 0,5.
  const fatorRecarga=(u,t)=>{let s=0;if(u.ef.chuva)s-=0.10;if(O.paralisia!=='v7'&&u.ef.paralisia>t)s+=0.30;return Math.max(0.5,1+s);};
  const recarga=(ms,u,t)=>O.recargaExata?Math.round(ms*(1-u.desconto)*fatorRecarga(u,t)):Math.ceil(Math.round(ms*(1-u.desconto)*fatorRecarga(u,t))/PASSO)*PASSO; // exata: o arredondamento para o instante sai da comparação pronto>t (igual sem Paralyze; com ela, o atraso soma sobre o valor exato)
  function pausar(u,ms,semPasso){u.golpePronto+=ms;if(!semPasso)u.passoPronto+=ms;u.investidaPronta+=ms;for(const g of u.golpes)if(g.pronto>0)g.pronto+=ms;}
  function morre(alvo,t,quem){alvo.vivo=false;alvo.est.caiu=1;alvo.est.morte=t;if(quem)quem.est.abates++;}
  function ferir(alvo,v,t,quem,tipo,efeito){v=Math.max(0,Math.min(alvo.hp,v));const hpAntes=alvo.hp;alvo.hp-=v;if(quem){quem.est.dano+=v;}alvo.est.recebido+=v;if(efeito)alvo.est.efeitos[efeito]=(alvo.est.efeitos[efeito]||0)+v;else if(tipo)alvo.est.tipos[tipo]=(alvo.est.tipos[tipo]||0)+v;if(alvo.hp<=0&&alvo.vivo)morre(alvo,t,quem);if(P)checaRecover(alvo,t,hpAntes);return v;}
  function curar(alvo,v){const s=Math.max(0,Math.min(v,alvo.hpMax-alvo.hp));alvo.hp+=s;return s;}
  // Dano de golpe: fórmula dos jogos de Pokémon; o sorteio entra antes do arredondamento e as passivas multiplicam
  // depois (floor(floor(base × STAB × eficácia × U[0,85;1]) × (1 + soma))). Fitas: 255.000 golpes, nenhum fora.
  function danoGolpe(a,d,g,t){
   const A2=g.fisico?a.stats.atk:a.stats.spAtk;let D=g.fisico?d.stats.def:d.stats.spDef;
   if(O.dano!=='pokemon')return Math.max(1,Math.round(0.01121*g.power*(A2/Math.max(1,D))*a.nivel*MULT[degraus(g.tipo,d.tipos)]*(a.tipos.includes(g.tipo)?1:2/3)*(0.915+0.17*rnd())));
   let defm=0;if(P){defm+=d.ef.defesa;if(d.ef.rockSmash>t)defm-=0.20;}D=D*Math.max(0.5,1+defm);
   const base=(2*a.nivel/5+2)*g.power*A2/Math.max(1,D)/50+2;
   const semSorte=base*(a.tipos.includes(g.tipo)?1.5:1)*MULT[degraus(g.tipo,d.tipos)];
   let m=0;if(P){m=a.ef.dano;if(intimidado[d.lado]&&!(O.intimAliado&&a.lado===d.lado))m-=O.intim;if(d.ef.congelado>t&&!g.z)m+=0.20;}
   const fim=U=>{const v=Math.floor(semSorte*U);return m!==0?Math.floor(v*Math.max(0.5,1+m)):v;};
   if(orac)return orac.dano(a,d,g,t,fim(0.85),fim(1)); // conferência: o dano vem da fita; o motor só diz o intervalo que aceita
   return fim(0.85+0.15*rnd());
  }
  // ---- Passivas ----
  const maisPerto=(u,lista)=>{let best=[],dm=Infinity;for(const o of lista){const d=cheb(u.pos,o.pos);if(d<dm){dm=d;best=[o];}else if(d===dm)best.push(o);}return best;};
  const frente=o=>o.lado===0?-o.pos.cy:o.pos.cy;
  function alvoInicial(u){
   const inim=us.filter(o=>o.vivo&&o.lado!==u.lado);if(!inim.length)return null;
   let emp;
   if(u.passiva==='charm'){let dm=-1;emp=[];for(const o of inim){const d=cheb(u.pos,o.pos);if(d>dm){dm=d;emp=[o];}else if(d===dm)emp.push(o);}
    if(O.charmAlvo==='v9'){}else if(O.charm==='v7'){const e2=o=>(o.pos.cx-u.pos.cx)**2+(o.pos.cy-u.pos.cy)**2;const me=Math.max(...emp.map(e2));emp=emp.filter(o=>e2(o)===me);}
    else{const mf=Math.min(...emp.map(frente));emp=emp.filter(o=>frente(o)===mf);}}
   else{emp=maisPerto(u,inim);const mf=Math.max(...emp.map(frente));emp=emp.filter(o=>frente(o)===mf);}
   if(orac)return orac.alvoInicial(u,emp,us,tAgora);
   return emp[Math.floor(rnd()*emp.length)];
  }
  function ativar(u,alvo,t){
   const id=u.passiva;
   if(id==='dig'){registro?.push({t,passiva:id,de:u.slot,para:u.slot});u.ef.cavou=true;return;}
   if(id==='charm'){alvo=alvoInicial(u);} // sempre o inimigo mais longe
   if(!alvo||!alvo.vivo){const inim=us.filter(o=>o.vivo&&o.lado!==u.lado);if(!inim.length)return;alvo=maisPerto(u,inim)[0];}
   registro?.push({t,passiva:id,de:u.slot,para:alvo.slot});
   switch(id){
    case 'burn':renovaDot(alvo,u,'burn',0.04,5,t);break;
    case 'poison':renovaDot(alvo,u,'poison',0.015,12,t);break;
    case 'leech_seed':renovaDot(alvo,u,'leech_seed',0.015,10,t);break;
    case 'freeze':{const ate=t+2500,extra=Math.max(0,ate-Math.max(t,alvo.ef.congelado));alvo.ef.congelado=ate;pausar(alvo,extra,O.gelo==='v8');break;}
    // parAtraso lento (14/12/2026, rodada a9h): na paralisia nova toda recarga fica 3 s mais longe (dado do jogo atrasoMs 3000)
    // e anda devagar enquanto paralisado; parSoma: o ritmo soma os efeitos, 1 − 0,10 (chuva) + 0,30 (paralisia), como na
    // fórmula da recarga. Sem chuva dá 3.900 ms → 4 s; com chuva 3.600 ms → 3,75 s (25 de 25 no jogo). chuvaPendente: a
    // chuva que começa acelera também o que já estava em recarga.
    case 'paralyze':{if(O.paralisia!=='v7'){pausar(alvo,3000);alvo.ef.paralisia=t+12000;break;}
     // v7 (fitas para-*): só a aplicação nova trava golpe e Investida até t+4 s (passo não); reaplicar só renova a janela.
     if(alvo.ef.paralisia<=t&&O.parAtraso==='lento'){const b=Math.max(t,alvo.ef.congelado,alvo.ef.medo),d=3000*fatorRecarga(alvo,t);for(const g of alvo.golpes)g.pronto=g.pronto>t?g.pronto+d:b+d;alvo.investidaPronta=alvo.investidaPronta>t?alvo.investidaPronta+d:b+d;}else if(alvo.ef.paralisia<=t){alvo.golpePronto=Math.max(alvo.golpePronto,(O.parNova==='v8'?Math.max(t,alvo.ef.congelado,alvo.ef.medo):t)+4000); // v8: congelado, os 4 s contam do descongelar (real-08: 250+2500+4000)
      if(O.parNova==='v8'){for(const g of alvo.golpes)if(g.pronto>t)g.pronto+=3000;if(alvo.investidaPronta>t)alvo.investidaPronta+=3000;} // v8: as recargas pendentes atrasam 3 s (r9)
      else alvo.investidaPronta=Math.max(alvo.investidaPronta,t+4000);}
     alvo.ef.paralisia=t+12000;break;}
    case 'fear':{const ate=t+4000,extra=Math.max(0,ate-Math.max(t,alvo.ef.medo));alvo.ef.medo=ate;pausar(alvo,extra);alvo.passoPronto=O.medoJa&&t>PASSO?t:Math.min(alvo.passoPronto,t+PASSO);break;} // medoJa: no meio da luta o alvo recua já no instante do Fear, mesmo tendo andado há pouco (a9l: 20/20; antes 11/20); no começo (250 ms), só no passo seguinte
    case 'rock_smash':alvo.ef.rockSmash=t+15000;break;
    case 'confusion':alvo.ef.confuso=u;break;
    case 'whirlwind':{const p0=alvo.pos;empurrar(alvo,alvo.lado===0?1:-1);if(O.vento==='v7'&&alvo.pos!==p0)alvo.passoPronto=Math.max(alvo.passoPronto,t+ANDAR);ferir(alvo,Math.round(alvo.hpMax*0.15),t,u,null,'whirlwind');break;}
    case 'assurance':ferir(alvo,Math.round(alvo.hpMax*0.25+(alvo.hpMax-alvo.hp)*0.25),t,u,null,'assurance');break;
    case 'charm':{const c0=alvo.pos.cx,y0=alvo.pos.cy;puxar(alvo,u);if(O.charmPasso&&(alvo.pos.cx!==c0||alvo.pos.cy!==y0))alvo.passoPronto=Math.max(alvo.passoPronto,t+ANDAR);ferir(alvo,Math.round(alvo.hpMax*0.10),t,u,null,'charm');break;}
   }
  }
  function renovaDot(alvo,dono,id,frac,n,t){const velho=alvo.dots.find(d=>d.id===id);alvo.dots=alvo.dots.filter(d=>d.id!==id);alvo.dots.push({id,dono,v:Math.round(alvo.hpMax*frac),resta:n,curado:0,inicio:O.dotRenova==='fase'&&velho?velho.inicio:t});}
  function empurrar(alvo,dy){let p=alvo.pos;for(;;){const nx=p.cx,ny=p.cy+dy;if(!CASA.has(nx*64+ny)||ocupada(nx,ny,alvo))break;p={cx:nx,cy:ny};}alvo.pos=p;}
  // charmLado: empate de distância até o dono vai para a ponta (lado B: maior x; lado A: menor x); o alvo já na fileira
  // da frente também é puxado pela mesma regra. charmPasso: quem é puxado só anda 500 ms depois. (fitas a9i, 15/12/2026)
  function puxar(alvo,dono){
   if(O.charm==='v7'){ // fitas: a casa livre da fileira da frente do alvo mais perto do dono (Chebyshev); empate: a mais perto da coluna do alvo
    const ys=alvo.lado===0?[13,14,15,16,17]:[12,11,10,9,8];
    for(const fy of ys){let best=null,bd=Infinity,bc=Infinity;for(let cx=10;cx<=19;cx++){if(!CASA.has(cx*64+fy)||ocupada(cx,fy,alvo))continue;if(cx===alvo.pos.cx&&fy===alvo.pos.cy&&!(O.charmLado&&fy===ys[0])){best=null;break;}const d=Math.max(Math.abs(cx-dono.pos.cx),Math.abs(fy-dono.pos.cy)),c=Math.abs(cx-alvo.pos.cx);if(d<bd||(d===bd&&(O.charmLado?alvo.lado===1:c<bc))){bd=d;bc=c;best={cx,cy:fy};}}
     if(best){alvo.pos=best;return;}if(ys.indexOf(fy)>=ys.indexOf(alvo.pos.cy))return;}
    return;}
   const fy=alvo.lado===0?13:12;let best=null,bd=Infinity;for(let cx=10;cx<=19;cx++){if(!CASA.has(cx*64+fy)||ocupada(cx,fy,alvo))continue;const d=Math.abs(cx-alvo.pos.cx);if(d<bd){bd=d;best={cx,cy:fy};}}if(best)alvo.pos=best;}
  // intimAliado: o golpe do aliado confuso no próprio time não é reduzido pelo Intimidate (wiki: "o Intimidate não reduz,
  // porque o golpe é do próprio time"). digConfuso, recoverCruza e recoverMorte: ver os comentários no lugar de cada um.
  function checaRecover(ferido,t,hpAntes){
   if((!ferido.vivo&&(!O.recoverMorte||O.recoverSemMorte))||ferido.bst>BST_MAX)return;if(O.recoverCruza&&hpAntes!=null&&hpAntes<=ferido.hpMax*0.5)return;
   if(O.recoverVarios&&ferido.hp>ferido.hpMax*0.5)return;
   // recoverVarios: a condição é vista uma vez, no golpe; todos os Recover prontos do time disparam, cada um curando quem
   // está com menos HP naquela hora (wiki: "Dois Recover no time curam duas vezes"; fitas a9g-recover-varios, 14/12/2026)
   // wiki: dispara quando alguém PASSA para 50% do HP ou menos (recoverCruza); quem passa caindo no golpe também conta e
   // só dispara se houver alguém ferido para curar (recoverMorte) (14/12/2026)
   for(const r of time(ferido.lado)){if(!r.vivo||r.passiva!=='recover'||!r.recoverPronto)continue;
    if(!O.recoverVarios&&ferido.hp>ferido.hpMax*0.5)continue;
    const elegiveis=time(r.lado).filter(o=>o.vivo&&o.bst<=BST_MAX);if(!elegiveis.length)continue;
    let alvo=elegiveis[0];for(const o of elegiveis)if(o.hp/o.hpMax<alvo.hp/alvo.hpMax)alvo=o;if(O.recoverMorte&&alvo.hp>=alvo.hpMax)continue;
    curar(alvo,Math.round(alvo.hpMax*0.20));r.recoverPronto=false;if(O.recover==='v8')r.usados=new Set();registro?.push({t,passiva:'recover',de:r.slot,para:alvo.slot});}
  }
  // Ciclo: cada golpe do moveset (sem Z e Investida) fica marcado quando é usado ou quando, pronto, é pulado na escolha
  // porque o alvo de agora o anula; com todos marcados, a passiva sai no fim da vez (fitas: 142 de 142 ativações de
  // ciclo e nenhum ciclo previsto sem ativação).
  function fechouCiclo(u){for(const g of u.golpes){if(g.z)continue;if(!u.usados.has(g.nome))return false;}return true;}
  function aposGolpe(u,g,alvo,t){
   if(!P||!u.passiva)return;
   const def=PASSIVAS[u.passiva];if(!def||def.inicio)return;
   if(!g.z&&!g.inv)u.usados.add(g.nome);
   if(fechouCiclo(u)){u.usados=new Set();if(def.cura)u.recoverPronto=true;else ativar(u,alvo,t);}
  }
  let t=0,tAgora=0;
  for(;t<=LIMITE;t+=PASSO){tAgora=t;
   if(P){
    // iniOrdem: no começo, primeiro as passivas de reforço, depois as de ciclo, cada etapa na ordem de vez do instante
    // (lado B primeiro). recoverSemMorte: quem morre com o golpe não dispara o Recover. (fitas a9i, 15/12/2026)
    if(t===PASSO){ // "segundo 0" das passivas (fitas: todas as ativações iniciais no quadro de 250 ms)
     for(const u of (O.iniOrdem?[...ordens[1].filter(o=>!PASSIVAS[o.passiva]?.ciclo),...ordens[1].filter(o=>PASSIVAS[o.passiva]?.ciclo)]:us)){if(!u.passiva)continue;const id=u.passiva,meu=time(u.lado);
      if(id==='rain_dance'){for(const o of meu)if(o===u||o.bst<=BST_MAX){if(O.chuvaPendente&&!o.ef.chuva){for(const g of o.golpes)if(g.pronto>t)g.pronto=t+(g.pronto-t)*0.9;if(o.investidaPronta>t)o.investidaPronta=t+(o.investidaPronta-t)*0.9;}o.ef.chuva=true;}}
      else if(id==='swarm'){u.ef.dano+=Math.min(0.5,0.35+0.05*(insetos[u.lado]-(u.tipos.includes('BUG')?1:0)));}
      else if(id==='intimidate'){if(dragoes[u.lado]===1)intimidado[u.lado]=true;}
      else if(id==='iron_defense'){u.ef.defesa+=0.35;}
      else if(id==='rocky_helmet'){u.capacete=true;}
      else if(id==='recover'){u.recoverPronto=true;}
      else if(PASSIVAS[id]?.ciclo){ativar(u,id==='dig'?u:id==='charm'?null:alvoInicial(u),t);}
     }
     for(const l of [0,1])for(const u of time(l))if(u.ef.chuva)u.ef.dano+=O.chuvaDano;
    }
    // DoTs: um tique a cada 1.000 ms depois da aplicação, no começo do instante (fitas: 274 aplicações).
    // sementeFim: no mesmo instante e no mesmo alvo, o Leech Seed tica depois de Burn e Poison (63 de 63 nas fitas).
    for(const u of us){if(!u.vivo||!u.dots.length)continue;
     for(const d of (O.sementeFim?u.dots.slice().sort((a,b)=>(a.id==='leech_seed')-(b.id==='leech_seed')):u.dots.slice())){
      if(t<=d.inicio||(t-d.inicio)%1000!==0)continue;
      const v=ferir(u,d.v,t,d.dono,null,d.id);
      if(d.id==='leech_seed'&&d.dono.vivo){const teto=Math.round(d.dono.hpMax*0.15);d.curado+=curar(d.dono,Math.min(v,teto-d.curado));}
      if(--d.resta<=0)u.dots=u.dots.filter(x=>x!==d);
      if(!u.vivo)break;
     }}
   }
   // v7: paralisado, a recarga dos golpes com nome anda a 1/1,3 da velocidade (cada instante paralisado empurra o pronto
   // pendente em 250 × 0,3/1,3 ms). Fitas para-*: 95% dos instantes e 92% dos golpes (v6: 79% e 83%).
   if(P&&O.paralisia==='v7')for(const u of us){if(!u.vivo||!(O.parFim==='incl'?u.ef.paralisia>=t:u.ef.paralisia>t))continue;if(O.parNova==='v8'&&(u.ef.congelado>=t||u.ef.medo>=t))continue; /* congelado ou com medo a recarga já está parada: não soma a lentidão */ const f0=fatorRecarga(u,t),emp=O.parSoma?PASSO*(1-f0/(f0+0.30)):PASSO*0.3/1.3,lim=O.parTique==='v8'?t-emp:t;if(O.parGolpe==='prog')for(const g of u.golpes)if(g.pronto>lim)g.pronto+=emp;if(O.investida==='v8'&&O.parInv==='prog'&&u.investidaPronta>lim)u.investidaPronta+=emp;}
   const ordem=O.ordem==='jogo'?ordens[(t/PASSO)%2]:(()=>{const o=us.slice();for(let i=o.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));const x=o[i];o[i]=o[j];o[j]=x;}return o;})();
   for(const u of ordem){
    if(!u.vivo)continue;
    const inimigos=us.filter(o=>o.vivo&&o.lado!==u.lado);if(!inimigos.length)break;
    if(P&&u.ef.congelado>t)continue;
    if(P&&u.ef.medo>t){ // recua uma casa por vez, sem atacar
     if(t>=u.passoPronto){const dy=u.lado===0?1:-1,nx=u.pos.cx,ny=u.pos.cy+dy;if((O.medo==='v7'?CASA:ANDAVEL).has(nx*64+ny)&&!ocupada(nx,ny,u)){u.pos={cx:nx,cy:ny};u.passoPronto=t+ANDAR;}}
     continue;}
    const atingiveis=inimigos.filter(o=>!u.tiposGolpe.every(tp=>imune(tp,o.tipos)));
    const cand=atingiveis.length?atingiveis:inimigos;
    let alvo=null,dmin=Infinity;
    if(O.alvo==='v9'){let emp=[];for(const o of cand){const d=cheb(u.pos,o.pos);if(d<dmin){dmin=d;emp=[o];}else if(d===dmin)emp.push(o);}
     if(emp.length===1)alvo=emp[0];else if(u.alvoAtual&&emp.includes(u.alvoAtual))alvo=u.alvoAtual;
     else{const e2=o=>(o.pos.cx-u.pos.cx)**2+(o.pos.cy-u.pos.cy)**2;const m=Math.min(...emp.map(e2));const S=emp.filter(o=>e2(o)===m);alvo=S.length===1?S[0]:(orac&&orac.sorteioAlvo?orac.sorteioAlvo(u,S,t):S[Math.floor(rnd()*S.length)]);}
     if(O.guarda!=='sem0'||t>0)u.alvoAtual=alvo;}
    else for(const o of cand){const d=cheb(u.pos,o.pos);if(d<dmin||(d===dmin&&o.slot<alvo.slot)){dmin=d;alvo=o;}}
    if(dmin<=u.alcance){
     if(O.passoGolpe==='separado'&&u.ultimoPasso!=null&&t<u.ultimoPasso+PASSO)continue;
     if(orac&&u.est.primeiro==null){if(!orac.primeiro(u,t,u.golpePronto))continue;}else if(t<u.golpePronto)continue;
     let g=null,melhor=-1;
     for(const x of u.golpes){if(x.pronto>t)continue;if(imune(x.tipo,alvo.tipos)){if(P&&!x.z)u.puladosAgora=(u.puladosAgora||[]).concat(x.nome);continue;}const v=valorGolpe(u,alvo,x);if(v>melhor){melhor=v;g=x;}}
     if(!g){if(t<u.investidaPronta){u.puladosAgora=null;continue;}g=u.investidaDe(alvo);if(imune(g.tipo,alvo.tipos)){u.puladosAgora=null;continue;}u.investidaPronta=O.investida==='v8'?t+u.investidaCd*(P&&u.ef.chuva?0.9:1)*(P&&O.parInv==='uso'&&u.ef.paralisia>t?1.3:1):t+(P&&u.ef.paralisia>t?(O.paralisia==='v7'?Math.floor(u.investidaIntervalo*1.3/PASSO):Math.ceil(u.investidaIntervalo*1.3/PASSO))*PASSO:u.investidaIntervalo);}
     else g.pronto=t+(O.parGolpe==='uso'&&P&&u.ef.paralisia>t?Math.ceil(Math.round(g.cd*(1-u.desconto)*(u.ef.chuva?0.9:1)*1.3)/PASSO)*PASSO:recarga(g.cd,u,t));
     u.golpePronto=t+u.intervalo;u.ultimoGolpe=t;u.alvoAtual=alvo;
     if(u.puladosAgora){for(const n of u.puladosAgora)u.usados.add(n);u.puladosAgora=null;}
     u.est.golpes[g.nome]=(u.est.golpes[g.nome]||0)+1;u.est.primeiro??=t;
     // Paralyze: 25% de falha; Confusion: o próximo golpe (até 600, sem Z/Investida) vai no aliado mais perto.
     if(P&&u.ef.paralisia>t&&(orac?orac.falha(u,t,g,alvo):rnd()<0.25)){registro?.push({t,golpe:g.nome,de:u.slot,para:alvo.slot,falhou:true});aposGolpe(u,g,alvo,t);continue;}
     let quem=alvo,credito=u,efeito=null;
     if(P&&u.ef.confuso&&!g.z&&!g.inv&&g.power<=600){const aliados=us.filter(o=>o.vivo&&o.lado===u.lado&&o!==u);quem=aliados.length?maisPerto(u,aliados).sort((a,b)=>a.slot-b.slot)[0]:u;credito=u.ef.confuso;u.ef.confuso=null;efeito='confusion';}
     let v;
     if(P&&quem.ef.cavou&&g.power>=600&&!g.z&&quem!==u&&(O.digConfuso||quem.lado!==u.lado)){quem.ef.cavou=false;v=0;} // digConfuso: o Dig desvia também o golpe de 600 do aliado confuso (wiki)
    // confImune: o golpe do confuso num aliado imune ao tipo dá 0 (a9f-sorteio-020, Mega Thunderstorm no Hard Golem).
    else if(O.confImune&&quem!==alvo&&imune(g.tipo,quem.tipos))v=0;
    else v=danoGolpe(u,quem,g,t);
     const real=ferir(quem,v,t,credito,g.tipo,efeito);
     registro?.push({t,golpe:g.nome,de:u.slot,para:quem.slot,dano:real});
     if(P&&quem.capacete&&quem.lado!==u.lado&&real>0&&u.vivo)ferir(u,Math.round(real*0.20),t,quem,null,'rocky_helmet');
     if(u.vivo)aposGolpe(u,g,alvo.vivo?alvo:null,t);
    }else{
     if(t<u.passoPronto||t<u.ultimoGolpe+PASSO)continue;
     const passo=passoMulti(u,O.caminho==='multi'?cand:[alvo],ocupada);
     if(passo){registro?.push({t,passo:[passo.cx,passo.cy],de:u.slot});u.pos=passo;u.passoPronto=t+ANDAR;if(O.passoGolpe==='separado')u.ultimoPasso=t;else u.golpePronto=Math.max(u.golpePronto,t+PASSO);}
    }
   }
   if(orac)orac.fimInstante(t,us);
   const vivosA=A.some(u=>u.vivo),vivosB=B.some(u=>u.vivo);
   if(!vivosA||!vivosB)return {venceuA:vivosA,empate:!vivosA&&!vivosB,ms:t+(O.fimExtra?FIM_EXTRA:0),motivo:'wipe',unidades:us};
  }
  const hp=l=>us.filter(u=>u.lado===l&&u.vivo).reduce((s,u)=>s+u.hp,0);
  if(O.limite!=='pct')return {venceuA:hp(0)>=hp(1),empate:false,ms:LIMITE,motivo:'tempo',unidades:us};
  // v7 (fitas lim-*): no limite vence o lado com a maior fração do HP total do time; empate (ex.: os dois cheios) é do A.
  const pct=l=>hp(l)/Math.max(1,us.filter(u=>u.lado===l).reduce((s,u)=>s+u.hpMax,0));
  return {venceuA:pct(0)>=pct(1),empate:false,ms:LIMITE,motivo:'tempo',unidades:us};
 }
 // Passo: busca em largura (vizinhos na ordem fixa do mapa: −y, +x, +y, −x) até a 1ª casa de onde ALGUM inimigo atingível fica no
 // alcance, com a ocupação de agora (quem já andou no instante já está na casa nova). Fitas: 100% de 7.280 passos.
 function passoMulti(u,alvos,ocupada){
  const viz=[[0,-1],[1,0],[0,1],[-1,0]]; // ordem fixa no mapa para os dois lados: −y, +x, +y, −x (fitas: 7.280 de 7.280 passos sem passiva)
  const ch=(x,y)=>x*64+y,origem=ch(u.pos.cx,u.pos.cy),pai=new Map([[origem,null]]),fila=[[u.pos.cx,u.pos.cy]];
  for(let i=0;i<fila.length;i++){
   const [x,y]=fila[i];
   if(i>0&&alvos.some(a=>Math.max(Math.abs(x-a.pos.cx),Math.abs(y-a.pos.cy))<=u.alcance)){let k=ch(x,y);while(pai.get(k)!==origem)k=pai.get(k);return {cx:Math.floor(k/64),cy:k%64};}
   for(const [dx,dy] of viz){const nx=x+dx,ny=y+dy,k=ch(nx,ny);if(!ANDAVEL.has(k)||pai.has(k)||ocupada(nx,ny,u))continue;pai.set(k,ch(x,y));fila.push([nx,ny]);}
  }
  return null;
 }
 root.PokeIdleMotor={lutar,versao:8};
 if(typeof module==='object'&&module.exports)module.exports=root.PokeIdleMotor;
})(typeof self!=='undefined'?self:typeof window!=='undefined'?window:globalThis);
