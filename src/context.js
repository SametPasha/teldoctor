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

/** Version of the npm package a binary belongs to, read from its package.json. Null if unknown. */
export function packageVersion(binary, name) {
  let real = binary;
  try { real = fs.realpathSync(binary); } catch { /* use it as it is */ }
  const dir = path.dirname(binary);
  const candidates = [
    path.join(path.dirname(real), '..'), // <package>/bin/<file>
    path.join(path.dirname(real), '..', 'libexec'), // Homebrew
    path.join(dir, 'node_modules', name), // npm's global folder on Windows
    path.join(dir, '..', name), // node_modules/.bin on Windows
  ];
  for (const candidate of candidates) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(candidate, 'package.json'), 'utf8'));
      if (pkg.name === name && typeof pkg.version === 'string') return pkg.version;
    } catch { /* not here */ }
  }
  return null;
}

/** Is there a file with this name in the current folder or any folder above it? */
export function inProject(file, ctx) {
  for (let dir = path.resolve(ctx.cwd); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, file))) return true;
    if (dir === path.dirname(dir)) return false;
  }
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
