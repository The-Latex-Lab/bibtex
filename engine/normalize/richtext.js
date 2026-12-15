// SPDX-License-Identifier: Apache-2.0
// Title markup: one canonical form, converted per output.
//
// CSL-JSON allows a small "rich text" subset in string fields, which
// citeproc renders: <i>, <b>, <sup>, <sub>,
// <span style="font-variant:small-caps;"> and <span class="nocase">.
// That subset is our canonical form for every record, whatever its source:
//
//   normalizeSourceMarkup()  CrossRef / Europe PMC strings (JATS or HTML
//                            tags, MathML, entity-escaped tags, &amp; ...)
//                            -> canonical rich text
//   fixLogoMacros()          \LaTeX, \TeX, \BibTeX left raw by Citation.js
//                            -> case-protected text
//   richToLatex()            canonical -> BibTeX (\textit{}, \textsuperscript{},
//                            braces where case must survive a style)
//   richToPlain()            canonical -> plain text (RIS, CSV, Excel, keys),
//                            super/subscripts as Unicode where they exist
//
// Nothing here guesses: tags we do not know are dropped and their text kept;
// MathML elements we do not know contribute their text content.

// ---------------------------------------------------------------------------
// Entities

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  hellip: '…', middot: '·', times: '×', minus: '−', plusmn: '±', deg: '°',
  micro: 'µ', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε',
  kappa: 'κ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', tau: 'τ', phi: 'φ',
  omega: 'ω', Delta: 'Δ', Gamma: 'Γ', Omega: 'Ω', Sigma: 'Σ', le: '≤', ge: '≥',
  ne: '≠', asymp: '≈', rarr: '→', larr: '←', harr: '↔', prime: '′', Prime: '″',
  shy: '­', thinsp: ' ', ensp: ' ', emsp: ' ',
};

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      try { return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : m; } catch { return m; }
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body) ? NAMED_ENTITIES[body] : m;
  });
}

// ---------------------------------------------------------------------------
// Tokenizing (a tolerant tag/text scanner: titles are fragments, not XML)

const TAG_HEAD = /<(\/?)([A-Za-z][\w:.-]*)/g;
const isSpace = (c) => /\s/.test(c);

// Same tags, in order, as /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^<>]*?)?)\s*(\/?)>/g
// read with exec, in linear time: that pattern takes seconds on "<a" and
// a few thousand spaces.
function scanTags(s) {
  const tags = [];
  TAG_HEAD.lastIndex = 0;
  let m;
  while ((m = TAG_HEAD.exec(s))) {
    const from = m.index + m[0].length;
    let end = from;
    while (end < s.length && s[end] !== '<' && s[end] !== '>') end++;
    const inner = s.slice(from, end);
    let attrs, slash;
    if (s[end] !== '>') attrs = null;
    else if (inner === '' || inner === '/') { attrs = ''; slash = inner; }
    else if (isSpace(inner[0])) {
      let lead = 0;
      while (lead < inner.length && isSpace(inner[lead])) lead++;
      let k = inner.length;
      slash = '';
      if (k > lead && inner[k - 1] === '/') { slash = '/'; k--; }
      while (k > lead && isSpace(inner[k - 1])) k--;
      attrs = inner.slice(0, k);
    } else attrs = null;
    if (attrs == null) { TAG_HEAD.lastIndex = m.index + 1; continue; }
    tags.push({ index: m.index, end: end + 1, slash: m[1], name: m[2], attrs, selfClosing: slash });
    TAG_HEAD.lastIndex = end + 1;
  }
  return tags;
}

// Canonical text can hold a literal "<" (decoded from &lt;), so when
// re-reading it only the CSL subset counts as markup.
const CANONICAL_TAGS = new Set(['i', 'b', 'sup', 'sub', 'span']);

function tokenize(s, canonicalOnly = false) {
  const tokens = [];
  let last = 0;
  for (const t of scanTags(s)) {
    if (canonicalOnly && !CANONICAL_TAGS.has(t.name.toLowerCase())) continue;
    if (t.index > last) tokens.push({ kind: 'text', value: s.slice(last, t.index) });
    tokens.push({
      kind: t.slash ? 'close' : t.selfClosing ? 'empty' : 'open',
      name: t.name.toLowerCase().replace(/^[\w.-]+:/, ''), // drop mml:, jats: ...
      attrs: t.attrs,
    });
    last = t.end;
  }
  if (last < s.length) tokens.push({ kind: 'text', value: s.slice(last) });
  return tokens;
}

function attr(attrs, name) {
  const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  return m ? (m[2] ?? m[3]) : null;
}

// Build a tree; unbalanced closing tags are ignored, unclosed ones end at EOF.
function buildTree(tokens) {
  const root = { name: '#root', attrs: '', children: [] };
  const stack = [root];
  for (const t of tokens) {
    const top = stack[stack.length - 1];
    if (t.kind === 'text') top.children.push({ text: t.value });
    else if (t.kind === 'empty') top.children.push({ name: t.name, attrs: t.attrs, children: [] });
    else if (t.kind === 'open') {
      const node = { name: t.name, attrs: t.attrs, children: [] };
      top.children.push(node);
      stack.push(node);
    } else {
      const at = stack.map((n) => n.name).lastIndexOf(t.name);
      if (at > 0) stack.length = at;
    }
  }
  return root;
}

// ---------------------------------------------------------------------------
// Canonical node model: { text } | { mark: 'i'|'b'|'sup'|'sub'|'sc'|'nocase', children }

const MARK_OF = {
  i: 'i', em: 'i', italic: 'i', b: 'b', strong: 'b', bold: 'b',
  sup: 'sup', sub: 'sub', scp: 'sc', sc: 'sc', smallcaps: 'sc', 'small-caps': 'sc',
};

// `decode`: source strings carry entities; canonical text is already
// decoded, and a literal "&lt;" in it is meant literally.
function htmlToNodes(node, decode = true) {
  const out = [];
  for (const c of node.children) {
    if (c.text != null) { out.push({ text: decode ? decodeEntities(c.text) : c.text }); continue; }
    if (c.name === 'math') { out.push(...mathToNodes(c)); continue; }
    if (c.name === 'br') { out.push({ text: ' ' }); continue; }
    const style = (attr(c.attrs, 'style') || '').replace(/\s+/g, '').toLowerCase();
    const cls = (attr(c.attrs, 'class') || '').toLowerCase();
    let mark = MARK_OF[c.name] ?? null;
    if (c.name === 'span' && style.includes('font-variant:small-caps')) mark = 'sc';
    if (c.name === 'span' && /\bnocase\b/.test(cls)) mark = 'nocase';
    if (c.name === 'span' && style.includes('font-style:italic')) mark = 'i';
    if (c.name === 'span' && style.includes('font-weight:bold')) mark = 'b';
    const kids = htmlToNodes(c, decode);
    if (mark) out.push({ mark, children: kids });
    else out.push(...kids); // unknown tag: keep its text, drop the tag
  }
  return out;
}

// MathML -> canonical nodes (presentation MathML; titles use the basics).
function mathToNodes(node) {
  const kids = (node.children || []).filter((c) => c.text == null || c.text.trim() !== '' || node.name === 'mtext');
  const el = (c) => (c.text != null ? [{ text: decodeEntities(c.text) }] : mathToNodes(c));
  const args = kids.filter((c) => c.text == null);
  switch (node.name) {
    case 'annotation': case 'annotation-xml': case 'mphantom': case 'none': case 'mprescripts':
      return [];
    case 'semantics':
      return args.length ? mathToNodes(args[0]) : [];
    case 'mi': {
      const t = decodeEntities(textOf(node));
      const variant = (attr(node.attrs, 'mathvariant') || '').toLowerCase();
      if (variant.includes('bold')) return [{ mark: 'b', children: [{ text: t }] }];
      // A single-character identifier is italic in MathML unless marked normal.
      if (variant !== 'normal' && [...t].length === 1 && /\p{L}/u.test(t)) {
        return [{ mark: 'i', children: [{ text: t }] }];
      }
      return [{ text: t }];
    }
    case 'mn': case 'mo': case 'mtext': case 'ms': {
      const t = decodeEntities(textOf(node));
      const variant = (attr(node.attrs, 'mathvariant') || '').toLowerCase();
      return variant.includes('bold') ? [{ mark: 'b', children: [{ text: t }] }] : [{ text: t }];
    }
    case 'mspace':
      return [{ text: ' ' }];
    case 'msup':
      return [...nodeArg(args[0]), { mark: 'sup', children: nodeArg(args[1]) }];
    case 'msub':
      return [...nodeArg(args[0]), { mark: 'sub', children: nodeArg(args[1]) }];
    case 'msubsup':
      return [...nodeArg(args[0]), { mark: 'sub', children: nodeArg(args[1]) }, { mark: 'sup', children: nodeArg(args[2]) }];
    case 'mmultiscripts': {
      // base, (postsub postsup)*, <mprescripts/>, (presub presup)*
      const pre = args.findIndex((c) => c.name === 'mprescripts');
      const post = pre === -1 ? args.slice(1) : args.slice(1, pre);
      const before = pre === -1 ? [] : args.slice(pre + 1);
      const scripts = (list) => {
        const out = [];
        for (let i = 0; i + 1 < list.length + 1; i += 2) {
          if (list[i] && list[i].name !== 'none') out.push({ mark: 'sub', children: nodeArg(list[i]) });
          if (list[i + 1] && list[i + 1].name !== 'none') out.push({ mark: 'sup', children: nodeArg(list[i + 1]) });
        }
        return out;
      };
      return [...scripts(before), ...nodeArg(args[0]), ...scripts(post)];
    }
    case 'mfrac':
      return [...nodeArg(args[0]), { text: '/' }, ...nodeArg(args[1])];
    case 'msqrt':
      return [{ text: '√(' }, ...args.flatMap(mathToNodes), { text: ')' }];
    case 'mroot':
      return [{ text: '√(' }, ...nodeArg(args[0]), { text: ')' }];
    default:
      // math, mrow, mstyle, mpadded, menclose, mover, munder, mtable, ...
      return kids.flatMap(el);
  }
}

function nodeArg(c) {
  if (!c) return [];
  return c.text != null ? [{ text: decodeEntities(c.text) }] : mathToNodes(c);
}

function textOf(node) {
  if (node.text != null) return node.text;
  return (node.children || []).map(textOf).join('');
}

// ---------------------------------------------------------------------------
// Serializing

function simplify(nodes) {
  const out = [];
  for (const n of nodes) {
    if (n.text != null) {
      if (!n.text) continue;
      const prev = out[out.length - 1];
      if (prev && prev.text != null) prev.text += n.text;
      else out.push({ text: n.text });
    } else {
      const children = simplify(n.children);
      if (!children.length) continue;
      const prev = out[out.length - 1];
      if (prev && prev.mark === n.mark) prev.children = simplify([...prev.children, ...children]);
      else out.push({ mark: n.mark, children });
    }
  }
  return out;
}

const OPEN_TAG = {
  i: '<i>', b: '<b>', sup: '<sup>', sub: '<sub>',
  sc: '<span style="font-variant:small-caps;">', nocase: '<span class="nocase">',
};
const CLOSE_TAG = { i: '</i>', b: '</b>', sup: '</sup>', sub: '</sub>', sc: '</span>', nocase: '</span>' };

function toRich(nodes) {
  return nodes.map((n) => (n.text != null ? n.text : OPEN_TAG[n.mark] + toRich(n.children) + CLOSE_TAG[n.mark])).join('');
}

function collapseWs(s) {
  return s.replace(/[ \t\r\n\f ]+/g, (m) => (m.includes(' ') && m.length === 1 ? ' ' : ' '));
}

// Entity-escaped tags (Europe PMC: "&lt;i&gt;Aethina tumida&lt;/i&gt;").
const ESCAPED_TAG_RX = /&lt;(\/?)(i|b|em|strong|sup|sub|scp|sc|u|italic|bold)((?:\s[^&]*?)?)&gt;/gi;

/**
 * Source string (CrossRef, Europe PMC, ...) -> canonical CSL rich text.
 * Plain strings without markup or entities come back unchanged (bar
 * whitespace collapsing), so this is safe to apply to any field.
 */
export function normalizeSourceMarkup(s) {
  if (s == null) return s;
  let str = String(s);
  if (!/[<&]/.test(str)) return collapseWs(str).trim();
  str = str.replace(ESCAPED_TAG_RX, (m, slash, name, rest) => `<${slash}${name}${rest || ''}>`);
  const nodes = simplify(htmlToNodes(buildTree(tokenize(str))));
  return trimNodes(nodes);
}

function trimNodes(nodes) {
  const rich = toRich(nodes.map(function ws(n) {
    return n.text != null ? { text: collapseWs(n.text) } : { mark: n.mark, children: n.children.map(ws) };
  }));
  return rich.replace(/^ +| +$/g, '');
}

/** Canonical rich text -> node list (only the CSL subset is recognised). */
export function parseRich(s) {
  if (s == null) return [];
  const str = String(s);
  if (!str.includes('<')) return [{ text: str }];
  return simplify(htmlToNodes(buildTree(tokenize(str, true)), false));
}

/**
 * Canonical rich text with some marks removed (their text kept), e.g.
 * richWithoutMarks(s, ['nocase', 'sc']) leaves only <i> <b> <sup> <sub>.
 */
export function richWithoutMarks(s, marks) {
  if (s == null) return s;
  const str = String(s);
  if (!str.includes('<')) return str;
  const drop = new Set(marks);
  const strip = (nodes) => nodes.flatMap((n) => {
    if (n.text != null) return [n];
    return drop.has(n.mark) ? strip(n.children) : [{ mark: n.mark, children: strip(n.children) }];
  });
  return toRich(simplify(strip(parseRich(str))));
}

export function hasMarkup(s) {
  return s != null && /<(i|b|sup|sub|span)\b/i.test(String(s));
}

// ---------------------------------------------------------------------------
// Plain text

const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ' };
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', '−': '₋', '=': '₌', '(': '₍', ')': '₎' };

function scriptText(text, table) {
  const chars = [...text];
  return chars.every((c) => table[c] != null) ? chars.map((c) => table[c]).join('') : null;
}

function nodesToPlain(nodes) {
  return nodes.map((n) => {
    if (n.text != null) return n.text;
    const inner = nodesToPlain(n.children);
    if (n.mark === 'sup') return scriptText(inner, SUP) ?? inner;
    if (n.mark === 'sub') return scriptText(inner, SUB) ?? inner;
    return inner;
  }).join('');
}

/** Canonical rich text -> plain text (RIS, CSV, Excel, citation keys). */
export function richToPlain(s) {
  if (s == null) return s;
  const str = String(s);
  if (!str.includes('<')) return str;
  return nodesToPlain(parseRich(str));
}

// ---------------------------------------------------------------------------
// LaTeX

const LATEX_CMD = { i: '\\textit', b: '\\textbf', sup: '\\textsuperscript', sub: '\\textsubscript', sc: '\\textsc' };

/**
 * Canonical rich text -> BibTeX field content. `escapeSegment` escapes a
 * plain-text run (escapeTitle for titles, escapeText otherwise).
 *
 * Case: BibTeX styles change the case of titles, but leave brace groups
 * alone. \textit{...} and friends keep their argument (it is a brace group
 * that does not start with a backslash); a nocase span becomes {...}; and a
 * word glued to a super/subscript ("^{75}Kr", "H_2O") is braced too, or
 * "Kr" would print as "kr". Checked with bibtex + plain.bst.
 */
export function richToLatex(s, escapeSegment, escapeProtected = escapeSegment) {
  if (s == null) return '';
  const str = String(s);
  if (!hasMarkup(str)) return escapeSegment(str);
  const nodes = parseRich(str);
  return renderLatex(nodes, escapeSegment, escapeProtected);
}

// `escapeProtected` is used inside a nocase group, which is already braced
// (so a title escaper must not brace acronyms again: "{{DNA}}").
function renderLatex(nodes, escapeSegment, escapeProtected) {
  let out = '';
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.text != null) {
      let text = n.text;
      const prevScript = i > 0 && (nodes[i - 1].mark === 'sup' || nodes[i - 1].mark === 'sub');
      const nextScript = i + 1 < nodes.length && (nodes[i + 1].mark === 'sup' || nodes[i + 1].mark === 'sub');
      // Brace the letters glued to a script (no space between).
      let lead = '', tail = '';
      if (prevScript) {
        const m = text.match(/^[\p{L}\p{N}]+/u);
        if (m) { lead = '{' + escapeSegment(m[0]) + '}'; text = text.slice(m[0].length); }
      }
      if (nextScript) {
        const m = text.match(/[\p{L}\p{N}]+$/u);
        if (m) { tail = '{' + escapeSegment(m[0]) + '}'; text = text.slice(0, -m[0].length); }
      }
      out += lead + (text ? escapeSegment(text) : '') + tail;
      continue;
    }
    if (n.mark === 'nocase') {
      out += `{${renderLatex(n.children, escapeProtected, escapeProtected)}}`;
      continue;
    }
    out += `${LATEX_CMD[n.mark]}{${renderLatex(n.children, escapeSegment, escapeProtected)}}`;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Logo macros Citation.js leaves raw ("{\LaTeX}: A Document ..." -> "\LaTeX: ...")

const LOGOS = [
  [/\\LaTeXe(?![A-Za-z])\s*(\{\})?/g, 'LaTeX2e'],
  [/\\XeLaTeX(?![A-Za-z])\s*(\{\})?/g, 'XeLaTeX'],
  [/\\LuaLaTeX(?![A-Za-z])\s*(\{\})?/g, 'LuaLaTeX'],
  [/\\LaTeX(?![A-Za-z])\s*(\{\})?/g, 'LaTeX'],
  [/\\BibTeX(?![A-Za-z])\s*(\{\})?/g, 'BibTeX'],
  [/\\XeTeX(?![A-Za-z])\s*(\{\})?/g, 'XeTeX'],
  [/\\TeX(?![A-Za-z])\s*(\{\})?/g, 'TeX'],
];

export function fixLogoMacros(s) {
  if (s == null || !String(s).includes('\\')) return s;
  let out = String(s);
  for (const [rx, name] of LOGOS) out = out.replace(rx, `<span class="nocase">${name}</span>`);
  return out;
}
