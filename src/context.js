import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

/** Everything that depends on the machine lives here, so tests can fake it. */
export function createContext(overrides = {}) {
  const env = overrides.env ?? process.env;
  const home = overrides.home ?? os.homedir();
  return {
    env,
    home,
    platform: process.platform,
    cwd: process.cwd(),
    stateDir: env.TELDOCTOR_HOME || path.join(home, '.teldoctor'),
    ...overrides,
  };
}

/** Expands "~" and "${VAR:-default}" in rule paths. Returns null if a variable is missing. */
export function expandPath(template, ctx) {
  let missing = false;
  const out = template.replace(/\$\{(\w+)(?::-([^}]*))?\}/g, (_, name, fallback) => {
    if (ctx.env[name]) return ctx.env[name];
    if (fallback !== undefined) return fallback;
    missing = true;
    return '';
  });
  if (missing) return null;
  return path.normalize(out.replace(/^~(?=$|[\\/])/, () => ctx.home));
}

/** A rule path is either one string or an object keyed by platform. */
export function resolvePath(spec, ctx) {
  const template = typeof spec === 'string' ? spec : spec[ctx.platform];
  return template ? expandPath(template, ctx) : null;
}

/** Finds a binary without running it: running a tool could itself send telemetry. */
export function findBinary(name, ctx) {
  const dirs = (ctx.env.PATH ?? ctx.env.Path ?? '').split(ctx.platform === 'win32' ? ';' : ':');
  dirs.push(path.join(ctx.cwd, 'node_modules', '.bin'));
  const exts = ctx.platform === 'win32'
    ? (ctx.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';')
    : [''];
  for (const dir of dirs) {
    if (!dir) continue;
    for (const ext of exts) {
      const file = path.join(dir, name + ext);
      try {
        if (!fs.statSync(file).isFile()) continue;
        if (ctx.platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch { /* not here */ }
    }
  }
  return null;
}
