// SPDX-License-Identifier: Apache-2.0
// LaTeX text commands that Citation.js does not decode.
//
// Citation.js decodes accents (\"o), most \text... symbols and Greek in maths,
// but leaves these raw, so "10\,K", "\ldots", "\S 3", "$\pm$", "\aa" reached
// every output ("10\,K" in APA, "10\textbackslash{},K" in BibTeX). Some it
// mangles after removing braces ("\mbox{x y}" -> "\mboxx y"), so they are
// decoded in the raw .bib text, before Citation.js reads it.
//
// Only commands with one meaning are decoded; anything else is left as is.
// URL-like fields are not touched (JabRef writes "C\:\\..." in `file`).

const SKIP_FIELDS = /(\b(url|doi|file|pdf|eprint|urldate)\s*=\s*)(\{(?:[^{}]|\{[^{}]*\})*\}|"[^"]*")/gi;

// Citation.js turns every Unicode space into a plain space, so the thin and
// non-breaking spaces travel through it as private-use marks and are put
// back by fixDotlessAccents (run on every parsed field).
const THIN_MARK = '\uE02F';
const NBSP_MARK = '\uE0A0';

// Text-mode control words. TeX drops the spaces after a control word, so
// "\S 3" is "§3"; "{}" after one is dropped too.
const WORDS = {
  ldots: '…', dots: '…', textellipsis: '…',
  S: '§', P: '¶', dag: '†', ddag: '‡',
  pounds: '£', euro: '€', texteuro: '€',
  aa: 'å', AA: 'Å',
  slash: '/', nobreakspace: NBSP_MARK,
  // biblatex's breakable and non-breaking hyphens (biblatex-examples.bib
  // "Methodology\hyphen Independent").
  hyphen: '-', nbhyphen: '-',
  quad: ' ', qquad: ' ', newline: ' ',
  tiny: '', scriptsize: '', footnotesize: '', small: '', normalsize: '',
  large: '', Large: '', LARGE: '', huge: '', Huge: '',
  normalfont: '', upshape: '', mdseries: '', selectfont: '',
  // MathSciNet's marks for the Russian soft and hard signs ("Gel\cprime
  // fand"), defined in the preamble of its exports
  cprime: 'ʹ', cdprime: 'ʺ',
};

// Maths symbols Citation.js leaves raw ("$\pm$" -> "\pm"). Spaces after
// them are kept: the $ that ended the maths is gone by then.
const MATH = {
  pm: '±', mp: '∓', times: '×', cdot: '·', div: '÷',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠',
  approx: '≈', sim: '∼', simeq: '≃', equiv: '≡', propto: '∝',
  ll: '≪', gg: '≫', infty: '∞', partial: '∂', nabla: '∇',
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔',
  Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔',
  circ: '∘', degree: '°', prime: '′', ell: 'ℓ', hbar: 'ℏ',
  sum: '∑', prod: '∏', int: '∫', sqrt: '√', in: '∈', notin: '∉',
  cap: '∩', cup: '∪', subset: '⊂', supset: '⊃', forall: '∀', exists: '∃',
};

const WORD_RX = new RegExp(`\\\\(${Object.keys(WORDS).join('|')})(?![A-Za-z])(?:\\{\\}|\\s*)`, 'g');
// More maths symbols Citation.js leaves raw ("$ep^\uparrow$" gave "ep^\uparrow" in arXiv physics .bib files).
Object.assign(MATH, {
  uparrow: '↑', downarrow: '↓', Uparrow: '⇑', Downarrow: '⇓', updownarrow: '↕', mapsto: '↦',
  langle: '⟨', rangle: '⟩', cdots: '⋯', star: '⋆', ast: '∗', bullet: '•', perp: '⊥', parallel: '∥',
  mid: '∣', angle: '∠', emptyset: '∅', varnothing: '∅', neg: '¬', lnot: '¬', land: '∧', wedge: '∧',
  lor: '∨', vee: '∨', oplus: '⊕', otimes: '⊗', subseteq: '⊆', supseteq: '⊇', setminus: '∖',
  triangle: '△', square: '□', prec: '≺', succ: '≻', preceq: '⪯', succeq: '⪰', lesssim: '≲',
  gtrsim: '≳', cong: '≅', models: '⊨', vdash: '⊢', top: '⊤', bot: '⊥', aleph: 'ℵ', Re: 'ℜ', Im: 'ℑ',
  lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', Vert: '‖', leqq: '≦', geqq: '≧', backslash: '\\textbackslash{}',
});
const MATH_RX = new RegExp(`\\\\(${Object.keys(MATH).join('|')})(?![A-Za-z])`, 'g');

// Named operators in maths print as their name ("$\cos 2\phi$" -> "cos 2φ").
const OPERATOR_RX = /\\(arcsin|arccos|arctan|sinh|cosh|tanh|coth|sin|cos|tan|cot|sec|csc|log|lg|ln|exp|lim|liminf|limsup|max|min|det|arg|sup|inf|dim|ker|deg|gcd|hom|Pr|bmod|mod)(?![A-Za-z])/g;

// TeX logos. Citation.js left them raw and dropped the braces
// around them, so "{\TeX} for the Impatient" became "TeXfor the Impatient",
// "{\BibTeX}ing" stayed "\BibTeXing", and a logo outside the title ("\TeX
// Users Group" as publisher) reached every output as a command. Each becomes
// its name in braces, so it keeps its case, and the spaces around it stay.
const LOGOS = {
  LaTeXe: 'LaTeX2e', XeLaTeX: 'XeLaTeX', LuaLaTeX: 'LuaLaTeX', pdfLaTeX: 'pdfLaTeX', LaTeX: 'LaTeX',
  BibLaTeX: 'BibLaTeX', BibTeX: 'BibTeX', XeTeX: 'XeTeX', LuaTeX: 'LuaTeX', pdfTeX: 'pdfTeX', AmSTeX: 'AmS-TeX',
  AmSLaTeX: 'AmS-LaTeX', ConTeXt: 'ConTeXt', METAFONT: 'METAFONT', METAPOST: 'METAPOST', TeX: 'TeX',
};
const LOGO_NAMES = Object.keys(LOGOS).join('|');
const LOGO_ALONE_RX = new RegExp(`\\{\\s*\\\\(${LOGO_NAMES})(?![A-Za-z])(?:\\s*\\{\\})?(\\s*)\\}`, 'g');
const LOGO_RX = new RegExp(`\\\\(${LOGO_NAMES})(?![A-Za-z])(?:\\s*\\{\\})?`, 'g');

// Maths accents: "\bar{\nu}" stayed "\barν" and an author written
// "Ir\check{s}i\check{c}" became "Ir\checksi\checkc". The letter is kept and
// the accent goes after it as a combining mark.
const MATH_ACCENTS = {
  bar: '̄', overline: '̅', hat: '̂', widehat: '̂', tilde: '̃', widetilde: '̃',
  vec: '⃗', dot: '̇', ddot: '̈', check: '̌', breve: '̆', acute: '́', grave: '̀',
};
const MATH_ACCENT_RX = new RegExp(`\\\\(${Object.keys(MATH_ACCENTS).join('|')})(?![A-Za-z])\\s*(?:\\{((?:\\\\[A-Za-z]+|[^{}\\\\])+)\\}|(\\\\[A-Za-z]+|[A-Za-z0-9]))`, 'g');

// An accent on an empty group ("\'{}") is the accent on its own (it
// gave "undefined" in the output, "Ryundefined́cko").
const SPACING_ACCENTS = { "'": '´', '`': '`', '^': '^', '"': '¨', '~': '~', '=': '¯', '.': '˙', u: '˘', v: 'ˇ', H: '˝', c: '¸', k: '˛', r: '˚' };
const EMPTY_ACCENT_RX = /\\([`'^"~=.]|[uvHckr](?![A-Za-z]))\s*\{\}/g;

// Commands that only sort or space and print nothing. The sort-key ones drop
// their argument too ("\noopsort{Han}" is a sort key, not text).
const NOOP_RX = /\\(?:noopsort|sortnoop|SortNoop|NOOP|noop|nosort)\s*\{(?:[^{}]|\{[^{}]*\})*\}/g;
const SKIP_RX = /\\(?:kern|hskip|vskip|mskip|mkern)\s*-?\s*[\d.]+\s*(?:em|ex|pt|mu|cm|mm|in|bp|sp|pc|dd|cc)/g;
const SILENT_RX = /\\(?:relax|protect|xspace|nobreak|allowbreak|unskip|ignorespaces|leavevmode)(?![A-Za-z])\s*|\\@/g;

// Commands with an argument that Citation.js reads (or that are decoded
// above). Any other command before a group used to stay in the text with
// the group glued on ("\acro{TUG}" -> "\acroTUG", "\mathcal{O}" ->
// "\mathcalO"), and BibTeX output then had an undefined command.
// Now the command goes and its argument stays, as a group.
const KNOWN_WITH_ARGUMENT = new Set([
  'textit', 'textsl', 'emph', 'mkbibitalic', 'mkbibemph', 'textbf', 'strong', 'mkbibbold', 'textsc',
  'textsuperscript', 'textsubscript', 'enquote', 'mkbibquote', 'textmd', 'textrm', 'textsf', 'texttt', 'textup',
  'it', 'itshape', 'sl', 'slshape', 'em', 'bf', 'bfseries', 'sc', 'scshape', 'rm', 'sf', 'tt', 'sp', 'sb',
  'url', 'href', 'ElsevierGlyph', 'begin', 'end', 'textcommabelow',
  // accents that are letters: \v{s} \c{c} \k{a} \u{a} \H{o} \r{a} \d{s} \b{t} \t{oo}
  'v', 'c', 'k', 'u', 'H', 'r', 'd', 'b', 't',
  // definitions in @preamble
  'newcommand', 'renewcommand', 'providecommand', 'def', 'DeclareRobustCommand',
]);
const UNKNOWN_CMD_RX = /\\([A-Za-z]+)(?=\s*\{[^}])/g;

// Inside $...$ a script without braces is one character or one command, as
// in TeX ("$O(n^2)$" gave "O(n²⁾" and "$H_2O$" gave
// "H<sub>2O</sub>", in every output, BibTeX included).
// A span never runs into the next field or entry: a lone "$85" in one
// field must not pair with a "$" further on.
// The lookahead stops at the next line break (that one checks itself), so
// a long run of blank lines is read once, not once per line.
const MATH_SPAN_RX = /(?<!\\)\$((?:[^$\\@\n]|\\[\s\S]|\n(?![^\S\n]*[A-Za-z][\w-]*\s*=))+)\$/g;
function fixMath(body) {
  if (body.length > 300 || /[}"]\s*,\s*[A-Za-z][\w-]*\s*=/.test(body)) return body;
  return body
    .replace(/([_^])\s*(\\[A-Za-z]+|[^\s{}\\])/g, '$1{$2}')
    .replace(/_\{([^{}\\]+)\}/g, (m, s) => ([...s].every((c) => c in SUBSCRIPTS) ? [...s].map((c) => SUBSCRIPTS[c]).join('') : m))
    .replace(OPERATOR_RX, '$1');
}

// Subscripts Unicode has. Citation.js has "p" and "s" swapped in its own
// table, so "$L_p$" (an L^p space) came out as "Lₛ" (real maths .bib
// files); these are written here instead.
const SUBSCRIPTS = {
  0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', o: 'ₒ', x: 'ₓ', h: 'ₕ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', p: 'ₚ', s: 'ₛ', t: 'ₜ',
};

const FRAC_RX = /\\[dt]?frac\s*(?:\{([^{}]*)\}|([^\s{}\\]))\s*(?:\{([^{}]*)\}|([^\s{}\\]))/g;
// "1" or "\pi" stays as is; "n+1" gets brackets: (n+1)/2.
const fracPart = (x) => (/^(?:[\p{L}\p{N}.]+|\\[A-Za-z]+)$/u.test(x.trim()) ? x.trim() : `(${x.trim()})`);

function ordinal(n) {
  const v = Number(n);
  if (v % 100 >= 11 && v % 100 <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][v % 10] ?? 'th'}`;
}

function decodeOutsideSkipped(text) {
  return text
    // A starred command before its argument (\enquote*{x}, \textbf*{x})
    // reads as the plain command: Citation.js rejects the whole entry at
    // the star (3 entries of biblatex-examples.bib). The star only
    // changes how LaTeX typesets it. "\\*" (a line break) has no letters,
    // so it is not touched.
    .replace(/(\\[A-Za-z]+)\*(?=\s*[{[])/g, '$1')
    // \mbox{x y} / \hbox{...} keep their text as a group
    .replace(/\\[mh]box(?=\{)/g, '')
    // \ensuremath{X} is maths
    .replace(/\\ensuremath\{((?:[^{}]|\{[^{}]*\})*)\}/g, '$$$1$$')
    .replace(MATH_SPAN_RX, (m, body) => `$${fixMath(body)}$`)
    // Commands with two arguments: keeping both
    // gave wrong text ("$\frac{1}{2}$" -> "12", "\textcolor{red}{Hot}" ->
    // "redHot"). A fraction is written a/b; a setting before the text goes;
    // a link keeps its text; a citation or label prints nothing.
    .replace(FRAC_RX, (m, a1, a2, b1, b2) => `${fracPart(a1 ?? a2)}/${fracPart(b1 ?? b2)}`)
    .replace(/\\binom\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1 choose $2)')
    .replace(/\\(?:foreignlanguage|textcolor|colorbox|raisebox|otherlanguage|href)\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}\s*(?=\{)/g, '')
    .replace(/\\(?:cite[a-zA-Z]*|ref|eqref|pageref|autoref|label)\s*(?:\[[^\]]*\]\s*)*\{[^{}]*\}/g, '')
    // spacing with an argument
    .replace(/\\[hv]space\*?\{[^{}]*\}/g, ' ')
    .replace(NOOP_RX, '')
    .replace(SKIP_RX, '')
    .replace(SILENT_RX, '')
    // control symbols: thin space, other spaces, negative space, line
    // break, discretionary hyphen, italic correction
    .replace(/\\,/g, THIN_MARK)
    .replace(/\\thinspace(?![A-Za-z])\s*/g, THIN_MARK)
    .replace(/\\(?:enspace|enskip)(?![A-Za-z])\s*/g, ' ')
    .replace(/\\[;:>]/g, ' ')
    .replace(/\\!/g, '')
    .replace(/\\\\(?=\s|$)/g, ' ')
    // A backslash at the end of a line is a space as well ("pp.\"
    // then a line break rejected the entry).
    .replace(/\\[ \t]*\r?\n/g, ' ')
    .replace(/\\ /g, ' ')
    .replace(/\\-/g, '')
    .replace(/\\\//g, '')
    .replace(/\\nth\s*\{\s*(\d+)\s*\}/g, (m, n) => ordinal(n))
    .replace(EMPTY_ACCENT_RX, (m, a) => SPACING_ACCENTS[a])
    // "O{\'}Brien": an accent with nothing to sit on is an apostrophe (the
    // entry was rejected before)
    .replace(/\\['`](?=\})/g, "'")
    .replace(LOGO_ALONE_RX, (m, name, space) => `{${LOGOS[name]}}${space}`)
    .replace(LOGO_RX, (m, name) => `{${LOGOS[name]}}`)
    .replace(MATH_ACCENT_RX, (m, name, inner, single) => `{${inner ?? single}}${MATH_ACCENTS[name]}`)
    .replace(WORD_RX, (m, name) => WORDS[name])
    .replace(MATH_RX, (m, name) => MATH[name])
    .replace(UNKNOWN_CMD_RX, (m, name) => (KNOWN_WITH_ARGUMENT.has(name) ? m : ''));
}

/** Raw .bib text -> the same text with the commands above decoded. */
export function decodeLatexText(text) {
  if (!/[\\$]/.test(text)) return text;
  const kept = [];
  const masked = text.replace(SKIP_FIELDS, (m, head, field, value) => {
    // A URL or DOI cannot contain a backslash; "x\_y" is an export habit
    // (Citation.js would turn it into "x%5C_y"). Nor a command: "doi =
    // {\url{https://doi.org/...}}" kept the command in the DOI.
    kept.push(/^(url|doi)$/i.test(field)
      ? value.replace(/\\(?:url|path)\s*\{([^{}]*)\}/g, '$1').replace(/\\href\s*\{([^{}]*)\}\s*\{[^{}]*\}/g, '$1').replace(/\\([_%&#~$])/g, '$1')
      : value);
    return `${head}\u0000${kept.length - 1}\u0000`;
  });
  return decodeOutsideSkipped(masked).replace(/\u0000(\d+)\u0000/g, (m, i) => kept[Number(i)]);
}

// After parsing: the space marks back to real spaces, and dotless i/j with
// an accent made plain. Citation.js turns na\"{\i}ve into "naı̈ve" (dotless i
// plus a combining diaeresis, which pdflatex cannot typeset).
export function fixDotlessAccents(s) {
  if (typeof s !== 'string') return s;
  let out = s;
  if (out.includes(THIN_MARK) || out.includes(NBSP_MARK)) {
    out = out.split(THIN_MARK).join('\u202F').split(NBSP_MARK).join('\u00A0');
  }
  if (/[ıȷ]\p{M}/u.test(out)) out = out.replace(/ı(?=\p{M})/gu, 'i').replace(/ȷ(?=\p{M})/gu, 'j');
  // Combining marks (from the maths accents above) join their letter where
  // Unicode has one character for both: "a" + macron is "ā".
  if (/\p{M}/u.test(out)) out = out.normalize('NFC');
  return out;
}
