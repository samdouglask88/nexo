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
  const pendingText = vscode.window.createTextEditorDecorationType({ opacity: '0', color: 'transparent' });
  const erasedText = vscode.window.createTextEditorDecorationType({});
  const writingCursor = vscode.window.createTextEditorDecorationType({
    before: { contentText: '▏', color: new vscode.ThemeColor('editorCursor.foreground'), width: '0px' }
  });
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  const diffStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
  const codeLensChanged = new vscode.EventEmitter();
  const snapshotChanged = new vscode.EventEmitter();
  const snapshots = new Map();
  context.subscriptions.push(...Object.values(frame), ...Object.values(changeMarks), addedLine, pendingText, erasedText,
    writingCursor, status, diffStatus, codeLensChanged, snapshotChanged);
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('trecho-original', {
    onDidChange: snapshotChanged.event,
    provideTextDocumentContent(uri) {
      const content = snapshots.get(uri.toString());
      if (content === undefined) throw new Error('O original desta etapa não está mais disponível.');
      return content;
    }
  }));
  context.subscriptions.push(vscode.workspace.onDidCloseTextDocument(doc => {
    if (doc.uri.scheme === 'trecho-original') snapshots.delete(doc.uri.toString());
    if (following?.demo && following.doc.uri.toString() === doc.uri.toString()) {
      stopFollowing();
    }
  }));
  let active;
  let following;
  let followOpening;
  let writing;
  let demoTimer;
  const followRequest = '.trecho/nexo-follow.json';
  const followReady = '.trecho/nexo-follow-ready.json';
  const followCapability = '.trecho/nexo-editor.json';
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

  const guideId = 'trecho.guideView';
  const guideNonce = randomUUID();
  const guideCommands = [
    'trecho.menu', 'trecho.report', 'trecho.reveal', 'trecho.toggleMarking', 'trecho.nextQuestion',
    'trecho.toggleDetails', 'trecho.hypothesis', 'trecho.reviewLocal', 'trecho.copyReview',
    'trecho.implement', 'trecho.diff', 'trecho.finalQuestion', 'trecho.finishLesson', 'trecho.stopFollow',
    'trecho.finishWriting', 'trecho.demo'
  ];
  let guideView;
  let markingVisible = context.workspaceState?.get('trecho.markingVisible', true) ?? true;
  const showsMarking = () => following?.visible ?? markingVisible;

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function renderGuide() {
    if (!guideView) return;
    const action = (label, command, primary = false) =>
      '<a' + (primary ? ' class="primary"' : '') + ' href="command:' + command + '">' + label + '</a>';
    const paragraph = value => '<p>' + escapeHtml(value) + '</p>';
    let body;
    if (following) {
      body = '<h2>' + escapeHtml(following.title) + '</h2>' +
        paragraph(writing ? (writing.phase === 'erasing' ? 'Apagando o código antigo.' : 'Escrevendo o código novo.') :
          'O contorno marca o bloco planejado. As linhas novas ou alteradas recebem + e as removidas recebem −.') +
        (writing ? action('Mostrar tudo agora', 'trecho.finishWriting') : '') +
        action('Ver antes e depois', 'trecho.diff', true) +
        '<footer>' + action('Ir ao bloco', 'trecho.reveal') +
        action(showsMarking() ? 'Ocultar marcação' : 'Mostrar marcação', 'trecho.toggleMarking') +
        action('Parar de acompanhar', 'trecho.stopFollow') + '</footer>';
    } else if (!active) {
      body = '<h2>Nenhum trecho marcado</h2><p>Para estudar uma tarefa com a IA, chame o Nexo no chat.</p>' +
        action('Testar efeito de escrita', 'trecho.demo', true) +
        action('Abrir opções da extensão', 'trecho.menu');
    } else {
      const { step, task, index, solution, blocked } = active;
      const phase = guidePhase();
      const questions = questionsFor(step);
      const question = questions[questionIndex % questions.length];
      body = '<p class="meta">Etapa ' + (index + 1) + ' de ' + task.steps.length + '</p>' +
        '<h2>' + escapeHtml(step.title || 'Etapa atual') + '</h2>';
      if (phase.kind === 'solution') {
        if (finalQuestionVisible) {
          body += '<h3>Pergunta final</h3>' + paragraph(solution.question);
          if (detailsVisible) body += paragraph(solution.answer);
          else body += action('Ver resposta', 'trecho.toggleDetails');
          body += action('Concluir etapa', 'trecho.finishLesson', true);
        } else {
          body += '<h3>O que mudou</h3>' + paragraph(solution.explanation) +
            action('Ver antes e depois', 'trecho.diff', true) + action('Pergunta final', 'trecho.finalQuestion');
        }
      } else if (phase.kind === 'waiting') {
        body += paragraph(blocked?.explanation || 'Cole o pedido no chat da tarefa. A comparação fica disponível quando a IA termina.') +
          action('Copiar pedido novamente', 'trecho.implement', true);
      } else if (phase.kind === 'saved') {
        body += '<p>Alteração salva.</p>' + (localTask(task)
          ? action('Conferir agora', 'trecho.reviewLocal', true)
          : action('Copiar “ajustei” para o chat', 'trecho.copyReview', true));
      } else if (phase.kind === 'outdated') {
        body += '<p>O trecho mudou desde o começo da etapa.</p>' + action('Ver etapas', 'trecho.report', true);
      } else if (phase.kind === 'editing') {
        body += '<p>Salve o arquivo para conferir a alteração.</p>';
      } else if (phase.kind === 'retry') {
        body += '<h3>O que falta ajustar</h3>' + paragraph(phase.review.feedback);
      } else {
        body += '<h3>Pergunta para pensar</h3>' + paragraph(question);
        if (detailsVisible) {
          if (step.criteria) body += '<h3>O que precisa funcionar</h3>' + paragraph(step.criteria);
          if (step.hint || !step.criteria) body += '<h3>Dica</h3>' +
            paragraph(step.hint || 'Pense em um exemplo que reproduza o problema.');
        }
        body += lessonTask(task)
          ? action('Implementar com IA', 'trecho.implement', true)
          : action('Ir ao trecho marcado', 'trecho.reveal', true);
        body += action(detailsVisible ? 'Ocultar detalhes' : 'Ver dica e critérios', 'trecho.toggleDetails') +
          action('Anotar minha ideia', 'trecho.hypothesis');
        if (questions.length > 1) body += action('Outra pergunta', 'trecho.nextQuestion');
      }
      body += '<footer>' +
        action(markingVisible ? 'Ocultar marcação' : 'Mostrar marcação', 'trecho.toggleMarking') +
        action('Mais opções', 'trecho.menu') + '</footer>';
    }
    const html = `<!doctype html>
<html lang="pt-BR">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${guideNonce}'">
<style nonce="${guideNonce}">
  body { padding: 12px 16px 16px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); line-height: 1.5; overflow-wrap: anywhere; }
  h2 { font-size: 15px; line-height: 1.35; margin: 0 0 12px; }
  h3 { font-size: inherit; margin: 12px 0 4px; }
  p { margin: 0 0 10px; white-space: pre-wrap; }
  .meta { color: var(--vscode-descriptionForeground); margin-bottom: 4px; }
  a { color: var(--vscode-textLink-foreground); display: block; padding: 4px 0; }
  a:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  a.primary { border-radius: 4px; padding: 6px 8px; margin: 8px 0 4px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); text-align: center; text-decoration: none; }
  a.primary:hover { background: var(--vscode-button-hoverBackground); }
  footer { border-top: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-widget-border)); margin-top: 12px; padding-top: 6px; }
</style>
<main>${body}</main>
</html>`;
    if (guideView.webview.html !== html) guideView.webview.html = html;
  }

  context.subscriptions.push(vscode.window.registerWebviewViewProvider(guideId, {
    resolveWebviewView(view) {
      guideView = view;
      view.webview.options = { enableCommandUris: guideCommands, localResourceRoots: [] };
      view.onDidDispose(() => { if (guideView === view) guideView = undefined; });
      renderGuide();
    }
  }));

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
  function blockIn(doc, target = active) {
    if (!target) return undefined;
    const full = doc.getText();
    if (!full.startsWith(target.prefix) || !full.endsWith(target.suffix) ||
        full.length < target.prefix.length + target.suffix.length) return undefined;
    const end = full.length - target.suffix.length;
    return {
      range: new vscode.Range(doc.positionAt(target.prefix.length), doc.positionAt(end)),
      text: normalize(full.slice(target.prefix.length, end))
    };
  }
  function markedBlock(doc, target) {
    if (!target || doc.uri.toString() !== target.doc.uri.toString()) return undefined;
    const block = blockIn(doc, target);
    if (block || target !== following) return block;
    const full = doc.getText();
    return {
      range: new vscode.Range(doc.positionAt(0), doc.positionAt(full.length)),
      text: normalize(full), fileDiff: true
    };
  }
  function changesFor(target, block) {
    return lineChanges(block.fileDiff ? normalize(target.fullBefore) : target.before, block.text);
  }
  function writingEditors(doc) {
    return vscode.window.visibleTextEditors.filter(editor => editor.document.uri.toString() === doc.uri.toString());
  }
  function finishWriting() {
    if (!writing) return;
    const current = writing;
    writing = undefined;
    clearTimeout(current.timer);
    for (const editor of writingEditors(current.doc)) {
      editor.setDecorations(pendingText, []);
      editor.setDecorations(erasedText, []);
      editor.setDecorations(writingCursor, []);
    }
    current.resolve();
  }
  function animateFollowEdit(doc) {
    if (doc.isDirty) {
      finishWriting();
      return;
    }
    const before = following.lastText;
    const after = normalize(doc.getText());
    if (before === after) return;
    following.lastText = after;
    finishWriting();
    if (!showsMarking() || !writingEditors(doc).length ||
        !vscode.workspace.getConfiguration('trecho').get('animateChanges', true) ||
        vscode.workspace.getConfiguration('workbench').get('reduceMotion') === 'on' ||
        vscode.workspace.getConfiguration('editor').get('accessibilitySupport') === 'on') return;

    const changes = lineChanges(before, after);
    if (changes.added.length + changes.removed.length > 80) return;
    const removedAt = new Map();
    for (const removal of changes.removed) {
      if (!removedAt.has(removal.at)) removedAt.set(removal.at, []);
      removedAt.get(removal.at).push(removal.text);
    }
    const spans = [];
    const deletions = new Map();
    function addDeletion(line, column, chars) {
      if (!chars.length) return;
      const at = Math.min(line, doc.lineCount - 1);
      const key = at + ':' + column;
      const entry = deletions.get(key) ?? { line: at, column, chars: [] };
      if (entry.chars.length) entry.chars.push(' ', '·', ' ');
      entry.chars.push(...chars.slice(0, 140));
      deletions.set(key, entry);
    }
    let total = 0;
    for (const line of changes.added) {
      const text = doc.lineAt(line).text;
      if (text.length > 10000) return;
      const previous = removedAt.get(line)?.shift() ?? '';
      const oldChars = Array.from(previous);
      const newChars = Array.from(text);
      let first = 0;
      let last = newChars.length;
      let oldEnd = oldChars.length;
      while (first < last && first < oldEnd && newChars[first] === oldChars[first]) first++;
      while (first < last && first < oldEnd && newChars[last - 1] === oldChars[oldEnd - 1]) {
        last--;
        oldEnd--;
      }
      const offset = [newChars.slice(0, first).join('').length];
      addDeletion(line, offset[0], oldChars.slice(first, oldEnd));
      for (let index = first; index < last; index++) offset.push(offset.at(-1) + newChars[index].length);
      if (offset.length < 2) continue;
      spans.push({ line, offset, from: total });
      total += offset.length - 1;
    }
    for (const [line, texts] of removedAt) {
      for (const text of texts) addDeletion(line, 0, Array.from(text.slice(0, 140)));
    }
    const erasures = Array.from(deletions.values());
    if (!total && !erasures.length) return;
    let resolve;
    const done = new Promise(complete => { resolve = complete; });
    const job = { doc, timer: undefined, done, resolve, phase: erasures.length ? 'erasing' : 'writing' };
    writing = job;
    const started = Date.now();
    const eraseDuration = erasures.length ? 1000 : 0;
    const typeDuration = total ? Math.min(2800, Math.max(1150, total * 37)) : 0;
    const editors = writingEditors(doc);
    for (const editor of editors) {
      if (editor.selection?.isEqual?.(following.selection)) {
        const start = editor.selection.start;
        editor.selection = new vscode.Selection(start, start);
      }
    }
    const editor = vscode.window.activeTextEditor;
    const firstLine = Math.min(spans[0]?.line ?? Infinity, erasures[0]?.line ?? Infinity);
    if (editors.includes(editor) && !editor.visibleRanges?.some(range =>
      range.start.line <= firstLine && firstLine <= range.end.line)) {
      editor.revealRange(doc.lineAt(firstLine).range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }

    function frame() {
      if (writing !== job) return;
      const elapsed = Date.now() - started;
      const editors = writingEditors(doc);
      if (!editors.length || elapsed >= eraseDuration + typeDuration) {
        finishWriting();
        decorate();
        return;
      }
      const erasing = elapsed < eraseDuration;
      if (!erasing && job.phase === 'erasing') {
        job.phase = 'writing';
        decorate();
      }
      const revealed = erasing ? 0 : Math.floor(total * (elapsed - eraseDuration) / typeDuration);
      const hidden = [];
      let cursor;
      for (const span of spans) {
        const remainingFrom = Math.max(0, revealed - span.from);
        if (remainingFrom >= span.offset.length - 1) continue;
        const start = new vscode.Position(span.line, span.offset[remainingFrom]);
        const end = new vscode.Position(span.line, span.offset.at(-1));
        cursor ??= new vscode.Range(start, new vscode.Position(span.line, span.offset[remainingFrom + 1]));
        hidden.push(new vscode.Range(start, end));
      }
      const oldText = erasing ? erasures.flatMap(({ line, column, chars }) => {
        const progress = Math.max(0, (elapsed - 220) / (eraseDuration - 220));
        const remaining = Math.ceil(chars.length * (1 - progress));
        if (!remaining) return [];
        const text = doc.lineAt(line).text;
        const start = new vscode.Position(line, column);
        const hasNext = column < text.length;
        const nextWidth = hasNext && text.codePointAt(column) > 0xffff ? 2 : 1;
        const anchor = hasNext
          ? new vscode.Range(start, new vscode.Position(line, column + nextWidth))
          : new vscode.Range(new vscode.Position(line, Math.max(0, column - 1)), start);
        return [{
          range: anchor,
          renderOptions: { [hasNext ? 'before' : 'after']: {
            contentText: chars.slice(0, remaining).join('') + '▏',
            color: new vscode.ThemeColor('editor.foreground'),
            backgroundColor: new vscode.ThemeColor('diffEditor.removedTextBackground')
          } }
        }];
      }) : [];
      for (const editor of editors) {
        editor.setDecorations(pendingText, hidden);
        editor.setDecorations(erasedText, oldText);
        editor.setDecorations(writingCursor, cursor && !erasing ? [cursor] : []);
      }
      job.timer = setTimeout(frame, 25);
    }
    frame();
  }
  function deletionAnchor(block, relative, doc) {
    const count = block.text ? block.text.replace(/\n$/, '').split('\n').length : 0;
    return Math.min(doc.lineCount - 1,
      block.range.start.line + Math.min(relative, Math.max(0, count - 1)));
  }
  context.subscriptions.push(vscode.languages.registerCodeLensProvider([{ scheme: 'file' }, { scheme: 'trecho-original' }], {
    onDidChangeCodeLenses: codeLensChanged.event,
    provideCodeLenses(doc) {
      const target = following || active;
      const block = showsMarking() ? markedBlock(doc, target) : undefined;
      if (!block) return [];
      const changes = changesFor(target, block);
      const at = block.fileDiff
        ? Math.min(changes.added[0] ?? doc.lineCount - 1, changes.removed[0]?.at ?? doc.lineCount - 1)
        : block.range.start.line;
      const position = new vscode.Position(Math.min(at, doc.lineCount - 1), 0);
      const range = new vscode.Range(position, position);
      const lenses = [new vscode.CodeLens(range, {
        title: following ? 'Nexo · Acompanhar mudança' : 'Trecho · Ver ações',
        command: 'trecho.guide'
      })];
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
  function decorate() {
    const target = following || active;
    const current = target && markedBlock(target.doc, target);
    const changes = current ? changesFor(target, current) : { added: [], removed: [] };
    for (const editor of vscode.window.visibleTextEditors) {
      const segments = { single: [], top: [], middle: [], bottom: [] };
      const markers = { added: [], removed: [], unchanged: [] };
      const inserted = [];
      const block = showsMarking() && current && editor.document.uri.toString() === target.doc.uri.toString()
        ? current : undefined;
      if (block) {
        const first = block.range.start.line;
        const last = block.range.end.character === 0 && block.range.end.line > first
          ? block.range.end.line - 1 : block.range.end.line;
        for (let line = first; !block.fileDiff && line <= last; line++) {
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
        for (let line = first; !block.fileDiff && line <= last; line++) {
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
    const phase = following ? 'idle' : guidePhase().kind;
    const next = phase === 'solution' ? 'Ver solução' : phase === 'waiting' ? 'Pedido à IA'
      : phase === 'saved' ? (localTask(active.task) ? 'Conferir' : 'Voltar ao chat')
      : phase === 'editing' ? 'Salvar' : phase === 'retry' ? 'Tentar de novo'
        : phase === 'outdated' ? 'Reabrir etapa' : 'Ver ações';
    status.text = following ? (writing ? (writing.phase === 'erasing' ? '$(edit) Nexo · Apagando' : '$(edit) Nexo · Escrevendo')
      : (changes.added.length || changes.removed.length) ? '$(diff) Nexo · Ver mudanças' : '$(eye) Nexo · Bloco marcado')
      : active ? `$(lightbulb) Trecho ${active.index + 1}/${active.task.steps.length} · ${next}`
      : '$(play) Iniciar Trecho';
    status.command = target ? 'trecho.guide' : 'trecho.menu';
    status.tooltip = target ? 'Abrir ações do trecho na barra lateral'
      : 'Iniciar prática com IA ou sem IA';
    status.show();
    if (target && (changes.added.length || changes.removed.length)) {
      diffStatus.text = `$(diff) +${changes.added.length} -${changes.removed.length}`;
      diffStatus.tooltip = changes.added.length || changes.removed.length
        ? 'Comparar esta etapa com o código original'
        : 'Nenhuma alteração ainda. Clique para abrir a comparação.';
      diffStatus.command = 'trecho.diff';
      diffStatus.show();
    } else diffStatus.hide();
    renderGuide();
  }
  async function open(root, task, index, quiet = false, reveal = true) {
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
    questionIndex = 0;
    detailsVisible = false;
    finalQuestionVisible = false;
    decorate();
    if (reveal) await revealBlock(doc, range);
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
    if (following?.doc.uri.toString() === doc.uri.toString()) {
      animateFollowEdit(doc);
      decorate();
      return;
    }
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
  async function revealBlock(doc, range, select = false) {
    const selection = select ? range : new vscode.Range(range.start, range.start);
    const editor = await vscode.window.showTextDocument(doc, { selection, preview: false });
    editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
  }
  async function beginFollowing({ doc, range, root, key, title, demo = false }) {
    finishWriting();
    clearTimeout(demoTimer);
    const fullBefore = doc.getText();
    const startOffset = doc.offsetAt(range.start);
    const endOffset = doc.offsetAt(range.end);
    const target = {
      doc, root, key, title, demo, visible: true, selection: range, fullBefore, lastText: normalize(fullBefore),
      prefix: fullBefore.slice(0, startOffset), suffix: fullBefore.slice(endOffset),
      before: normalize(fullBefore.slice(startOffset, endOffset))
    };
    following = target;
    decorate();
    await revealBlock(doc, range, true);
    return target;
  }
  function stopFollowing() {
    clearTimeout(demoTimer);
    finishWriting();
    following = undefined;
    followOpening = undefined;
    decorate();
  }
  const openFollow = guarded(async root => {
    const requestPath = path.join(root, followRequest);
    const readyPath = path.join(root, followReady);
    const request = read(requestPath);
    if (!request || typeof request.id !== 'string' || !request.id || typeof request.file !== 'string' ||
        path.isAbsolute(request.file) || !Number.isInteger(request.startLine) ||
        !Number.isInteger(request.endLine) || request.startLine < 1 || request.endLine < request.startLine) return;
    if (read(readyPath)?.id === request.id ||
        (followOpening?.id === request.id && followOpening.root === root)) return;
    const opening = { id: request.id, root };
    followOpening = opening;
    try {
      const realRoot = fs.realpathSync(root);
      const file = fs.realpathSync(path.resolve(root, request.file));
      const relative = path.relative(realRoot, file);
      if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return;
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
      if (writing) await writing.done;
      if (followOpening !== opening || read(requestPath)?.id !== request.id || !watchers.has(root)) return;
      if (doc.isDirty) {
        write(readyPath, { id: request.id, status: 'unsaved' });
        return;
      }
      if (request.endLine > doc.lineCount) return;
      const start = doc.lineAt(request.startLine - 1).range.start;
      const end = doc.lineAt(request.endLine - 1).range.end;
      const target = await beginFollowing({
        doc, range: new vscode.Range(start, end), root, key: hash(JSON.stringify([root, request.id])),
        title: typeof request.title === 'string' && request.title.trim() ? request.title.trim().slice(0, 160) : path.basename(file)
      });
      if (following === target && followOpening === opening && read(requestPath)?.id === request.id) {
        write(readyPath, { id: request.id, status: 'ready', marked: target.visible, effect: 'erase-write' });
      }
    } finally {
      if (followOpening === opening) followOpening = undefined;
    }
  });
  context.subscriptions.push(vscode.commands.registerCommand('trecho.reveal', guarded(async () => {
    const target = following || active;
    if (!target) throw new Error('Nenhum trecho marcado.');
    const block = markedBlock(target.doc, target);
    if (!block) throw new Error('O trecho mudou fora das linhas marcadas. Reabra a etapa.');
    const firstChange = block.fileDiff ? changesFor(target, block).added[0] : undefined;
    const range = firstChange === undefined ? block.range : target.doc.lineAt(firstChange).range;
    await revealBlock(target.doc, range);
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.guide', guarded(async () => {
    await vscode.commands.executeCommand(guideId + '.focus');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.toggleMarking', guarded(async () => {
    if (following) {
      following.visible = !following.visible;
    } else {
      const next = !markingVisible;
      await context.workspaceState?.update('trecho.markingVisible', next);
      markingVisible = next;
    }
    if (!showsMarking()) finishWriting();
    decorate();
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.stopFollow', stopFollowing));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.followSelection', guarded(async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.uri.scheme !== 'file') throw new Error('Abra um arquivo do projeto no editor.');
    const { document: doc, selection } = editor;
    if (doc.isDirty) throw new Error('Salve o arquivo antes de marcar o trecho.');
    const endLine = selection.end.character === 0 && selection.end.line > selection.start.line
      ? selection.end.line - 1 : selection.end.line;
    const range = new vscode.Range(doc.lineAt(selection.start.line).range.start, doc.lineAt(endLine).range.end);
    const root = vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath;
    await beginFollowing({ doc, range, root, key: randomUUID(), title: 'Edição acompanhada' });
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.demo', guarded(async () => {
    const key = randomUUID();
    const uri = vscode.Uri.from({ scheme: 'trecho-original', path: `/demo-${key}/Exemplo-Nexo.js` });
    const before = 'function anoValido(ano) {\n  return ano >= 0;\n}\n';
    const after = 'function anoValido(ano) {\n  return Number.isInteger(ano) && ano >= 1;\n}\n';
    snapshots.set(uri.toString(), before);
    const doc = await vscode.workspace.openTextDocument(uri);
    const range = doc.lineAt(1).range;
    const target = await beginFollowing({ doc, range, key, title: 'Demonstração do Nexo', demo: true });
    demoTimer = setTimeout(() => {
      if (following !== target) return;
      snapshots.set(uri.toString(), after);
      snapshotChanged.fire(uri);
    }, 1000);
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.finishWriting', () => {
    finishWriting();
    decorate();
  }));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.reflect', guarded(async () => {
    await vscode.commands.executeCommand('trecho.guide');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.nextQuestion', guarded(async () => {
    if (!active) throw new Error('Abra uma etapa para ver as perguntas.');
    questionIndex = (questionIndex + 1) % questionsFor(active.step).length;
    renderGuide();
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.toggleDetails', guarded(async () => {
    if (!active) throw new Error('Abra uma etapa para ver a dica.');
    detailsVisible = !detailsVisible;
    renderGuide();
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
    renderGuide();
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
    renderGuide();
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
      { label: 'Ver ações do trecho', description: 'Abrir na barra lateral', command: 'trecho.guide' },
      { label: markingVisible ? 'Ocultar marcação' : 'Mostrar marcação', command: 'trecho.toggleMarking' },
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
    } else decorate();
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
    const prompt = 'modo estudo trecho: use a tarefa real ou o desafio de LeetCode desta conversa. Prepare a primeira pergunta para o painel Ver ações e espere meu pedido de implementação.';
    await vscode.env.clipboard.writeText(prompt);
    await openAssistant(choice === 'Iniciar com Codex' ? 'codex' : 'claude');
    void vscode.window.showInformationMessage('Mensagem pronta. Cole no mesmo chat e envie.');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.report', guarded(report)));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.diff', guarded(async () => {
    const target = following || active;
    if (!target) throw new Error('Abra uma etapa antes de comparar as alterações.');
    if (writing) {
      finishWriting();
      decorate();
    }
    const fileName = path.basename(target.doc.uri.fsPath);
    const originalUri = vscode.Uri.from({
      scheme: 'trecho-original', path: `/${target.key}/${fileName}`
    });
    const eol = target.doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    snapshots.set(originalUri.toString(),
      target.fullBefore ?? (target.prefix + target.before.replaceAll('\n', eol) + target.suffix));
    const selection = markedBlock(target.doc, target)?.range;
    await vscode.commands.executeCommand(
      'vscode.diff', originalUri, target.doc.uri,
      `Antes e depois — ${fileName}`, { preview: true, selection }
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
    if (following?.doc.uri.toString() === event.document.uri.toString()) {
      animateFollowEdit(event.document);
      decorate();
      return;
    }
    if (active && event.document.uri.toString() === active.doc.uri.toString()) {
      decorate();
      if (lessonTask(active.task) && !event.document.isDirty) void autoOpen(active.root, true);
    }
  }));
  context.subscriptions.push(vscode.window.onDidChangeVisibleTextEditors(editors => {
    if (!writing) {
      for (const editor of editors) {
        editor.setDecorations(pendingText, []);
        editor.setDecorations(erasedText, []);
        editor.setDecorations(writingCursor, []);
      }
    }
    decorate();
  }));
  const watchers = new Map();
  const opening = new Set();
  const autoOpen = guarded(async (root, quiet = false, reveal = true) => {
    if (opening.has(root) || following?.root === root) return;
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
      }
      if (!solution || active.solution?.revision === solution.revision) return;
    }
    opening.add(root);
    try { await open(root, task, next, quiet, reveal && !sameStep); }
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
      if (name === path.basename(followRequest)) void openFollow(root);
    };
    watcher.onDidCreate(onChange);
    watcher.onDidChange(onChange);
    watcher.onDidDelete(onChange);
    let followWatcher;
    try {
      followWatcher = fs.watch(path.join(root, '.trecho'), { persistent: false }, (_event, name) => {
        if (name === path.basename(followRequest)) void openFollow(root);
      });
      followWatcher.on('error', () => followWatcher.close());
    } catch {
      // The VS Code watcher can still receive requests on this workspace.
    }
    watchers.set(root, { dispose() { watcher.dispose(); followWatcher?.close(); } });
    const capability = path.join(root, followCapability);
    if (read(capability)?.protocol !== 1) write(capability, { protocol: 1 });
    await autoOpen(root, true, false);
  }
  const syncFolders = guarded(async () => {
    const roots = new Set((vscode.workspace.workspaceFolders ?? [])
      .filter(folder => folder.uri.scheme === 'file')
      .map(folder => folder.uri.fsPath));
    for (const [root, watcher] of watchers) {
      if (!roots.has(root)) {
        watcher.dispose();
        watchers.delete(root);
        if (following?.root === root) {
          finishWriting();
          following = undefined;
          decorate();
        }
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
    clearTimeout(demoTimer);
    finishWriting();
    for (const watcher of watchers.values()) watcher.dispose();
  } });
  decorate();
  void syncFolders();
}

module.exports = { activate };
