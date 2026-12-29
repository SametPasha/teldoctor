import { readText as read, resolvePath } from './context.js';
import { editors } from './scan.js';
import { detectShell, shellFiles, parseEnvFile, renderEnvFile, rcBlock, BEGIN, windowsEnv } from './shell.js';

/** Works out every change without touching anything. The first option of a control is the one we apply. */
export function plan(results, ctx) {
  const vars = new Map();
  const files = new Map();
  const steps = [];
  const problems = [];

  for (const r of results) {
    for (const { control, state } of r.controls) {
      if (state === 'off' || state === 'pending') continue;
      const option = control.options[0];
      const step = { rule: r.rule, control, option };
      if (option.env) {
        vars.set(option.env, option.value);
        steps.push({ ...step, target: `${option.env}=${option.value}` });
        continue;
      }
      const file = resolvePath(option.file, ctx);
      try {
        if (!file) throw new Error(`not supported on ${ctx.platform}`);
        const change = files.get(file) ?? { type: 'file', kind: option.format, path: file, before: read(file), after: null, edits: [] };
        const text = change.after ?? change.before ?? '';
        const editor = editors[option.format];
        const hit = editor.get(text, option.key);
        change.after = editor.set(text, option.key, option.value);
        change.edits.push({ key: option.key, value: option.value, beforeRaw: hit.found ? hit.raw : null, depth: hit.depth });
        files.set(file, change);
        steps.push({ ...step, target: `${file}: ${option.key.join('.')} = ${JSON.stringify(option.value)}` });
      } catch (e) {
        problems.push({ ...step, target: file ?? '', error: e.message });
      }
    }
  }

  const changes = [...files.values()];
  if (!vars.size) return { steps, problems, changes, needsNewTerminal: false };
  try {
    changes.push(...(ctx.platform === 'win32' ? planWindows(vars, ctx) : planShell(vars, ctx)));
    return { steps, problems, changes, needsNewTerminal: true };
  } catch (e) {
    // The startup file cannot be edited safely. Settings files can still be fixed.
    problems.push(...steps.filter((s) => s.option.env).map((s) => ({ ...s, error: e.message })));
    return { steps: steps.filter((s) => !s.option.env), problems, changes, needsNewTerminal: false };
  }
}

function planWindows(vars, ctx) {
  const current = (ctx.windowsEnv ?? windowsEnv).getAll();
  return [...vars].map(([name, value]) => ({ type: 'winenv', name, value, before: current[name] ?? null }));
}

function planShell(vars, ctx) {
  const shell = detectShell(ctx);
  const { envFile, rcFile } = shellFiles(shell, ctx);
  const before = read(envFile);
  const merged = parseEnvFile(before ?? '');
  const edits = [...vars].map(([name, value]) => ({ name, value, before: merged[name] ?? null }));
  Object.assign(merged, Object.fromEntries(vars));
  const after = renderEnvFile(merged, shell);
  const out = after === before ? [] : [{ type: 'file', kind: 'env', path: envFile, before, after, edits }];

  if (rcFile) {
    const rc = read(rcFile);
    if (!rc?.includes(BEGIN)) {
      const gap = !rc || rc.endsWith('\n') ? '' : '\n';
      out.push({ type: 'file', kind: 'rc', path: rcFile, before: rc, after: `${rc ?? ''}${gap}${rcBlock(envFile)}`, edits: [] });
    }
  }
  return out;
}
