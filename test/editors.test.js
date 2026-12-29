import test from 'node:test';
import assert from 'node:assert/strict';
import * as json from '../src/jsonc.js';
import * as toml from '../src/toml.js';

const samples = [
  ['empty file', ''],
  ['empty object', '{}'],
  ['one line', '{"a": 1}'],
  ['comments and trailing comma', '{\n    // theme\n    "a": 1, /* x */\n    "url": "http://x//y", // "k": 5\n}\n'],
  ['comment after brace', '{ // hi\n  "a": [1, {"k": 2}]\n}'],
  ['windows line endings', '{\r\n\t"a": "\\"}",\r\n\t"b": null\r\n}\r\n'],
  ['byte order mark', '\ufeff{\n  "a": 1\n}\n'],
  ['only a comment inside', '{\n  // nothing yet\n}\n'],
];

for (const [name, text] of samples) {
  test(`json: set then remove, ${name}`, () => {
    for (const keys of [['k'], ['p', 'k'], ['telemetry.level']]) {
      const edited = json.set(text, keys, 'off');
      assert.equal(json.get(edited, keys).value, 'off');
      if (text.includes('"a"')) assert.equal(json.get(edited, ['a']).raw, json.get(text, ['a']).raw);
      for (const c of text.match(/\/\/ \w+.*|\/\*.*?\*\//g) ?? []) assert.ok(edited.includes(c.trim()), c);
      const removed = json.remove(edited, keys);
      assert.equal(json.get(removed, keys).found, false);
      if (text && keys.length === 1) assert.deepEqual(removed.replace(/\s/g, ''), text.replace(/\s/g, ''));
    }
  });
}

test('json: existing value is replaced in place, last duplicate wins', () => {
  assert.equal(json.set('{"k": true, "z": 1}', ['k'], false), '{"k": false, "z": 1}');
  assert.equal(json.set('{"k": 1, "k": 2}', ['k'], 3), '{"k": 1, "k": 3}');
});

test('json: removing the last property removes the comma before it', () => {
  assert.equal(json.remove('{\n  "a": 1, // c\n  "k": 2\n}\n', ['k']), '{\n  "a": 1 // c\n}\n');
});

test('json: broken or unexpected files are refused', () => {
  for (const bad of ['{', '{"a" 1}', '{"a": }', '[] x', '{"a": /*', '{"a": "x']) assert.throws(() => json.set(bad, ['k'], 1), bad);
  assert.throws(() => json.set('[]', ['k'], 1), /not an object/);
  assert.throws(() => json.set('{"env": 5}', ['env', 'k'], 1), /not an object/);
});

const K = ['analytics', 'enabled'];
test('toml: creates, updates and removes', () => {
  assert.equal(toml.set('', K, false), '[analytics]\nenabled = false\n');
  assert.equal(toml.set('model = "x"', K, false), 'model = "x"\n\n[analytics]\nenabled = false\n');
  assert.equal(toml.set('[analytics] # c\nenabled = true # why\n[b]\nenabled = true\n', K, false),
    '[analytics] # c\nenabled = false # why\n[b]\nenabled = true\n');
  assert.equal(toml.set('[analytics]\nother = 1\n', K, false), '[analytics]\nenabled = false\nother = 1\n');
  assert.equal(toml.set('analytics.enabled = true\n', K, false), 'analytics.enabled = false\n');
  let t = toml.set('a = 1\n', K, false);
  t = toml.remove(toml.remove(t, K), ['analytics']);
  assert.equal(t.trim(), 'a = 1');
});

test('toml: ignores look-alikes in strings, comments and other tables', () => {
  const text = 'x = """\n[analytics]\nenabled = true\n"""\n# [analytics]\n[other.analytics]\nenabled = true\n[[analytics2]]\nenabled = true\n';
  assert.equal(toml.get(text, K).found, false);
  assert.ok(toml.set(text, K, false).startsWith(text));
});

test('toml: refuses forms it cannot edit safely', () => {
  assert.throws(() => toml.set('analytics = { enabled = true }\n', K, false), /inline/);
  assert.throws(() => toml.set('analytics.other = 1\n', K, false), /dotted/);
  assert.throws(() => toml.set('[analytics]\nenabled = "x"\n', K, false), /boolean/);
});
