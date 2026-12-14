// SPDX-License-Identifier: Apache-2.0
// Helper: split a "First Last" string into CSL {family, given}.
//
// Used by sources that don't structure author names (OpenLibrary,
// Google Books). The heuristic is "last whitespace splits family
// from given" — correct for most Western names. Handled apart:
//   - Single-token names (Madonna, Plato)  -> `literal`
//   - Organisations and meetings           -> `literal`
//   - Suffixes (John Smith Jr.)            -> `suffix`
//   - Library life dates (1835-1910)       -> dropped
// Still wrong: CJK names in family-first order (the user edits them).

// Lower-case words allowed in a family name before the comma (de la Cruz).
const PARTICLES = new Set(['van', 'von', 'de', 'der', 'den', 'da', 'das', 'do', 'dos', 'del', 'della', 'di', 'du', 'la', 'le', 'ter', 'ten', 'st.', 'y']);

// Organisations and meetings that Open Library and Google Books list as
// authors ("Xerox Corporation", "University of Chicago. Press.",
// "International Conference on Raster Imaging and Digital Typography (1st
// 1989 Lausanne, Switzerland)") were split as a person: family "Corporation",
// "Press." or "Switzerland)" (9 of 100 real book
// lookups). They are kept whole. Words that are never a surname make a name
// an organisation on their own; words that can be one ("William H. Press")
// only with "of", "and", "for" or "the", or in a long name.
const ORG_ALWAYS = /\b(?:universit(?:y|ies|ät|é|à|ad|ade|eit)|institut(?:e|o|ion)?|corporation|corp|incorporated|inc|ltd|llc|gmbh|plc|conference|symposium|workshop|congress|colloquium|committee|commission|association|society|soci[eé]t[eé]|department|ministry|organi[sz]ation|foundation|laborator(?:y|ies)|consortium|council|agency|bureau|academy|federation|staff|editors)\b\.?/i;
const ORG_MAYBE = /\b(?:press|college|cent(?:er|re)|union|group|office|board|library|museum|school|service|services|publishing|publishers|company|verlag|editions?|team|network|project|government|hospital)\b/i;

export function splitAuthorName(fullName) {
  // Library life dates go: "Twain, Mark, 1835-1910" is Mark Twain.
  const s = String(fullName ?? '').trim().replace(/,\s*(?:b\.\s*|d\.\s*)?\d{4}\s*-\s*(?:\d{4})?\.?\s*$/, '').replace(/[,;]\s*$/, '');
  if (!s || !/\p{L}/u.test(s)) return null;
  const words = s.split(/\s+/);
  if (/[()\d]/.test(s) || ORG_ALWAYS.test(s) ||
      (ORG_MAYBE.test(s) && (/\b(?:of|and|for|the|und|de|du|der)\b|&|\p{L}{2,}\.\s/iu.test(s) || words.length >= 4))) {
    return { literal: s.replace(/\.$/, '') };
  }
  // "Johnson, Ralph" (OpenLibrary and Google Books sometimes give a name
  // in this order): one comma, a short given part without digits, and a
  // family part of name words. "University of California, Berkeley" and
  // "Twain, Mark, 1835-1910" stay as they were.
  const parts = s.split(',');
  // "Smith, John, Jr." and "John Smith Jr.": the suffix was read as the
  // family name "Jr.".
  const SUFFIX = /^(?:jr|sr|ii|iii|iv|v|vi)\.?$/i;
  const sfx = (v) => (/^(jr|sr)\.?$/i.test(v) ? v.replace(/\.?$/, '.').replace(/^./, (c) => c.toUpperCase()) : v.toUpperCase());
  if (parts.length === 3 && SUFFIX.test(parts[2].trim())) {
    const inner = splitAuthorName(`${parts[0]},${parts[1]}`);
    if (inner?.family) return { ...inner, suffix: sfx(parts[2].trim()) };
  }
  const tail = words.length > 2 && SUFFIX.test(words[words.length - 1]) && parts.length === 1 ? words[words.length - 1] : null;
  if (tail) {
    const inner = splitAuthorName(words.slice(0, -1).join(' '));
    if (inner?.family) return { ...inner, suffix: sfx(tail) };
  }
  if (parts.length === 2) {
    const family = parts[0].trim();
    const given = parts[1].trim();
    const fam = family.split(/\s+/);
    const giv = given.split(/\s+/);
    if (family && given && !/\d/.test(given) && giv.length <= 3 && fam.length <= 3 &&
        fam.every((w, i) => /^\p{Lu}/u.test(w) || (i < fam.length - 1 && PARTICLES.has(w.toLowerCase())))) {
      return { family, given };
    }
  }
  const tokens = s.split(/\s+/);
  if (tokens.length === 1) return { literal: s };
  const family = tokens.pop();
  // A trailing comma in a name part stops BibTeX ("has a comma at the end").
  const given = tokens.join(' ').replace(/[,;]+$/, '');
  return { family, given };
}

// Parse a name that may be in either "Last, First" or "First Last"
// form. The comma form is the convention in EndNote `.enw`, NBIB
// `FAU`, and RIS `AU`. Falls back to splitAuthorName for unpunctuated
// input. Strips a trailing comma if present (NBIB sometimes emits
// "Last, First," — yes, with the trailing comma).
export function parseStructuredName(fullName) {
  const raw = String(fullName ?? '').trim().replace(/,\s*$/, '');
  if (!raw) return null;
  const comma = raw.indexOf(',');
  if (comma > 0) {
    const family = raw.slice(0, comma).trim();
    const given = raw.slice(comma + 1).trim();
    if (family && given) return { family, given };
    if (family) return { literal: family };
  }
  return splitAuthorName(raw);
}
