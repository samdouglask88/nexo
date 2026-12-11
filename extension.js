const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { hash, read, matches, stepKey, reviewFile, requestFile, solutionFile, solutionMatches } = require('./hook');
const { register, write } = require('./setup');
const { lineChanges } = require('./diff');

const normalize = text => text.replace(/\r\n/g, '\n');

function activate(context) {
  const frameStyle = {
    isWholeLine: true,
    backgroundColor: new vscode.ThemeColor('editor.selectionBackground'),
    borderColor: new vscode.ThemeColor('editor.wordHighlightStrongBackground'),
    borderStyle: 'solid',
    overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.findMatchForeground'),
    overviewRulerLane: vscode.OverviewRulerLane.Right
  };
  const frame = {
    single: vscode.window.createTextEditorDecorationType({
      ...frameStyle, borderWidth: '2px', borderRadius: '14px'
    }),
    top: vscode.window.createTextEditorDecorationType({
      ...frameStyle, borderWidth: '2px 2px 0 2px', borderRadius: '14px 14px 0 0'
    }),
    middle: vscode.window.createTextEditorDecorationType({
      ...frameStyle, borderWidth: '0 2px 0 2px'
    }),
    bottom: vscode.window.createTextEditorDecorationType({
      ...frameStyle, borderWidth: '0 2px 2px 2px', borderRadius: '0 0 14px 14px'
    })
  };
  const mark = (symbol, color, background) => vscode.window.createTextEditorDecorationType({
    before: {
      contentText: symbol,
      color: new vscode.ThemeColor(color),
      backgroundColor: new vscode.ThemeColor(background),
      fontWeight: 'bold',
      width: symbol.length === 1 ? '18px' : '28px',
      margin: '0 8px 0 8px',
      borderColor: new vscode.ThemeColor(color),
      borderStyle: 'solid',
      borderWidth: '1px',
      borderRadius: '5px',
      textDecoration: 'none'
    }
  });
  const changeMarks = {
    added: mark('+', 'gitDecoration.addedResourceForeground', 'diffEditor.insertedLineBackground'),
    removed: mark('-', 'gitDecoration.deletedResourceForeground', 'diffEditor.removedLineBackground'),
    unchanged: vscode.window.createTextEditorDecorationType({
      before: { contentText: ' ', width: '18px', margin: '0 8px 0 8px' }
    })
  };
  const addedLine = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: new vscode.ThemeColor('diffEditor.insertedLineBackground'),
    overviewRulerColor: new vscode.ThemeColor('gitDecoration.addedResourceForeground'),
    overviewRulerLane: vscode.OverviewRulerLane.Right
  });
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  const diffStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
  const codeLensChanged = new vscode.EventEmitter();
  const snapshots = new Map();
  context.subscriptions.push(...Object.values(frame), ...Object.values(changeMarks), addedLine,
    status, diffStatus, codeLensChanged);
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('trecho-original', {
    provideTextDocumentContent(uri) {
      const content = snapshots.get(uri.toString());
      if (content === undefined) throw new Error('O original desta etapa não está mais disponível.');
      return content;
    }
  }));
  context.subscriptions.push(vscode.workspace.onDidCloseTextDocument(doc => {
    if (doc.uri.scheme === 'trecho-original') snapshots.delete(doc.uri.toString());
  }));
  let active;
  let questionIndex = 0;
  let detailsVisible = false;
  let finalQuestionVisible = false;
  const localTask = task => task?.owner?.provider === 'local';
  const lessonTask = task => task?.mode === 'lesson';
  const questionsFor = step => {
    const provided = Array.isArray(step.questions)
      ? step.questions.filter(question => typeof question === 'string' && question.trim()).slice(0, 4)
      : [];
    return provided.length ? provided : [
      'Que entrada reproduz o problema neste trecho?',
      'Qual condição precisa mudar para atender ao objetivo?',
      'Como você vai testar a correção e um caso que já funcionava?'
    ];
  };
  const escapeMarkdown = value => String(value ?? '').replace(/[\\`*_{}\[\]()#+\-.!|>]/g, '\\$&');
  function wrapMarkdown(value, width = 48) {
    const words = String(value ?? '').replace(/\s+/g, ' ').trim().split(' ');
    const lines = [];
    let line = '';
    for (const word of words) {
      if (line && line.length + word.length + 1 > width) {
        lines.push(line);
        line = '';
      }
      line += (line ? ' ' : '') + word;
    }
    if (line) lines.push(line);
    return lines.map(escapeMarkdown).join('  \n');
  }
  function guidePhase() {
    if (!active) return { kind: 'idle' };
    const block = blockIn(active.doc);
    if (!block) return { kind: 'outdated' };
    if (lessonTask(active.task)) {
      if (active.solution && block.text === active.current) return { kind: 'solution' };
      if (read(path.join(active.root, requestFile(active.key)))) return { kind: 'waiting' };
      return { kind: block.text === active.current ? 'ready' : 'outdated' };
    }
    if (block.text !== active.current) return { kind: 'editing' };
    const { state, review } = stateAt(active.root, active.task, active.index);
    if (matches(review, state) && review.result === 'retry') return { kind: 'retry', review };
    if (state && state.after !== state.before) return { kind: 'saved' };
    return { kind: 'ready' };
  }
  function guideMarkdown() {
    const { step, task, index } = active;
    const phase = guidePhase();
    const questions = questionsFor(step);
    const number = questionIndex % questions.length;
    const header = `### Trecho ${index + 1}/${task.steps.length}`;
    if (lessonTask(task)) return lessonGuide(header, phase.kind, questions, number);
    let content;
    if (phase.kind === 'ready') {
      content = [
        header,
        `**Tarefa**  \n${wrapMarkdown(step.title || 'Corrigir este trecho')}`,
        `**Pense antes de editar · ${number + 1}/${questions.length}**  \n${wrapMarkdown(questions[number])}`,
        ...(detailsVisible ? [
          `**O que precisa funcionar**  \n${wrapMarkdown(step.criteria || 'Atender ao objetivo da etapa.')}`,
          `**Dica**  \n${wrapMarkdown(step.hint || 'Observe os dados de entrada e o comportamento atual.')}`
        ] : []),
        'Edite o bloco rosa e salve com **Ctrl+S**.',
        `[Outra pergunta](command:trecho.nextQuestion) · [${detailsVisible ? 'Ocultar dica' : 'Ver dica'}](command:trecho.toggleDetails) · [Opções](command:trecho.menu)`
      ];
    } else if (phase.kind === 'editing') {
      content = [header, '**Você está editando o bloco rosa.**',
        'Salve com **Ctrl+S** para continuar.', '[Opções](command:trecho.menu)'];
    } else if (phase.kind === 'saved') {
      content = localTask(task)
        ? [header, '**Salvo!** Agora confira sua tentativa.',
          '[Conferir agora](command:trecho.reviewLocal) · [Opções](command:trecho.menu)']
        : [header, '**Salvo!** Volte ao mesmo chat e diga **ajustei**.',
          '[Copiar “ajustei”](command:trecho.copyReview) · [Opções](command:trecho.menu)'];
    } else if (phase.kind === 'retry') {
      content = [header, '**Ainda falta ajustar.**', wrapMarkdown(phase.review.feedback),
        'Edite o bloco e salve novamente.',
        '[Outra pergunta](command:trecho.nextQuestion) · [Opções](command:trecho.menu)'];
    } else {
      content = [header, '**O arquivo mudou fora do bloco marcado.**',
        'Abra as etapas para localizar o trecho novamente.',
        '[Abrir etapas](command:trecho.report)'];
    }
    const markdown = new vscode.MarkdownString(content.join('\n\n'));
    markdown.isTrusted = { enabledCommands: [
      'trecho.nextQuestion', 'trecho.toggleDetails', 'trecho.menu',
      'trecho.reviewLocal', 'trecho.copyReview', 'trecho.report'
    ] };
    return markdown;
  }
  function lessonGuide(header, phase, questions, number) {
    const { step, solution, blocked } = active;
    const label = `**${wrapMarkdown(step.title || 'Entenda este trecho')}**`;
    const content = [header, label];
    if (phase === 'solution' && finalQuestionVisible) {
      content.push('**Confira se entendeu**', wrapMarkdown(solution.question));
      if (detailsVisible) content.push(wrapMarkdown(solution.answer));
      content.push(detailsVisible
        ? '[Concluir etapa](command:trecho.finishLesson) · [Ver mudança](command:trecho.diff)'
        : '[Ver resposta](command:trecho.toggleDetails) · [Concluir etapa](command:trecho.finishLesson)');
    } else if (phase === 'solution') {
      content.push('**O que mudou e por quê**', wrapMarkdown(solution.explanation),
        '[Ver antes e depois](command:trecho.diff) · [Pergunta final](command:trecho.finalQuestion)');
    } else if (phase === 'waiting') {
      content.push(blocked ? wrapMarkdown(blocked.explanation)
        : 'Envie a mensagem copiada no chat da tarefa. O guia atualiza quando a IA termina.',
      '[Copiar pedido novamente](command:trecho.implement)');
    } else if (phase === 'outdated') {
      content.push('O trecho mudou desde o início da etapa.', '[Ver etapas](command:trecho.report)');
    } else {
      content.push(wrapMarkdown(questions[number]));
      if (detailsVisible) content.push(wrapMarkdown(step.hint || step.criteria || 'Pense em um exemplo antes de decidir.'));
      content.push('**[Implementar com IA](command:trecho.implement)**',
        `[Minha ideia](command:trecho.hypothesis) · [${detailsVisible ? 'Ocultar pista' : 'Pista'}](command:trecho.toggleDetails)`);
      if (questions.length > 1) content.push('[Outra pergunta](command:trecho.nextQuestion)');
    }
    const markdown = new vscode.MarkdownString(content.join('\n\n'));
    markdown.isTrusted = { enabledCommands: [
      'trecho.implement', 'trecho.hypothesis', 'trecho.toggleDetails', 'trecho.nextQuestion',
      'trecho.diff', 'trecho.finalQuestion', 'trecho.finishLesson', 'trecho.report'
    ] };
    return markdown;
  }

  const guarded = callback => async (...args) => {
    try { await callback(...args); }
    catch (error) { void vscode.window.showErrorMessage(`Trecho: ${error.message}`); }
  };
  async function selectRoot() {
    const folders = vscode.workspace.workspaceFolders?.filter(folder => folder.uri.scheme === 'file') ?? [];
    if (!folders.length) throw new Error('Abra a pasta local do projeto no VS Code.');
    if (folders.length === 1) return folders[0].uri.fsPath;
    return (await vscode.window.showQuickPick(folders.map(folder => ({
      label: folder.name, description: folder.uri.fsPath
    })), { placeHolder: 'Escolha a pasta da tarefa' }))?.description;
  }
  function taskAt(root) {
    const task = read(path.join(root, '.trecho/task.json'));
    if (!task) return undefined;
    if (typeof task.id !== 'string' || !Array.isArray(task.steps) || !task.steps.length ||
        task.steps.some(step => !step || typeof step.file !== 'string' ||
          typeof step.original !== 'string' || !step.original || !Number.isInteger(step.line) || step.line < 1)) {
      throw new Error('O relatório precisa de identificador e etapas com arquivo, linha e trecho original.');
    }
    return task;
  }
  function stateAt(root, task, index) {
    const key = stepKey(task, index);
    let state;
    let solution;
    let blocked;
    let request;
    if (lessonTask(task)) {
      request = read(path.join(root, requestFile(key)));
      const result = read(path.join(root, solutionFile(key)));
      if (solutionMatches(result, request)) {
        if (result.status === 'blocked') blocked = result;
        else if (normalize(result.after) !== request.before) {
          solution = result;
          state = { revision: result.revision, line: result.line, before: request.before, after: result.after };
        }
      }
    } else state = read(path.join(root, '.trecho', `edit-${key}.json`));
    const review = read(path.join(root, reviewFile(key)));
    return { key, state, review, request, solution, blocked,
      approved: matches(review, state) && review.result === 'approved' };
  }
  function blockIn(doc) {
    if (!active) return undefined;
    const full = doc.getText();
    if (!full.startsWith(active.prefix) || !full.endsWith(active.suffix) ||
        full.length < active.prefix.length + active.suffix.length) return undefined;
    const end = full.length - active.suffix.length;
    return {
      range: new vscode.Range(doc.positionAt(active.prefix.length), doc.positionAt(end)),
      text: normalize(full.slice(active.prefix.length, end))
    };
  }
  function deletionAnchor(block, relative, doc) {
    const count = block.text ? block.text.replace(/\n$/, '').split('\n').length : 0;
    return Math.min(doc.lineCount - 1,
      block.range.start.line + Math.min(relative, Math.max(0, count - 1)));
  }
  context.subscriptions.push(vscode.languages.registerCodeLensProvider({ scheme: 'file' }, {
    onDidChangeCodeLenses: codeLensChanged.event,
    provideCodeLenses(doc) {
      if (!active || doc.uri.toString() !== active.doc.uri.toString()) return [];
      const block = blockIn(doc);
      if (!block) return [];
      const position = new vscode.Position(block.range.start.line, 0);
      const range = new vscode.Range(position, position);
      const phase = guidePhase().kind;
      const action = phase === 'solution' ? 'Ver solução' : phase === 'waiting' ? 'Pedido à IA'
        : phase === 'saved' ? (localTask(active.task) ? 'Conferir tentativa' : 'Revisar no chat')
        : phase === 'editing' ? 'Salve para conferir' : phase === 'retry' ? 'Tente novamente' : 'Comece aqui';
      const lenses = [new vscode.CodeLens(range, {
        title: `$(lightbulb) Trecho ${active.index + 1}/${active.task.steps.length}: ${action}`,
        command: 'trecho.guide'
      })];
      const changes = lineChanges(active.before, block.text);
      const removedByLine = new Map();
      for (const removed of changes.removed) {
        const row = deletionAnchor(block, removed.at, doc);
        const group = removedByLine.get(row) ?? [];
        group.push(removed.text.trim());
        removedByLine.set(row, group);
      }
      for (const [row, lines] of removedByLine) {
        const at = new vscode.Position(row, 0);
        const preview = lines.length === 1 ? lines[0].slice(0, 100) || '(linha vazia)'
          : `${lines.length} linhas removidas`;
        lenses.push(new vscode.CodeLens(new vscode.Range(at, at), {
          title: `− ${preview}`,
          command: 'trecho.diff'
        }));
      }
      return lenses;
    }
  }));
  context.subscriptions.push(vscode.languages.registerHoverProvider({ scheme: 'file' }, {
    provideHover(doc, position) {
      if (!active || doc.uri.toString() !== active.doc.uri.toString()) return undefined;
      const block = blockIn(doc);
      if (!block || position.line !== block.range.start.line ||
          position.character < block.range.start.character ||
          position.character > block.range.start.character + 1) return undefined;
      return new vscode.Hover(guideMarkdown(), block.range);
    }
  }));
  function decorate() {
    let changes = active ? lineChanges(active.before, active.current) : { added: [], removed: [] };
    for (const editor of vscode.window.visibleTextEditors) {
      const match = active && editor.document.uri.toString() === active.doc.uri.toString();
      const segments = { single: [], top: [], middle: [], bottom: [] };
      const markers = { added: [], removed: [], unchanged: [] };
      const inserted = [];
      const block = match ? blockIn(editor.document) : undefined;
      if (block) {
        changes = lineChanges(active.before, block.text);
        const first = block.range.start.line;
        const last = block.range.end.character === 0 && block.range.end.line > first
          ? block.range.end.line - 1 : block.range.end.line;
        for (let line = first; line <= last; line++) {
          const documentLine = editor.document.lineAt(line);
          const range = documentLine.range.isEmpty
            ? documentLine.rangeIncludingLineBreak : documentLine.range;
          if (range.isEmpty) continue;
          const part = first === last ? 'single' : line === first ? 'top'
            : line === last ? 'bottom' : 'middle';
          segments[part].push({ range });
        }
        const removedAt = new Set(changes.removed.map(item => item.at));
        const marked = new Set();
        const markerRange = relative => {
          const line = first + relative;
          if (line < 0 || line >= editor.document.lineCount) return undefined;
          const textLine = editor.document.lineAt(line);
          if (!textLine.range.isEmpty) {
            return new vscode.Range(new vscode.Position(line, 0), new vscode.Position(line, 1));
          }
          return textLine.rangeIncludingLineBreak.isEmpty
            ? undefined : textLine.rangeIncludingLineBreak;
        };
        for (const line of changes.added) {
          const range = markerRange(line);
          if (!range) continue;
          markers.added.push({ range, hoverMessage: new vscode.MarkdownString(
            removedAt.has(line) ? 'Linha nova após substituição. A linha antiga aparece acima como **−**.' :
              'Linha adicionada. Abra **Trecho: Ver alterações (+/-)** para comparar.'
          ) });
          inserted.push(editor.document.lineAt(first + line).range);
          marked.add(line);
        }
        for (const line of removedAt) {
          if (marked.has(line)) continue;
          const anchor = deletionAnchor(block, line, editor.document);
          const range = markerRange(anchor - first);
          if (range) {
            markers.removed.push({ range, hoverMessage: new vscode.MarkdownString(
              'Linha removida nesta posição. Abra **Trecho: Ver alterações (+/-)** para ver o texto apagado.'
            ) });
            marked.add(anchor - first);
          }
        }
        for (let line = first; line <= last; line++) {
          if (marked.has(line - first)) continue;
          const range = markerRange(line - first);
          if (range) markers.unchanged.push(range);
        }
      }
      for (const [part, decoration] of Object.entries(frame)) {
        editor.setDecorations(decoration, segments[part]);
      }
      for (const [part, decoration] of Object.entries(changeMarks)) {
        editor.setDecorations(decoration, markers[part]);
      }
      editor.setDecorations(addedLine, inserted);
    }
    codeLensChanged.fire();
    const phase = guidePhase().kind;
    const next = phase === 'solution' ? 'Ver solução' : phase === 'waiting' ? 'Pedido à IA'
      : phase === 'saved' ? (localTask(active.task) ? 'Conferir' : 'Voltar ao chat')
      : phase === 'editing' ? 'Salvar' : phase === 'retry' ? 'Tentar de novo'
        : phase === 'outdated' ? 'Reabrir etapa' : 'Comece aqui';
    status.text = active ? `$(lightbulb) Trecho ${active.index + 1}/${active.task.steps.length} · ${next}`
      : '$(play) Iniciar Trecho';
    status.command = active ? 'trecho.guide' : 'trecho.menu';
    status.tooltip = active ? 'Ver o próximo passo junto ao trecho marcado'
      : 'Iniciar prática com IA ou sem IA';
    status.show();
    if (active && (changes.added.length || changes.removed.length)) {
      diffStatus.text = `$(diff) +${changes.added.length} -${changes.removed.length}`;
      diffStatus.tooltip = changes.added.length || changes.removed.length
        ? 'Comparar esta etapa com o código original'
        : 'Nenhuma alteração ainda. Clique para abrir a comparação.';
      diffStatus.command = 'trecho.diff';
      diffStatus.show();
    } else diffStatus.hide();
  }
  async function open(root, task, index, quiet = false) {
    const step = task.steps[index];
    if (!step) throw new Error('Essa etapa não existe no relatório.');
    if (!task.steps.slice(0, index).every((_, prior) => stateAt(root, task, prior).approved) ||
        (stateAt(root, task, index).approved && !lessonTask(task))) throw new Error('Essa etapa ainda não está disponível.');
    const realRoot = fs.realpathSync(root);
    const file = fs.realpathSync(path.resolve(root, step.file));
    const relative = path.relative(realRoot, file);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('O arquivo precisa estar dentro da pasta do projeto.');
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    if (doc.isDirty) {
      if (quiet) return;
      throw new Error('Salve o arquivo antes de abrir a etapa.');
    }
    const { key, state, solution, blocked, request, approved } = stateAt(root, task, index);
    const current = normalize(state?.after ?? step.original);
    const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    const expected = current.replaceAll('\n', eol);
    const full = doc.getText();
    const line = state?.line ?? step.line;
    let start = line <= doc.lineCount ? doc.offsetAt(new vscode.Position(line - 1, 0)) : -1;
    const wholeLines = offset => offset >= 0 && (offset === 0 || full[offset - 1] === '\n') &&
      (offset + expected.length === full.length || full.startsWith(eol, offset + expected.length));
    if (solution) {
      const originalDocument = normalize(full.slice(0, start)) + request.before +
        normalize(full.slice(start + expected.length));
      if (!wholeLines(start) || !full.startsWith(expected, start) || hash(originalDocument) !== request.documentHash) {
        if (quiet) return;
        throw new Error('O código salvo não corresponde ao resultado da etapa. Confira com a IA no chat.');
      }
    } else if (!wholeLines(start) || !full.startsWith(expected, start)) {
      start = full.indexOf(expected);
      if (!expected || !wholeLines(start) || full.indexOf(expected, start + 1) !== -1) {
        throw new Error('O trecho mudou no arquivo. Peça à IA para atualizar o relatório.');
      }
    }
    const range = new vscode.Range(doc.positionAt(start), doc.positionAt(start + expected.length));
    active = {
      root, task, index, step, key, doc, range,
      prefix: full.slice(0, start), suffix: full.slice(start + expected.length),
      current, before: state?.before ?? current, solution, blocked, approved
    };
    if (!approved) write(path.join(root, '.trecho/active.json'), { taskId: task.id, index });
    const editor = await vscode.window.showTextDocument(doc, {
      selection: new vscode.Range(range.start, range.start),
      preview: false
    });
    editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    questionIndex = 0;
    detailsVisible = false;
    finalQuestionVisible = false;
    decorate();
    await vscode.commands.executeCommand('trecho.guide');
  }
  async function report(index) {
    const root = await selectRoot();
    if (!root) return;
    const task = taskAt(root);
    if (!task) {
      void vscode.window.showInformationMessage('Nenhuma tarefa Trecho aberta. Use Iniciar Trecho na barra inferior.');
      return;
    }
    if (Number.isInteger(index)) return open(root, task, index);
    const firstPending = task.steps.findIndex((_, i) => !stateAt(root, task, i).approved);
    const choices = task.steps.map((step, i) => {
      const { state, review, approved } = stateAt(root, task, i);
      const available = i === firstPending || (approved && lessonTask(task));
      return {
        label: `${approved ? '$(check)' : available ? '$(edit)' : '$(lock)'} ${step.title || step.file}`,
        description: `${step.file}:${state?.line ?? step.line}`,
        detail: matches(review, state) ? review.feedback :
          available ? (step.criteria || 'Pronto para editar') : 'Aguarde a etapa anterior',
        index: i, available
      };
    });
    const selected = await vscode.window.showQuickPick(choices, {
      title: task.title || 'Trecho', placeHolder: task.report || 'Escolha uma etapa',
      matchOnDescription: true, matchOnDetail: true
    });
    if (selected?.available) await open(root, task, selected.index);
  }
  async function saved(doc) {
    if (!active || doc.uri.toString() !== active.doc.uri.toString()) return;
    if (taskAt(active.root)?.id !== active.task.id) {
      active = undefined;
      decorate();
      return;
    }
    if (lessonTask(active.task)) {
      await autoOpen(active.root);
      return;
    }
    const full = doc.getText();
    if (!full.startsWith(active.prefix) || !full.endsWith(active.suffix) ||
        full.length < active.prefix.length + active.suffix.length) {
      void vscode.window.showWarningMessage(
        'Trecho: o arquivo também mudou fora das linhas marcadas. Peça à IA para atualizar o relatório.'
      );
      return;
    }
    const end = full.length - active.suffix.length;
    const after = normalize(full.slice(active.prefix.length, end));
    if (after === active.current) return;
    if (stateAt(active.root, active.task, active.index).approved) {
      void vscode.window.showWarningMessage('Trecho: esta etapa já foi aprovada. Abra o relatório para continuar.');
      return;
    }
    active.range = new vscode.Range(doc.positionAt(active.prefix.length), doc.positionAt(end));
    active.current = after;
    write(path.join(active.root, '.trecho', `edit-${active.key}.json`), {
      revision: randomUUID(), line: active.range.start.line + 1,
      before: active.before, after
    });
    write(path.join(active.root, '.trecho/active.json'), { taskId: active.task.id, index: active.index });
    decorate();
    await vscode.commands.executeCommand('trecho.guide');
  }
  function diagnostics(doc) {
    return vscode.languages.getDiagnostics(doc.uri) ?? [];
  }
  function diagnosticId(item) {
    return JSON.stringify([String(item.source ?? ''), String(item.code?.value ?? item.code ?? ''), item.message]);
  }
  async function startLocal(root) {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.uri.scheme !== 'file') {
      throw new Error('Abra um arquivo do projeto para praticar sem IA.');
    }
    const doc = editor.document;
    const realRoot = fs.realpathSync(root);
    const file = fs.realpathSync(doc.uri.fsPath);
    const relative = path.relative(realRoot, file);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('O arquivo aberto precisa estar dentro da pasta escolhida.');
    }
    if (doc.isDirty) throw new Error('Salve o arquivo antes de iniciar a prática.');
    const issues = diagnostics(doc).filter(item => item.severity <= vscode.DiagnosticSeverity.Warning);
    const currentBlock = active?.doc.uri.toString() === doc.uri.toString() ? blockIn(doc) : undefined;
    let chosen;
    let objective;
    if (issues.length) {
      const options = issues.map((item, index) => ({
        label: `Linha ${item.range.start.line + 1}: ${item.message.slice(0, 90)}`,
        description: item.source || 'Diagnóstico do VS Code',
        detail: 'Praticar uma correção indicada pelo editor', index
      }));
      if (currentBlock || !editor.selection.isEmpty) options.push({
        label: '$(edit) Usar o trecho marcado com meu objetivo',
        detail: 'Praticar sem depender de um aviso do editor', own: true
      });
      const picked = await vscode.window.showQuickPick(options, {
        title: 'Praticar sem IA', placeHolder: 'Escolha um aviso ou use o trecho marcado'
      });
      if (!picked) return;
      if (!picked.own) chosen = issues[picked.index];
    }
    if (!chosen) {
      if (editor.selection.isEmpty && !currentBlock) {
        throw new Error('Este arquivo não tem um trecho selecionado. Selecione algumas linhas e tente de novo.');
      }
      objective = await vscode.window.showInputBox({
        title: 'Praticar sem IA', prompt: 'Que comportamento você quer corrigir neste trecho?',
        placeHolder: 'Ex.: rejeitar datas com ano zero', ignoreFocusOut: true
      });
      if (!objective?.trim()) return;
    }
    const existing = taskAt(root);
    if (existing && existing.steps.some((_, index) => !stateAt(root, existing, index).approved)) {
      const replace = await vscode.window.showWarningMessage(
        'Há uma tarefa Trecho em andamento nesta pasta. Substituir por esta prática?',
        { modal: true }, 'Substituir tarefa'
      );
      if (replace !== 'Substituir tarefa') return;
    }
    const from = chosen ? chosen.range.start.line : editor.selection.isEmpty
      ? currentBlock.range.start.line : editor.selection.start.line;
    const to = chosen ? chosen.range.end.line : editor.selection.isEmpty
      ? currentBlock.range.end.line : editor.selection.end.line;
    const first = Math.max(0, from - (chosen ? 1 : 0));
    const last = Math.min(doc.lineCount - 1, to + (chosen ? 1 : 0));
    if (last - first > 19) throw new Error('Selecione no máximo 20 linhas para esta prática.');
    const lines = normalize(doc.getText()).split('\n');
    const original = lines.slice(first, last + 1).join('\n');
    let hint = objective?.trim();
    if (chosen) {
      hint = chosen.message;
      try {
        const actions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', doc.uri, chosen.range, vscode.CodeActionKind.QuickFix);
        const useful = actions?.find(action => action.title && !/disable|ignore|suppress|desativ|ignorar/i.test(action.title));
        if (useful) hint = `${chosen.message} Direção sugerida pelo editor: ${useful.title}.`;
      } catch { /* Algumas extensões não oferecem correções rápidas. */ }
    }
    const title = chosen ? `Investigar problema na linha ${from + 1}` : objective.trim().slice(0, 80);
    const task = {
      id: randomUUID(), owner: { provider: 'local', session: null }, title,
      report: chosen ? `Problema apontado pelo VS Code: ${chosen.message}` : `Objetivo definido por você: ${objective.trim()}`,
      steps: [{
        title, file: relative.replaceAll(path.sep, '/'), line: first + 1, original,
        criteria: chosen ? 'O problema apontado pelo VS Code desaparece após salvar, sem novos erros neste bloco.'
          : `Confira manualmente se o trecho atende ao objetivo: ${objective.trim()}`,
        hint, questions: [
          'Que entrada ou condição faz este problema aparecer?',
          'Qual é a menor mudança que resolve a causa, em vez de apenas esconder o aviso?',
          'Como você pode testar o caso corrigido e um caso que já funcionava?'
        ],
        ...(chosen ? {
          diagnostic: diagnosticId(chosen),
          existingErrors: issues.filter(item => item.severity === vscode.DiagnosticSeverity.Error &&
            item.range.start.line >= first && item.range.start.line <= last).map(diagnosticId)
        } : {})
      }]
    };
    write(path.join(root, '.trecho/task.json'), task);
    await open(root, task, 0);
  }
  context.subscriptions.push(vscode.commands.registerCommand('trecho.guide', guarded(async () => {
    if (!active) throw new Error('Abra uma etapa para ver o guia.');
    const block = blockIn(active.doc);
    if (!block) throw new Error('O trecho mudou fora das linhas marcadas. Reabra a etapa.');
    const cursor = new vscode.Range(block.range.start, block.range.start);
    const editor = await vscode.window.showTextDocument(active.doc, { selection: cursor, preview: false });
    editor.revealRange(block.range, vscode.TextEditorRevealType.InCenter);
    await vscode.commands.executeCommand('editor.action.showHover');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.reflect', guarded(async () => {
    await vscode.commands.executeCommand('trecho.guide');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.nextQuestion', guarded(async () => {
    if (!active) throw new Error('Abra uma etapa para ver as perguntas.');
    questionIndex = (questionIndex + 1) % questionsFor(active.step).length;
    await vscode.commands.executeCommand('trecho.guide');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.toggleDetails', guarded(async () => {
    if (!active) throw new Error('Abra uma etapa para ver a dica.');
    detailsVisible = !detailsVisible;
    await vscode.commands.executeCommand('trecho.guide');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.hypothesis', guarded(async () => {
    if (!active) throw new Error('Abra uma etapa para anotar sua hipótese.');
    const lesson = active;
    const answer = await vscode.window.showInputBox({
      title: 'Sua ideia',
      prompt: lessonTask(lesson.task) ? questionsFor(lesson.step)[questionIndex] : 'O que você pretende mudar e por quê?',
      ignoreFocusOut: true
    });
    if (!answer?.trim() || active !== lesson) return;
    write(path.join(lesson.root, '.trecho', `reflection-${lesson.key}.json`), {
      taskId: lesson.task.id, answer: answer.trim()
    });
    await vscode.commands.executeCommand('trecho.guide');
  })));
  async function openAssistant(provider) {
    const command = provider === 'claude' ? 'claude-vscode.focus' : 'chatgpt.openSidebar';
    try { await vscode.commands.executeCommand(command); }
    catch { void vscode.window.showWarningMessage('Trecho: abra o chat do assistente escolhido no VS Code.'); }
  }
  context.subscriptions.push(vscode.commands.registerCommand('trecho.implement', guarded(async () => {
    if (!active || !lessonTask(active.task)) throw new Error('Comece uma etapa de estudo com Codex ou Claude.');
    const lesson = active;
    const { root, task, index, doc, key } = lesson;
    if (taskAt(root)?.id !== task.id) throw new Error('Abra a etapa atual do Trecho.');
    const block = blockIn(doc);
    if (doc.isDirty || !block || block.text !== lesson.before) {
      throw new Error('O trecho mudou. Peça à IA para preparar a etapa com o código atual.');
    }
    const { request, solution, blocked } = stateAt(root, task, index);
    if (solution) throw new Error('A etapa já tem uma solução. Abra o guia para ver a mudança.');
    const nextRequest = request && !blocked ? request : {
      revision: randomUUID(), line: block.range.start.line + 1, before: block.text,
      documentHash: hash(normalize(doc.getText())), fileHash: hash(fs.readFileSync(doc.uri.fsPath))
    };
    if (nextRequest !== request) write(path.join(root, requestFile(key)), nextRequest);
    lesson.blocked = undefined;
    decorate();
    await vscode.env.clipboard.writeText(`trecho implementar ${nextRequest.revision}`);
    await openAssistant(task.owner.provider);
    void vscode.window.showInformationMessage('Pedido copiado. Cole e envie no mesmo chat da tarefa.');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.finalQuestion', guarded(async () => {
    if (guidePhase().kind !== 'solution') return;
    finalQuestionVisible = true;
    detailsVisible = false;
    await vscode.commands.executeCommand('trecho.guide');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.finishLesson', guarded(async () => {
    if (guidePhase().kind !== 'solution') return;
    const { root, key, solution } = active;
    write(path.join(root, reviewFile(key)), {
      revision: solution.revision, result: 'approved', feedback: solution.explanation
    });
    await autoOpen(root);
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.copyReview', guarded(async () => {
    if (!active || localTask(active.task)) throw new Error('Esta etapa usa a conferência local.');
    await vscode.env.clipboard.writeText('ajustei');
    await openAssistant(active.task.owner?.provider);
    void vscode.window.showInformationMessage('“ajustei” copiado. Cole e envie no mesmo chat da tarefa.');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.local', guarded(async () => {
    const root = await selectRoot();
    if (root) await startLocal(root);
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.menu', guarded(async () => {
    const choices = active ? [
      { label: '$(lightbulb) Voltar ao guia', description: 'Continuar a etapa marcada', command: 'trecho.guide' },
      { label: '$(edit) Anotar minha ideia', description: 'Registrar sua hipótese antes de editar', command: 'trecho.hypothesis' },
      { label: '$(list-unordered) Ver etapas', description: 'Abrir a tarefa atual', command: 'trecho.report' },
      { label: '$(diff) Comparar alterações', description: 'Ver antes e depois', command: 'trecho.diff' }
    ] : [];
    choices.push(
      { label: '$(edit) Praticar sem IA',
        description: 'Usar um aviso do VS Code ou escolher linhas', command: 'trecho.local' },
      { label: '$(comment-discussion) Estudar com Codex',
        description: 'Tarefa real ou LeetCode', command: 'trecho.start', provider: 'codex' },
      { label: '$(comment-discussion) Estudar com Claude Code',
        description: 'Tarefa real ou LeetCode', command: 'trecho.start', provider: 'claude' }
    );
    const choice = await vscode.window.showQuickPick(choices, {
      title: 'Trecho', placeHolder: active ? 'O que você quer fazer agora?' : 'Escolha como começar'
    });
    if (choice) await vscode.commands.executeCommand(choice.command, choice.provider);
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.reviewLocal', guarded(async () => {
    if (!active || !localTask(active.task)) throw new Error('Abra uma etapa criada em “Praticar sem IA”.');
    const { state } = stateAt(active.root, active.task, active.index);
    if (!state || state.after === state.before) throw new Error('Faça uma alteração e salve o arquivo antes de conferir.');
    let feedback;
    let result;
    if (active.step.diagnostic) {
      const current = diagnostics(active.doc);
      const block = blockIn(active.doc);
      if (!block) throw new Error('O trecho mudou fora das linhas marcadas. Salve ou reabra a etapa.');
      const withinBlock = item => item.range.start.line >= block.range.start.line &&
        item.range.start.line <= block.range.end.line;
      const same = current.find(item => withinBlock(item) && diagnosticId(item) === active.step.diagnostic);
      const existingErrors = new Set(active.step.existingErrors ?? []);
      const newError = current.find(item => item.severity === vscode.DiagnosticSeverity.Error &&
        withinBlock(item) && !existingErrors.has(diagnosticId(item)));
      result = same || newError ? 'retry' : 'approved';
      feedback = same ? `O aviso ainda aparece na linha ${same.range.start.line + 1}: ${same.message}`
        : newError ? `Apareceu um erro no bloco: ${newError.message}`
          : 'O aviso desapareceu e não há novos erros no bloco. Confira também o comportamento em execução.';
    } else {
      const choice = await vscode.window.showQuickPick([
        { label: 'Ainda preciso ajustar', result: 'retry' },
        { label: 'Testei o objetivo e funcionou', result: 'approved' }
      ], { title: 'Autoavaliação', placeHolder: active.step.criteria });
      if (!choice) return;
      result = choice.result;
      feedback = result === 'approved' ? 'Etapa concluída por autoavaliação. O Trecho não executou testes.'
        : 'Continue ajustando e confira novamente.';
    }
    write(path.join(active.root, reviewFile(active.key)), { revision: state.revision, result, feedback });
    if (result === 'approved') {
      void vscode.window.showInformationMessage(`Trecho: ${feedback}`);
      await autoOpen(active.root);
    } else await vscode.commands.executeCommand('trecho.guide');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.setup', guarded(async () => {
    const root = await selectRoot();
    if (!root) return;
    register(root);
    void vscode.window.showInformationMessage('Trecho configurado. Abra o menu Iniciar Trecho para estudar.');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.start', guarded(async provider => {
    const root = await selectRoot();
    if (!root) return;
    const choice = provider === 'codex' ? 'Iniciar com Codex' : provider === 'claude'
      ? 'Iniciar com Claude Code' : await vscode.window.showInformationMessage(
      'Como você quer praticar com o Trecho?',
      'Iniciar com Codex',
      'Iniciar com Claude Code',
      'Praticar sem IA'
    );
    if (!choice) return;
    if (choice === 'Praticar sem IA') return startLocal(root);
    register(root);
    const prompt = 'modo estudo trecho: use a tarefa real ou o desafio de LeetCode desta conversa. Mostre a primeira pergunta junto ao código e espere meu pedido de implementação.';
    await vscode.env.clipboard.writeText(prompt);
    await openAssistant(choice === 'Iniciar com Codex' ? 'codex' : 'claude');
    void vscode.window.showInformationMessage('Mensagem pronta. Cole no mesmo chat e envie.');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.report', guarded(report)));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.diff', guarded(async () => {
    if (!active) throw new Error('Abra uma etapa antes de comparar as alterações.');
    const fileName = path.basename(active.doc.uri.fsPath);
    const originalUri = vscode.Uri.from({
      scheme: 'trecho-original', path: `/${active.key}/${fileName}`
    });
    const eol = active.doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    snapshots.set(originalUri.toString(),
      active.prefix + active.before.replaceAll('\n', eol) + active.suffix);
    await vscode.commands.executeCommand(
      'vscode.diff', originalUri, active.doc.uri,
      `Trecho: antes e depois — ${fileName}`, { preview: true, selection: active.range }
    );
  })));
  context.subscriptions.push(vscode.window.registerUriHandler({
    handleUri: guarded(async uri => {
      if (uri.path === '/report') return report();
      const step = /^\/step\/(\d+)$/.exec(uri.path);
      if (step) return report(Number(step[1]) - 1);
    })
  }));
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(guarded(saved)));
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(event => {
    if (active && event.document.uri.toString() === active.doc.uri.toString()) {
      decorate();
      if (lessonTask(active.task) && !event.document.isDirty) void autoOpen(active.root, true);
    }
  }));
  context.subscriptions.push(vscode.window.onDidChangeVisibleTextEditors(decorate));
  const watchers = new Map();
  const opening = new Set();
  const autoOpen = guarded(async (root, quiet = false) => {
    if (opening.has(root)) return;
    const task = taskAt(root);
    if (!task) return;
    const next = task.steps.findIndex((_, index) => !stateAt(root, task, index).approved);
    if (next < 0) {
      if (active?.root === root) {
        active = undefined;
        decorate();
        void vscode.window.showInformationMessage('Trecho: tarefa concluída.');
      }
      return;
    }
    const sameStep = active?.root === root && active.task.id === task.id && active.index === next;
    if (sameStep) {
      if (!lessonTask(task)) return;
      const { solution, blocked } = stateAt(root, task, next);
      if (blocked && blocked.revision !== active.blocked?.revision) {
        active.blocked = blocked;
        decorate();
        await vscode.commands.executeCommand('trecho.guide');
      }
      if (!solution || active.solution?.revision === solution.revision) return;
    }
    opening.add(root);
    try { await open(root, task, next, quiet); }
    finally { opening.delete(root); }
  });
  async function watch(root) {
    if (watchers.has(root)) return;
    const updated = register(root);
    if (updated) {
      void vscode.window.showInformationMessage(
        'Trecho conectou este projeto ao Codex e ao Claude Code. Na primeira conversa, aprove o hook se o assistente solicitar.'
      );
    }
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(root, '.trecho/*.json')
    );
    const onChange = uri => {
      const name = path.basename(uri.fsPath);
      if (name === 'task.json' || name.startsWith('review-')) void autoOpen(root);
      if (name.startsWith('solution-')) void autoOpen(root, true);
    };
    watcher.onDidCreate(onChange);
    watcher.onDidChange(onChange);
    watcher.onDidDelete(onChange);
    watchers.set(root, watcher);
    await autoOpen(root);
  }
  const syncFolders = guarded(async () => {
    const roots = new Set((vscode.workspace.workspaceFolders ?? [])
      .filter(folder => folder.uri.scheme === 'file')
      .map(folder => folder.uri.fsPath));
    for (const [root, watcher] of watchers) {
      if (!roots.has(root)) {
        watcher.dispose();
        watchers.delete(root);
        if (active?.root === root) {
          active = undefined;
          decorate();
        }
      }
    }
    for (const root of roots) await watch(root);
  });
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(syncFolders));
  context.subscriptions.push({ dispose: () => {
    for (const watcher of watchers.values()) watcher.dispose();
  } });
  decorate();
  void syncFolders();
}

module.exports = { activate };
