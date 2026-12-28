# Idle Farm

App para Windows que roda as 4 contas do [PokeIdle](https://pokeidle.io) numa janela só, cada uma com o próprio login, e assiste lives da Twitch (resgatando o baú de pontos) e da Kick.

## Usar

Rode `Idle Farm Setup <versão>.exe`. O app não é assinado, então o Windows pode mostrar "O Windows protegeu o computador": clique em **Mais informações → Executar assim mesmo**.

- **Contas:** as 4 em grade. Clique em "Conta N" para focar uma.
- **Modo leve:** só a conta em foco desenha o jogo; as outras farmam como uma aba em segundo plano, e as lives da Twitch ficam em 160p (a Kick fica na qualidade que ela escolher).
- **Economizar RAM:** ligado por padrão. O app roda sem aceleração de vídeo, porque o jogo desenha em canvas 2D e a GPU guardava cerca de 1,5 GB à toa. No modo leve, as contas liberam memória a cada 5 minutos. Dá para desligar em Configurações, se lives da Twitch em qualidade alta pesarem no processador.
- **Zoom por conta:** se uma janela do jogo (Market etc.) não cabe no quadro, use **− 100% +** na barra da conta, ou clique no jogo e use Ctrl −, Ctrl +, Ctrl 0 ou Ctrl + roda do mouse. Cada conta guarda o próprio zoom.
- **Lives da Twitch e da Kick:** até 4 ao mesmo tempo, somando as duas, com som por live. Na Twitch, o baú é resgatado sozinho. Na Kick, os pontos do canal acumulam enquanto a live roda, e o resgate dos bônus do PokeIdle é feito por você no chat. Faça login em cada site uma vez, pela própria aba. Para a Kick, cole o link (kick.com/canal). Anúncios, rastreadores e pagamentos que vêm em iframes de outros sites ficam bloqueados nas lives.
- **Conta nova:** conta sem login abre pelo convite de quem fez o app (`pokeidle.io/?ref=YSKGLR5`). Se você criar uma conta do jogo por ali, o autor ganha do PokeIdle uma comissão em diamantes e gemas sobre o que ela comprar ou depositar, e o jogo pode dar um VIP de boas-vindas a você. Conta que já existe não muda. Para criar sem convite, crie a conta no navegador e só entre por aqui.
- **Login com Google:** o Google bloqueia login dentro de apps como este. Clique em **Entrar com Google** no quadro da conta: o Chrome abre só para o login, o app traz a sessão do jogo para dentro e fecha o Chrome. Daí em diante a conta roda no app.
- **Extensões de hunt por conta:** em Configurações, cole o link da /hunt for PokeIdle (só lê e mostra dicas) ou da PokeIdle AutoHunt (clica para trocar de hunt) na Chrome Web Store. Os botões 1 a 4 ligam e desligam cada conta, e **Excluir** apaga a extensão. Para atualizar, cole o mesmo link de novo. Outras extensões não entram.
- **Avisos no celular:** na aba Avisos, ligue os avisos e assine o tópico mostrado no app ntfy (Android ou iPhone). Chegam avisos de shiny, de Pokémon novo na coleção, de itens da sua lista que caírem, de vendas no Mercado, de conta que caiu, de conta aberta em outro lugar e de quando o jogo pede verificação humana. Vários avisos seguidos chegam juntos, no máximo um a cada 20 segundos.
- **PvP, tabuleiro:** na aba PvP, escolha a conta e abra o PvP nela, dentro do jogo: o app lê o time, e as formações salvas quando você abre a lista delas. O time do ranqueado aparece no tabuleiro, com as mesmas casas do jogo: arraste um pokémon (ou clique nele e depois na casa) para montar outra posição. **Simular esta posição** responde em segundos. Para usar a posição, monte o time igual no jogo.
- **PvP, comparação:** cada formação do jogo e cada posição testada vira um cartão com o ranqueado de verdade e o simulador lado a lado.
- **PvP, simulador:** **Achar o melhor time** testa os pokémon da conta e as casas deles em milhares de lutas simuladas no PC, contra times do ranking perto dos seus pontos e os das suas últimas partidas, e mede o resultado contra times que a busca não viu. **Comparar os anúncios que vi no RMT** pega os anúncios das páginas do RMT que você abriu no jogo na última hora, em gold ou em gemas, e mostra quanto cada um que cabe no saldo faria o time ganhar a mais; quem compra é você. Seus pokémon entram com os números exatos; qualidade, IV e casas dos adversários são estimados, então confirme no Treino do jogo antes de trocar o time.
- Fechar a janela deixa tudo rodando na bandeja, e o PC não dorme. Para parar, use **Sair** no ícone da bandeja.
- Uma página de conta ou live que cair é aberta de novo sozinha.

## Rodar a partir do código

```
npm install
npm start
```

`npm test` roda os testes do leitor e do simulador.

O motor de luta e o catálogo de espécies em `simulador/` são de briaoAle e Robert Cristiano (licença MIT, em `simulador/LICENCAS.txt`), do projeto [multi-pokeidle-io](https://github.com/robertcristianoo/multi-pokeidle-io).

Para gerar o instalador, rode `npm run dist`. O NSIS não aceita caminhos com mais de 260 caracteres, então faça isso de uma pasta com caminho curto.

## Avisos

- **Automação no PokeIdle.** Desde 27/12/2026, os [termos](https://pokeidle.io/terms) (seção 5) proíbem toda automação de fora do jogo, inclusive a extensão do PokeIdle, com pena de 48 horas de suspensão a banimento permanente. Numa mensagem fixada, fasi, dono do jogo, disse que /hunt, troca de hunt e resgates na Twitch e na Kick ainda são permitidos, e que automação de Mercado (RMT), PvP, Torre e tudo que prejudique outros jogadores não é. O app segue a mensagem fixada, mas o texto dos termos é mais rígido: ligar uma extensão de hunt é por sua conta.
- A versão 2.0.0 tirou o Mercado automático, a compra de bolas e poções, o Treino automático, a troca de formação, as contas sem tela, a recarga agendada e as extensões que não são de hunt.
- Fora as extensões de hunt, o app só lê: as mensagens que o servidor manda para a página de cada conta viram avisos e dados do simulador, e nada volta por ali. Para ler, ele acompanha o WebSocket da página, e o modo leve muda como ela desenha. O jogo registra funções alteradas do navegador como sinal para revisão humana (seção 8), e diz que o sinal sozinho não pune.
- O simulador lê o histórico público de partidas do jogo (Tracker), no máximo uma vez por hora e só quando você manda simular.
- Os termos também limitam a 4 contas por pessoa e por rede, proíbem VPN, VPS e proxy, e só deixam negociar entre as suas contas pelo Mercado da Comunidade. A verificação humana quem responde é você.
- O resgate automático do baú é na Twitch, não no jogo. Ele pode ir contra as regras da Twitch, e o risco é da conta usada.
- A Twitch pode creditar tempo assistido em só 1 ou 2 lives por vez.
- O resgate do baú depende de um botão da página da Twitch. Se a Twitch mudar esse botão, o resgate para de funcionar.
