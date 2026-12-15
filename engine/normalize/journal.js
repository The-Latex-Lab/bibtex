// SPDX-License-Identifier: Apache-2.0
// Journal names from the NLM catalogue (Europe PMC journalInfo.title, the
// NBIB JT tag) come in catalogue case: "The New England journal of
// medicine". Citation styles print the name as given, so it is put in title
// case here. Words that already carry a capital (BMJ, eLife, mBio,
// iScience, PLoS) are left exactly as they are.

const SMALL = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with',
  'de', 'des', 'du', 'la', 'le', 'les', 'et', 'der', 'die', 'das', 'und', 'für', 'y', 'e', 'del', 'di',
]);

/** True when the name has lower-case significant words, as catalogue case does. */
export function isCatalogueCase(name) {
  const words = String(name ?? '').split(/\s+/).filter(Boolean);
  return words.some((w, i) => i > 0 && /^\p{Ll}{3,}/u.test(w) && !SMALL.has(w.toLowerCase()));
}

// English title case is wrong for other languages: French journal names
// are in sentence case ("Revue de chirurgie ... de l'appareil moteur"),
// German keeps "für" lower case. A name with a function word or elision
// from another language is left exactly as registered.
const OTHER_LANGUAGE = new Set([
  'de', 'des', 'du', 'la', 'le', 'les', 'et', 'au', 'aux', 'sur', 'pour', 'en',
  'der', 'die', 'das', 'und', 'für', 'fur', 'zur', 'zum', 'im', 'über', 'uber',
  'del', 'della', 'delle', 'dei', 'di', 'el', 'los', 'las', 'em', 'da', 'do', 'dos', 'das',
  'och', 'og', 'för', 'het', 'van', 'voor', 'en',
]);

function isOtherLanguage(name) {
  if (/(^|[\s(])[ld][’']\p{L}/iu.test(name)) return true;
  return String(name).split(/[\s.,:;=()]+/).some((w) => OTHER_LANGUAGE.has(w));
}

// NLM adds a bracketed qualifier to a full journal title to tell same-named
// journals apart: "Science (New York, N.Y.)",
// "Lancet (London, England)", "BMJ (Clinical research ed.)", "Journal of
// immunology (Baltimore, Md. : 1950)". It is catalogue information, not part
// of the name, so a citation reads "Science". Checked against NLM's whole
// list of 38,131 journals (J_Medline.txt): 2,707 end in a
// bracket. Removed: a place or a date (a comma or a year inside: 1,510 of
// the 1,517 with a comma are places) and an edition (Print, Online,
// "... ed."), 2,140 titles. Kept as registered: a bracket that names a body
// ("Newsletter (Infant Feeding Action Coalition)", "DNA (Mary Ann Liebert,
// Inc.)"), where it is part of what identifies the journal, and every other
// bracket (a country, an acronym, "Conference").
// A bracketed part at the very end, at most one bracket deep inside; same as
// /\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*$/ but linear.
function trailingQualifier(s) {
  let end = s.length;
  while (end > 0 && /\s/.test(s[end - 1])) end--;
  if (s[end - 1] !== ')') return null;
  let depth = 0;
  for (let i = end - 1; i >= 0; i--) {
    if (s[i] === ')') { if (++depth > 2) return null; }
    else if (s[i] === '(' && --depth === 0) return { index: i, inner: s.slice(i + 1, end - 1) };
  }
  return null;
}

function trimEndPunct(s) {
  let end = s.length;
  while (end > 0 && /[\s.:;,]/.test(s[end - 1])) end--;
  return s.slice(0, end);
}
const BODY_RX = /\b(?:Society|Association|Institut\w*|Universit\w*|College|Council|Department|Ministry|Academ\w*|Hospital|Center|Centre|Foundation|Board|Commission|Agency|Organi[sz]ation|Federation|Union|League|Bureau|Service|Office|Committee|Program\w*|Project|Group|Network|Press|Publish\w*|Corporation|Inc|Ltd|School|Faculty|Clinic|Laborator\w*|Museum|Library|Section)\b/i;
const EDITION_RX = /^(?:Print|Online|[\w .-]*\bed\.)$/i;

// Also kept: a language edition, which is a
// journal of its own with its own pages and DOIs ("Revista espanola de
// cardiologia (English ed.)": without the bracket it named the Spanish
// edition), and a variant the bracket names after the place ("CDR (London,
// England : Review)" and "(... : Weekly)" are two journals). Checked on
// NLM's whole list: 11 English editions and 8 named variants. A meeting's
// bracket ("(1st : 2022 : Singapore)") does not start with a place.
function namesEditionOrVariant(q) {
  if (/\bEnglish\b/i.test(q)) return true;
  const [place, ...rest] = q.split(/\s+:\s+/);
  if (!place.includes(',')) return false;
  return rest.some((part) => {
    const p = part.trim();
    return p && !p.includes(',') && !/^(?:\d{4}(?:\s*-\s*(?:\d{2,4})?)?|\d+(?:st|nd|rd|th)|Print|Online)$/i.test(p);
  });
}

export function stripCatalogueQualifier(name) {
  if (name == null) return name;
  const s = String(name);
  const m = trailingQualifier(s);
  if (!m) return s;
  const q = m.inner.trim();
  if (BODY_RX.test(q) || namesEditionOrVariant(q)) return s;
  if (!/\b(?:1[6-9]\d\d|20\d\d)\b/.test(q) && !q.includes(',') && !EDITION_RX.test(q)) return s;
  const out = trimEndPunct(s.slice(0, m.index));
  return out || s;
}

/** A full journal title from NLM, as a citation writes it: no catalogue qualifier, title case. */
export function journalTitleForCitation(name) {
  return titleCaseJournal(stripCatalogueQualifier(name));
}

export function titleCaseJournal(name) {
  if (name == null || !isCatalogueCase(name) || isOtherLanguage(name)) return name;
  let afterColon = true; // the first word counts as "after a colon"
  return String(name).split(/(\s+)/).map((tok) => {
    if (/^\s+$/.test(tok) || !tok) return tok;
    const word = tok;
    const lower = word.toLowerCase().replace(/[^\p{L}]/gu, '');
    const startsSentence = afterColon;
    afterColon = /[:.?!]$/.test(word);
    if (/\p{Lu}/u.test(word.slice(1)) || /^\p{Lu}/u.test(word)) return word; // already cased
    if (!startsSentence && SMALL.has(lower)) return word;
    return word.replace(/^(\P{L}*)(\p{L})/u, (m, pre, ch) => pre + ch.toUpperCase());
  }).join('');
}
