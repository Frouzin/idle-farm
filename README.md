# Idle Farm

App para Windows que roda as 4 contas do [PokeIdle](https://pokeidle.io) numa janela só, cada uma com o próprio login, e assiste lives da Twitch (resgatando o baú de pontos) e da Kick.

## Usar

Rode `Idle Farm Setup <versão>.exe`. O app não é assinado, então o Windows pode mostrar "O Windows protegeu o computador": clique em **Mais informações → Executar assim mesmo**.

- **Contas:** as 4 em grade. Clique em "Conta N" para focar uma.
- **Modo leve:** só a conta em foco desenha o jogo; as outras farmam como uma aba em segundo plano, e as lives da Twitch ficam em 160p (a Kick fica na qualidade que ela escolher).
- **Economizar RAM:** ligado por padrão. O app roda sem aceleração de vídeo, porque o jogo desenha em canvas 2D e a GPU guardava cerca de 1,5 GB à toa. No modo leve, as contas liberam memória a cada 5 minutos. Dá para desligar em Configurações, se lives da Twitch em qualidade alta pesarem no processador.
- **Extensões por conta:** em Configurações, cole o link de uma extensão da Chrome Web Store (por exemplo, /hunt e Rotom Sniper, as ferramentas oficiais do PokeIdle). Os botões 1 a 4 ligam ou desligam cada conta. Extensões com página própria, como o Cockpit da Rotom Sniper, ganham um botão no quadro da conta, e a janela abre com os dados daquela conta.
- **Zoom por conta:** se uma janela do jogo (Market etc.) não cabe no quadro, use **− 100% +** na barra da conta, ou clique no jogo e use Ctrl −, Ctrl +, Ctrl 0 ou Ctrl + roda do mouse. Cada conta guarda o próprio zoom.
- **Outros jogos idle:** em Configurações → **Jogo de cada conta**, cole o link de outro jogo idle de navegador para aquela conta (vazio é o PokeIdle). Dá para misturar, por exemplo 2 contas no PokeIdle e 2 em outro jogo. Zoom, modo leve, recarga automática e extensões valem para qualquer jogo. O **Entrar com Google** só existe no PokeIdle; em outros jogos, entre com e-mail e senha ou Discord. Trocar o jogo de uma conta não apaga o login do jogo anterior.
- **Lives da Twitch e da Kick:** até 4 ao mesmo tempo, somando as duas, com som por live. Na Twitch, o baú é resgatado sozinho. Na Kick, os pontos do canal acumulam enquanto a live roda, e o resgate dos bônus do PokeIdle é feito por você no chat. Faça login em cada site uma vez, pela própria aba. Para a Kick, cole o link (kick.com/canal). Anúncios, rastreadores e pagamentos que vêm em iframes de outros sites ficam bloqueados nas lives.
- **Login com Google:** o Google bloqueia login dentro de apps como este. Clique em **Entrar com Google** no quadro da conta: o Chrome abre só para o login, o app traz a sessão do jogo para dentro e fecha o Chrome. Daí em diante a conta roda no app.
- Fechar a janela deixa tudo rodando na bandeja, e o PC não dorme. Para parar, use **Sair** no ícone da bandeja.
- Uma conta ou live que cair volta sozinha. Há também uma recarga agendada opcional.

## Rodar a partir do código

```
npm install
npm start
```

Para gerar o instalador, rode `npm run dist`. O NSIS não aceita caminhos com mais de 260 caracteres, então faça isso de uma pasta com caminho curto.

## Avisos

- Farm automático e resgate de baú podem ir contra as regras da Twitch, e o risco é da conta usada.
- A Twitch pode creditar tempo assistido em só 1 ou 2 lives por vez.
- O resgate do baú depende de um botão da página da Twitch. Se a Twitch mudar esse botão, o resgate para de funcionar.
