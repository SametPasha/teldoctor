/**
 * Small JSON-with-comments editor. It changes only the bytes it must, so
 * comments, ordering and formatting in the user's settings survive.
 */
export function parse(text) {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  const fail = (msg) => { throw new Error(`Invalid JSON at offset ${i}: ${msg}`); };
  const skip = () => {
    for (;;) {
      if (/\s/.test(text[i] ?? '')) i++;
      else if (text.startsWith('//', i)) { while (i < text.length && text[i] !== '\n') i++; }
      else if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2);
        if (end < 0) fail('unclosed comment');
        i = end + 2;
      } else return;
    }
  };
  const string = () => {
    const start = i++;
    while (text[i] !== '"') {
      if (i >= text.length || text[i] === '\n') fail('unclosed string');
      i += text[i] === '\\' ? 2 : 1;
    }
    i++;
    return JSON.parse(text.slice(start, i));
  };
  const value = () => {
    skip();
    const start = i;
    if (text[i] === '{') {
      i++;
      const props = [];
      for (;;) {
        skip();
        if (text[i] === '}') { i++; return { type: 'object', start, end: i, props }; }
        if (text[i] !== '"') fail('expected a key');
        const keyStart = i;
        const key = string();
        skip();
        if (text[i++] !== ':') fail('expected ":"');
        const node = value();
        props.push({ key, keyStart, node });
        skip();
        if (text[i] === ',') i++;
        else if (text[i] !== '}') fail('expected "," or "}"');
      }
    }
    if (text[i] === '[') {
      i++;
      const items = [];
      for (;;) {
        skip();
        if (text[i] === ']') { i++; return { type: 'array', start, end: i, items }; }
        items.push(value());
        skip();
        if (text[i] === ',') i++;
        else if (text[i] !== ']') fail('expected "," or "]"');
      }
    }
    if (text[i] === '"') return { type: 'scalar', value: string(), start, end: i };
    const word = /^[-+.\w]+/.exec(text.slice(i, i + 64))?.[0];
    if (!word) fail('expected a value');
    let parsed;
    try { parsed = JSON.parse(word); } catch { fail(`unexpected "${word}"`); }
    i += word.length;
    return { type: 'scalar', value: parsed, start, end: i };
  };

  skip();
  if (i >= text.length) return null;
  const root = value();
  skip();
  if (i < text.length) fail('unexpected content after the root value');
  return root;
}

const child = (node, key) => node.props.findLast
  ? node.props.findLast((p) => p.key === key)
  : [...node.props].reverse().find((p) => p.key === key);

function toValue(node) {
  if (node.type === 'scalar') return node.value;
  if (node.type === 'array') return node.items.map(toValue);
  return Object.fromEntries(node.props.map((p) => [p.key, toValue(p.node)]));
}

/** Returns { found, value, raw, depth }; depth is how many path segments exist. */
export function get(text, keys) {
  let node = parse(text);
  let depth = 0;
  for (const key of keys) {
    const prop = node?.type === 'object' ? child(node, key) : undefined;
    if (!prop) return { found: false, depth };
    node = prop.node;
    depth++;
  }
  return { found: true, value: toValue(node), raw: text.slice(node.start, node.end), depth };
}

export function set(text, keys, value) {
  const result = setRaw(text, keys, JSON.stringify(value));
  if (get(result, keys).value !== value) throw new Error('Edit check failed; file left untouched');
  return result;
}

export function setRaw(text, keys, raw) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let root = parse(text);
  if (!root) { text = `${text}{}${eol}`; root = parse(text); }
  if (root.type !== 'object') throw new Error('The root of this file is not an object');

  let node = root;
  let used = 0;
  while (used < keys.length) {
    const prop = child(node, keys[used]);
    if (!prop) break;
    used++;
    node = prop.node;
    if (used < keys.length && node.type !== 'object') {
      throw new Error(`"${keys.slice(0, used).join('.')}" is not an object`);
    }
  }
  if (used === keys.length) return text.slice(0, node.start) + raw + text.slice(node.end);

  const unit = /\n([ \t]+)\S/.exec(text)?.[1] ?? '  ';
  const lineStart = text.lastIndexOf('\n', node.start) + 1;
  const base = /^[ \t]*/.exec(text.slice(lineStart))[0];
  const rest = keys.slice(used);
  let body = raw;
  for (let k = rest.length - 1; k > 0; k--) {
    const pad = base + unit.repeat(k + 1);
    body = `{${eol}${pad}${JSON.stringify(rest[k])}: ${body}${eol}${base}${unit.repeat(k)}}`;
  }
  const entry = `${JSON.stringify(rest[0])}: ${body}`;
  const inner = text.slice(node.start + 1, node.end - 1);
  const at = node.start + 1;
  if (node.props.length && !inner.includes('\n')) {
    return `${text.slice(0, at)} ${entry},${/^\s/.test(inner) ? '' : ' '}${text.slice(at)}`;
  }
  const comma = node.props.length ? ',' : '';
  const tail = inner.includes('\n') ? '' : eol + base;
  return `${text.slice(0, at)}${eol}${base}${unit}${entry}${comma}${tail}${text.slice(at)}`;
}

export function remove(text, keys) {
  let node = parse(text);
  for (const key of keys.slice(0, -1)) node = node?.type === 'object' ? child(node, key)?.node : null;
  if (node?.type !== 'object') return text;
  const prop = child(node, keys.at(-1));
  if (!prop) return text;
  const index = node.props.indexOf(prop);

  let start = prop.keyStart;
  let end = prop.node.end;
  const after = commaAfter(text, end);
  if (after >= 0) end = after + 1;
  else if (index > 0) {
    const before = commaAfter(text, node.props[index - 1].node.end);
    text = text.slice(0, before) + text.slice(before + 1);
    start--; end--;
  }
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const lineEnd = /^[ \t]*\r?\n/.exec(text.slice(end));
  if (lineEnd && !text.slice(lineStart, start).trim()) { start = lineStart; end += lineEnd[0].length; }
  else if (after >= 0) end += /^[ \t]*/.exec(text.slice(end))[0].length;
  const result = text.slice(0, start) + text.slice(end);
  parse(result);
  return result;
}

function commaAfter(text, i) {
  for (;;) {
    if (/\s/.test(text[i] ?? '')) i++;
    else if (text.startsWith('//', i)) { while (i < text.length && text[i] !== '\n') i++; }
    else if (text.startsWith('/*', i)) i = text.indexOf('*/', i + 2) + 2;
    else return text[i] === ',' ? i : -1;
  }
}
