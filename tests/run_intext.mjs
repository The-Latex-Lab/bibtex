// SPDX-License-Identifier: Apache-2.0
// Offline test: in-text citation rendering (engine/styles/intext.js).
//
// Unlike run_styles.mjs, which is a visual-inspection suite, this one
// gates on exact strings. In-text marks are short, deterministic, and
// governed by written style rules, so a golden comparison is both
// possible and worth having — a silent drift here puts a user's
// in-text citation out of sync with their reference list.
//
// Run:  node tests/run_intext.mjs

import { readFileSync } from 'node:fs';

import { createInTextSession } from '../engine/styles/intext.js';
import {
  loadStyleXml,
  loadLocaleXml,
  INTEXT_STYLES,
} from '../engine/styles/intext-assets-node.js';

const localeXml = loadLocaleXml();

let passed = 0;
let failed = 0;

function check(name, actual, expected) {
  if (actual === expected) {
    passed++;
  } else {
    failed++;
    console.log(`FAIL  ${name}`);
    console.log(`        expected: ${JSON.stringify(expected)}`);
    console.log(`        actual:   ${JSON.stringify(actual)}`);
  }
}

function ok(name, cond, detail = '') {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function session(style, records) {
  return createInTextSession({
    records,
    style,
    styleXml: loadStyleXml(style),
    localeXml,
  });
}

// ---------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------

const twoAuthor = {
  type: 'article-journal',
  title: 'Two author paper',
  author: [{ family: 'Smith', given: 'Jane' }, { family: 'Lee', given: 'Ana' }],
  'container-title': 'Journal of Examples',
  issued: { 'date-parts': [[2020]] },
};
const oneAuthor = {
  type: 'article-journal',
  title: 'Single author paper',
  author: [{ family: 'Okafor', given: 'Ngozi' }],
  'container-title': 'Journal of Examples',
  issued: { 'date-parts': [[2019]] },
};
const threeAuthor = {
  type: 'article-journal',
  title: 'Deep learning',
  author: [
    { family: 'LeCun', given: 'Yann' },
    { family: 'Bengio', given: 'Yoshua' },
    { family: 'Hinton', given: 'Geoffrey' },
  ],
  'container-title': 'Nature',
  issued: { 'date-parts': [[2015]] },
};
// Same authors, same year, different work -> forces year-suffix disambiguation.
const threeAuthorTwin = {
  type: 'article-journal',
  title: 'A second 2015 paper',
  author: threeAuthor.author,
  'container-title': 'Science',
  issued: { 'date-parts': [[2015]] },
};
// Organisational author containing an ampersand — the case that a naive
// " & " -> " and " post-processing fix would corrupt.
const corporateAuthor = {
  type: 'report',
  title: 'Annual safety report',
  author: [{ literal: 'Smith & Wesson Corp.' }],
  issued: { 'date-parts': [[2021]] },
};

// ---------------------------------------------------------------------
// 1. APA basic forms
// ---------------------------------------------------------------------

{
  const s = session('apa', [twoAuthor, oneAuthor, threeAuthor]);
  const [two, one, three] = s.entries;

  check('apa/2-author parenthetical', two.parenthetical, '(Smith & Lee, 2020)');
  check('apa/2-author narrative', two.narrative, 'Smith and Lee (2020)');
  check('apa/1-author parenthetical', one.parenthetical, '(Okafor, 2019)');
  check('apa/1-author narrative', one.narrative, 'Okafor (2019)');
  // APA 7 §8.17: three or more authors -> "et al." from the first citation.
  check('apa/3-author parenthetical uses et al.', three.parenthetical, '(LeCun et al., 2015)');
  check('apa/3-author narrative uses et al.', three.narrative, 'LeCun et al. (2015)');

  ok('apa/hasNarrative', s.hasNarrative === true);
  ok(
    'apa/reference entry rendered',
    two.reference.startsWith('Smith, J., & Lee, A. (2020).'),
    two.reference,
  );
}

// ---------------------------------------------------------------------
// 2. The APA conjunction rule (regression guard for the CSL patch)
//
// APA 7 §8.17: parenthetical uses "&", narrative uses "and". If a
// future CSL release renames the `author-short` macro, the patch in
// intext-narrative-patch.js silently becomes a no-op — these two
// assertions are what turns that into a build failure.
// ---------------------------------------------------------------------

{
  const s = session('apa', [twoAuthor]);
  const e = s.entries[0];
  ok('apa/parenthetical keeps ampersand', e.parenthetical.includes(' & '), e.parenthetical);
  ok('apa/narrative uses the word "and"', / and /.test(e.narrative), e.narrative);
  ok('apa/narrative has no ampersand', !e.narrative.includes('&'), e.narrative);
}

// A literal organisational author must survive untouched in BOTH forms.
{
  const s = session('apa', [corporateAuthor]);
  const e = s.entries[0];
  ok(
    'apa/corporate author keeps its own ampersand (parenthetical)',
    e.parenthetical.includes('Smith & Wesson Corp.'),
    e.parenthetical,
  );
  ok(
    'apa/corporate author keeps its own ampersand (narrative)',
    e.narrative.includes('Smith & Wesson Corp.'),
    e.narrative,
  );
}

// ---------------------------------------------------------------------
// 3. Year-suffix disambiguation, and in-text/reference agreement
//
// The whole reason this module registers clusters with
// processCitationCluster instead of previewCitationCluster.
// ---------------------------------------------------------------------

{
  const s = session('apa', [threeAuthor, threeAuthorTwin]);
  const suffixes = s.entries.map((e) => {
    const m = e.parenthetical.match(/2015([a-z])/);
    return m ? m[1] : null;
  });

  ok(
    'apa/disambiguation assigns a year suffix to both citations',
    suffixes.every(Boolean),
    JSON.stringify(s.entries.map((e) => e.parenthetical)),
  );
  ok(
    'apa/disambiguation suffixes are distinct',
    suffixes[0] !== suffixes[1],
    JSON.stringify(suffixes),
  );

  // The critical invariant: the suffix in the in-text mark must match
  // the suffix in that same record's reference-list entry.
  for (const e of s.entries) {
    const inText = e.parenthetical.match(/2015([a-z])/)?.[1];
    const inRef = e.reference.match(/\(2015([a-z])\)/)?.[1];
    ok(
      `apa/in-text suffix matches reference suffix (${e.source || e.id})`,
      inText != null && inText === inRef,
      `in-text=${inText} reference=${inRef} | ${e.reference}`,
    );
  }

  // And the narrative form must agree with the parenthetical. Both
  // suffixes are asserted non-null first — comparing two undefineds
  // would pass vacuously.
  for (const e of s.entries) {
    const inNarr = e.narrative.match(/2015([a-z])/)?.[1];
    const inParen = e.parenthetical.match(/2015([a-z])/)?.[1];
    ok(
      `apa/narrative suffix agrees with parenthetical (${e.id})`,
      inNarr != null && inNarr === inParen,
      `narrative=${inNarr} parenthetical=${inParen}`,
    );
  }
}

// ---------------------------------------------------------------------
// 4. Locators
// ---------------------------------------------------------------------

{
  const s = session('apa', [twoAuthor, oneAuthor]);

  const updated = s.setLocator(0, { label: 'page', locator: '14' });
  check('apa/locator parenthetical', updated.parenthetical, '(Smith & Lee, 2020, p. 14)');
  check('apa/locator narrative', updated.narrative, 'Smith and Lee (2020, p. 14)');

  // The returned entry objects are updated in place, so the UI can read
  // back from `entries` rather than tracking the return value.
  check('apa/locator mutates entry', s.entries[0].parenthetical, '(Smith & Lee, 2020, p. 14)');

  // A locator on one row must not disturb another row.
  check('apa/locator leaves siblings alone', s.entries[1].parenthetical, '(Okafor, 2019)');

  // Page ranges and clearing.
  // citeproc normalises the range separator to an en dash, which is the
  // correct typography for a page range. Asserted explicitly so a
  // regression back to a plain hyphen is caught.
  check(
    'apa/locator page range uses an en dash and the plural label',
    s.setLocator(0, { label: 'page', locator: '14-17' }).parenthetical,
    '(Smith & Lee, 2020, pp. 14–17)',
  );
  check(
    'apa/locator cleared',
    s.setLocator(0, null).parenthetical,
    '(Smith & Lee, 2020)',
  );
  check(
    'apa/blank locator is treated as cleared',
    s.setLocator(0, { label: 'page', locator: '   ' }).parenthetical,
    '(Smith & Lee, 2020)',
  );

  let threw = false;
  try { s.setLocator(99, { locator: '1' }); } catch { threw = true; }
  ok('apa/setLocator rejects out-of-range index', threw);
}

// ---------------------------------------------------------------------
// 5. Numeric styles have no narrative form
// ---------------------------------------------------------------------

for (const style of ['ieee', 'vancouver']) {
  const s = session(style, [twoAuthor, oneAuthor]);
  ok(`${style}/hasNarrative is false`, s.hasNarrative === false);
  ok(
    `${style}/narrative is null on every entry`,
    s.entries.every((e) => e.narrative === null),
  );
  ok(
    `${style}/parenthetical is a numeric mark`,
    /^[[(]1[\])]$/.test(s.entries[0].parenthetical),
    s.entries[0].parenthetical,
  );
  // The reference shown beside the mark carries the same label wrappers
  // a reference list does, and citeproc puts no whitespace between the
  // label and the body — it expects a stylesheet. This value is
  // rendered as TEXT and copied as text, so the space has to be real.
  // Exactly one: Vancouver's label already ends with its own.
  ok(
    `${style}/reference separates label from body by one space`,
    /^(\[1\]|1\.)\s\S/.test(s.entries[0].reference),
    JSON.stringify(s.entries[0].reference.slice(0, 30)),
  );
}

// ---------------------------------------------------------------------
// 6. No citeproc sentinel ever reaches the user, in any style
// ---------------------------------------------------------------------

for (const style of INTEXT_STYLES) {
  const s = session(style, [twoAuthor, oneAuthor, threeAuthor]);
  const leaked = s.entries.some((e) =>
    [e.parenthetical, e.narrative, e.reference, e.parentheticalHtml, e.narrativeHtml]
      .filter(Boolean)
      .some((v) => v.includes('NO_PRINTED_FORM')),
  );
  ok(`${style}/no NO_PRINTED_FORM sentinel leaks`, !leaked);

  ok(
    `${style}/every entry renders a parenthetical`,
    s.entries.every((e) => e.parenthetical.length > 0),
  );
}

// MLA has no year in-text, so composite leaves a sentinel behind that
// must be cleaned rather than disabling the narrative form entirely.
{
  const s = session('mla', [twoAuthor]);
  ok('mla/hasNarrative is true', s.hasNarrative === true);
  check('mla/narrative is clean', s.entries[0].narrative, 'Smith and Lee');
}

// ---------------------------------------------------------------------
// 6b. Narrative is a PER-ENTRY property, not batch-wide
//
// A record too sparse to carry an author renders "(n.d.)" in both
// modes. Labelling that duplicate "narrative" would be wrong for that
// row even when its batch-mates have real narrative forms.
// ---------------------------------------------------------------------

{
  const sparse = { type: 'article-journal', issued: {} };
  const s = session('apa', [twoAuthor, sparse]);
  ok('apa/mixed batch: session still has narrative', s.hasNarrative === true);
  ok('apa/mixed batch: full record keeps its narrative', s.entries[0].narrative !== null);
  ok(
    'apa/mixed batch: sparse record gets NO narrative (would duplicate parenthetical)',
    s.entries[1].narrative === null,
    JSON.stringify({ paren: s.entries[1].parenthetical, narr: s.entries[1].narrative }),
  );
}

// A null slot in the batch must not take down the other records.
{
  let entries = null;
  let threw = false;
  try { entries = session('apa', [twoAuthor, null]).entries; } catch { threw = true; }
  ok('apa/null record in batch does not throw', !threw);
  ok('apa/null record: sibling still renders', entries?.[0].parenthetical === '(Smith & Lee, 2020)');
}

// TeX-style double hyphen in a locator collapses to the same en dash a
// single hyphen produces.
{
  const s = session('apa', [twoAuthor]);
  check(
    'apa/locator "14--17" matches "14-17"',
    s.setLocator(0, { label: 'page', locator: '14--17' }).parenthetical,
    '(Smith & Lee, 2020, pp. 14–17)',
  );
}

// ---------------------------------------------------------------------
// 7. Loader parity — the browser bundle must expose the same styles as
//    Node, or a style works in tests and 404s in production.
// ---------------------------------------------------------------------

{
  const browserSrc = readFileSync(
    new URL('../engine/styles/intext-assets-browser.js', import.meta.url),
    'utf8',
  );
  const declared = browserSrc.match(/const STYLE_XML = \{([^}]*)\}/s)?.[1] ?? '';
  const browserStyles = declared
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  check(
    'loader parity: browser exposes the same style keys as Node',
    browserStyles.sort().join(','),
    [...INTEXT_STYLES].sort().join(','),
  );
}

// ---------------------------------------------------------------------
// 8. Misuse is loud, not silent
// ---------------------------------------------------------------------

{
  const cases = [
    ['no records', { records: [], style: 'apa', styleXml: 'x', localeXml: 'y' }],
    ['no style key', { records: [twoAuthor], styleXml: 'x', localeXml: 'y' }],
    ['no styleXml', { records: [twoAuthor], style: 'apa', localeXml: 'y' }],
    ['no localeXml', { records: [twoAuthor], style: 'apa', styleXml: 'x' }],
  ];
  for (const [name, args] of cases) {
    let threw = false;
    try { createInTextSession(args); } catch { threw = true; }
    ok(`throws on ${name}`, threw);
  }

  let threw = false;
  try { loadStyleXml('not-a-style'); } catch { threw = true; }
  ok('loader throws on unknown style', threw);
}

// ---------------------------------------------------------------------

console.error(`\n--- ${passed}/${passed + failed} in-text assertions passed ---`);
if (failed > 0) process.exit(1);
