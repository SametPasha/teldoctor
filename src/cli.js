import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { createContext } from './context.js';
import { loadRules } from './rules.js';
import { scan, isExposed } from './scan.js';
import { plan } from './fix.js';
import { apply, listBackups, rollback } from './journal.js';
import { detectShell } from './shell.js';

const HELP = `teldoctor - find and switch off telemetry in your developer tools

Usage
  teldoctor [scan]            Show installed tools and their telemetry status
  teldoctor fix [tool...]     Opt out (asks first, saves a backup)
  teldoctor rollback          Undo the last fix
  teldoctor check             Like scan, but exits 1 if something is still on
  teldoctor why <tool>        What is collected, how to opt out, official docs
  teldoctor list              Every tool teldoctor knows

Options
  --all            scan: include tools that are not installed
                   rollback: undo every fix
  --skip <a,b>     Ignore these tools
  --dry-run        fix: show the plan and stop
  -y, --yes        Do not ask for confirmation
  --json           Machine-readable output (scan, check)
  -h, --help       -v, --version

teldoctor makes no network requests and never runs the tools it finds.`;

const LABEL = {
  on: ['ON', 31], 'likely-on': ['ON?', 33], error: ['UNREADABLE', 33],
  pending: ['OFF*', 36], off: ['OFF', 32], 'default-off': ['OFF', 32],
};

class UsageError extends Error {}

function parseArgs(argv) {
  const opts = { _: [], skip: [] };
  const flags = { '--all': 'all', '--dry-run': 'dryRun', '-y': 'yes', '--yes': 'yes', '--json': 'json', '-h': 'help', '--help': 'help', '-v': 'version', '--version': 'version' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (Object.hasOwn(flags, a)) opts[flags[a]] = true;
    else if (a === '--skip') {
      if (!argv[i + 1]) throw new UsageError('--skip needs a tool name');
      opts.skip.push(...argv[++i].split(','));
    } else if (a.startsWith('-')) throw new UsageError(`Unknown option: ${a}`);
    else opts._.push(a);
  }
  return opts;
}

export async function main(argv, { ctx = createContext(), out = process.stdout, input = process.stdin } = {}) {
  const color = out.isTTY && !ctx.env.NO_COLOR;
  const paint = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const print = (s = '') => out.write(`${s}\n`);
  const ui = { print, paint, dim: (s) => paint(2, s), bold: (s) => paint(1, s), out, input,
    // People who came through npx have no "teldoctor" command to run next.
    self: ctx.env.npm_command === 'exec' ? 'npx teldoctor' : 'teldoctor' };

  try {
    const opts = parseArgs(argv);
    if (opts.help) { print(HELP); return 0; }
    if (opts.version) {
      print(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
      return 0;
    }
    const [command = 'scan', ...names] = opts._;
    if (!Object.hasOwn(commands, command)) throw new UsageError(`Unknown command: ${command}`);
    const run = commands[command];
    const all = loadRules();
    for (const n of [...names, ...opts.skip]) {
      if (!all.some((r) => r.id === n)) throw new UsageError(`Unknown tool: ${n} (see "teldoctor list")`);
    }
    const rules = all.filter((r) => !opts.skip.includes(r.id));
    return await run({ rules, names, opts, ctx, ui });
  } catch (e) {
    process.stderr.write(`${e instanceof UsageError ? e.message : `Error: ${e.message}`}\n`);
    return 2;
  }
}

const commands = {
  scan(args) {
    show(args);
    return 0;
  },

  check(args) {
    return show(args).some(isExposed) ? 1 : 0;
  },

  async fix({ rules, names, opts, ctx, ui }) {
    if (ctx.env.SUDO_USER) throw new UsageError('Run teldoctor without sudo: it changes settings for your own user.');
    const selected = select(scan(rules, ctx), names, false);
    const results = selected.filter((r) => r.installed);
    for (const r of selected) if (!r.installed) ui.print(`${r.rule.name} was not found on this machine.`);
    const { steps, problems, changes, needsNewTerminal } = plan(results.filter(isExposed), ctx);

    for (const p of problems) ui.print(`${ui.paint(33, 'Skipped')} ${p.rule.name}: ${p.error}\n        By hand: ${p.rule.docs}`);
    if (!steps.length) {
      if (results.length || !names.length) ui.print(results.length ? 'Nothing to change.' : 'No supported tools found.');
      return problems.length ? 1 : 0;
    }

    ui.print(ui.bold('Plan'));
    let last;
    for (const s of steps) {
      if (s.rule !== last) {
        ui.print(`  ${ui.bold(s.rule.name)}`);
        if (s.rule.sideEffect) ui.print(`    ${ui.paint(33, '!')} ${s.rule.sideEffect}`);
      }
      last = s.rule;
      ui.print(`    ${s.control.label}: ${ui.dim(tilde(s.target, ctx))}`);
    }
    ui.print(`\n${ui.bold('Will write')}`);
    for (const c of changes) ui.print(`  ${c.type === 'winenv' ? `User variable ${c.name}` : tilde(c.path, ctx)}`);
    ui.print();

    if (opts.dryRun) { ui.print('Dry run: nothing was changed.'); return 0; }
    if (!opts.yes && !(await confirm('Apply these changes?', ui))) { ui.print('Nothing was changed.'); return 1; }

    let id;
    try {
      id = apply(changes, [...new Set(steps.map((s) => s.rule.id))], ctx);
    } catch (e) {
      if (!e.journal) throw e;
      const undone = rollback(e.journal, ctx).every((r) => r.result !== 'failed');
      throw new Error(`${e.message}\n${undone
        ? 'The changes made before this error were undone.'
        : `Some changes could not be undone. Fix the cause, then run: ${ui.self} rollback`}`);
    }
    ui.print(`${ui.paint(32, 'Done.')} Backup: ${id}`);
    if (needsNewTerminal) {
      ui.print(detectShell(ctx) === 'sh'
        ? 'Log out and back in for the change to take effect.' // only login shells read .profile
        : 'Open a new terminal for the change to take effect.');
    }
    ui.print(`Undo any time with: ${ui.self} rollback`);
    return problems.length ? 1 : 0;
  },

  async rollback({ names, opts, ctx, ui }) {
    if (names.length) throw new UsageError('rollback undoes a whole fix, not single tools. Run it without a tool name.');
    const backups = listBackups(ctx);
    if (!backups.length) { ui.print('Nothing to undo.'); return 0; }
    const targets = (opts.all ? backups : backups.slice(-1)).reverse();
    for (const b of targets) ui.print(`${b.id}  ${ui.dim(b.tools.join(', '))}`);
    if (!opts.yes && !(await confirm(`Undo ${targets.length === 1 ? 'this fix' : `these ${targets.length} fixes`}?`, ui))) {
      ui.print('Nothing was changed.');
      return 1;
    }
    let failed = false;
    for (const b of targets) {
      for (const r of rollback(b, ctx)) {
        failed ||= r.result === 'failed';
        ui.print(`  ${r.result.padEnd(9)} ${tilde(r.target, ctx)}${r.detail ? ui.dim(` (${r.detail})`) : ''}`);
      }
      if (failed) break;
    }
    ui.print(failed ? 'Some files could not be restored. The backup was kept.' : 'Restored. Open a new terminal to drop the old variables.');
    return failed ? 1 : 0;
  },

  why({ rules, names, ui }) {
    if (!names.length) throw new UsageError(`Which tool? For example: ${ui.self} why github-cli`);
    for (const rule of rules.filter((r) => names.includes(r.id))) {
      ui.print(`${ui.bold(rule.name)}  ${ui.dim(rule.docs)}`);
      for (const c of rule.controls) {
        ui.print(`  ${c.label}, any of:`);
        // Files a tool saves for itself are better changed with its own command, shown below.
        for (const o of c.options.filter((x) => x.env || !rule.savedState)) {
          ui.print(`    ${o.env ? `${o.env}=${o.value}` : `${typeof o.file === 'string' ? o.file : o.file[process.platform] ?? o.file.linux}: ${o.key.join('.')} = ${JSON.stringify(o.value)}`}`);
        }
      }
      if (rule.savedState) ui.print(`  Built-in command: ${rule.savedState}`);
      if (rule.sideEffect) ui.print(`  Side effect: ${rule.sideEffect}`);
      if (rule.note) ui.print(`  Note: ${rule.note}`);
      ui.print();
    }
    return 0;
  },

  list({ rules, ui }) {
    for (const r of rules) ui.print(`${r.id.padEnd(14)} ${r.name.padEnd(22)} ${ui.dim(r.docs)}`);
    ui.print(`\n${rules.length} tools`);
    return 0;
  },
};

function show({ rules, names, opts, ctx, ui }) {
  const results = select(scan(rules, ctx), names, opts.all);
  if (opts.json) printJson(results, ui); else printTable(results, ui);
  return results;
}

function select(results, names, all) {
  if (names.length) return results.filter((r) => names.includes(r.rule.id));
  return all ? results : results.filter((r) => r.installed);
}

function printTable(results, ui) {
  if (!results.length) { ui.print(`No supported tools found. See "${ui.self} list".`); return; }
  const rank = Object.keys(LABEL);
  const order = (r) => (r.installed ? rank.indexOf(r.status) : rank.length);
  const rows = [...results].sort((a, b) => order(a) - order(b));
  const width = Math.max(...rows.map((r) => r.rule.name.length)) + 2;
  for (const r of rows) {
    const [text, code] = r.installed ? LABEL[r.status] : ['-', 2];
    ui.print(`  ${r.rule.name.padEnd(width)}${ui.paint(code, text.padEnd(12))}${ui.dim(reason(r))}`);
  }
  const exposed = rows.filter(isExposed).length;
  const installed = rows.filter((r) => r.installed).length;
  if (!installed) return;
  ui.print();
  if (rows.some((r) => r.installed && r.status === 'likely-on')) ui.print(ui.dim('ON?   No opt-out found, but the tool may remember one in its own storage.'));
  if (rows.some((r) => r.installed && r.status === 'pending')) ui.print(ui.dim('OFF*  Takes effect in new terminals.'));
  ui.print(exposed
    ? `${ui.bold(`${exposed} of ${installed}`)} installed tools are not opted out. Run: ${ui.self} fix`
    : `All ${installed} installed tools are opted out or off by default.`);
}

function reason(r) {
  if (!r.installed) return 'not installed';
  if (r.unaffected) return `version ${r.unaffected} has no telemetry`;
  if (r.status === 'default-off') return 'off by default';
  const missing = r.controls.filter((c) => !['off', 'pending'].includes(c.state));
  if (!missing.length) return [...new Set(r.controls.map((c) => path.basename(c.source)))].join(', ');
  const [first] = missing;
  if (first.state === 'error') return first.error;
  if (first.state === 'on') return `enabled in ${path.basename(first.source)}`;
  return missing.map((c) => c.control.label.toLowerCase()).join(', ');
}

function printJson(results, ui) {
  ui.print(JSON.stringify({
    version: 1,
    exposed: results.filter(isExposed).length,
    tools: results.map((r) => ({
      id: r.rule.id, name: r.rule.name, installed: r.installed, status: r.status, docs: r.rule.docs,
      controls: r.controls.map((c) => ({ id: c.control.id, state: c.state, source: c.source })),
    })),
  }, null, 2));
}

const tilde = (s, ctx) => (s.startsWith(ctx.home + path.sep) ? `~${s.slice(ctx.home.length)}` : s);

async function confirm(question, ui) {
  if (!ui.input.isTTY) throw new UsageError('No terminal to ask on. Use --yes to confirm or --dry-run to preview.');
  const rl = readline.createInterface({ input: ui.input, output: ui.out });
  // Ctrl+C and Ctrl+D close the prompt. Depending on the Node.js version, the question then rejects or never settles.
  const closed = new Promise((resolve) => { rl.once('close', () => resolve(null)); });
  const answer = await Promise.race([rl.question(`${question} [y/N] `).catch(() => null), closed]);
  rl.close();
  if (answer === null) ui.print();
  return /^y(es)?$/i.test((answer ?? '').trim());
}
