/**
 * Edits one boolean inside one top-level TOML table (path = [table, key]).
 * Anything more exotic is refused, so the caller can ask the user to do it by hand.
 */
function locate(text, [table, key]) {
  const out = { header: -1, value: null };
  let offset = 0;
  let current = '';
  let multiline = null;
  for (const line of text.split(/(?<=\n)/)) {
    if (multiline) {
      if (line.split(multiline).length % 2 === 0) multiline = null;
    } else {
      const head = /^\s*\[([^[\]]+)\]\s*(#.*)?\r?\n?$/.exec(line);
      const pair = /^(\s*([\w."'-]+(?:\s*\.\s*[\w"'-]+)*)\s*=\s*)([^\r\n]*)/.exec(line);
      if (head) {
        current = head[1].trim().replace(/["']/g, '');
        if (current === table) out.header = offset + line.length;
      } else if (/^\s*\[\[/.test(line)) {
        current = '[[array]]';
      } else if (pair) {
        const name = pair[2].replace(/["'\s]/g, '');
        if (current === '' && name === table) throw new Error(`"${table}" is an inline table`);
        if ((current === table && name === key) || (current === '' && name === `${table}.${key}`)) {
          const raw = /^(true|false)\b/.exec(pair[3])?.[0];
          if (!raw) throw new Error(`"${table}.${key}" is not a boolean`);
          const start = offset + pair[1].length;
          out.value = { start, end: start + raw.length, raw, lineStart: offset, lineEnd: offset + line.length };
        } else if (current === '' && name.startsWith(`${table}.`)) out.dotted = true;
        for (const quote of ['"""', "'''"]) {
          if (line.split(quote).length % 2 === 0) multiline = quote;
        }
      }
    }
    offset += line.length;
  }
  return out;
}

export function get(text, keys) {
  const { header, value } = locate(text, keys);
  if (!value) return { found: false, depth: header >= 0 ? 1 : 0 };
  return { found: true, value: value.raw === 'true', raw: value.raw, depth: 2 };
}

export function set(text, keys, value) {
  return setRaw(text, keys, String(value));
}

export function setRaw(text, keys, raw) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const at = locate(text, keys);
  if (at.value) return text.slice(0, at.value.start) + raw + text.slice(at.value.end);
  if (at.dotted) throw new Error(`"${keys[0]}" uses dotted keys`);
  const line = `${keys[1]} = ${raw}${eol}`;
  if (at.header >= 0) {
    const gap = text[at.header - 1] === '\n' ? '' : eol;
    return text.slice(0, at.header) + gap + line + text.slice(at.header);
  }
  const gap = !text ? '' : text.endsWith('\n') ? eol : eol + eol;
  return `${text}${gap}[${keys[0]}]${eol}${line}`;
}

export function remove(text, keys) {
  if (keys.length > 1) {
    const { value } = locate(text, keys);
    return value ? text.slice(0, value.lineStart) + text.slice(value.lineEnd) : text;
  }
  // Drop the table header only when nothing is left under it.
  const lines = text.split(/(?<=\n)/);
  const at = lines.findIndex((l) => l.trim() === `[${keys[0]}]`);
  const next = lines.slice(at + 1).find((l) => l.trim());
  if (at < 0 || (next && !/^\s*\[/.test(next))) return text;
  lines.splice(at, 1);
  if (at > 0 && !lines[at - 1].trim()) lines.splice(at - 1, 1);
  return lines.join('');
}
