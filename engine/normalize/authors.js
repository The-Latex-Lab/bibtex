// SPDX-License-Identifier: Apache-2.0
// Format CSL-JSON `author` / `editor` arrays into BibTeX author strings.
//
// BibTeX form: each name as "Family, Given", multiple authors joined
// with " and " (literal — required by BibTeX, including the spaces).
//
// Particle handling: a `non-dropping-particle` (e.g. "van der") is
// emitted braced before the family name, so BibTeX's name-sorting and
// abbreviation logic treats it as part of the surname:
//   {van der} Waals, Johannes Diderik
//
// `literal` (organizational author, or a name we don't want to split
// into family/given) is emitted braced:
//   {World Health Organization}

import { escapeText } from './escape.js';

export function formatAuthors(authors, dialect = 'biblatex') {
  if (!Array.isArray(authors) || authors.length === 0) return '';
  return authors.map((a) => formatOne(a, dialect)).join(' and ');
}

// A thin space between initials ("B. P." from CrossRef, RIS exports)
// would be written as \, and BibTeX and biber split names at every comma
// outside braces ("Too many commas in name"). In a name it is a space.
const nameText = (v) => String(v ?? '').replace(/[\u2009\u202F]/g, ' ');

function formatOne(a, dialect) {
  if (a == null) return '';
  if (a.literal) return '{' + escapeText(nameText(a.literal), dialect) + '}';

  const family = nameText(a.family);
  const given = nameText(a.given);
  const ndp = nameText(a['non-dropping-particle']);
  const dp = nameText(a['dropping-particle']);
  const suffix = nameText(a.suffix);

  const lastPart = ndp
    ? `{${escapeText(ndp, dialect)}} ${escapeText(family, dialect)}`
    : escapeText(family, dialect);

  if (!given && !suffix && !dp) return lastPart;

  const givenPart = [dp, given].filter(Boolean).map((v) => escapeText(v, dialect)).join(' ');

  // BibTeX's three-part form is "Last, Jr, First":
  // written "Smith, John, Jr." BibTeX printed "Jr. Smith, John". Checked with
  // BibTeX: "Smith, Jr., John" prints "John Smith, Jr.". With no given name,
  // "Doe, Jr., " is an error, so the name is kept whole in braces.
  if (suffix) {
    const suffixPart = escapeText(suffix, dialect);
    return givenPart ? `${lastPart}, ${suffixPart}, ${givenPart}` : `{${lastPart} ${suffixPart}}`;
  }
  return `${lastPart}, ${givenPart}`;
}
