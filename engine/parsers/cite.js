// SPDX-License-Identifier: Apache-2.0
// Thin wrapper around Citation.js for BibTeX and RIS parsing.
//
// Citation.js handles the hard parts: BibTeX accent macros (M\"uller
// -> Müller), brace nesting, BibLaTeX dialect, RIS tag mapping. We
// strip Citation.js's internal fields (`_graph`, the auto-generated
// `id` placeholder) and preserve `citation-key` so user-supplied
// citekeys round-trip through the writer.
//
// We import the plugins for side-effect registration. They self-attach
// to the `Cite` plugin registry.

import { Cite, plugins } from '@citation-js/core';
import '@citation-js/plugin-bibtex';
import '@citation-js/plugin-ris';
import { splitBibEntries, rawField, protectedGroups } from './bibtex-raw.js';
import { splitRisEntries, completeFromTags, isEmptyRecord } from './ris-raw.js';
import { fixLogoMacros, normalizeSourceMarkup, decodeEntities } from '../normalize/richtext.js';
import { decodeLatexText, fixDotlessAccents } from './latex-text.js';

// Citation.js finds out what a text is with patterns that take quadratic time
// on "@a{b," repeated, and exponential on its Bib.TXT format, which we do not
// read, and it runs them even when it is told the type. So the type is found
// here, with the same answers, and only its reader for that type is called.
const MAX_LOOSE_JSON = 100000;
const ENTRY_HEAD_RX = /@\s{0,5}[A-Za-z]{1,13}\s{0,5}\{\s{0,5}[^@{}"=,\\\s]{0,100}\s{0,5},/;
function textType(text) {
  if (/^\s*(?:\{[\S\s]*\}|\[[\S\s]*\])\s*$/.test(text)) return '@else/json';
  const head = ENTRY_HEAD_RX.exec(text);
  if (head && text.lastIndexOf('}') >= head.index + head[0].length) return '@biblatex/text';
  if (/^TY {2}- /m.test(text)) return '@ris/file';
  return null;
}

function isJson(text) {
  try { JSON.parse(text); return true; } catch { return false; }
}

const isObject = (x) => x != null && typeof x === 'object' && !Array.isArray(x);

function readWithCitationJs(text) {
  const type = textType(text);
  let data = null;
  // JSON that is not strict ({title: 'x'}) is read by patterns, in quadratic time.
  if (type && (type !== '@else/json' || text.length <= MAX_LOOSE_JSON || isJson(text))) data = plugins.input.data(text, type);
  if (!data || (type === '@else/json' && ![].concat(data).every(isObject))) {
    throw new TypeError('This format is not supported or recognized');
  }
  return new Cite(data);
}

const INTERNAL_FIELDS = ['_graph'];

// BibLaTeX's own type keys, which Citation.js stores as the genre unchanged
// for @phdthesis, @mastersthesis and @techreport (and for type = {phdthesis}
// and the like). Printed as they were, every style showed "Phdthesis",
// "[Mathesis]" or "techreport 7". They become the
// readable form the lookups already use ("Doctoral dissertation", as
// CrossRef theses get in resolvers/crossref.js). A genre the user wrote
// (type = {Technical Note}) is kept as written.
const GENRE_KEYS = {
  phdthesis: 'Doctoral dissertation',
  mathesis: "Master's thesis",
  bathesis: "Bachelor's thesis",
  candthesis: 'Candidate thesis',
  techreport: 'Technical report',
  resreport: 'Research report',
  software: 'Computer software',
  datacd: 'Data CD',
  audiocd: 'Audio CD',
};

function cleanRecord(r) {
  const out = { ...r };
  for (const k of INTERNAL_FIELDS) delete out[k];
  if (typeof out.genre === 'string' && Object.prototype.hasOwnProperty.call(GENRE_KEYS, out.genre)) {
    out.genre = GENRE_KEYS[out.genre];
  }
  // Citation.js assigns an auto-generated id ("temp_id_...") for RIS
  // entries without an explicit identifier. Drop it; the writer will
  // generate a citekey from the bibliographic data.
  if (typeof out.id === 'string' && out.id.startsWith('temp_id_')) {
    delete out.id;
  }
  // If `id` is the same as `citation-key` (BibTeX case), drop the
  // duplicate — `citation-key` is the authoritative field.
  if (out.id && out['citation-key'] && out.id === out['citation-key']) {
    delete out.id;
  }
  return out;
}

export function parseBibtex(input) {
  if (!input || !input.trim()) return { ok: false, error: 'empty' };
  const text = safeMacroNames(tidyNameFields(parenEntriesToBraces(decodeLatexText(input))));
  let records;
  let errors = [];
  let repairedText = '';
  try {
    records = readWithCitationJs(text).data.map(cleanRecord).filter((r) => Object.keys(r).length);
  } catch (e) {
    // One broken entry used to fail the whole file. Parse entry by
    // entry instead: good entries convert, each bad one is reported with
    // its line. @string / @preamble blocks go in front of every entry so
    // abbreviations still resolve.
    ({ records, errors, repairedText } = parseBibtexByEntry(text, e));
    if (records.length === 0) {
      const first = errors[0];
      return {
        ok: false, error: 'parse-error',
        message: first ? `${first.label}: ${first.message}` : e.message,
        errors,
      };
    }
  }
  if (records.length === 0) return { ok: false, error: 'no-entries' };
  restoreTitleMarkup(records, repairedText ? text + '\n' + repairedText : text);
  for (const rec of records) {
    // An entry read with a stand-in key (it had none) gets a real one from
    // the writer, like a DOI lookup does.
    if (typeof rec['citation-key'] === 'string' && rec['citation-key'].startsWith(NO_KEY)) delete rec['citation-key'];
    fixTextFields(rec);
  }
  return errors.length ? { ok: true, records, errors } : { ok: true, records };
}

// @string names that BibTeX allows but the reader refuses ("abnt.test.header",
// "j/phys", "1st") made every entry of the file fail, because the @string
// blocks are read in front of each entry (abnTeX2,
// the Brazilian thesis class, ships such files; 75 failed entries from one
// visitor in Brazil in two days). Each such name gets a safe stand-in, in
// its definition and wherever it is used as a bare value.
const SAFE_MACRO = /^[A-Za-z][\w:+-]*$/;
function safeMacroNames(text) {
  const names = new Map();
  for (const m of text.matchAll(/@\s*string\s*[{(]\s*([^\s"#%'(),={}]+)\s*=/gi)) {
    const key = m[1].toLowerCase();
    if (!SAFE_MACRO.test(m[1]) && !names.has(key)) names.set(key, `tllmacro${names.size}x`);
  }
  if (!names.size) return text;
  const alt = [...names.keys()].sort((a, b) => b.length - a.length).map(escapeRx).join('|');
  const swap = () => (_, a, n) => a + names.get(n.toLowerCase());
  return text
    .replace(new RegExp(`(@\\s*string\\s*[{(]\\s*)(${alt})(?=\\s*=)`, 'gi'), swap())
    .replace(new RegExp(`([=#]\\s*)(${alt})(?=\\s*(?:[#,})]|$))`, 'gim'), swap());
}

// Names written "First Last" with a hyphenated first name whose second part
// is lower case ("Jean-luc Doumont", "Chih-sung Tang", "Kai-wei Chang")
// were split as family "Jean-Doumont" with "luc" as a particle (found
// in real .bib files; biber reads them as given name
// "Jean-luc"). Such a word is put in braces, which makes it one word.
//
// Spaces at the ends of a name list are dropped too: with one before the
// closing brace ("... and Alexander Tsigler }", common in hand-written
// files) Citation.js read the last author as given names only, with no
// family name.
const NAME_FIELDS_RX = /(\b(?:author|editor|translator|bookauthor|editor[abc]|holder|commentator|annotator|introduction|foreword|afterword)\s*=\s*)(\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|"[^"]*")/gi;
const HYPHENATED_GIVEN_RX = /^\p{Lu}[^\s{}\\]*-\p{Ll}/u;

// Same as .replace(/(?:\s+and)+$/, ''), which is quadratic on long runs.
function trimEndAnds(s) {
  let end = s.length;
  for (;;) {
    if (!s.endsWith('and', end)) return s.slice(0, end);
    let k = end - 3;
    while (k > 0 && /\s/.test(s[k - 1])) k--;
    if (k === end - 3) return s.slice(0, end);
    end = k;
  }
}

function tidyNameFields(text) {
  if (!/-\p{Ll}|\s[}"]|~|\s\d{4}\b/u.test(text)) return text;
  return text.replace(NAME_FIELDS_RX, (m, head, value) => {
    const open = value[0];
    const body = value.slice(1, -1);
    let out = '';
    let depth = 0;
    let word = '';
    const flush = () => {
      const comma = word.endsWith(',') ? ',' : '';
      const w = comma ? word.slice(0, -1) : word;
      out += HYPHENATED_GIVEN_RX.test(w) ? `{${w}}${comma}` : word;
      word = '';
    };
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (ch === '\\') { word += ch + (body[i + 1] ?? ''); i++; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      if (depth === 0 && /\s/.test(ch)) { flush(); out += ch; continue; }
      word += ch;
    }
    flush();
    // "and" at either end separates a name that is not there (CrossRef: "
    // and Kotrechko, S."); without its space it would join the next name.
    const names = splitTopLevelAnd(trimEndAnds(out.trim().replace(/^(?:and\s+)+/, ''))).map(tidyOneName);
    return head + open + names.join(' and ') + value.slice(-1);
  });
}

// "a and {Barnes and Noble}" -> ["a", "{Barnes and Noble}"]
function splitTopLevelAnd(s) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === '{') depth++;
    else if (s[i] === '}') depth--;
    else if (depth === 0 && /\s/.test(s[i])) {
      let end = i + 1;
      while (end < s.length && /\s/.test(s[end])) end++;
      const m = /^and\s+/i.exec(s.slice(end));
      if (m) { out.push(s.slice(from, i)); i = end + m[0].length - 1; from = i + 1; }
      else i = end - 1;
    }
  }
  out.push(s.slice(from));
  return out;
}

// Words of a name at brace depth 0 (a group "{...}" is one word).
function topLevelWords(name) {
  const words = [];
  let depth = 0;
  let w = '';
  for (let i = 0; i < name.length; i++) {
    const ch = name[i];
    if (ch === '\\') { w += ch + (name[i + 1] ?? ''); i++; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    if (depth === 0 && /\s/.test(ch)) { if (w) words.push(w); w = ''; continue; }
    w += ch;
  }
  if (w) words.push(w);
  return words;
}

function tidyOneName(name) {
  let words = topLevelWords(name);
  if (!words.length || words.join(' ').replace(/\{[^{}]*\}/g, '').includes(',')) return name;
  // dblp tells people with the same name apart with a number: "Wei Wang
  // 0001". It was read as the family name "0001".
  // dblp pads it to four digits with a leading zero; a year ("Agenda 2030") stays.
  if (words.length > 1 && /^0\d{3}$/.test(words[words.length - 1])) words = words.slice(0, -1);
  // A surname tied with "~" ("X. Y. Z. Pereira~de~S\'a", "Ana Maria de
  // Souza~Lima", the abnTeX way to write Portuguese compound surnames) is one
  // family name, as biber reads it; it was split into given and family
  // names. Ties between initials ("J.~R.~R. Tolkien") are left.
  const last = words[words.length - 1];
  if (words.length > 1 && /~/.test(last.replace(/\{[^{}]*\}/g, '')) && !/^\{.*\}$/.test(last)) {
    words[words.length - 1] = `{${last.replace(/~/g, ' ')}}`;
  }
  return words.join(' ');
}

// An entry Citation.js rejects is mended and read again when the problem is
// one biber reads past and that changes nothing in the reference (seen in
// real files):
//   - no citation key ("@article{," or "@article{title = ...": the
//     dashboard's missing-key and unrecognised-entry); a stand-in key is
//     used and the writer makes a real one;
//   - a field with an odd number of "$" ("$85, hardback" in a CrossRef
//     title): its dollar signs are text;
//   - a field whose name is not a name ("\url = ..."): the field is left out.
const NO_KEY = '__tll_no_key_';

function mendEntry(entryText, n) {
  let s = entryText;
  const head = /^(@\s*[A-Za-z]+\s*\{)(\s*)/.exec(s);
  if (!head) return null;
  let changed = false;
  const afterHead = s.slice(head[0].length);
  if (afterHead.startsWith(',')) {
    s = head[1] + NO_KEY + n + afterHead;
    changed = true;
  } else if (/^[A-Za-z][\w:.+-]*\s*=/.test(afterHead)) {
    s = head[1] + NO_KEY + n + ',' + head[2] + afterHead;
    changed = true;
  }
  const fields = fieldSpans(s);
  if (!fields) return changed ? s : null;
  let out = '';
  let from = 0;
  for (const f of fields) {
    // A dot is allowed in BibTeX names but refused by the reader:
    // "date.added" becomes "date-added" (an unknown field either way).
    if (/^[A-Za-z][\w:+-]*(?:\.[\w:+-]+)+$/.test(f.name)) {
      out += s.slice(from, f.start) + f.name.replace(/\./g, '-');
      from = f.start + f.name.length;
      changed = true;
      continue;
    }
    if (!/^[A-Za-z][\w:.+-]*$/.test(f.name)) {
      out += s.slice(from, f.start);
      from = f.end + (/^\s*,/.exec(s.slice(f.end))?.[0].length ?? 0);
      changed = true;
      continue;
    }
    const value = s.slice(f.valueStart, f.end);
    const dollars = (value.match(/(?<!\\)\$/g) || []).length;
    if (dollars % 2 === 1) {
      out += s.slice(from, f.valueStart) + value.replace(/(?<!\\)\$/g, '\\$');
      from = f.end;
      changed = true;
    }
  }
  out += s.slice(from);
  return changed ? out : null;
}

// Where each "name = value" of an entry is: [{ name, start, valueStart, end }],
// `start` at the name, `end` after the value (and its comma). Null when the
// entry cannot be walked.
function fieldSpans(s) {
  let i = s.indexOf('{') + 1;
  const key = /^\s*[^,\s=]*\s*,/.exec(s.slice(i));
  if (!key) return null;
  i += key[0].length;
  const out = [];
  while (i < s.length) {
    const m = /^[\s,]*/.exec(s.slice(i));
    i += m[0].length;
    if (i >= s.length || s[i] === '}') break;
    const start = i;
    const eq = s.indexOf('=', i);
    // Words with no "=" (CrossRef writes the lost title of a book chapter
    // after its key: "@inbook{2026, latest available census ..._2026,") are
    // not mended: the reference would be read without its title.
    const comma = s.indexOf(',', i);
    if (eq === -1 || (comma !== -1 && comma < eq)) return null;
    const name = s.slice(i, eq).trim();
    i = eq + 1;
    while (/\s/.test(s[i])) i++;
    const valueStart = i;
    // value: pieces joined with #, each {...}, "..." or a bare word
    for (;;) {
      if (s[i] === '{') {
        let depth = 0;
        for (; i < s.length; i++) {
          if (s[i] === '\\') { i++; continue; }
          if (s[i] === '{') depth++;
          else if (s[i] === '}') { depth--; if (depth === 0) { i++; break; } }
        }
      } else if (s[i] === '"') {
        let depth = 0;
        for (i++; i < s.length; i++) {
          if (s[i] === '\\') { i++; continue; }
          if (s[i] === '{') depth++;
          else if (s[i] === '}') depth--;
          else if (s[i] === '"' && depth === 0) { i++; break; }
        }
      } else {
        const w = /^[^\s,#}]+/.exec(s.slice(i));
        if (!w) return null;
        i += w[0].length;
      }
      const hash = /^\s*#\s*/.exec(s.slice(i));
      if (!hash) break;
      i += hash[0].length;
    }
    out.push({ name, start, valueStart, end: i });
  }
  return out;
}

// "@article(key, ...)" is valid BibTeX (entries may use parentheses
// instead of braces), but Citation.js reads only braces. Each
// complete entry in parentheses gets braces instead; nothing else changes.
function parenEntriesToBraces(text) {
  if (!/@\s*[A-Za-z]+\s*\(/.test(text)) return text;
  let out = '';
  let from = 0;
  for (const b of splitBibEntries(text)) {
    const start = text.indexOf(b.text, from);
    if (start === -1) continue;
    const m = /^(@\s*[A-Za-z]+\s*)\(/.exec(b.text);
    out += text.slice(from, start);
    out += m && b.closed && b.text.endsWith(')')
      ? m[1] + '{' + b.text.slice(m[0].length, -1) + '}'
      : b.text;
    from = start + b.text.length;
  }
  return out + text.slice(from);
}

function readable(blockText) {
  try { readWithCitationJs(blockText + '\n@misc{tllprobe, title = {x}}'); return true; } catch { return false; }
}

function parseBibtexByEntry(text, wholeFileError) {
  const blocks = splitBibEntries(text);
  // A @string the reader cannot take is left out: it is read in
  // front of every entry and would fail them all.
  const shared = blocks.filter((b) => (b.type === 'string' || b.type === 'preamble') && readable(b.text)).map((b) => b.text).join('\n');
  const records = [];
  const errors = [];
  const repaired = [];
  for (const b of blocks) {
    if (b.type === 'string' || b.type === 'preamble' || b.type === 'comment') continue;
    const label = `Line ${b.line}${b.key ? ` (${b.key})` : ''}`;
    if (!b.closed) {
      errors.push({ line: b.line, key: b.key, label, kind: 'missing-brace', message: 'this entry is missing its closing brace, so it was skipped' });
      continue;
    }
    try {
      records.push(...readWithCitationJs(shared + '\n' + b.text).data.map(cleanRecord));
    } catch (e) {
      const mended = mendEntry(b.text, records.length + errors.length);
      if (mended) {
        try {
          records.push(...readWithCitationJs(shared + '\n' + mended).data.map(cleanRecord));
          repaired.push(mended);
          continue;
        } catch { /* report the first error below */ }
      }
      // Citation.js counts lines in what it was given: the shared @string
      // blocks, a newline, then the entry.
      const offset = (shared.match(/\n/g)?.length ?? 0) + 1;
      const { kind, text } = classifyBibError(e.message, b.line, offset);
      errors.push({ line: b.line, key: b.key, label, kind, message: `${text}, so it was skipped` });
    }
  }
  if (!blocks.length) {
    const { kind, text } = classifyBibError(wholeFileError.message, 1);
    errors.push({ line: 1, key: null, label: 'Input', kind, message: text });
  }
  return { records, errors, repairedText: repaired.join('\n') };
}

// Citation.js errors quote the parser's grammar and a piece of the file
// ('expected "rbrace", got "identifier" at line 4 col 2 ... (Main->Entry)').
// People get a plain sentence instead, and the error reports a kind of
// failure. `offset` is the number of lines Citation.js
// was given before the entry itself, so its line numbers can be turned into
// lines of the person's file.
export function classifyBibError(message, entryLine = 1, offset = 0) {
  const m = String(message ?? '');
  const at = /at line (\d+) col \d+/.exec(m);
  const rel = at ? Number(at[1]) - offset : 0;
  const line = rel >= 1 ? entryLine + rel - 1 : null;
  const near = line ? ` near line ${line}` : '';
  if (/expected "label", got/.test(m)) {
    return { kind: 'missing-key', text: 'this entry has no citation key (the name right after "@article{")' };
  }
  if (/expected "(?:rbrace|comma)", got "identifier"/.test(m)) {
    return { kind: 'missing-comma', text: `a comma is missing between two fields${near}` };
  }
  if (/invalid syntax/.test(m)) {
    return { kind: 'unbraced-value', text: `a value${near} needs braces {...} or quotes "..." around it (only plain numbers can go without)` };
  }
  if (/not supported or recognized/.test(m)) {
    return { kind: 'unrecognised-entry', text: 'this entry is not in a form BibTeX can read (check the "@type{key," line: a citation key cannot contain spaces)' };
  }
  return { kind: 'unreadable', text: `this entry could not be read${near}` };
}

function fixTextFields(rec) {
  for (const [k, v] of Object.entries(rec)) {
    if (typeof v === 'string') rec[k] = fixDotlessAccents(v);
    else if (Array.isArray(v) && v.length && typeof v[0] === 'object') {
      // In names a thin space only separates initials (J.\,R.\,R.):
      // a plain space, which citeproc initialises correctly.
      for (const n of v) for (const nk of ['family', 'given', 'literal']) if (n && typeof n[nk] === 'string') n[nk] = fixDotlessAccents(n[nk]).replace(/\u202F/g, ' ');
    }
  }
  cleanImportedText(rec);
}

// Both file readers (from CrossRef's own
// .bib and .ris exports):
//   - HTML entities are text: CrossRef writes "Food &amp; Nutrition
//     Journal" and "BiVO&lt;sub&gt;4&lt;/sub&gt;" into both files (10 of 200
//     random records), and every output kept "&amp;" (the HTML list showed
//     "&amp;amp;"). Titles keep sub/superscript and italics as markup.
//   - An empty name is no name: CrossRef leaves a group author out as
//     "Salamon, Janusz and " and " and Kotrechko, S.", which gave an empty
//     author in every output ("Salamon, Janusz; " in CSV, "and }" in BibTeX).
const ENTITY_RX = /&(?:#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/i;
const RICH_FIELDS = new Set(['title', 'container-title', 'collection-title', 'original-title', 'title-short', 'container-title-short']);
const NAME_PARTS = ['family', 'given', 'literal', 'suffix', 'non-dropping-particle', 'dropping-particle'];

// A DOI field written as a link or with "doi:" (57 of 617 DOI fields in real arXiv .bib files) gave
// "https://doi.org/https://doi.org/10..." in every citation style and a link
// in the BibTeX doi field. The DOI itself is kept.
function bareDoi(s) {
  const out = String(s).trim()
    .replace(/^(?:https?:\/\/)?(?:(?:dx\.|www\.)?doi\.org|doi\.acm\.org|dx\.crossref\.org)\/+/i, '')
    .replace(/^doi\s*:\s*/i, '')
    .replace(/^(10\.\d{4,9})%2F/i, '$1/');
  if (!/^10\.\d{4,9}\//.test(out)) return s;
  if (/%2F/i.test(out)) {
    try { return decodeURIComponent(out); } catch { return out; }
  }
  return out;
}

function cleanImportedText(rec) {
  if (typeof rec.DOI === 'string') rec.DOI = bareDoi(rec.DOI);
  // biblatex allows several languages ("langlatin and langgerman"); read as a
  // list, it crashed every citation style for the whole file (biblatex's
  // own example file). Kept as written.
  if (Array.isArray(rec.language)) rec.language = rec.language.join(' and ');
  for (const [k, v] of Object.entries(rec)) {
    if (typeof v === 'string') {
      if (ENTITY_RX.test(v)) rec[k] = RICH_FIELDS.has(k) ? normalizeSourceMarkup(v) : decodeEntities(v);
    } else if (Array.isArray(v) && v.length && v.every((n) => n && typeof n === 'object' && !Array.isArray(n)) && v.some((n) => NAME_PARTS.some((p) => p in n))) {
      for (const n of v) for (const p of NAME_PARTS) if (typeof n[p] === 'string' && ENTITY_RX.test(n[p])) n[p] = decodeEntities(n[p]);
      const names = v.filter((n) => NAME_PARTS.some((p) => typeof n[p] === 'string' && n[p].trim()));
      if (names.length) rec[k] = names;
      else delete rec[k];
    }
  }
  return rec;
}

// Citation.js turns \textit{} into <i>, but leaves logo macros raw
// ("\LaTeX") and drops case-protecting braces ("{DNA}", "{I}") unless it
// also sentence-cases the title. Put both back so titles survive a
// .bib round trip and case-changing styles.
const TITLE_FIELDS = [['title', 'title'], ['container-title', 'booktitle'], ['collection-title', 'series']];

// Each group is looked up in the whole title; no real title has this many.
const MAX_GROUPS = 200;

function restoreTitleMarkup(records, text) {
  const byKey = new Map();
  if (/\{[^{}\\]*\p{L}[^{}\\]*\}/u.test(text) || /eprint/i.test(text)) {
    for (const b of splitBibEntries(text)) if (b.key) byKey.set(b.key, b);
  }
  for (const rec of records) {
    const block = byKey.get(rec['citation-key']);
    if (block) restoreEprint(rec, block.text);
    for (const [cslField, bibField] of TITLE_FIELDS) {
      if (typeof rec[cslField] !== 'string') continue;
      let value = fixLogoMacros(rec[cslField]);
      if (block) {
        for (const group of protectedGroups(rawField(block.text, bibField)).slice(0, MAX_GROUPS)) {
          value = protectOnce(value, group);
        }
      }
      rec[cslField] = value;
    }
  }
}

// Citation.js drops eprint / archivePrefix / primaryClass (and biblatex's
// eprinttype / eprintclass). Without them the arXiv ID is lost in every
// output and the entry cannot be cited as a preprint.
function restoreEprint(rec, entryText) {
  const eprint = rawField(entryText, 'eprint') ?? bareField(entryText, 'eprint');
  if (!eprint || rec.eprint) return;
  const prefix = rawField(entryText, 'archivePrefix') ?? rawField(entryText, 'eprinttype') ??
    bareField(entryText, 'archivePrefix') ?? bareField(entryText, 'eprinttype');
  rec.eprint = eprint.trim();
  if (prefix) rec.archivePrefix = /^arxiv$/i.test(prefix.trim()) ? 'arXiv' : prefix.trim();
  const cls = rawField(entryText, 'primaryClass') ?? rawField(entryText, 'eprintclass');
  if (cls) rec.primaryClass = cls.trim();
  // An arXiv e-print that is not in a journal is a preprint.
  if (rec.archivePrefix === 'arXiv' && (rec.type === 'document' || rec.type === 'article' || rec.type === 'manuscript')) {
    rec.type = 'preprint';
  }
}

// field = value without braces or quotes (eprint = 1810.04805).
function bareField(entryText, field) {
  const m = new RegExp(`[,{(]\\s*${field}\\s*=\\s*([A-Za-z0-9._:/-]+)\\s*[,})]`, 'i').exec(entryText);
  return m ? m[1] : null;
}

function escapeRx(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Wrap the first stand-alone occurrence of `group` that is not already
// inside a nocase span.
function protectOnce(value, group) {
  const rx = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRx(group)}(?![\\p{L}\\p{N}])`, 'u');
  const parts = value.split(/(<span class="nocase">[\s\S]*?<\/span>)/);
  for (let i = 0; i < parts.length; i += 2) {
    if (rx.test(parts[i])) {
      parts[i] = parts[i].replace(rx, (m) => `<span class="nocase">${m}</span>`);
      return parts.join('');
    }
  }
  return value;
}

export function parseRIS(text) {
  if (!text || !text.trim()) return { ok: false, error: 'empty' };
  // Bare CR line ends (old Mac exports) read as one line.
  text = String(text).replace(/\r\n?/g, '\n');
  const blocks = splitRisEntries(text);
  if (!blocks.length) {
    // No "TY  -" line at all: not RIS. Let Citation.js say what it is.
    try {
      const records = readWithCitationJs(text).data.map(cleanRecord).filter((r) => !isEmptyRecord(r));
      return records.length ? { ok: true, records } : { ok: false, error: 'no-entries' };
    } catch (e) {
      return { ok: false, error: 'parse-error', message: e.message };
    }
  }
  const records = [];
  const errors = [];
  for (const b of blocks) {
    const label = `Line ${b.line}`;
    try {
      const recs = readWithCitationJs(b.text).data.map(cleanRecord).map((r) => cleanImportedText(completeFromTags(r, b.tags)));
      const good = recs.filter((r) => !isEmptyRecord(r));
      if (!good.length) {
        errors.push({ line: b.line, key: null, label, kind: 'no-title-author-id', message: 'this entry has no title, author or identifier, so it was skipped' });
      }
      records.push(...good);
    } catch (e) {
      errors.push({ line: b.line, key: null, label, kind: 'unreadable', message: 'this entry could not be read, so it was skipped' });
    }
  }
  if (!records.length) {
    const firstErr = errors[0];
    return { ok: false, error: 'parse-error', message: firstErr ? `${firstErr.label}: ${firstErr.message}` : 'No entries found.', errors };
  }
  return errors.length ? { ok: true, records, errors } : { ok: true, records };
}
