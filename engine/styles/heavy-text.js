// SPDX-License-Identifier: Apache-2.0
// citeproc takes quadratic time (and once exponential) on text no real
// reference has: thousands of spaces, quote marks, tags, or words in one name.
// Such text is made light before citeproc reads it. Nothing else changes.

// A leading "!word" is a citeproc command; see prepare.js.
export const CITEPROC_COMMAND = /^(?:#\d+)*![-_a-z]/;

// Names and addresses of the record, never to be changed.
export const NOT_PRINTED_TEXT = new Set(['id', 'citation-key', 'type', 'language', 'DOI', 'URL']);

const LONG_SPACE = /\s{17}/;
const LONG_SPACE_G = /\s{17,}/g;
const MAX_NAME_PART = 1000;
const MAX_NUMBER_TEXT = 1000;
const MAX_MARKS = 500;
const MARK = /['"‘’“”]|<\/?(?:i|b|sup|sub|sc|span)\b[^<>]*>/g;

// The variables citeproc parses as numbers.
const NUMBER_VARIABLES = new Set(['call-number', 'chapter-number', 'collection-number', 'division', 'edition', 'page', 'issue',
  'locator', 'locator-extra', 'number', 'number-of-pages', 'number-of-volumes', 'part-number', 'printing-number', 'section',
  'supplement-number', 'version', 'volume', 'supplement', 'citation-number']);

function hasManyMarks(x) {
  if (x.length <= MAX_MARKS) return false;
  let n = 0;
  MARK.lastIndex = 0;
  while (n <= MAX_MARKS && MARK.test(x)) n++;
  return n > MAX_MARKS;
}

const isHeavy = (x) => typeof x === 'string' && (LONG_SPACE.test(x) || hasManyMarks(x));

// Quotes become look-alikes citeproc does not pair; tags go.
function lightText(x) {
  let out = x;
  if (hasManyMarks(out)) out = out.replace(MARK, (m) => (m[0] === '<' ? '' : /['‘’]/.test(m) ? 'ʼ' : '″'));
  // Without its inner tag, "<<i>i>" is a new tag.
  if (hasManyMarks(out)) out = out.replace(/</g, '');
  return out.replace(LONG_SPACE_G, ' ');
}

const isOverlong = (n) => [n.family, n.given].some((x) => typeof x === 'string' && x.length > MAX_NAME_PART);
const isHeavyName = (n) => n != null && typeof n === 'object' && (isOverlong(n) || Object.values(n).some(isHeavy));

// citeproc looks for particles ("van", "de") word by word, so a name part
// longer than any real one goes in whole, as a literal name.
function lightName(n) {
  if (!isHeavyName(n)) return n;
  const out = Object.fromEntries(Object.entries(n).map(([k, x]) => [k, isHeavy(x) ? lightText(x) : x]));
  if (!isOverlong(out)) return out;
  return { literal: [out.given, out.family].filter((x) => typeof x === 'string' && x).join(' ') };
}

/** The fields of a record that need a lighter value, or null when none does. */
export function lightFields(record) {
  let out = null;
  for (const [k, v] of Object.entries(record)) {
    if (k === 'id' || k === 'citation-key' || k === 'type') continue;
    let light = v;
    if (NUMBER_VARIABLES.has(k) && typeof v === 'string' && v.length > MAX_NUMBER_TEXT) light = lightText(v.slice(0, MAX_NUMBER_TEXT));
    else if (isHeavy(v)) light = lightText(v);
    else if (Array.isArray(v) && v.some(isHeavyName)) light = v.map(lightName);
    if (light !== v) (out ??= {})[k] = light;
  }
  return out;
}
