# Trecho

O Trecho transforma uma tarefa do seu projeto em etapas de prática. O Codex ou Claude Code investiga o problema e mostra os blocos do código envolvidos. Você edita o trecho em uma caixa no VS Code e recebe feedback no mesmo chat.

## Instalação

1. No VS Code, use **Extensions: Install from VSIX…** e selecione o arquivo `Trecho.vsix`.
2. Abra uma pasta local confiável, com Node.js disponível no PATH. Na paleta de comandos, execute **Trecho: Configurar Codex e Claude Code**.
3. Recarregue o VS Code. Se o Codex pedir para revisar o hook `UserPromptSubmit`, confira e aprove o hook Trecho. No CLI do Codex, isso fica em `/hooks`.

O comando configura `.codex/hooks.json` e `.claude/settings.local.json` no projeto. Ele registra um caminho para a instalação local da extensão. Depois de atualizar ou reinstalar a extensão, execute a configuração novamente. Mantenha os arquivos com esses caminhos locais fora dos commits se o projeto for compartilhado.

## Uso

1. No chat do Codex ou Claude Code, escreva **modo treino: investiga [a tarefa]**.
2. Use o link do relatório ou o comando **Trecho: Abrir relatório**. Clique em **Abrir trecho**.
3. Edite dentro da caixa e clique em **Salvar trecho**. O VS Code grava a alteração no arquivo original.
4. No mesmo chat, diga **ajustei**. Volte ao relatório para ver o feedback e, após aprovação, abrir a próxima etapa.

Esta versão mantém uma tarefa ativa por pasta. Os registros de treino ficam em `.trecho/`. A edição usa texto simples e trabalha com blocos de linhas inteiras. Se um formatador modificar também linhas fora da caixa ao salvar, abra o relatório atualizado antes de continuar.

## Desenvolvimento

A extensão usa JavaScript, HTML e CSS, sem dependências de execução via npm.

Para abrir uma instância de desenvolvimento, rode o comando abaixo na raiz deste repositório. Abra nela uma pasta de teste e siga o fluxo de configuração e uso.

```sh
code --extensionDevelopmentPath="." --new-window
```

- `extension.js` abre o relatório e a caixa editável, aplica o ajuste ao arquivo e lê o resultado da revisão.
- `setup.js` registra os hooks do Codex e do Claude Code na pasta do projeto.
- `hook.js` envia ao chat as instruções de investigação e o contexto da revisão quando você diz **ajustei**.

A instalação do VSIX foi verificada no VS Code. Os hooks e o fluxo de edição, correção e aprovação foram exercitados em testes locais simulados. A validação completa em conversas reais no Codex e no Claude Code está pendente.

## Licença

[MIT](LICENSE).
