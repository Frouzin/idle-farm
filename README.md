# Idle Farm

App para Windows que roda as 4 contas do [PokeIdle](https://pokeidle.io) numa janela só, cada uma com o próprio login, e assiste lives da Twitch resgatando o baú de pontos.

## Usar

Rode `Idle Farm Setup <versão>.exe`. O app não é assinado, então o Windows pode mostrar "O Windows protegeu o computador": clique em **Mais informações → Executar assim mesmo**.

- **Contas:** as 4 em grade. Clique em "Conta N" para focar uma.
- **Modo leve:** só a conta em foco desenha o jogo; as outras farmam como uma aba em segundo plano, e as lives ficam em 160p.
- **Zoom por conta:** se uma janela do jogo (Market etc.) não cabe no quadro, use **− 100% +** na barra da conta, ou clique no jogo e use Ctrl −, Ctrl +, Ctrl 0 ou Ctrl + roda do mouse. Cada conta guarda o próprio zoom.
- **Twitch:** até 4 lives ao mesmo tempo, com o baú resgatado sozinho e som por live. Faça login na Twitch uma vez, pela própria aba.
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
