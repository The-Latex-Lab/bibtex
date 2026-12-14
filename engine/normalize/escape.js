// SPDX-License-Identifier: Apache-2.0
// BibTeX escaping rules. See ESCAPING_CORPUS.md for the contract.
//
// Output convention: UTF-8 (Unicode preserved) in the default
// "biblatex" dialect. The only characters that must be escaped are the
// BibTeX-special ones. Smart punctuation is normalized to its LaTeX
// equivalent. Math regions ($...$) are passed through untouched.
//
// In the "bibtex" dialect, Latin diacritics get rewritten as LaTeX
// accent macros (Müller -> M{\"u}ller) before everything else runs.
// See engine/normalize/dialect.js.

import { toLatexAccents } from './dialect.js';

const SPECIALS = {
  '&': '\\&',
  '%': '\\%',
  '$': '\\$',
  '#': '\\#',
  '_': '\\_',
  '{': '\\{',
  '}': '\\}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
  '\\': '\\textbackslash{}',
};

const SMART_PUNCT = {
  '“': '``',   // left double quote
  '”': "''",   // right double quote
  '‘': '`',    // left single quote
  '’': "'",    // right single quote
  '\u02BC': "'", // modifier letter apostrophe (Elsevier names: O\u02BCBrien); pdflatex cannot typeset it
  '—': '---',  // em dash
  '–': '--',   // en dash
  '…': '\\ldots{}',
  ' ': '~',    // non-breaking space
  '\u202F': '\\,', // narrow no-break space (from \, in .bib input)
  '\u2009': '\\,', // thin space (CrossRef titles); pdflatex cannot typeset it raw
  '­': '',     // soft hyphen — strip
};

// Brace-protection markers (control chars unlikely to appear in input).
const PH_OPEN = '';
const PH_CLOSE = '';

function escapeChar(ch) {
  if (ch in SMART_PUNCT) return SMART_PUNCT[ch];
  if (ch in SPECIALS) return SPECIALS[ch];
  return ch;
}

function escapeOutsideMath(s) {
  let out = '';
  for (const ch of s) out += escapeChar(ch);
  return out;
}

// Walk the string, treating $...$ regions as opaque (math). The
// dialect hook runs AFTER the special-char escape so the backslashes
// we insert in accent macros (\", \H, \c, ...) aren't themselves
// re-escaped as \textbackslash. Diacritic characters are not BibTeX
// specials, so they survive escape untouched, then the dialect pass
// rewrites them.
//
// Math-mode is opt-in per candidate region. We greedily walk the
// string and look for `$...$` pairs whose body LOOKS like math:
// contains backslash/caret/underscore/brace, OR is symbolic-only
// (digits, operators, very few letters). Any `$` whose body doesn't
// look like math (or whose closing `$` is missing) gets escaped
// normally. This handles the three real-world cases together:
//   - prose with stray dollars ("Economics for $5 a Day")           → escape
//   - prose with two stray dollars ("Price: $5 to $10 deal")         → escape
//   - real math ("$O(n \log n)$", "$H_2O$")                          → passthrough
//   - mixed ("See $\alpha$ on page $5")                              → math kept, $5 escaped
const MATHY_CHAR_RX = /[\\\^_{}]/;
function looksLikeMath(s) {
  if (!s.length) return false;
  // The strong signals: LaTeX macros, super/subscripts, group braces.
  if (MATHY_CHAR_RX.test(s)) return true;
  // Symbolic-only fallback for compact single-token expressions like
  // `$x$`, `$n$`, `$H2O$`. We require NO whitespace — any space-
  // separated word strongly suggests prose ("$5 to $10 deal").
  if (/^[A-Za-z0-9+\-*/=().,;:!?·×÷±≤≥≠≈]+$/.test(s)) {
    const letters = (s.match(/[A-Za-z]/g) ?? []).length;
    return letters <= 4;
  }
  return false;
}

// Split `text` into alternating prose/math segments. Walks left to
// right, claiming a math region only when both delimiters are present
// AND the body looks like math. Unmatched / non-math dollars stay in
// their surrounding prose segment for normal escape.
function splitMathRegions(text) {
  const parts = []; // [{ math: false, value }, { math: true, value }, ...]
  let i = 0;
  let prose = '';
  while (i < text.length) {
    const ch = text[i];
    if (ch === '$') {
      const close = text.indexOf('$', i + 1);
      if (close > i) {
        const body = text.slice(i + 1, close);
        if (looksLikeMath(body)) {
          if (prose) { parts.push({ math: false, value: prose }); prose = ''; }
          parts.push({ math: true, value: text.slice(i, close + 1) });
          i = close + 1;
          continue;
        }
      }
    }
    prose += ch;
    i++;
  }
  if (prose) parts.push({ math: false, value: prose });
  return parts;
}

function withMathSplit(text, processNonMath, dialect) {
  text = text.normalize('NFC');
  const parts = splitMathRegions(text);
  return parts
    .map((p) => {
      if (p.math) return p.value;
      const escaped = processNonMath(p.value);
      return dialect === 'bibtex' ? toLatexAccents(escaped) : escaped;
    })
    .join('');
}

// Generic escape for any field that isn't a title: NFC, dialect,
// smart-punct, BibTeX special-char escape, math regions preserved.
export function escapeText(text, dialect = 'biblatex') {
  if (text == null) return '';
  return withMathSplit(String(text), escapeOutsideMath, dialect);
}

// Title escape: same as escapeText, plus brace-protection for
// acronyms (all-caps tokens length >= 2) and mid-caps tokens
// (e.g. iPhone, pH, mRNA).
export function escapeTitle(text, dialect = 'biblatex') {
  if (text == null) return '';
  return withMathSplit(String(text), processTitleSegment, dialect);
}

function isProtectedPart(part) {
  const letters = part.replace(/[^\p{L}]/gu, '');
  if (letters.length >= 2 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return true;
  return /\p{Lu}/u.test(part.slice(1)) && /\p{L}/u.test(part[0]);
}

function processTitleSegment(text) {
  // Mark protected tokens with placeholders first so the escape pass
  // doesn't touch our inserted braces.
  let s = text;
  // Terms whose capitals must survive a case-changing style, braced whole
  // (hyphenated compounds as one unit): any part that is all caps (DNA,
  // COVID-19, SARS-CoV-2) or has a capital after its first letter (mRNA,
  // iPhone, pH, HeLa, McDonald, LaTeX). Without it "SARS-CoV-2" became
  // "{SARS}-CoV-2" and "HeLa" was not protected at all. Plain
  // Title-Case compounds ("Back-Propagating") stay unbraced.
  s = s.replace(/(?<![\p{L}\p{N}])[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*(?![\p{L}\p{N}])/gu, (m) =>
    m.split('-').some(isProtectedPart) ? PH_OPEN + m + PH_CLOSE : m);

  s = escapeOutsideMath(s);

  // Swap placeholders for real braces (which the escape pass would have
  // turned into \{ \} if encountered).
  s = s.split(PH_OPEN).join('{').split(PH_CLOSE).join('}');
  return s;
}

// Page-range normalization: 123-130 -> 123--130. Leaves single-page
// values and already-normalized ranges alone. Handles unicode dashes.
//
// Also expands "compressed" ranges where the end is a numeric suffix
// of the start (NBIB/PubMed convention): 436-44 -> 436--444. Only
// applies when the result is strictly greater than start (so 100-1
// stays as 100--1 rather than turning into 101).
export function normalizePages(p) {
  if (p == null) return '';
  let s = String(p);
  // Pure compressed numeric range: 436-44 -> 436--444. Only expand when
  // the result reads forward (end > start), to avoid silently
  // "correcting" a reversed pair like 100-1.
  const m = s.match(/^(\d+)\s*[-–—]+\s*(\d+)$/);
  if (m) {
    const start = m[1];
    let end = m[2];
    if (end.length < start.length) {
      const candidate = start.slice(0, start.length - end.length) + end;
      if (Number(candidate) > Number(start)) end = candidate;
    }
    return `${start}--${end}`;
  }
  return s.replace(/(\d)\s*[-–—]\s*(\d)/g, '$1--$2');
}

// Record-level page range: expands MEDLINE's shortened ranges once, at the
// source, so every output agrees (436-44 -> 436-444). Same forward-
// only rule as normalizePages; keeps the CSL single hyphen.
export function expandPageRange(p) {
  if (p == null) return p;
  const s = String(p).trim();
  const m = s.match(/^(\d+)\s*[-–—]+\s*(\d+)$/);
  if (!m) return s;
  const [, start, endRaw] = m;
  let end = endRaw;
  if (end.length < start.length) {
    const candidate = start.slice(0, start.length - end.length) + end;
    if (Number(candidate) > Number(start)) end = candidate;
  }
  return `${start}-${end}`;
}

const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
export function monthAbbr(m) {
  if (!m) return '';
  return MONTHS[Number(m) - 1] ?? '';
}
