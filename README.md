# Trecho

O Trecho transforma uma tarefa do seu projeto em etapas de prática. O Codex ou Claude Code pode investigar o problema, ou você pode começar sem IA a partir de um aviso do VS Code. A extensão destaca as linhas no arquivo original, seguindo as cores do tema. Você edita ali e recebe perguntas para pensar antes de mudar o código.

## Instalação

1. No VS Code, use **Extensions: Install from VSIX…** e selecione o arquivo `Trecho.vsix`.
2. Abra uma pasta local confiável, com Node.js disponível no PATH. O Trecho configura a integração no projeto quando o VS Code inicia.
3. Se o Codex pedir para revisar o hook `UserPromptSubmit`, confira e aprove o hook Trecho. No CLI do Codex, isso fica em `/hooks`.

O Trecho configura `.codex/hooks.json` e `.claude/settings.local.json` no projeto. O script de integração fica em `.trecho/hook.js`, com caminho estável entre versões da extensão. O Codex pode exigir a aprovação do hook na primeira execução e quando a definição mudar. Se a conversa já estava aberta quando o hook foi configurado, comece uma nova conversa. Mantenha os arquivos com esses caminhos locais fora dos commits se o projeto for compartilhado.

## Uso

1. Converse normalmente sobre a tarefa no Codex ou no Claude Code. Clique em **Trecho** na barra inferior do VS Code e escolha **Iniciar com Codex ou Claude Code**. A extensão prepara uma mensagem e abre o chat. Cole a mensagem e envie na mesma conversa.
2. Quando o relatório for criado, o Trecho abre automaticamente a primeira etapa disponível e marca o bloco no arquivo. O link do chat e o comando **Trecho: Abrir relatório** continuam disponíveis para escolher outra etapa.
3. Clique em **Abrir guia** acima do bloco ou em **Trecho · Guia** na barra inferior. Os dois abrem o mesmo guia junto ao código, com objetivo, pista, perguntas e ações. Você pode anotar sua hipótese ou iniciar uma prática sem IA no trecho marcado. Edite as linhas destacadas no próprio editor e salve com **Ctrl+S**.
4. Acima do bloco, **Abrir guia** mostra as perguntas e o resumo `+0 −0 · Comparar` abre a comparação com o original. O bloco reserva uma coluna para os sinais sem encostar o código na borda. Enquanto você edita, o Trecho mostra `+` nas linhas novas e `−` nas removidas. Numa substituição, a linha antiga aparece acima com `−` e a nova recebe `+`. As linhas adicionadas usam a cor de diff do tema. O indicador `+N -M` na barra inferior também abre a comparação completa; a edição continua no arquivo original.
5. No mesmo chat, diga **ajustei**. Após a aprovação, o Trecho abre automaticamente a próxima etapa. O comando **Trecho: Abrir relatório** mostra o feedback e a lista completa.

### Praticar sem IA

Abra um arquivo, clique em **Iniciar Trecho** na barra inferior e escolha **Praticar sem IA**. Se já houver uma etapa aberta, abra o guia por **Trecho · Guia** ou por **Abrir guia** acima do código e escolha **Praticar sem IA** ali. O Trecho pede confirmação antes de substituir a tarefa atual. Se o VS Code apontar erros ou avisos, selecione um deles; também é possível usar o bloco já marcado com um objetivo próprio. O Trecho usa a mensagem do diagnóstico e, quando existir, o título de uma correção rápida como pista. Ele nunca aplica a correção por você. Se não houver diagnósticos nem bloco marcado, selecione até 20 linhas e descreva seu objetivo; nesse caso, a pista vem do objetivo que você escreveu.

Depois de editar e salvar, clique em **Conferir minha tentativa** acima do bloco. Para diagnósticos, o Trecho verifica se o aviso desapareceu e se não surgiu um novo erro no bloco. Para um objetivo escrito por você, a conferência é uma autoavaliação: teste o comportamento e confirme o resultado. A verificação de diagnósticos não substitui os testes do projeto.

Esta versão mantém uma tarefa ativa por pasta. Os registros de treino ficam em `.trecho/`. O destaque forma um bloco com cantos arredondados, fundo de seleção translúcido e borda de alto contraste nas cores do tema do VS Code. A revisão registra a mudança quando você salva o arquivo. Se um formatador modificar também linhas fora do bloco, peça à IA para atualizar o relatório antes de continuar.

O botão Iniciar usa o histórico da conversa por meio do próprio assistente. A extensão não lê diretamente as mensagens do Codex ou do Claude Code.

## Desenvolvimento

A extensão usa JavaScript, HTML e CSS, sem dependências de execução via npm.

Para abrir uma instância de desenvolvimento, rode o comando abaixo na raiz deste repositório. Abra nela uma pasta de teste e siga o fluxo de configuração e uso.

```sh
code --extensionDevelopmentPath="." --new-window
```

- `extension.js` lista as etapas, destaca o bloco no editor original, mostra as perguntas, oferece prática local e registra a edição salva.
- `diff.js` compara as linhas da etapa original com a edição para marcar adições e remoções.
- `setup.js` registra os hooks do Codex e do Claude Code na pasta do projeto.
- `hook.js` envia ao chat as instruções de investigação e o contexto da revisão quando você diz **ajustei**.

A instalação do VSIX foi verificada no VS Code. Os hooks e o fluxo de edição, correção e aprovação foram exercitados em testes locais simulados. A validação completa em conversas reais no Codex e no Claude Code está pendente.

## Licença

[MIT](LICENSE).
