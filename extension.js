const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { read, matches, stepKey, reviewFile } = require('./hook');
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
    const state = read(path.join(root, '.trecho', `edit-${key}.json`));
    const review = read(path.join(root, reviewFile(key)));
    return { key, state, review, approved: matches(review, state) && review.result === 'approved' };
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
      const changes = lineChanges(active.before, block.text);
      const position = new vscode.Position(block.range.start.line, 0);
      const range = new vscode.Range(position, position);
      const title = (active.step.title || 'Etapa').slice(0, 58);
      const lenses = [new vscode.CodeLens(range, {
        title: `${title}  ·  +${changes.added.length} −${changes.removed.length}  ·  Comparar com original`,
        command: 'trecho.diff'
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
        const hoverMessage = new vscode.MarkdownString(
          `**${active.step.title || 'Trecho'}**\n\n${active.step.criteria || ''}\n\nEdite estas linhas, salve e diga **ajustei** no mesmo chat. Use **Trecho: Ver alterações (+/-)** para comparar.`
        );
        for (let line = first; line <= last; line++) {
          const documentLine = editor.document.lineAt(line);
          const range = documentLine.range.isEmpty
            ? documentLine.rangeIncludingLineBreak : documentLine.range;
          if (range.isEmpty) continue;
          const part = first === last ? 'single' : line === first ? 'top'
            : line === last ? 'bottom' : 'middle';
          segments[part].push({ range, hoverMessage });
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
    status.text = active
      ? `$(edit) Trecho ${active.index + 1}/${active.task.steps.length}`
      : '$(play) Iniciar Trecho';
    status.command = active ? 'trecho.report' : 'trecho.start';
    status.tooltip = active ? 'Abrir etapas do Trecho' : 'Criar etapas a partir da conversa atual';
    status.show();
    if (active) {
      diffStatus.text = `$(diff) +${changes.added.length} -${changes.removed.length}`;
      diffStatus.tooltip = changes.added.length || changes.removed.length
        ? 'Comparar esta etapa com o código original'
        : 'Nenhuma alteração ainda. Clique para abrir a comparação.';
      diffStatus.command = 'trecho.diff';
      diffStatus.show();
    } else diffStatus.hide();
  }
  async function open(root, task, index) {
    const step = task.steps[index];
    if (!step) throw new Error('Essa etapa não existe no relatório.');
    if (!task.steps.slice(0, index).every((_, prior) => stateAt(root, task, prior).approved) ||
        stateAt(root, task, index).approved) throw new Error('Essa etapa ainda não está disponível.');
    const realRoot = fs.realpathSync(root);
    const file = fs.realpathSync(path.resolve(root, step.file));
    const relative = path.relative(realRoot, file);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('O arquivo precisa estar dentro da pasta do projeto.');
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    if (doc.isDirty) throw new Error('Salve o arquivo antes de abrir a etapa.');
    const { key, state } = stateAt(root, task, index);
    const current = normalize(state?.after ?? step.original);
    const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    const expected = current.replaceAll('\n', eol);
    const full = doc.getText();
    const line = state?.line ?? step.line;
    let start = line <= doc.lineCount ? doc.offsetAt(new vscode.Position(line - 1, 0)) : -1;
    const wholeLines = offset => offset >= 0 && (offset === 0 || full[offset - 1] === '\n') &&
      (offset + expected.length === full.length || full.startsWith(eol, offset + expected.length));
    if (!wholeLines(start) || !full.startsWith(expected, start)) {
      start = full.indexOf(expected);
      if (!expected || !wholeLines(start) || full.indexOf(expected, start + 1) !== -1) {
        throw new Error('O trecho mudou no arquivo. Peça à IA para atualizar o relatório.');
      }
    }
    const range = new vscode.Range(doc.positionAt(start), doc.positionAt(start + expected.length));
    active = {
      root, task, index, step, key, doc, range,
      prefix: full.slice(0, start), suffix: full.slice(start + expected.length),
      current, before: state?.before ?? current
    };
    write(path.join(root, '.trecho/active.json'), { taskId: task.id, index });
    const editor = await vscode.window.showTextDocument(doc, {
      selection: new vscode.Range(range.start, range.start),
      preview: false
    });
    editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    decorate();
    void vscode.window.showInformationMessage(
      `Trecho marcado: ${step.title || step.file}. Edite as linhas destacadas, salve e diga “ajustei” no mesmo chat.`
    );
  }
  async function report(index) {
    const root = await selectRoot();
    if (!root) return;
    const task = taskAt(root);
    if (!task) {
      void vscode.window.showInformationMessage('Nenhuma tarefa Trecho aberta. No chat, comece a solicitação com “modo treino”.');
      return;
    }
    if (Number.isInteger(index)) return open(root, task, index);
    const firstPending = task.steps.findIndex((_, i) => !stateAt(root, task, i).approved);
    const choices = task.steps.map((step, i) => {
      const { state, review, approved } = stateAt(root, task, i);
      const available = i === firstPending;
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
    void vscode.window.showInformationMessage('Trecho salvo. Diga “ajustei” no mesmo chat.');
  }
  context.subscriptions.push(vscode.commands.registerCommand('trecho.setup', guarded(async () => {
    const root = await selectRoot();
    if (!root) return;
    register(root);
    void vscode.window.showInformationMessage('Trecho configurado. Recarregue o VS Code e comece a mensagem da task com “modo treino”.');
  })));
  context.subscriptions.push(vscode.commands.registerCommand('trecho.start', guarded(async () => {
    const root = await selectRoot();
    if (!root) return;
    const choice = await vscode.window.showInformationMessage(
      'Usar a conversa atual para criar as etapas do Trecho?',
      'Iniciar com Codex',
      'Iniciar com Claude Code'
    );
    if (!choice) return;
    register(root);
    const prompt = 'modo treino: use o histórico desta conversa e a tarefa em discussão para criar as etapas no Trecho. Investigue o projeto se precisar. Não altere o código por mim.';
    await vscode.env.clipboard.writeText(prompt);
    const command = choice === 'Iniciar com Codex' ? 'chatgpt.openSidebar' : 'claude-vscode.focus';
    try {
      await vscode.commands.executeCommand(command);
    } catch {
      void vscode.window.showWarningMessage('Trecho: abra o chat do assistente escolhido no VS Code.');
    }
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
    if (active && event.document.uri.toString() === active.doc.uri.toString()) decorate();
  }));
  context.subscriptions.push(vscode.window.onDidChangeVisibleTextEditors(decorate));
  const watchers = new Map();
  const autoOpen = guarded(async root => {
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
    if (active?.root === root && active.task.id === task.id && active.index === next) return;
    await open(root, task, next);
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
