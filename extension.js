const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { read, matches, stepKey, reviewFile } = require('./hook');
const { register, write } = require('./setup');

const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const normalize = text => text.replace(/\r\n/g, '\n');

function activate(context) {
  const guarded = callback => async (...args) => {
    try {
      await callback(...args);
    } catch (error) {
      void vscode.window.showErrorMessage(`Trecho: ${error.message}`);
    }
  };
  const selectRoot = async () => {
    const folders = vscode.workspace.workspaceFolders?.filter(folder => folder.uri.scheme === 'file') ?? [];
    if (!folders.length) throw new Error('Abra a pasta local do projeto no VS Code.');
    if (folders.length === 1) return folders[0].uri.fsPath;
    return (await vscode.window.showQuickPick(folders.map(folder => ({
      label: folder.name, description: folder.uri.fsPath
    })), { placeHolder: 'Escolha a pasta da tarefa' }))?.description;
  };
  context.subscriptions.push(vscode.commands.registerCommand('trecho.setup', guarded(async () => {
    const root = await selectRoot();
    if (!root) return;
    register(root);
    void vscode.window.showInformationMessage('Trecho configurado. Recarregue o VS Code, aprove o hook no Codex se solicitado e comece a mensagem da task com “modo treino”.');
  })));

  let view;
  let followStep;
  const show = guarded(async index => {
    if (view) {
      view.reveal();
      if (Number.isInteger(index)) await followStep(index);
      return;
    }
    const root = await selectRoot();
    if (!root) return;
    const panel = vscode.window.createWebviewPanel('trecho', 'Trecho', vscode.ViewColumn.One, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: []
    });
    view = panel;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '.trecho/*.json'));
    panel.onDidDispose(() => {
      watcher.dispose();
      view = undefined;
      followStep = undefined;
    });
    const taskPath = path.join(root, '.trecho/task.json');
    const statePath = key => path.join(root, '.trecho', `edit-${key}.json`);
    const activePath = path.join(root, '.trecho/active.json');
    let task;
    let editing;
    let busy = false;

    function loadReport() {
      editing = undefined;
      task = read(taskPath);
      if (!task) {
        render(panel, '<h1>Nenhuma tarefa aberta</h1><p>No chat do Codex ou Claude Code, comece a solicitação com <strong>modo treino</strong>.</p><button id="setup">Configurar integração</button>');
        return;
      }
      if (typeof task.id !== 'string' || !Array.isArray(task.steps) || !task.steps.length ||
          task.steps.some(step => !step || typeof step.file !== 'string' ||
            typeof step.original !== 'string' || !step.original || !Number.isInteger(step.line) || step.line < 1)) {
        throw new Error('O relatório precisa de um identificador e de etapas com arquivo, linha e trecho original. Peça à IA para recriar o relatório.');
      }
      let nextAvailable = true;
      const rows = task.steps.map((step, index) => {
        const key = stepKey(task, index);
        const state = read(statePath(key));
        const review = read(path.join(root, reviewFile(key)));
        const reviewed = matches(review, state);
        const approved = reviewed && review.result === 'approved';
        const canEdit = nextAvailable && !approved;
        if (!approved) nextAvailable = false;
        const status = approved ? 'Concluída' : reviewed ? 'Revisar ajuste' : state ? 'Aguardando revisão' : canEdit ? 'Disponível' : 'Aguardando etapa anterior';
        const heading = `<strong>${escape(step.title || step.file)}</strong><code>${escape(step.file)}:${state?.line ?? step.line}</code>`;
        const row = canEdit ? `<button class="row" data-step="${index}">${heading}<span>Abrir trecho</span></button>` : `<div class="row">${heading}</div>`;
        return `<li>${row}<p class="status">${status}</p>${reviewed ? `<p>${escape(review.feedback)}</p>` : ''}</li>`;
      });
      render(panel, `<h1>${escape(task.title || 'Relatório da tarefa')}</h1><p class="report">${escape(task.report)}</p><h2>Etapas</h2><ol>${rows.join('')}</ol>`);
    }

    async function open(index, notice = '') {
      const step = task?.steps[index];
      if (!step) return;
      for (let prior = 0; prior <= index; prior++) {
        const key = stepKey(task, prior);
        const review = read(path.join(root, reviewFile(key)));
        const approved = matches(review, read(statePath(key))) && review.result === 'approved';
        if (approved === (prior === index)) throw new Error('A etapa não está disponível.');
      }
      const realRoot = fs.realpathSync(root);
      const file = fs.realpathSync(path.resolve(root, step.file));
      const relative = path.relative(realRoot, file);
      if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
        throw new Error('O arquivo precisa estar dentro da pasta do projeto.');
      }
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
      if (doc.isDirty) throw new Error('Salve o arquivo no editor antes de abrir a caixa.');
      const key = stepKey(task, index);
      const saved = read(statePath(key));
      const current = normalize(saved?.after ?? step.original);
      const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
      const expected = current.replaceAll('\n', eol);
      const line = saved?.line ?? step.line;
      const full = doc.getText();
      let start = line <= doc.lineCount ? doc.offsetAt(new vscode.Position(line - 1, 0)) : -1;
      const wholeLines = offset => offset >= 0 && (offset === 0 || full[offset - 1] === '\n') &&
        (offset + expected.length === full.length || full.startsWith(eol, offset + expected.length));
      if (!wholeLines(start) || !full.startsWith(expected, start)) {
        start = full.indexOf(expected);
        if (!expected || !wholeLines(start) || full.indexOf(expected, start + 1) !== -1) {
          throw new Error('O trecho mudou no arquivo. Peça à IA para atualizar o relatório ou restaure o trecho antes de continuar.');
        }
      }
      const range = new vscode.Range(doc.positionAt(start), doc.positionAt(start + expected.length));
      write(activePath, { taskId: task.id, index });
      editing = { doc, range, expected, current, eol, key, index, version: doc.version, before: saved?.before ?? current };
      const title = escape(step.title || step.file);
      render(panel, `<button class="quiet" id="back">Voltar ao relatório</button><h1>${title}</h1><p><code>${escape(step.file)}:${range.start.line + 1}</code></p><p>${escape(step.criteria)}</p><label for="snippet">Trecho editável</label><textarea id="snippet" spellcheck="false" wrap="off">\n${escape(current)}</textarea><div class="actions"><button id="save">Salvar trecho</button><span role="status">${escape(notice)}</span></div>`);
    }

    async function save(value) {
      if (!editing || typeof value !== 'string') return;
      const { doc, range, expected, current, version, eol, key, index, before } = editing;
      if (read(taskPath)?.id !== task.id) throw new Error('O relatório mudou. Reabra a etapa antes de salvar.');
      const originalState = read(statePath(key));
      const priorReview = read(path.join(root, reviewFile(key)));
      if (matches(priorReview, originalState) && priorReview.result === 'approved') {
        throw new Error('A revisão já aprovou esta etapa. Volte ao relatório.');
      }
      if (doc.isClosed || doc.isDirty || doc.version !== version || doc.getText(range) !== expected) {
        throw new Error('O arquivo foi alterado fora da caixa. Copie seu rascunho e reabra a etapa.');
      }
      if (normalize(value) === current) throw new Error('Edite o trecho antes de salvar.');
      const full = doc.getText();
      const prefix = full.slice(0, doc.offsetAt(range.start));
      const suffix = full.slice(doc.offsetAt(range.end));
      const edit = new vscode.WorkspaceEdit();
      edit.replace(doc.uri, range, normalize(value).replaceAll('\n', eol));
      if (!await vscode.workspace.applyEdit(edit) || !await doc.save()) {
        throw new Error('O VS Code não conseguiu salvar o arquivo. Verifique se o editor ficou com mudanças pendentes.');
      }
      const after = doc.getText();
      if (!after.startsWith(prefix) || !after.endsWith(suffix) || after.length < prefix.length + suffix.length) {
        throw new Error('O arquivo foi salvo e um formatador mudou código fora do trecho. Peça à IA para atualizar o relatório.');
      }
      const saved = normalize(after.slice(prefix.length, after.length - suffix.length));
      write(statePath(key), { revision: randomUUID(), line: range.start.line + 1, before, after: saved });
      write(activePath, { taskId: task.id, index });
      await open(index, 'Salvo no arquivo. Diga “ajustei” no mesmo chat.');
    }

    panel.webview.onDidReceiveMessage(async message => {
      if (busy) return;
      busy = true;
      try {
        if (message.kind === 'open') await open(message.index);
        if (message.kind === 'save') await save(message.value);
        if (message.kind === 'back') {
          if (!message.dirty || await vscode.window.showWarningMessage(
            'Descartar as alterações que ainda estão na caixa?', { modal: true }, 'Descartar'
          ) === 'Descartar') loadReport();
        }
        if (message.kind === 'setup') await vscode.commands.executeCommand('trecho.setup');
      } catch (error) {
        void vscode.window.showErrorMessage(`Trecho: ${error.message}`);
      } finally {
        busy = false;
        void panel.webview.postMessage({ ready: true });
      }
    });
    const refresh = guarded(async () => {
      if (!editing && !busy) loadReport();
    });
    watcher.onDidCreate(refresh);
    watcher.onDidChange(refresh);
    watcher.onDidDelete(refresh);
    followStep = async index => {
      if (!editing && !busy) await open(index);
    };
    await refresh();
    if (Number.isInteger(index)) await followStep(index);
  });
  context.subscriptions.push(vscode.commands.registerCommand('trecho.report', show));
  context.subscriptions.push(vscode.window.registerUriHandler({
    handleUri(uri) {
      if (uri.path === '/report') return show();
      const step = /^\/step\/(\d+)$/.exec(uri.path);
      if (step) return show(Number(step[1]) - 1);
    }
  }));
}

function render(panel, content) {
  const nonce = randomUUID();
  panel.webview.html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
  <style nonce="${nonce}">
    * { box-sizing: border-box }
    body { margin: 0; color: var(--vscode-foreground); background: var(--vscode-editor-background); font: var(--vscode-font-size) var(--vscode-font-family); line-height: 1.55 }
    main { max-width: 960px; margin: auto; padding: clamp(16px, 4vw, 44px) }
    h1 { font-size: 1.85rem; line-height: 1.15; margin: 0 0 12px; overflow-wrap: anywhere }
    h2 { font-size: 1.1rem; margin: 28px 0 8px }
    p { margin: 0 0 12px; overflow-wrap: anywhere }
    .report { max-width: 72ch; white-space: pre-wrap }
    ol { padding-inline-start: 24px; margin: 0 }
    li { padding: 12px 0; border-bottom: 1px solid var(--vscode-panel-border) }
    li p { margin: 4px 0 0 }
    code { font-family: var(--vscode-editor-font-family); overflow-wrap: anywhere }
    label { display: block; font-weight: 600; margin: 20px 0 6px }
    textarea { width: 100%; display: block; min-height: 220px; height: 48vh; resize: vertical; border: 1px solid var(--vscode-panel-border, var(--vscode-focusBorder)); background: var(--vscode-input-background); color: var(--vscode-input-foreground); padding: 14px; font: var(--vscode-editor-font-size) var(--vscode-editor-font-family); line-height: 1.55; tab-size: 4 }
    button { padding: 7px 13px; font: inherit; border: 1px solid var(--vscode-button-border, transparent); color: var(--vscode-button-foreground); background: var(--vscode-button-background); cursor: pointer }
    button:hover { background: var(--vscode-button-hoverBackground) }
    button:disabled { opacity: .55; cursor: default }
    button:focus-visible, textarea:focus-visible { outline: 2px solid var(--vscode-focusBorder); outline-offset: 2px }
    .quiet { margin-bottom: 16px; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground) }
    .quiet:hover { background: var(--vscode-button-secondaryHoverBackground) }
    .row { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: baseline; text-align: start }
    button.row { width: 100%; color: var(--vscode-foreground); background: var(--vscode-list-hoverBackground); padding: 8px }
    button.row:hover { color: var(--vscode-list-activeSelectionForeground); background: var(--vscode-list-activeSelectionBackground) }
    .row span { margin-inline-start: auto; text-decoration: underline }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 15px; margin-top: 14px }
  </style></head><body><main>${content}</main><script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const editor = document.querySelector('#snippet');
    const save = document.querySelector('#save');
    const original = editor?.value;
    document.querySelectorAll('[data-step]').forEach(button => button.onclick = () =>
      vscode.postMessage({ kind: 'open', index: Number(button.dataset.step) }));
    document.querySelector('#setup')?.addEventListener('click', () => vscode.postMessage({ kind: 'setup' }));
    const back = document.querySelector('#back');
    if (back) back.onclick = () => vscode.postMessage({ kind: 'back', dirty: editor.value !== original });
    function send() {
      if (!save || save.disabled) return;
      save.disabled = true;
      editor.readOnly = true;
      vscode.postMessage({ kind: 'save', value: editor.value });
    }
    if (editor) {
      save.disabled = true;
      editor.oninput = () => {
        save.disabled = editor.value === original;
      };
      save.onclick = send;
      window.addEventListener('keydown', event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          send();
        }
      });
    }
    window.addEventListener('message', ({ data }) => {
      if (data.ready && editor) {
        editor.readOnly = false;
        editor.oninput();
      }
    });
  </script></body></html>`;
}

module.exports = { activate };
