// SPDX-License-Identifier: Apache-2.0
// BibTeX-dialect Unicode -> LaTeX accent-macro conversion.
//
// The writer's default ("biblatex") preserves UTF-8 unchanged. Some
// users compile with legacy `bibtex` on pdfLaTeX without inputenc utf8,
// and there a UTF-8 á or ő in the .bib file breaks compilation or
// sort-order. The "bibtex" dialect converts Latin diacritics into
// portable LaTeX accent commands: Müller -> M{\"u}ller, Erdős ->
// Erd{\H{o}}s, García -> Garc{\'i}a.
//
// Characters outside the Latin block (CJK, Arabic, Cyrillic, Greek)
// have no LaTeX accent equivalent and are passed through as Unicode —
// rendering them requires biber + a Unicode font regardless of dialect.

// Combining-mark codepoint -> LaTeX accent command (the character
// after the backslash that takes one argument).
const COMBINING = {
  '́': "'",  // acute
  '̀': '`',  // grave
  '̂': '^',  // circumflex
  '̈': '"',  // diaeresis / umlaut
  '̃': '~',  // tilde
  '̇': '.',  // dot above
  '̆': 'u',  // breve
  '̌': 'v',  // caron / háček
  '̋': 'H',  // double acute (Hungarian)
  '̧': 'c',  // cedilla
  '̨': 'k',  // ogonek
  '̄': '=',  // macron
  '̊': 'r',  // ring above
};

// Commands that take one letter with backslash + ASCII punctuation
// (acute, grave, circumflex, diaeresis, tilde, dot). These can be
// written as `\'e` or `{\'e}`. The braced form is universally safe in
// BibTeX field values, so we always use it.
const SHORT_CMDS = new Set(["'", '`', '^', '"', '~', '.']);

// Single-codepoint letters with no NFD decomposition that map to
// dedicated LaTeX commands.
const SINGLE = {
  'ß': '{\\ss}',
  'ø': '{\\o}',  'Ø': '{\\O}',
  'æ': '{\\ae}', 'Æ': '{\\AE}',
  'œ': '{\\oe}', 'Œ': '{\\OE}',
  'ł': '{\\l}',  'Ł': '{\\L}',
  'ð': '{\\dh}', 'Ð': '{\\DH}',
  'þ': '{\\th}', 'Þ': '{\\TH}',
  'ı': '{\\i}',
  'ȷ': '{\\j}',
};

const COMBINING_RANGE = /[̀-ͯ]/;

/**
 * Convert Unicode diacritics in `s` to BibTeX-safe LaTeX accent macros.
 * Non-Latin scripts pass through unchanged.
 */
export function toLatexAccents(s) {
  if (s == null) return '';
  const decomp = String(s).normalize('NFD');
  let out = '';
  let i = 0;
  while (i < decomp.length) {
    const ch = decomp[i];

    // Special single-codepoint letters
    if (SINGLE[ch]) {
      out += SINGLE[ch];
      i++;
      continue;
    }

    // Base letter + combining mark — emit accent macro
    const next = decomp[i + 1];
    if (next && COMBINING[next] && /[A-Za-z]/.test(ch)) {
      const cmd = COMBINING[next];
      if (SHORT_CMDS.has(cmd)) {
        // {\'e} form
        out += `{\\${cmd}${ch}}`;
      } else {
        // {\H{o}} form — required for multi-letter commands like H, v, c, k, u, r, =
        out += `{\\${cmd}{${ch}}}`;
      }
      i += 2;
      // Skip any additional combining marks (extremely rare)
      while (i < decomp.length && COMBINING_RANGE.test(decomp[i])) i++;
      continue;
    }

    // Orphan combining mark (no base) — drop
    if (COMBINING_RANGE.test(ch)) {
      i++;
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}
