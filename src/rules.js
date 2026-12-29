import fs from 'node:fs';

const DIR = new URL('../rules/', import.meta.url);

export function loadRules(dir = DIR) {
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => validate(JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')), f));
}

/** Rules end up in shell files, so names and values are checked strictly. */
export function validate(rule, file) {
  const need = (ok, msg) => { if (!ok) throw new Error(`rules/${file}: ${msg}`); };
  need(file === `${rule.id}.json`, 'the file name must match "id"');
  need(rule.name && rule.category, '"name" and "category" are required');
  need(/^https:\/\//.test(rule.docs ?? ''), '"docs" must link to official documentation');
  need(rule.detect?.bins?.length || rule.detect?.paths?.length, '"detect" is empty');
  need(Array.isArray(rule.controls), '"controls" must be a list');
  need(rule.controls.length || rule.defaultOff, 'no controls');
  if (rule.unaffected) {
    need(rule.unaffected.package && Number.isInteger(rule.unaffected.belowMajor), '"unaffected" needs "package" and "belowMajor"');
  }
  for (const control of rule.controls) {
    need(control.id && control.label && control.options?.length, 'incomplete control');
    need(control.options[0].format !== 'ini', 'INI files are only read, so they cannot be the first option');
    for (const o of control.options) {
      if (o.env) {
        need(/^[A-Z][A-Z0-9_]*$/.test(o.env), `bad variable name "${o.env}"`);
        need(/^[A-Za-z0-9_.-]+$/.test(o.value), `bad value for ${o.env}`);
      } else {
        need(o.file && ['json', 'toml', 'ini'].includes(o.format) && o.key?.length, 'incomplete file option');
        need(o.format !== 'ini' || o.key.length <= 2, 'INI supports [key] or [section, key] only');
        need(o.format !== 'toml' || (o.key.length === 2 && typeof o.value === 'boolean'), 'TOML supports [table, key] booleans only');
      }
    }
  }
  return rule;
}
