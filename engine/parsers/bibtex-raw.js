// SPDX-License-Identifier: Apache-2.0
// A small, tolerant reader for the raw text of a .bib file.
//
// Citation.js does the real parsing. This module only finds where each
// entry starts and ends, so that:
//   - one broken entry no longer fails the whole file: the file is
//     re-parsed entry by entry, and the bad one is reported with its line;
//   - title brace-protection ({DNA}, {I}) that Citation.js drops can be put
//     back on the parsed record.

/**
 * Split .bib text into blocks. Returns [{ type, key, text, line, closed }]
 * where `type` is lower-case ("article", "string", "comment", ...), `line`
 * is 1-based, and `closed` is false when the braces never balance (the
 * entry runs to the next "@" at the start of a line, or to the end).
 */
export function splitBibEntries(text) {
  const src = String(text ?? '');
  const blocks = [];
  const at = /@\s*([A-Za-z]+)\s*([{(])/g;
  let m;
  // Line numbers counted incrementally (counting from the top for every
  // entry was quadratic: 560 entries took 140 ms).
  let linePos = 0;
  let line = 1;
  while ((m = at.exec(src))) {
    const start = m.index;
    const open = m[2];
    const close = open === '{' ? '}' : ')';
    let depth = 0;
    let i = m.index + m[0].length - 1;
    let end = -1;
    for (; i < src.length; i++) {
      const ch = src[i];
      if (ch === '\\') { i++; continue; }
      if (ch === open || (open === '(' && ch === '{')) depth++;
      else if (ch === close || (open === '(' && ch === '}')) {
        depth--;
        if (depth === 0) { end = i + 1; break; }
      }
      // An "@type{" at the start of a line inside an unclosed entry means
      // the previous one never closed.
      if (depth > 0 && ch === '\n' && /^\s*@\s*[A-Za-z]+\s*[{(]/.test(src.slice(i + 1, i + 80))) break;
    }
    const closed = end !== -1;
    if (!closed) end = i < src.length ? i + 1 : src.length;
    const body = src.slice(start, end);
    const key = (body.match(/^@\s*[A-Za-z]+\s*[{(]\s*([^,\s{}()]+)\s*,/) || [])[1] ?? null;
    blocks.push({
      type: m[1].toLowerCase(),
      key,
      text: body,
      line: (() => {
        for (; linePos < start; linePos++) if (src.charCodeAt(linePos) === 10) line++;
        return line;
      })(),
      closed,
    });
    at.lastIndex = end;
  }
  return blocks;
}

/**
 * The raw value of one field of an entry ("title = {...}"), braces kept off.
 * Returns null when the field is missing or not brace/quote delimited.
 */
export function rawField(entryText, field) {
  const rx = new RegExp(`[,{(]\\s*${field}\\s*=\\s*`, 'i');
  const m = rx.exec(entryText);
  if (!m) return null;
  let i = m.index + m[0].length;
  const open = entryText[i];
  if (open !== '{' && open !== '"') return null;
  let depth = 0;
  for (let j = i; j < entryText.length; j++) {
    const ch = entryText[j];
    if (ch === '\\') { j++; continue; }
    if (open === '{') {
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) return entryText.slice(i + 1, j); }
    } else {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '"' && depth === 0 && j > i) return entryText.slice(i + 1, j);
    }
  }
  return null;
}

/**
 * Top-level brace groups in a field value that protect case: "{DNA}",
 * "{I}", "{Deep Learning}". Groups that start with a command ("{\"O}",
 * "{\LaTeX}") are special characters, not protection, and are skipped.
 */
export function protectedGroups(value) {
  const out = [];
  const s = String(value ?? '');
  let depth = 0;
  let start = -1;
  // Groups in maths ("$\mathbb{R}^{n}$") are not case protection either.
  let inMath = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '$') { inMath = !inMath; continue; }
    if (inMath) continue;
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && start !== -1) {
        const inner = s.slice(start + 1, i);
        // A command's argument (\textit{...}, \url{...}) is not protection.
        const isArgument = /\\[A-Za-z]+\*?\s*(\[[^\]]*\])?\s*$/.test(s.slice(Math.max(0, start - 500), start));
        if (!isArgument && !inner.startsWith('\\') && /^[^\\{}$]+$/.test(inner) && /\p{L}/u.test(inner)) out.push(inner);
        start = -1;
      }
    }
  }
  return out;
}
