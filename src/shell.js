import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const BEGIN = '# >>> teldoctor >>>';
export const END = '# <<< teldoctor <<<';

export function detectShell(ctx) {
  if (ctx.platform === 'win32') return 'windows';
  const name = path.basename(ctx.env.SHELL ?? '');
  return ['bash', 'zsh', 'fish'].includes(name) ? name : 'sh';
}

/** Terminal.app opens login shells: they skip .bashrc and read only the first of these that exists. */
function bashLoginFile(ctx) {
  const files = ['.bash_profile', '.bash_login', '.profile'].map((f) => path.join(ctx.home, f));
  return files.find((f) => fs.existsSync(f)) ?? files[0];
}

/** envFile holds the variables; rcFile (if any) loads it. */
export function shellFiles(shell, ctx) {
  if (shell === 'fish') {
    const config = ctx.env.XDG_CONFIG_HOME || path.join(ctx.home, '.config');
    return { envFile: path.join(config, 'fish', 'conf.d', 'teldoctor.fish') };
  }
  const envFile = path.join(ctx.stateDir, 'env.sh');
  const rc = {
    zsh: path.join(ctx.env.ZDOTDIR || ctx.home, '.zshrc'),
    bash: ctx.platform === 'darwin' ? bashLoginFile(ctx) : path.join(ctx.home, '.bashrc'),
    sh: path.join(ctx.home, '.profile'),
  }[shell];
  return { envFile, rcFile: rc };
}

export function parseEnvFile(text) {
  const vars = {};
  for (const m of text.matchAll(/^(?:export |set -gx )(\w+)[= ]'?([\w.-]*)'?\s*$/gm)) vars[m[1]] = m[2];
  return vars;
}

export function renderEnvFile(vars, shell) {
  const lines = Object.keys(vars).sort().map((k) => (shell === 'fish'
    ? `set -gx ${k} '${vars[k]}'`
    : `export ${k}='${vars[k]}'`));
  return `# Managed by teldoctor. Undo with: teldoctor rollback\n${lines.join('\n')}\n`;
}

export function rcBlock(envFile) {
  const quoted = `'${envFile.replace(/'/g, `'\\''`)}'`;
  return `${BEGIN}\n[ -f ${quoted} ] && . ${quoted}\n${END}\n`;
}

export function removeBlock(text) {
  const start = text.indexOf(BEGIN);
  const end = text.indexOf(END, start);
  if (start < 0 || end < 0) return text;
  return text.slice(0, start) + text.slice(end + END.length).replace(/^\r?\n/, '');
}

/** User-level variables in the Windows registry. */
export const windowsEnv = {
  run(script) {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      env: { ...process.env, POWERSHELL_TELEMETRY_OPTOUT: '1' },
    });
  },
  getAll() {
    const out = this.run("[Environment]::GetEnvironmentVariables('User') | ConvertTo-Json -Compress");
    return JSON.parse(out.trim() || '{}');
  },
  set(name, value) {
    if (!/^\w+$/.test(name)) throw new Error(`Bad variable name: ${name}`);
    const literal = value === null ? '$null' : `'${String(value).replace(/'/g, "''")}'`;
    this.run(`[Environment]::SetEnvironmentVariable('${name}', ${literal}, 'User')`);
  },
};

/** Variables that new terminals will get, even if this one does not have them yet. */
export function readPersisted(ctx) {
  try {
    if (ctx.platform === 'win32') return (ctx.windowsEnv ?? windowsEnv).getAll();
    const { envFile, rcFile } = shellFiles(detectShell(ctx), ctx);
    // Without our block in the startup file, nothing loads envFile.
    if (rcFile && !fs.readFileSync(rcFile, 'utf8').includes(BEGIN)) return {};
    return parseEnvFile(fs.readFileSync(envFile, 'utf8'));
  } catch {
    return {};
  }
}
