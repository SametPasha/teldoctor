import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadRules } from '../src/rules.js';

const page = fs.readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');

test('the project page lists every supported tool', () => {
  const listed = [...page.match(/const TOOLS = \[(.*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(listed.sort(), loadRules().map((r) => r.name).sort());
  assert.ok(page.includes(`${listed.length} tools, one command`));
});

test('the project page loads nothing from other sites', () => {
  assert.doesNotMatch(page, /(?:src|srcset)=["']?(?:https?:)?\/\/|<link\b|@import|url\(["']?(?:https?:)?\/\/|fetch\(/);
});
