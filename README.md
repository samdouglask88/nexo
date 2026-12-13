# Nexo

O Nexo ensina as decisões por trás do código que o Codex ou o Claude Code escreve. Use em uma tarefa real ou em um exercício de LeetCode.

## Skill Nexo

A skill conduz o estudo no mesmo chat da tarefa. A IA faz uma pergunta por vez e mostra a proposta antes de escrever. Você vê o que cada bloco fará diferente, por quê e como verificar. Depois de autorizar aquela correção, a IA escreve o código e explica o que de fato mudou.

Em uma lista de correções, diga **próximo passo** para ver a proposta do próximo item. Depois de ler, diga **pode implementar**. Com a [extensão Trecho 0.14.0](https://github.com/samdouglask88/nexo/releases/tag/v0.14.0), o Nexo abre e seleciona o bloco no VS Code. A cada salvamento da IA, o editor reproduz o código antigo sendo apagado e o novo sendo escrito. Clique em **Nexo · Ver mudanças** para comparar.

Para testar sem editar seu projeto, use **Ctrl+Shift+P** e procure **Nexo: Testar efeito de escrita**. Se o chat não confirmar a marcação, selecione o bloco no editor e use **Nexo: Acompanhar seleção do editor**.

Baixe o [ZIP do Nexo](https://github.com/samdouglask88/nexo/releases/tag/nexo-skill-v1.4.0) e extraia a pasta `nexo` completa para o diretório de skills do seu assistente. A pasta inclui o script que conecta a skill à extensão. O código da skill fica em [`skills/nexo`](skills/nexo).

| Assistente | Caminho do arquivo | Como chamar |
| --- | --- | --- |
| Codex | `~/.agents/skills/nexo/SKILL.md` | `$nexo` |
| Claude Code | `~/.claude/skills/nexo/SKILL.md` | `/nexo` |

Você também pode pedir “Use o Nexo junto com a skill de testes para estudar este bug”. O Nexo conduz as perguntas e a skill de testes ajuda a escolher e executar as verificações quando você pedir para implementar.

## Extensão Trecho para VS Code

Use a extensão se quiser ver o bloco marcado e comparar as mudanças no editor. O fluxo da skill funciona pelo chat. A extensão só abre as ações quando você clica em **Ver ações** acima do trecho ou no indicador **Trecho** na barra inferior. As ações ficam na lateral do Explorador, onde também é possível ocultar a marcação.

### Instalação da extensão

1. No VS Code, use **Extensions: Install from VSIX…** e selecione o arquivo `Trecho.vsix`.
2. Abra uma pasta local confiável, com Node.js disponível no PATH. O Trecho configura a integração no projeto quando o VS Code inicia.
3. Se o Codex pedir para revisar o hook `UserPromptSubmit`, confira e aprove o hook Trecho. No CLI do Codex, isso fica em `/hooks`.

O Trecho configura `.codex/hooks.json` e `.claude/settings.local.json` no projeto. O script de integração fica em `.trecho/hook.js`, com caminho estável entre versões da extensão. O Codex pode exigir a aprovação do hook na primeira execução e quando a definição mudar. Se a conversa já estava aberta quando o hook foi configurado, comece uma nova conversa. Mantenha os arquivos com esses caminhos locais fora dos commits se o projeto for compartilhado.

### Uso da extensão

1. Abra o projeto e converse sobre a tarefa ou o exercício. Em **Iniciar Trecho**, escolha **Estudar com Codex** ou **Estudar com Claude Code**. Cole a mensagem preparada nesse chat.
2. Clique em **Ver ações** para ler a pergunta no painel lateral. **Anotar minha ideia** permite registrar sua abordagem e **Ver dica e critérios** dá um ponto de partida. Ambas são opcionais.
3. Clique em **Implementar com IA** e envie o pedido copiado no mesmo chat. O assistente escreve e salva o código da etapa. O Trecho mostra o que mudou e por quê, com **Ver antes e depois** para comparar o código.
4. Abra **Pergunta final** para conferir o entendimento. Você pode ver a resposta antes de concluir a etapa.

Em tarefas reais, o guia trata de diagnóstico, decisões e testes. Para LeetCode, leve o enunciado e a linguagem desejada para o chat. O guia usa o arquivo do exercício e explora padrões, casos limite e complexidade. As etapas trabalham com um bloco por vez. Mudanças em outros blocos podem ser preparadas como etapas adicionais.

O botão na barra inferior e o link acima do bloco reabrem o guia. O indicador `+N -M` aparece quando há alterações e abre a comparação.

### Praticar sem IA

Abra um arquivo, clique em **Iniciar Trecho** e escolha **Praticar sem IA**. Se já houver uma etapa aberta, você pode usar **Trecho: Praticar sem IA** na paleta de comandos. Se o VS Code apontar erros ou avisos, selecione um deles. Também é possível selecionar até 20 linhas ou usar o bloco já marcado e descrever um objetivo próprio.

Depois de salvar, clique em **Conferir minha tentativa** no guia. Para diagnósticos, o Trecho verifica se o aviso desapareceu e se não surgiu um novo erro no bloco. Para um objetivo escrito por você, a conferência é uma autoavaliação: teste o comportamento e confirme o resultado. A verificação de diagnósticos não substitui os testes do projeto.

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
- `hook.js` envia ao chat o contexto para preparar a pergunta e registrar a implementação. As tarefas antigas de edição manual ainda podem pedir revisão com **ajustei**.

A instalação do VSIX foi verificada no VS Code. Os hooks e o fluxo de edição, correção e aprovação foram exercitados em testes locais simulados. A validação completa em conversas reais no Codex e no Claude Code está pendente.

## Licença

[MIT](LICENSE).
