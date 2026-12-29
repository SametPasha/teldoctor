/**
 * Read-only lookup of one value in the simple "key = value" and "key: value" files
 * that tools save for themselves (INI, git config, flat YAML, .nuxtrc).
 * path = [key] for a top-level key, or [section, key].
 */
export function get(text, keys) {
  const key = keys.at(-1).toLowerCase();
  const section = keys.length > 1 ? keys[0].toLowerCase() : '';
  let current = '';
  let found;
  for (const line of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    const head = /^\s*\[\s*([^\]]+?)\s*\]/.exec(line);
    if (head) { current = head[1].toLowerCase(); continue; }
    // Indented lines are normal inside a section, but nested (someone else's) in YAML.
    const pair = /^(\s*)([\w.-]+)\s*[=:]\s*(.*?)\s*$/.exec(line);
    if (!pair || current !== section || (!section && pair[1]) || pair[2].toLowerCase() !== key) continue;
    found = pair[3].replace(/(^|\s+)[#;].*$/, '').replace(/^(["'])(.*)\1$/, '$2');
  }
  return found === undefined ? { found: false, depth: 0 } : { found: true, value: found, raw: found, depth: keys.length };
}
