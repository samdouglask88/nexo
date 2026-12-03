# Trecho

O Trecho transforma uma tarefa do seu projeto em etapas de prática. O Codex ou Claude Code investiga o problema e indica os blocos envolvidos. A extensão destaca as linhas no arquivo original, seguindo as cores do tema do VS Code. Você edita ali e recebe feedback no mesmo chat.

## Instalação

1. No VS Code, use **Extensions: Install from VSIX…** e selecione o arquivo `Trecho.vsix`.
2. Abra uma pasta local confiável, com Node.js disponível no PATH. Na paleta de comandos, execute **Trecho: Configurar Codex e Claude Code**.
3. Recarregue o VS Code. Se o Codex pedir para revisar o hook `UserPromptSubmit`, confira e aprove o hook Trecho. No CLI do Codex, isso fica em `/hooks`.

O comando configura `.codex/hooks.json` e `.claude/settings.local.json` no projeto. Ele registra um caminho para a instalação local da extensão. Depois de atualizar ou reinstalar a extensão, execute a configuração novamente. Mantenha os arquivos com esses caminhos locais fora dos commits se o projeto for compartilhado.

## Uso

1. No chat do Codex ou Claude Code, escreva **modo treino: investiga [a tarefa]**.
2. Use o link do relatório ou o comando **Trecho: Abrir relatório**. Escolha a etapa na lista. O arquivo abre com o bloco marcado.
3. Edite as linhas destacadas no próprio editor e salve com **Ctrl+S**.
4. No mesmo chat, diga **ajustei**. Use **Trecho: Abrir relatório** para ver o feedback e, após aprovação, abrir a próxima etapa.

Esta versão mantém uma tarefa ativa por pasta. Os registros de treino ficam em `.trecho/`. O destaque acompanha o tema do VS Code e cobre blocos de linhas inteiras. A revisão registra a mudança quando você salva o arquivo. Se um formatador modificar também linhas fora do bloco, peça à IA para atualizar o relatório antes de continuar.

## Desenvolvimento

A extensão usa JavaScript, HTML e CSS, sem dependências de execução via npm.

Para abrir uma instância de desenvolvimento, rode o comando abaixo na raiz deste repositório. Abra nela uma pasta de teste e siga o fluxo de configuração e uso.

```sh
code --extensionDevelopmentPath="." --new-window
```

- `extension.js` lista as etapas, destaca o bloco no editor original e registra a edição salva.
- `setup.js` registra os hooks do Codex e do Claude Code na pasta do projeto.
- `hook.js` envia ao chat as instruções de investigação e o contexto da revisão quando você diz **ajustei**.

A instalação do VSIX foi verificada no VS Code. Os hooks e o fluxo de edição, correção e aprovação foram exercitados em testes locais simulados. A validação completa em conversas reais no Codex e no Claude Code está pendente.

## Licença

[MIT](LICENSE).
