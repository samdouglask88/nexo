const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { read } = require('./hook');

function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', 'utf8');
  try {
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function register(root) {
  const stateDirectory = path.join(root, '.trecho');
  fs.mkdirSync(stateDirectory, { recursive: true });
  const script = path.join(stateDirectory, 'hook.js');
  const bundledHook = fs.readFileSync(path.join(__dirname, 'hook.js'));
  if (!fs.existsSync(script) || !fs.readFileSync(script).equals(bundledHook)) {
    const temporary = `${script}.${randomUUID()}.tmp`;
    fs.writeFileSync(temporary, bundledHook);
    try {
      fs.renameSync(temporary, script);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }
  const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  const windowsQuote = value => '"' + value.replaceAll('\\', '/') + '"';
  if (process.platform === 'win32' && /["%!`$\r\n]/.test(script + root)) {
    throw new Error('Use um caminho de projeto sem %, !, aspas, crase ou cifrão para configurar o hook no Windows.');
  }
  const entries = [
    ['.codex/hooks.json', {
      type: 'command',
      command: `node ${quote(script)} codex ${quote(root)}`,
      commandWindows: `node ${windowsQuote(script)} codex ${windowsQuote(root)}`,
      timeout: 5
    }],
    ['.claude/settings.local.json', {
      type: 'command', command: 'node', args: [script, 'claude', root], timeout: 5
    }]
  ].map(([relative, handler]) => {
    const file = path.join(root, relative);
    const config = read(file) ?? {};
    config.hooks ??= {};
    const groups = config.hooks.UserPromptSubmit ??= [];
    for (const group of groups) {
      group.hooks = group.hooks.filter(hook =>
        !(hook.command?.includes('hook.js') && hook.command.includes('treino-local.trecho')) &&
        !hook.args?.some(arg => arg.includes('treino-local.trecho') && arg.endsWith('hook.js')));
    }
    const same = groups.some(group => group.hooks.some(hook => JSON.stringify(hook) === JSON.stringify(handler)));
    if (!same) groups.push({ hooks: [handler] });
    config.hooks.UserPromptSubmit = groups.filter(group => group.hooks.length);
    return [file, config];
  });
  let changed = false;
  for (const [file, config] of entries) {
    if (JSON.stringify(read(file)) !== JSON.stringify(config)) {
      write(file, config);
      changed = true;
    }
  }
  const ignore = path.join(stateDirectory, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
  return changed;
}

module.exports = { register, write };
