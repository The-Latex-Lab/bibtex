// SPDX-License-Identifier: Apache-2.0
// Do two titles name the same work? Used to check one source against
// another (ISBN lookups, PubMed book DOIs). Loose on purpose:
// case, accents, punctuation, a leading article, subtitles and a series name
// around the title do not matter ("Computers & Typesetting, Volume C The
// Metafont Book" is "The METAFONTbook"); different words do.
const titleWords = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(':')[0].replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter((w) => !/^(?:the|a|an)$/.test(w)).slice(0, 3).join(' ');
// Letters and digits only, without a leading article: "Computers &
// Typesetting, Volume C The Metafont Book" contains "The METAFONTbook".
const compact = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/^\s*(?:the|a|an)\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
const mainTitle = (t) => String(t ?? '').split(/[:(]/)[0];
export function sameTitle(a, b) {
  const x = titleWords(a);
  const y = titleWords(b);
  if (!x || !y) return false;
  // Whole words: "deep" is not the start of "deeper look".
  if (x === y || x.startsWith(y + ' ') || y.startsWith(x + ' ')) return true;
  const ca = compact(a);
  const cb = compact(b);
  const ma = compact(mainTitle(a));
  const mb = compact(mainTitle(b));
  return (mb.length >= 6 && ca.includes(mb)) || (ma.length >= 6 && cb.includes(ma));
}

