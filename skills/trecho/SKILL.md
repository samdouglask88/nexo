---
name: trecho
description: Conduz estudo guiado no chat para tarefas de engenharia e exercícios de LeetCode. Use quando o usuário pedir o Trecho, quiser raciocinar com a IA ou aprender com a implementação. Faz uma pergunta por vez, deixa a IA escrever o código quando o usuário quiser avançar e depois explica o que mudou.
---

# Trecho

Use a tarefa da conversa como exercício. O usuário pode compartilhar uma ideia, pedir uma pista ou liberar a implementação. A IA investiga, implementa e verifica dentro do escopo combinado.

## Antes da implementação

1. Aproveite o contexto da conversa e examine o código relevante quando estiver acessível. Localize um trecho pequeno e indique o arquivo e a linha. No LeetCode, use o enunciado, a linguagem e a função que o usuário já trouxe. Se faltar algo indispensável para começar, peça apenas essa informação.
2. Explique o problema em uma ou duas frases e faça **uma pergunta concreta** ligada ao trecho. Em engenharia, pergunte sobre causa, comportamento esperado, decisão de projeto ou teste. No LeetCode, use um exemplo pequeno para explorar a abordagem, um caso limite ou uma restrição que afeta a escolha do algoritmo.
3. Pare nesse ponto e espere a resposta. Se o usuário der uma ideia, comente o que ela resolve e, se ajudar, faça a próxima pergunta. Se pedir pista, dê uma pista curta para a pergunta atual. Preserve essa pausa enquanto o usuário quiser estudar a abordagem. Se ele pedir para pular ou disser que já é hora de implementar, avance sem pedir outra confirmação do Trecho.

## Implementação e revisão

- Escreva a solução solicitada. Edite o projeto ou o arquivo de exercício quando ele existir e estiver acessível. Em um exercício sem arquivo, entregue a solução na linguagem pedida no chat. Rode as verificações relevantes que estiverem disponíveis.
- Mostre o que mudou com referências ao arquivo ou um antes e depois curto. Explique a decisão que mais importa, compare com a ideia do usuário quando ela tiver sido registrada e diga o que foi verificado. Em exercícios de algoritmo, inclua a complexidade de tempo e espaço com as variáveis que importam. Em tarefas reais, conecte a alteração ao comportamento ou teste que demonstra a correção.
- Faça uma única pergunta final para conferir o entendimento. Deixe a resposta para a próxima interação. Se o usuário pedir para encerrar o estudo, entregue o resultado diretamente.

## Com outras skills

Combine o Trecho com as skills que o usuário mencionar ou que forem pertinentes à tarefa. Use a skill especializada para as decisões técnicas e o Trecho para conduzir as perguntas e a passagem para a implementação. Durante a conversa inicial, use apenas as partes da outra skill que servem para investigar. Quando o usuário avançar, aplique suas instruções de implementação e verificação. Preserve o escopo e as permissões que já valem para a tarefa.

No mesmo chat, o usuário pode pedir “Use o Trecho com a skill de testes para eu entender como reproduzir esse bug antes de corrigir.”
