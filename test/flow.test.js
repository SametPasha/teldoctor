import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { createContext, findBinary } from '../src/context.js';
import { loadRules, validate } from '../src/rules.js';
import { scan } from '../src/scan.js';
import { plan } from '../src/fix.js';
import { apply, listBackups, rollback } from '../src/journal.js';
import { main } from '../src/cli.js';

const win = process.platform === 'win32';
const rules = loadRules();

function sandbox({ bins = [], files = {}, env = {} } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'teldoctor test ')); // the space is deliberate
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  for (const b of bins) fs.writeFileSync(path.join(bin, win ? `${b}.CMD` : b), 'exit 99', { mode: 0o755 });
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true });
    fs.writeFileSync(path.join(home, f), text);
  }
  const registry = {};
  const ctx = createContext({
    home, cwd: home,
    env: { PATH: bin, SHELL: '/bin/bash', APPDATA: path.join(home, 'AppData'), HOMEBREW_REPOSITORY: path.join(home, 'brew'), ...env },
    windowsEnv: { getAll: () => ({ ...registry }), set: (k, v) => { if (v === null) delete registry[k]; else registry[k] = v; } },
  });
  let output = '';
  const out = { write: (s) => { output += s; } };
  return {
    home, ctx, registry,
    read: (f) => fs.readFileSync(path.join(home, f), 'utf8'),
    exists: (f) => fs.existsSync(path.join(home, f)),
    write: (f, t) => fs.writeFileSync(path.join(home, f), t),
    status: (id) => scan(rules, ctx).find((r) => r.rule.id === id).status,
    async run(...args) { return this.runWith({}, ...args); },
    async runWith(input, ...args) {
      output = '';
      let errors = '';
      const { write } = process.stderr;
      process.stderr.write = (s) => { errors += s; return true; };
      try { return { code: await main(args, { ctx, out, input }), output, errors }; } finally { process.stderr.write = write; }
    },
  };
}
const posix = { skip: win && 'POSIX shells only' };
const rc = process.platform === 'darwin' ? '.bash_profile' : '.bashrc';

test('every rule is valid, and shared variables agree on one value', () => {
  assert.ok(rules.length > 25);
  const seen = {};
  for (const o of rules.flatMap((r) => r.controls.map((c) => c.options[0])).filter((o) => o.env)) {
    assert.equal(seen[o.env] ?? o.value, o.value, o.env);
    seen[o.env] = o.value;
  }
});

test('rules cannot inject shell code', () => {
  const rule = { id: 'x', name: 'x', category: 'x', docs: 'https://x', detect: { bins: ['x'] } };
  const make = (env, value) => ({ ...rule, controls: [{ id: 'u', label: 'u', options: [{ env, value }] }] });
  assert.throws(() => validate(make('X', "1'; rm -rf ~"), 'x.json'), /bad value/);
  assert.throws(() => validate(make('X;Y', '1'), 'x.json'), /bad variable/);
});

test('scan understands environment variables and their precedence', () => {
  const s = (env) => sandbox({ bins: ['gh', 'brew', 'next'], env });
  assert.equal(s({}).status('github-cli'), 'likely-on');
  assert.equal(s({ GH_TELEMETRY: 'false' }).status('github-cli'), 'off');
  assert.equal(s({ DO_NOT_TRACK: '1' }).status('github-cli'), 'off');
  assert.equal(s({ GH_TELEMETRY: 'enabled', DO_NOT_TRACK: '1' }).status('github-cli'), 'on');
  assert.equal(s({ DO_NOT_TRACK: '1' }).status('homebrew'), 'likely-on');
  assert.equal(s({ NEXT_TELEMETRY_DISABLED: '1' }).status('next'), 'off');
});

test('opt-in tools count as off unless the user turned them on', () => {
  assert.equal(sandbox({ bins: ['ng'] }).status('angular'), 'default-off');
  assert.equal(sandbox({ bins: ['ng'], env: { NG_CLI_ANALYTICS: 'true' } }).status('angular'), 'on');
});

test('opt-outs match what the vendors document', () => {
  // Supabase only accepts exactly 1.
  assert.equal(sandbox({ bins: ['supabase'], env: { DO_NOT_TRACK: 'true' } }).status('supabase'), 'on');
  assert.equal(sandbox({ bins: ['nuxt'], env: { DO_NOT_TRACK: '1' } }).status('nuxt'), 'off');
  assert.equal(sandbox({ bins: ['sam'], env: { SAM_CLI_TELEMETRY: 'false' } }).status('aws-sam'), 'off');
  assert.equal(sandbox({ bins: ['cdk'], files: { '.cdk.json': '{"context":{"cli-telemetry":false}}' } }).status('aws-cdk'), 'off');
});

test('fix then rollback restores every byte', async () => {
  const files = {
    '.codex/config.toml': 'model = "x"\n[analytics]\nenabled = true # keep\n',
    '.gemini/settings.json': '{\n  // mine\n  "theme": "Dark",\n}\n',
    '.claude/settings.json': '{"permissions":{"allow":[]}}',
    [rc]: '# my shell\nalias ll="ls -l"',
  };
  const s = sandbox({ bins: ['gh', 'dotnet'], files });
  const { code, output } = await s.run('fix', '-y');
  assert.equal(code, 0, output);
  for (const id of ['codex', 'gemini-cli', 'claude-code']) assert.equal(s.status(id), 'off');
  assert.equal(s.status('github-cli'), 'pending');
  assert.ok(s.read('.gemini/settings.json').includes('// mine'));
  assert.equal((await s.run('check')).code, 0);
  assert.match((await s.run('fix', '-y')).output, /Nothing to change/);

  assert.equal((await s.run('rollback', '-y')).code, 0);
  for (const [f, text] of Object.entries(files)) assert.equal(s.read(f), text, f);
  assert.equal(s.exists('.teldoctor/env.sh'), false);
  assert.deepEqual(s.registry, {});
  assert.equal((await s.run('check')).code, 1);
  assert.match((await s.run('rollback', '-y')).output, /Nothing to undo/);
});

test('rollback keeps edits the user made after the fix', async () => {
  const s = sandbox({ files: { '.claude/settings.json': '{\n  "a": 1\n}\n', '.codex/config.toml': 'model = "x"\n', '.gemini/settings.json': '{"privacy": {"usageStatisticsEnabled": true}}', [rc]: 'one\n' }, bins: ['dotnet'] });
  await s.run('fix', '-y');
  s.write('.claude/settings.json', s.read('.claude/settings.json').replace('"a": 1', '"a": 2'));
  s.write('.codex/config.toml', s.read('.codex/config.toml').replace('"x"', '"y"'));
  s.write('.gemini/settings.json', `${s.read('.gemini/settings.json')}\n// note\n`);
  if (!win) s.write(rc, `${s.read(rc)}two\n`);
  const { output } = await s.run('rollback', '-y');
  assert.match(output, /your later edits were kept/);
  assert.deepEqual(JSON.parse(s.read('.claude/settings.json')), { a: 2 });
  assert.equal(s.read('.codex/config.toml').trim(), 'model = "y"');
  assert.equal(s.read('.gemini/settings.json'), '{"privacy": {"usageStatisticsEnabled": true}}\n// note\n');
  if (!win) assert.equal(s.read(rc), 'one\ntwo\n');
});

test('several fixes roll back one at a time or all together', async () => {
  for (const all of [false, true]) {
    const s = sandbox({ bins: ['dotnet', 'gh'], files: { [rc]: 'x\n' } });
    await s.run('fix', 'dotnet', '-y');
    await new Promise((r) => setTimeout(r, 5));
    await s.run('fix', 'github-cli', '-y');
    await s.run('rollback', '-y', ...(all ? ['--all'] : []));
    assert.equal(s.status('github-cli'), 'likely-on');
    assert.equal(s.status('dotnet'), all ? 'on' : 'pending');
    if (!all) await s.run('rollback', '-y');
    assert.equal(s.read(rc), 'x\n');
  }
});

test('a crash halfway through can be rolled back', () => {
  const s = sandbox({ files: { '.codex/config.toml': 'a = 1\n', '.gemini/settings.json': '{}' } });
  const { changes } = plan(scan(rules, s.ctx).filter((r) => r.installed), s.ctx);
  changes.push({ type: 'winenv', name: 'BOOM', value: '1', before: null });
  const ctx = { ...s.ctx, windowsEnv: { getAll: () => ({}), set() { throw new Error('crash'); } } };
  assert.throws(() => apply(changes, [], ctx), /crash/);
  rollback(listBackups(ctx)[0], ctx);
  assert.equal(s.read('.codex/config.toml'), 'a = 1\n');
  assert.equal(s.read('.gemini/settings.json'), '{}');
});

test('unreadable settings are reported and left alone', async () => {
  const s = sandbox({ files: { '.gemini/settings.json': '{ broken' }, bins: ['dotnet'] });
  assert.equal(s.status('gemini-cli'), 'error');
  const { code, output } = await s.run('fix', '-y');
  assert.equal(code, 1);
  assert.match(output, /Skipped.*Gemini/);
  assert.equal(s.read('.gemini/settings.json'), '{ broken');
  assert.equal(s.status('dotnet'), 'pending');
});

test('dry run, missing confirmation and sudo change nothing', async () => {
  const s = sandbox({ bins: ['dotnet'] });
  assert.equal((await s.run('fix', '--dry-run')).code, 0);
  assert.equal((await s.run('fix')).code, 2);
  s.ctx.env.SUDO_USER = 'me';
  assert.equal((await s.run('fix', '-y')).code, 2);
  assert.equal(s.exists('.teldoctor'), false);
});

test('--skip, tool names and bad arguments', async () => {
  const s = sandbox({ bins: ['dotnet', 'gh'] });
  assert.doesNotMatch((await s.run('fix', '--dry-run', '--skip', 'dotnet')).output, /DOTNET/);
  assert.doesNotMatch((await s.run('fix', 'dotnet', '--dry-run')).output, /GH_/);
  for (const bad of [['nope'], ['fix', 'nope'], ['--nope'], ['--skip']]) assert.equal((await s.run(...bad)).code, 2);
  assert.equal(JSON.parse((await s.run('scan', '--json')).output).exposed, 2);
});

test('symlinked dotfiles stay symlinks and keep their mode', posix, async () => {
  const s = sandbox({ files: { 'dots/bashrc': 'x\n' }, bins: ['dotnet'] });
  fs.chmodSync(path.join(s.home, 'dots/bashrc'), 0o640);
  fs.symlinkSync(path.join(s.home, 'dots/bashrc'), path.join(s.home, rc));
  await s.run('fix', '-y');
  assert.ok(fs.lstatSync(path.join(s.home, rc)).isSymbolicLink());
  assert.equal(fs.statSync(path.join(s.home, rc)).mode & 0o777, 0o640);
  assert.match(s.read('dots/bashrc'), /teldoctor/);
  await s.run('rollback', '-y');
  assert.equal(s.read('dots/bashrc'), 'x\n');
});

test('macOS bash: the login file the user already has stays in charge', posix, async (t) => {
  let bash = true;
  try { execFileSync('bash', ['-c', 'true']); } catch { bash = false; }
  for (const name of ['.bash_profile', '.bash_login', '.profile']) {
    const s = sandbox({ bins: ['dotnet'], files: { [name]: 'export MINE=yes\n' } });
    s.ctx.platform = 'darwin';
    await s.run('fix', '-y');
    assert.match(s.read(name), /teldoctor/);
    if (name !== '.bash_profile') assert.equal(s.exists('.bash_profile'), false);
    if (bash) {
      const out = execFileSync('bash', ['-lc', 'echo "$MINE $DOTNET_CLI_TELEMETRY_OPTOUT"'], { env: { PATH: process.env.PATH, HOME: s.home }, encoding: 'utf8' });
      assert.equal(out.trim(), 'yes 1');
    }
    await s.run('rollback', '-y');
    assert.equal(s.read(name), 'export MINE=yes\n');
  }
  if (!bash) t.diagnostic('bash is not installed');
});

test('variables that no startup file loads do not count, and fix loads them again', posix, async () => {
  const s = sandbox({ bins: ['dotnet'], files: { [rc]: 'x\n' } });
  await s.run('fix', '-y');
  s.write(rc, 'x\n');
  assert.equal(s.status('dotnet'), 'on');
  await new Promise((r) => setTimeout(r, 5));
  const { output } = await s.run('fix', '-y');
  assert.doesNotMatch(output, /env\.sh/);
  assert.match(s.read(rc), /teldoctor/);
  assert.equal(s.status('dotnet'), 'pending');
  await s.run('rollback', '-y', '--all');
  assert.equal(s.read(rc), 'x\n');
  assert.equal(s.exists('.teldoctor/env.sh'), false);
});

test('Yarn 1 has no telemetry, unless the project pins a newer Yarn', async () => {
  const pkg = (version) => ({ 'bin/node_modules/yarn/package.json': JSON.stringify({ name: 'yarn', version }) });
  const s = sandbox({ bins: ['yarn'], files: pkg('1.22.22') });
  assert.equal(s.status('yarn'), 'default-off');
  assert.match((await s.run('scan')).output, /version 1\.22\.22 has no telemetry/);
  assert.equal((await s.run('check')).code, 0);
  s.write('.yarnrc.yml', 'yarnPath: .yarn/releases/yarn-4.0.0.cjs\n');
  assert.equal(s.status('yarn'), 'likely-on');
  assert.equal(sandbox({ bins: ['yarn'], files: pkg('4.0.0') }).status('yarn'), 'likely-on');
  assert.equal(sandbox({ bins: ['yarn'] }).status('yarn'), 'likely-on');
});

test('opt-outs that tools saved themselves are read', () => {
  const win32 = process.platform === 'win32';
  const mac = process.platform === 'darwin';
  const dir = (linux, darwin, windows) => (win32 ? windows : mac ? darwin : linux);
  const envPaths = (n) => dir(`.config/${n}`, `Library/Preferences/${n}`, `AppData/${n}/Config`);
  const cases = [
    ['astro', 'astro', `${envPaths('astro')}/config.json`, (on) => `{"telemetry":{"enabled":${on}}}`],
    ['next', 'next', `${envPaths('nextjs-nodejs')}/config.json`, (on) => `{"telemetry":{"enabled":${on}}}`],
    ['gatsby', 'gatsby', '.config/gatsby/config.json', (on) => `{"telemetry":{"enabled":${on}}}`],
    ['turbo', 'turbo', `${dir('.config', 'Library/Application Support', 'AppData')}/turborepo/telemetry.json`, (on) => `{"telemetry_enabled":${on}}`],
    ['wrangler', 'wrangler', '.wrangler/metrics.json', (on) => `{"permission":{"enabled":${on}}}`],
    ['github-cli', 'gh', `${dir('.config/gh', '.config/gh', 'AppData/GitHub CLI')}/config.yml`, (on) => `version: 1\naliases:\n    telemetry: x\ntelemetry: ${on ? 'enabled' : 'disabled'}\n`],
    ['azure-cli', 'az', '.azure/config', (on) => `[other]\ncollect_telemetry = ${!on}\n[core]\ncollect_telemetry = ${on ? 'yes' : 'no'}\n`],
    ['yarn', 'yarn', '.yarnrc.yml', (on) => `enableTelemetry: ${on}\n`],
    ['nuxt', 'nuxt', '.nuxtrc', (on) => `telemetry.enabled=${on}\n`],
  ];
  if (!win32) {
    cases.push(['dvc', 'dvc', `${dir('.config', 'Library/Application Support')}/dvc/config`, (on) => `[core]\n    analytics = ${on}\n`]);
    cases.push(['homebrew', 'brew', 'brew/.git/config', (on) => `[homebrew]\n\tanalyticsdisabled = ${!on}\n`]);
  }
  for (const [id, bin, file, text] of cases) {
    assert.equal(sandbox({ bins: [bin], files: { [file]: text(false) } }).status(id), 'off', id);
    assert.equal(sandbox({ bins: [bin], files: { [file]: text(true) } }).status(id), 'on', id);
    assert.equal(sandbox({ bins: [bin] }).status(id), 'likely-on', id);
  }
  // Where the vendor lets the variable win, so do we.
  assert.equal(sandbox({ bins: ['gh'], files: { [cases[5][2]]: 'telemetry: disabled\n' }, env: { GH_TELEMETRY: '1' } }).status('github-cli'), 'on');
});

test('files that are not UTF-8 are never rewritten', async () => {
  const latin1 = Buffer.from('alias a=b # caf\xe9\n', 'latin1');
  const s = sandbox({ bins: ['dotnet'], files: { [rc]: latin1, '.gemini/settings.json': Buffer.from('{"a": "\xe9"}', 'latin1'), '.codex/config.toml': '' } });
  const { code, output } = await s.run('fix', '-y');
  assert.equal(code, 1);
  assert.match(output, /Skipped Gemini CLI: .*not UTF-8/);
  if (!win) {
    assert.match(output, /Skipped \.NET SDK: .*not UTF-8/);
    assert.equal(s.exists('.teldoctor/env.sh'), false);
  }
  assert.deepEqual(fs.readFileSync(path.join(s.home, rc)), latin1);
  assert.equal(s.status('codex'), 'off');
});

test('a fix that fails halfway undoes itself', async (t) => {
  const s = sandbox({ files: { '.codex/config.toml': 'a = 1\n', '.gemini/settings.json': '{}' } });
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (String(to).endsWith('settings.json')) throw new Error('read-only file');
    return rename(from, to);
  });
  const { code, errors } = await s.run('fix', '-y');
  assert.equal(code, 2);
  assert.match(errors, /read-only file\nThe changes made before this error were undone/);
  assert.equal(s.read('.codex/config.toml'), 'a = 1\n');
  assert.equal(listBackups(s.ctx).length, 0);
});

test('closing the prompt is a plain no', async () => {
  const s = sandbox({ bins: ['dotnet'] });
  const input = Object.assign(new PassThrough(), { isTTY: true });
  setTimeout(() => input.end(), 20);
  const { code, output, errors } = await s.runWith(input, 'fix');
  assert.equal(code, 1);
  assert.match(output, /Nothing was changed/);
  assert.equal(errors, '');
});

test('tools that are not installed are not reported as on', async () => {
  const s = sandbox();
  const scanned = (await s.run('scan', 'terraform')).output;
  assert.match(scanned, /Terraform +- +not installed/);
  assert.doesNotMatch(scanned, /ON|All 0/);
  assert.match((await s.run('fix', 'terraform', '-y')).output, /^Terraform was not found on this machine\.\n$/);
});

test('rollback refuses a tool name instead of undoing everything', async () => {
  const s = sandbox({ bins: ['dotnet', 'gh'] });
  await s.run('fix', '-y');
  assert.equal((await s.run('rollback', 'dotnet', '-y')).code, 2);
  assert.equal(s.status('dotnet'), 'pending');
});

test('next steps are commands that npx users can run', async () => {
  assert.match((await sandbox({ bins: ['gh'] }).run()).output, /Run: teldoctor fix/);
  assert.match((await sandbox({ bins: ['gh'], env: { npm_command: 'exec' } }).run()).output, /Run: npx teldoctor fix/);
});

test('programs of another machine are ignored', posix, (t) => {
  const s = sandbox({ files: { 'bin/remote-cli/code': '' } });
  fs.chmodSync(path.join(s.home, 'bin/remote-cli/code'), 0o755);
  s.ctx.env.PATH = path.join(s.home, 'bin/remote-cli');
  assert.equal(findBinary('code', s.ctx), null);
  // A Windows drive cannot be faked in a sandbox, so check which folders are looked at.
  const seen = [];
  const { statSync } = fs;
  t.mock.method(fs, 'statSync', (f, ...rest) => { seen.push(f); return statSync(f, ...rest); });
  const look = (env) => { seen.length = 0; findBinary('gh', { ...s.ctx, env: { PATH: '/mnt/c/tools:/mnt/data/bin', ...env } }); return [...seen]; };
  assert.ok(look({}).includes('/mnt/c/tools/gh'));
  const wsl = look({ WSL_DISTRO_NAME: 'Ubuntu' });
  assert.ok(!wsl.includes('/mnt/c/tools/gh') && wsl.includes('/mnt/data/bin/gh'));
});

for (const shell of ['bash', 'zsh', 'fish']) {
  test(`a real ${shell} picks up the variables`, posix, async (t) => {
    try { execFileSync(shell, ['-c', 'true']); } catch { t.skip(`${shell} is not installed`); return; }
    const s = sandbox({ bins: ['dotnet'], env: { SHELL: `/bin/${shell}` } });
    await s.run('fix', '-y');
    const env = { PATH: process.env.PATH, HOME: s.home, XDG_CONFIG_HOME: path.join(s.home, '.config') };
    const args = shell === 'bash' && process.platform === 'darwin' ? ['-lc'] : ['-ic'];
    const out = execFileSync(shell, [...args, 'printenv DOTNET_CLI_TELEMETRY_OPTOUT'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    assert.equal(out.trim(), '1');
  });
}
