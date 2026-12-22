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
- **Mercado:** na aba Automação, escolha os itens e, para cada um, a conta que negocia. Compra: quando a conta tem menos que "até ter" e há anúncio no preço máximo ou abaixo, ela compra o que falta sem tocar na reserva de gold. Venda: o que passa de "guardar" é anunciado pela média de venda dos últimos 7 dias do próprio jogo, mais o ajuste, nunca abaixo do piso. A estimativa compara o menor preço de agora com essa média. Cada item compra por uma conta só, para as contas não disputarem o mesmo anúncio. O Mercado é lido a cada 3 minutos e cada conta espera pelo menos 6 segundos entre pedidos. Vem em modo simulação: o diário anota o que seria feito, sem gastar nada.
- **Sem tela (experimental):** o botão "Sem tela" no quadro da conta fecha a página do jogo e mantém a conta conectada direto pelo app. A conta continua farmando no servidor no mesmo ritmo, e a página logada que sai custava uns 200 MB (mais depois de horas aberta). A aba Automação mostra, por conta, derrotados, capturas e a hora da última luta: é por ali que se vê que ela farma. Ao reabrir o app, a conta volta sem tela sozinha. Extensões não rodam numa conta sem tela, e o jogo pode marcá-la para revisão humana. Se ele pedir verificação, a página volta sozinha para você responder. A sessão fica guardada cifrada pelo Windows.
- Fechar a janela deixa tudo rodando na bandeja, e o PC não dorme. Para parar, use **Sair** no ícone da bandeja.
- Uma conta ou live que cair volta sozinha. Há também uma recarga agendada opcional.

## Rodar a partir do código

```
npm install
npm start
```

`npm test` roda os testes das contas do Mercado.

Para gerar o instalador, rode `npm run dist`. O NSIS não aceita caminhos com mais de 260 caracteres, então faça isso de uma pasta com caminho curto.

## Avisos

- Os termos do PokeIdle permitem automação no jogo e no Mercado, desde que ela respeite as travas, as retenções e os limites de contas. O jogo pode pedir verificação humana a qualquer momento: quem responde é você.
- Farm automático e resgate de baú podem ir contra as regras da Twitch, e o risco é da conta usada.
- A Twitch pode creditar tempo assistido em só 1 ou 2 lives por vez.
- O resgate do baú depende de um botão da página da Twitch. Se a Twitch mudar esse botão, o resgate para de funcionar.
