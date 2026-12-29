import fs from 'node:fs';
import { findBinary, inProject, packageVersion, readText, resolvePath } from './context.js';
import { readPersisted } from './shell.js';
import * as json from './jsonc.js';
import * as toml from './toml.js';
import * as ini from './ini.js';

/** "ini" can only be read, so it never comes first in a rule. */
export const editors = { json, toml, ini };

const matches = (option, value) => (option.accept ?? [option.value])
  .some((a) => String(a).toLowerCase() === String(value).toLowerCase());

/** Checks one opt-out: 'off' (opted out), 'pending', 'on' (explicitly enabled), 'unset' or 'error'. */
function checkOption(option, ctx, persisted) {
  if (option.env) {
    const current = ctx.env[option.env];
    if (current !== undefined && matches(option, current)) return { state: 'off', source: option.env };
    if (persisted[option.env] !== undefined && matches(option, persisted[option.env])) {
      return { state: 'pending', source: option.env };
    }
    return current === undefined ? { state: 'unset' } : { state: 'on', source: option.env };
  }
  const file = resolvePath(option.file, ctx);
  if (!file) return { state: 'unset' };
  let text;
  try { text = readText(file); } catch (e) { return { state: 'error', source: file, error: e.message }; }
  if (text === null) return { state: 'unset' };
  try {
    const hit = editors[option.format].get(text, option.key);
    if (!hit.found) return { state: 'unset' };
    return { state: matches(option, hit.value) ? 'off' : 'on', source: file };
  } catch (e) {
    return { state: 'error', source: file, error: e.message };
  }
}

function checkControl(control, ctx, persisted) {
  const results = control.options.map((o) => checkOption(o, ctx, persisted));
  if (control.firstSetWins) {
    return results.find((r) => r.state !== 'unset') ?? { state: 'unset' };
  }
  for (const state of ['off', 'pending', 'error', 'on']) {
    const hit = results.find((r) => r.state === state);
    if (hit) return hit;
  }
  return { state: 'unset' };
}

function detect(rule, ctx) {
  for (const bin of rule.detect.bins ?? []) {
    const file = findBinary(bin, ctx);
    if (file) return file;
  }
  for (const spec of rule.detect.paths ?? []) {
    const file = resolvePath(spec, ctx);
    if (file && fs.existsSync(file)) return file;
  }
  return null;
}

/** Returns the installed version if it is too old to have telemetry, otherwise null. */
function unaffectedVersion({ unaffected }, location, ctx) {
  if (!unaffected || !location) return null;
  if (unaffected.unlessProjectFile && inProject(unaffected.unlessProjectFile, ctx)) return null;
  const version = packageVersion(location, unaffected.package);
  return version && Number.parseInt(version, 10) < unaffected.belowMajor ? version : null;
}

/** Overall status of a tool, worst control first. */
function summarize(rule, controls) {
  const states = controls.map((c) => c.state);
  if (rule.defaultOff && !states.includes('on')) return 'default-off';
  if (states.includes('error')) return 'error';
  if (states.includes('on')) return 'on';
  // The tool may remember an opt-out in its own storage, where we did not find or do not read it.
  if (states.includes('unset')) return rule.savedState ? 'likely-on' : 'on';
  return states.includes('pending') ? 'pending' : 'off';
}

export function scan(rules, ctx) {
  const persisted = readPersisted(ctx);
  return rules.map((rule) => {
    const location = detect(rule, ctx);
    const controls = rule.controls.map((c) => ({ control: c, ...checkControl(c, ctx, persisted) }));
    const status = summarize(rule, controls);
    const unaffected = ['off', 'pending'].includes(status) ? null : unaffectedVersion(rule, location, ctx);
    return { rule, installed: Boolean(location), location, controls, unaffected, status: unaffected ? 'default-off' : status };
  });
}

export const isExposed = (r) => r.installed && ['on', 'likely-on', 'error'].includes(r.status);
