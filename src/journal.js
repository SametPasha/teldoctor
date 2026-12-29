import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { readText as read } from './context.js';
import { editors } from './scan.js';
import { removeBlock, windowsEnv, parseEnvFile, renderEnvFile } from './shell.js';

const hash = (text) => createHash('sha256').update(text).digest('hex');

/** Writes through symlinks (dotfile managers use them) and never leaves a half-written file. */
export function writeFile(file, text) {
  let target = file;
  try { target = fs.realpathSync(file); } catch { fs.mkdirSync(path.dirname(file), { recursive: true }); }
  const mode = fs.existsSync(target) ? fs.statSync(target).mode & 0o777 : 0o600;
  const tmp = `${target}.teldoctor-${randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmp, text, { mode });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

const backupsDir = (ctx) => path.join(ctx.stateDir, 'backups');

/**
 * changes: [{ type: 'file', kind, path, after, edits } | { type: 'winenv', name, value, before }]
 * The full journal is on disk before the first change, so a crash can still be rolled back.
 * If a write fails, the error carries the journal so the caller can undo the ones before it.
 */
export function apply(changes, tools, ctx) {
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(2).toString('hex')}`;
  const dir = path.join(backupsDir(ctx), id);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const entries = changes.map((c, i) => {
    if (c.type === 'winenv') return c;
    const before = read(c.path);
    if (before !== c.before) throw new Error(`${c.path} changed while teldoctor was running. Nothing was modified.`);
    const backup = before === null ? null : `${i}.bak`;
    if (backup) fs.writeFileSync(path.join(dir, backup), before, { mode: 0o600 });
    return {
      type: 'file', kind: c.kind, path: c.path, backup, edits: c.edits,
      beforeHash: before === null ? null : hash(before), afterHash: hash(c.after),
    };
  });
  const journal = { version: 1, id, tools, entries };
  writeFile(path.join(dir, 'journal.json'), JSON.stringify(journal, null, 2));

  try {
    for (const c of changes) {
      if (c.type === 'winenv') (ctx.windowsEnv ?? windowsEnv).set(c.name, c.value);
      else writeFile(c.path, c.after);
    }
  } catch (e) {
    throw Object.assign(e, { journal });
  }
  return id;
}

export function listBackups(ctx) {
  let names = [];
  try { names = fs.readdirSync(backupsDir(ctx)); } catch { /* none yet */ }
  return names.sort().filter((n) => !n.endsWith('.undone')).flatMap((n) => {
    const text = read(path.join(backupsDir(ctx), n, 'journal.json'));
    return text ? [JSON.parse(text)] : [];
  });
}

/** Undoes one run. Returns one line per entry; a file the user edited since then keeps those edits. */
export function rollback(journal, ctx) {
  const dir = path.join(backupsDir(ctx), journal.id);
  const results = [...journal.entries].reverse().map((entry) => {
    try {
      return entry.type === 'winenv' ? undoWindows(entry, ctx) : undoFile(entry, dir);
    } catch (e) {
      return { target: entry.path ?? entry.name, result: 'failed', detail: e.message };
    }
  });
  if (results.every((r) => r.result !== 'failed')) fs.renameSync(dir, `${dir}.undone`);
  return results;
}

function undoWindows(entry, ctx) {
  const api = ctx.windowsEnv ?? windowsEnv;
  const now = api.getAll()[entry.name] ?? null;
  if (now !== entry.value) return { target: entry.name, result: 'kept', detail: 'you changed it since' };
  api.set(entry.name, entry.before);
  return { target: entry.name, result: 'restored' };
}

function undoFile(entry, dir) {
  const target = entry.path;
  const now = read(target);
  const nowHash = now === null ? null : hash(now);
  if (nowHash === entry.beforeHash) return { target, result: 'unchanged' };
  if (now === null) return { target, result: 'kept', detail: 'you deleted it since' };
  if (nowHash === entry.afterHash) {
    if (entry.backup) writeFile(target, read(path.join(dir, entry.backup)));
    else fs.rmSync(target);
    return entry.backup ? { target, result: 'restored' } : { target, result: 'removed', detail: 'teldoctor had created it' };
  }

  // Edited since we touched it: take out only our own changes.
  let text = now;
  if (entry.kind === 'rc') text = removeBlock(text);
  else if (entry.kind === 'env') {
    const vars = parseEnvFile(text);
    for (const e of entry.edits) if (vars[e.name] === e.value) { if (e.before === null) delete vars[e.name]; else vars[e.name] = e.before; }
    text = renderEnvFile(vars, target.endsWith('.fish') ? 'fish' : 'sh');
  } else {
    const editor = editors[entry.kind];
    for (const e of [...entry.edits].reverse()) {
      const hit = editor.get(text, e.key);
      if (!hit.found || hit.value !== e.value) continue;
      if (e.beforeRaw !== null) { text = editor.setRaw(text, e.key, e.beforeRaw); continue; }
      text = editor.remove(text, e.key);
      // Remove parents we created, if nothing else moved in.
      for (let n = e.key.length - 1; n > e.depth; n--) {
        const parent = editor.get(text, e.key.slice(0, n));
        if (entry.kind === 'json' && !(parent.found && Object.keys(parent.value).length === 0)) break;
        text = editor.remove(text, e.key.slice(0, n));
      }
    }
  }
  if (text !== now) writeFile(target, text);
  return { target, result: 'restored', detail: 'your later edits were kept' };
}
