// SPDX-License-Identifier: Apache-2.0
// Citekey generation — see CITEKEY.md for the contract.
//
// Format: {lastname}{year}{word}, lowercase ASCII, no separators.
// Examples:  vaswani2017attention, devlin2018bert, garcialopez2021spanish.

import { richToPlain } from './richtext.js';

const STOP_WORDS = new Set([
  'a', 'an', 'the',
  'on', 'of', 'in', 'to', 'for', 'and', 'or',
]);

const LASTNAME_MAX = 20;
const WORD_MAX = 15;
const TOTAL_MAX = 40;

export function generateCitekey(record) {
  const last = lastnameSegment(record);
  const year = yearSegment(record);
  const word = wordSegment(record);

  let key = last + year + word;
  if (key.length > TOTAL_MAX) {
    // Truncate the word segment first; lastname + year are higher-signal.
    const overflow = key.length - TOTAL_MAX;
    key = last + year + word.slice(0, Math.max(1, word.length - overflow));
  }
  return key;
}

function lastnameSegment(record) {
  const authors = record.author ?? record.editor ?? record.director ?? []; // a film: its director
  const first = authors[0];
  if (!first) return 'anon';

  let raw;
  if (first.literal) {
    raw = first.literal.split(/\s+/)[0] ?? '';
  } else {
    const particle = first['non-dropping-particle'] ?? '';
    const family = first.family ?? '';
    raw = particle + family;
  }

  const folded = asciiFold(raw).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!folded) return 'anon';
  return folded.slice(0, LASTNAME_MAX);
}

function yearSegment(record) {
  const y = record.issued?.['date-parts']?.[0]?.[0];
  return y ? String(y) : 'nd';
}

function wordSegment(record) {
  // Markup is not part of a word ("<i>Planck</i>" -> "planck").
  let title = richToPlain(record.title ?? '');
  if (!title) return 'untitled';

  // Strip math regions ($...$) so we don't pick up "$O(n" as a token.
  title = title.replace(/\$[^$]*\$/g, ' ');

  const tokens = title.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    const clean = asciiFold(token).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (clean && !STOP_WORDS.has(clean)) {
      return clean.slice(0, WORD_MAX);
    }
  }
  return 'untitled';
}

function asciiFold(s) {
  // NFKD decomposes "é" into "e" + combining acute, then we strip the
  // combining marks (U+0300..U+036F).
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

/**
 * Keys for a whole batch (CITEKEY.md "Collision handling"): a key
 * the input already had (a .bib) is kept; generated keys that collide with
 * each other or with an input key are ALL suffixed a, b, c ..., in year
 * then title order. Sets `citation-key` on each record and returns the keys.
 */
export function assignCitekeys(records) {
  const keys = records.map((r) => r['citation-key'] ?? null);
  const taken = new Set(keys.filter(Boolean));
  const groups = new Map();
  records.forEach((r, i) => {
    if (keys[i]) return;
    const k = generateCitekey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  });
  for (const [k, idx] of groups) {
    if (idx.length === 1 && !taken.has(k)) {
      keys[idx[0]] = k;
      taken.add(k);
      continue;
    }
    const year = (i) => records[i].issued?.['date-parts']?.[0]?.[0] ?? 0;
    const title = (i) => String(records[i].title ?? '');
    idx.sort((a, b) => year(a) - year(b) || title(a).localeCompare(title(b)) || a - b);
    let n = 0;
    for (const i of idx) {
      let candidate;
      do { candidate = k + suffix(n++); } while (taken.has(candidate));
      keys[i] = candidate;
      taken.add(candidate);
    }
  }
  records.forEach((r, i) => { r['citation-key'] = keys[i]; });
  return keys;
}

// a..z, then aa, ab, ...
function suffix(n) {
  let s = '';
  n += 1;
  while (n > 0) { n -= 1; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); }
  return s;
}
