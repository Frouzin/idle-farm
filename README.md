# Idle Farm

App para Windows que roda as 4 contas do [PokeIdle](https://pokeidle.io) numa janela só, cada uma com o próprio login, e assiste lives da Twitch (resgatando o baú de pontos) e da Kick.

## Usar

Rode `Idle Farm Setup <versão>.exe`. O app não é assinado, então o Windows pode mostrar "O Windows protegeu o computador": clique em **Mais informações → Executar assim mesmo**.

- **Contas:** as 4 em grade. Clique em "Conta N" para focar uma.
- **Modo leve:** só a conta em foco desenha o jogo; as outras farmam como uma aba em segundo plano, e as lives da Twitch ficam em 160p (a Kick fica na qualidade que ela escolher).
- **Economizar RAM:** ligado por padrão. O app roda sem aceleração de vídeo, porque o jogo desenha em canvas 2D e a GPU guardava cerca de 1,5 GB à toa. No modo leve, as contas liberam memória a cada 5 minutos. Dá para desligar em Configurações, se lives da Twitch em qualidade alta pesarem no processador.
- **Extensões por conta:** em Configurações, cole o link de uma extensão da Chrome Web Store (por exemplo, /hunt e Rotom Sniper, as ferramentas oficiais do PokeIdle). Os botões 1 a 4 ligam ou desligam cada conta. Extensões com página própria, como o Cockpit da Rotom Sniper, ganham um botão no quadro da conta, e a janela abre com os dados daquela conta.
- **Zoom por conta:** se uma janela do jogo (Market etc.) não cabe no quadro, use **− 100% +** na barra da conta, ou clique no jogo e use Ctrl −, Ctrl +, Ctrl 0 ou Ctrl + roda do mouse. Cada conta guarda o próprio zoom.
- **Lives da Twitch e da Kick:** até 4 ao mesmo tempo, somando as duas, com som por live. Na Twitch, o baú é resgatado sozinho. Na Kick, os pontos do canal acumulam enquanto a live roda, e o resgate dos bônus do PokeIdle é feito por você no chat. Faça login em cada site uma vez, pela própria aba. Para a Kick, cole o link (kick.com/canal). Anúncios, rastreadores e pagamentos que vêm em iframes de outros sites ficam bloqueados nas lives.
- **Login com Google:** o Google bloqueia login dentro de apps como este. Clique em **Entrar com Google** no quadro da conta: o Chrome abre só para o login, o app traz a sessão do jogo para dentro e fecha o Chrome. Daí em diante a conta roda no app.
- **Avisos no celular:** na aba Automação, ligue os avisos e assine o tópico mostrado no app ntfy (Android ou iPhone). Chegam avisos de shiny, de Pokémon novo na coleção, de itens da sua lista que caírem, de compras e vendas no Mercado, de conta que caiu, de conta aberta em outro lugar e de quando o jogo pede verificação humana. Vários avisos seguidos chegam juntos, no máximo um a cada 20 segundos.
- **Mercado:** na aba Automação, escolha os itens e, para cada um, a conta que negocia e a moeda (gold ou gemas). Compra: quando a conta tem menos que "até ter" e há anúncio no teto ou abaixo, ela compra o que falta sem tocar na reserva. O teto é o preço máximo, ou o preço rápido ou justo das vendas reais, nunca acima do máximo. Venda: o que passa de "guardar" é anunciado pela média de 7 dias do jogo ou pelo preço rápido, justo ou alto das vendas reais, mais o ajuste, nunca abaixo do piso. **Vendas reais** vêm do histórico de vendas de todo o Mercado na última semana: rápido, justo e alto são os preços até os quais saíram 1/4, 1/2 e 3/4 das unidades vendidas. **Baixar** desce o anúncio parado há 6 horas para 1 abaixo do menor, nunca abaixo do piso. A estimativa compara o menor preço de agora com a média da semana. Cada item compra por uma conta só em cada moeda, para as contas não disputarem o mesmo anúncio.
- **Pokémon no Mercado:** regras por espécie, nível e nota mínimos e shiny, com um teto: o preço máximo, ou o preço rápido ou justo das vendas reais de pokémon como os da regra. **Avisar** manda no celular cada anúncio no teto ou abaixo (uma vez por anúncio, mesmo com a automação desligada); **Comprar** compra o mais barato no teto, até uma quantidade, e precisa de preço máximo. Regras de venda do depot por espécie, nível e nota máximos, preço e dias; nunca saem shiny, inicial, da coleção, com apelido, refino, TM ou item, e a estadia (taxa diária do jogo) sai do gold. **Renovar** estende o anúncio de pokémon que vence em menos de 1 hora. **Leilão:** avisa no celular o lote com nome da sua lista e lance até o limite; o lance é você quem dá, no jogo.
- O Mercado é lido a cada 3 minutos, as vendas reais a cada 30 e o leilão a cada 10, e cada conta espera pelo menos 6 segundos entre pedidos. Vem em modo simulação: o diário anota o que seria feito, sem gastar nada.
- **PvP, teste de formações:** na aba Automação, escolha a conta e clique em **Ler PvP**: o app pega as formações salvas no jogo e o time de agora dos últimos 8 adversários do ranqueado, que é a faixa de pontos em que a conta joga. **Testar formações** coloca cada formação contra cada adversário no Treino do próprio jogo. Quem calcula a luta é o servidor, e o Treino não mexe em HP, XP nem na posição do ranking. As lutas vão uma por vez, no intervalo que o Treino pede (hoje, cerca de 5 minutos: 8 adversários dão uns 40 minutos por formação), e a tabela mostra vitórias e derrotas por adversário, a taxa no Treino e a taxa de verdade de cada formação no ranqueado. **Usar no ranqueado** troca o time pela formação escolhida; com **Trocar para a melhor ao terminar**, o app troca sozinho para a formação salva que mais ganhou no Treino, se ela ganhou mais que a que está em uso. As cópias dos adversários vão sem refino e sem bônus de ginásio. Sem formações salvas, só o time de agora é testado: para comparar ideias, salve-as como formações no jogo e leia de novo.
- **Sem tela (experimental):** o botão "Sem tela" no quadro da conta fecha a página do jogo e mantém a conta conectada direto pelo app. A conta continua farmando no servidor no mesmo ritmo, e a página logada que sai custava uns 200 MB (mais depois de horas aberta). A aba Automação mostra, por conta, derrotados, capturas e a hora da última luta: é por ali que se vê que ela farma. Ao reabrir o app, a conta volta sem tela sozinha. Extensões não rodam numa conta sem tela, e o jogo pode marcá-la para revisão humana. Se ele pedir verificação, a página volta sozinha para você responder. A sessão fica guardada cifrada pelo Windows.
- Fechar a janela deixa tudo rodando na bandeja, e o PC não dorme. Para parar, use **Sair** no ícone da bandeja.
- Uma conta ou live que cair volta sozinha. Há também uma recarga agendada opcional.

## Rodar a partir do código

```
npm install
npm start
```

`npm test` roda os testes das contas do Mercado e do PvP.

Para gerar o instalador, rode `npm run dist`. O NSIS não aceita caminhos com mais de 260 caracteres, então faça isso de uma pasta com caminho curto.

## Avisos

- Os termos do PokeIdle permitem automação no jogo e no Mercado, desde que ela respeite as travas, as retenções e os limites de contas. O jogo pode pedir verificação humana a qualquer momento: quem responde é você.
- Farm automático e resgate de baú podem ir contra as regras da Twitch, e o risco é da conta usada.
- A Twitch pode creditar tempo assistido em só 1 ou 2 lives por vez.
- O resgate do baú depende de um botão da página da Twitch. Se a Twitch mudar esse botão, o resgate para de funcionar.
