// Tabuleiro do PvP Ranqueado, com as regras do código público do jogo (shared/pvp-tabuleiro.mjs, versão 1.503.6),
// conferidas com as fitas do Treinamento em 01/12/2026: casas, giro do lado de cima, alcance pela espécie e casas
// automáticas. Lado 0 = o de baixo (o seu); lado 1 = o de cima (o adversário), que é o lado 0 girado.
(function(root){
 'use strict';
 const FILEIRAS=[{cy:13,de:12,ate:17},{cy:14,de:11,ate:18},{cy:15,de:11,ate:18},{cy:16,de:13,ate:16},{cy:17,de:13,ate:16}];
 const CASAS=[];FILEIRAS.forEach((f,fileira)=>{for(let cx=f.de;cx<=f.ate;cx++)CASAS.push({casa:CASAS.length,fileira,cx,cy:f.cy});});
 const girar=(cx,cy)=>({cx:29-cx,cy:25-cy});
 const F0=[2,3,1,4,0,5],F1=[9,10,8,11,7,12,6,13],F2_MIOLO=[17,18,16,19],F2_LADOS=[15,20],F2_PONTAS=[14,21],F2=[...F2_MIOLO,...F2_LADOS,...F2_PONTAS],F3=[23,24,22,25],F4=[27,28,26,29];
 const PRIORIDADE={1:[...F0,...F1,...F2,...F3,...F4],2:[...F1,...F2,...F0,...F3,...F4],3:[...F2_MIOLO,...F3,...F2_LADOS,...F4,...F2_PONTAS,...F1,...F0],4:[...F3,...F2,...F4,...F1,...F0]};
 // Alcance (1 corpo a corpo, 2 a 4 a distância) pelos stats base: folga = SP.ATK − max(ATK, HP).
 function alcance(b){const f=b[3]-Math.max(b[1],b[0]);return f<=0?1:f<25?2:f<50?3:4;}
 // Posição no mapa (cx, cy) da casa de um lado.
 function noMapa(casa,lado){const c=CASAS[casa];if(!c)return null;return lado===1?girar(c.cx,c.cy):{cx:c.cx,cy:c.cy};}
 // A casa do lado que fica na posição (cx, cy), ou null.
 function casaDaTile(cx,cy,lado){const p=lado===1?girar(cx,cy):{cx,cy};const c=CASAS.find(k=>k.cx===p.cx&&k.cy===p.cy);return c?c.casa:null;}
 // Casas automáticas do jogo (casasDaEquipe): quem pediu casa válida fica nela; o resto, na ordem do time, na primeira
 // casa livre da prioridade do seu alcance.
 function automaticas(pedidas,alcances){
  const saida=pedidas.map(()=>null),usadas=new Set();
  pedidas.forEach((c,i)=>{if(Number.isInteger(c)&&c>=0&&c<30&&!usadas.has(c)){saida[i]=c;usadas.add(c);}});
  pedidas.forEach((c,i)=>{if(saida[i]!=null)return;const livre=PRIORIDADE[alcances[i]||1].find(k=>!usadas.has(k));saida[i]=livre;usadas.add(livre);});
  return saida;
 }
 // Posição automática do Comparador (02/12/2026): papéis pela distribuição dos status base, escolhida no Treinamento
 // (300 lutas: com o time posicionado assim o A venceu 69%, contra 59% na regra do jogo e 61% na formação real).
 // Ranged = alcance > 1 (sempre DPS), atrás conforme o alcance. Alcance 1 pelo índice (HP + média das defesas) ÷ maior
 // ataque: ≥ 1,6 tank (centro da frente), < 1,3 melee DPS (2ª fileira) e, entre os dois, fighter (laterais da frente).
 // Sem ninguém de alcance 1 no time, o ranged mais resistente segura a frente. Quem já tem casa fica nela.
 const resist=b=>(b[0]+(b[2]+b[4])/2)/Math.max(b[1],b[3]);
 const papel=b=>alcance(b)>1?'ranged':resist(b)>=1.6?'tank':resist(b)<1.3?'dps':'fighter';
 const P0C=[2,3,1,4,0,5],P0L=[1,4,0,5,2,3],P1=[9,10,8,11,7,12,6,13],P2=[17,18,16,19,15,20,14,21],P3=[23,24,22,25],P4=[27,28,26,29];
 const MAPA={tank:[...P0C,...P1,...P2,...P3,...P4],fighter:[...P0L,...P1,...P2,...P3,...P4],dps:[...P1,...P0C,...P2,...P3,...P4],
  2:[...P1,...P2,...P3,...P4,...P0C],3:[...P2,...P3,...P1,...P4,...P0C],4:[...P3,...P4,...P2,...P1,...P0C]};
 const ORDEM={tank:0,fighter:1,dps:2,ranged:3};
 function posicionar(pedidas,bases){
  const saida=pedidas.map(()=>null),usadas=new Set();
  pedidas.forEach((c,i)=>{if(Number.isInteger(c)&&c>=0&&c<30&&!usadas.has(c)){saida[i]=c;usadas.add(c);}});
  const semMelee=bases.every(b=>alcance(b)>1);let primeiro=true;
  const ordem=bases.map((b,i)=>i).filter(i=>saida[i]==null).sort((a,b)=>ORDEM[papel(bases[a])]-ORDEM[papel(bases[b])]||resist(bases[b])-resist(bases[a]));
  for(const i of ordem){
   const b=bases[i],p=papel(b);let lista=p==='ranged'?MAPA[alcance(b)]:MAPA[p];
   if(p==='ranged'&&semMelee&&primeiro&&!saida.some(c=>c!=null&&CASAS[c].fileira===0))lista=MAPA.tank;
   primeiro=false;const c=lista.find(k=>!usadas.has(k));saida[i]=c;usadas.add(c);
  }
  return saida;
 }
 root.PokeIdleTabuleiro={CASAS,FILEIRAS,alcance,noMapa,casaDaTile,automaticas,posicionar,papel,colunas:[11,18],linhas:[8,17]};
})(typeof window==='object'?window:globalThis);
