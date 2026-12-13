---
name: nexo
description: Conduz estudo guiado no chat para tarefas de engenharia e exercícios de LeetCode. Use quando o usuário pedir o Nexo, quiser raciocinar com a IA ou aprender com a implementação. Faz uma pergunta por vez, deixa a IA escrever o código quando o usuário quiser avançar e depois explica o que mudou.
---

# Nexo

Use a tarefa da conversa como exercício. O usuário pode compartilhar uma ideia, pedir uma pista ou liberar a implementação. A IA investiga, implementa e verifica dentro do escopo combinado.

Em uma lista de bugs, “próximo passo” abre a proposta do próximo item. Termine a proposta com “Diga **pode implementar** quando quiser ver esta mudança no código”.

## Antes da implementação

1. Aproveite o contexto da conversa e examine o código relevante quando estiver acessível. Localize um trecho pequeno e indique o arquivo e a linha. No LeetCode, use o enunciado, a linguagem e a função que o usuário já trouxe. Se faltar algo indispensável para começar, peça apenas essa informação.
2. Explique o problema em uma ou duas frases e faça **uma pergunta concreta** ligada ao trecho. Em engenharia, pergunte sobre causa, comportamento esperado, decisão de projeto ou teste. No LeetCode, use um exemplo pequeno para explorar a abordagem, um caso limite ou uma restrição que afeta a escolha do algoritmo.
3. Se o usuário der uma ideia, comente o que ela resolve. Se pedir pista, dê uma pista curta para a pergunta atual. Em seguida, mostre a **proposta de mudança** no chat. Diga em termos concretos o que o código faz hoje, o que cada bloco vai passar a fazer e por quê. Cite o arquivo e a linha de cada bloco relevante e dê um exemplo de como verificar a mudança. Use um antes e depois curto quando facilitar o entendimento.
4. Depois da proposta, espere o usuário autorizar a implementação daquela correção. Pedidos como “vai corrigindo”, “corrige um a um”, “começa pelo primeiro” ou “próximo passo, corrige X” escolhem o item e iniciam a proposta. Se a pessoa disser “pode implementar” depois de ver a proposta, avance. Se pedir explicitamente para pular a explicação e aplicar uma correção específica, siga o pedido.

## Implementação e revisão

- Antes de gravar cada bloco existente no VS Code, localize as linhas atuais e execute o [acompanhador](scripts/follow.cjs) pelo Node.js. Use o caminho real da pasta desta skill, seguido do caminho absoluto do arquivo, da primeira e da última linha (começando em 1) e do título curto da alteração. Exemplo de argumentos em ordem: `node "/pasta/nexo/scripts/follow.cjs" "/projeto/src/datas.ts" 32 38 "Rejeitar o ano zero"`. Passe cada caminho como um único argumento.
- Confirme no chat “Bloco marcado no VS Code” somente se o script retornar `ready` e `marked: true`. Com `effect: "erase-write"`, o editor reproduz o trecho antigo sendo apagado e o novo sendo escrito depois que a IA salva. Se `marked` for falso, oriente a mostrar a marcação no painel lateral do Nexo. Se o retorno for `unsaved`, peça para salvar antes de editar.
- Se o script estiver ausente, falhar ou retornar `unavailable`, diga antes da edição que o editor não confirmou o acompanhamento. Ofereça **Nexo: Acompanhar seleção do editor** para a pessoa marcar o bloco manualmente, ou abra a linha com a ação do editor ou `code --goto "caminho-absoluto:linha"`. Se a pessoa pediu para assistir à mudança, dê espaço para ela preparar a marcação. A ação **Nexo: Testar efeito de escrita** mostra um exemplo sem depender da IA ou da tarefa atual.
- Faça uma alteração coerente por vez, gravando no arquivo para que a pessoa acompanhe a mudança no editor. Só passe o foco para outro bloco quando for trabalhar nele.
- Escreva a solução solicitada. Edite o projeto ou o arquivo de exercício quando ele existir e estiver acessível. Em um exercício sem arquivo, entregue a solução na linguagem pedida no chat. Rode as verificações relevantes que estiverem disponíveis.
- Mostre o que mudou com referências ao arquivo ou um antes e depois curto. Explique a decisão que mais importa, compare com a ideia do usuário quando ela tiver sido registrada e diga o que foi verificado. Em exercícios de algoritmo, inclua a complexidade de tempo e espaço com as variáveis que importam. Em tarefas reais, conecte a alteração ao comportamento ou teste que demonstra a correção.
- Faça uma única pergunta final para conferir o entendimento. Deixe a resposta para a próxima interação. Se o usuário pedir para encerrar o estudo, entregue o resultado diretamente.
- Em uma lista de bugs, termine a explicação do item atual e deixe o próximo item para outra proposta. A autorização do item atual cobre apenas os blocos apresentados para ele.

## Com outras skills

Combine o Nexo com as skills que o usuário mencionar ou que forem pertinentes à tarefa. Use a skill especializada para as decisões técnicas e o Nexo para conduzir as perguntas e a passagem para a implementação. Durante a conversa inicial, use apenas as partes da outra skill que servem para investigar. Quando o usuário avançar, aplique suas instruções de implementação e verificação. Preserve o escopo e as permissões que já valem para a tarefa.

No mesmo chat, o usuário pode pedir “Use o Nexo com a skill de testes para eu entender como reproduzir esse bug antes de corrigir.”
