const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return undefined;
    throw error;
  }
}

async function findEditor(file) {
  let root = path.dirname(file);
  while (true) {
    const stateDir = path.join(root, '.trecho');
    const capability = await readJson(path.join(stateDir, 'nexo-editor.json'));
    if (capability?.protocol === 1) return { root, stateDir };
    const parent = path.dirname(root);
    if (parent === root) return undefined;
    root = parent;
  }
}

async function main([file, first, last, title]) {
  const startLine = Number(first);
  const endLine = Number(last);
  if (!file || !path.isAbsolute(file) || !Number.isSafeInteger(startLine) ||
      !Number.isSafeInteger(endLine) || startLine < 1 || endLine < startLine) {
    throw new Error('Informe um arquivo absoluto e um intervalo de linhas válido.');
  }
  const source = await fs.realpath(file);
  if (!(await fs.stat(source)).isFile()) throw new Error('O caminho não é um arquivo.');
  const editor = await findEditor(source);
  if (!editor) return { status: 'unavailable', reason: 'editor-not-found' };

  const id = randomUUID();
  const requestPath = path.join(editor.stateDir, 'nexo-follow.json');
  const temporary = requestPath + '.' + id + '.tmp';
  const request = { id, file: path.relative(editor.root, source), startLine, endLine, title };
  await fs.writeFile(temporary, JSON.stringify(request) + '\n', { flag: 'wx' });
  try {
    await fs.rename(temporary, requestPath);
  } finally {
    await fs.rm(temporary, { force: true });
  }

  const expiresAt = Date.now() + 5500;
  do {
    const reply = await readJson(path.join(editor.stateDir, 'nexo-follow-ready.json'));
    if (reply?.id === id && ['ready', 'unsaved'].includes(reply.status)) {
      return { status: reply.status, marked: reply.marked === true, effect: reply.effect };
    }
    await delay(80);
  } while (Date.now() < expiresAt);
  return { status: 'unavailable', reason: 'editor-did-not-reply' };
}

main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
