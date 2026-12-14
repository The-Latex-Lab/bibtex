// SPDX-License-Identifier: Apache-2.0
// Entry-level reading of RIS text, around Citation.js's RIS plugin.
//
// Each "TY  - ... ER  -" block is parsed on its own (one bad entry does not
// stop the file; text between entries is ignored), and the
// raw tags fill what the plugin's mapping drops.

const TAG_LINE = /^([A-Z][A-Z0-9])  - ?(.*)$/;

// The RIS types Citation.js maps (its spec/types.json).
const RIS_TYPES = new Set(('ABST ADVS AGGR ANCIENT ART BILL BLOG BOOK CASE CHAP CHART CLSWK COMP CONF CPAPER CTLG DATA ' +
  'DBASE DICT EBOOK ECHAP EDBOOK EJOUR ELEC ENCYC EQUA FIGURE GEN GOVDOC GRANT HEAR ICOMM INPR JFULL JOUR LEGAL ' +
  'MANSCPT MAP MGZN MPCT MULTI MUSIC NEWS PAMP PAT PCOMM RPRT SER SLIDE SOUND STAND STAT THES UNBILL UNPB VIDEO WEB').split(' '));

// Tags from the RIS specification and the main exporters (EndNote, Zotero,
// Mendeley, Scopus, Web of Science, PubMed, Google Scholar). A loosely
// written line ("ty - JOUR", "AU -Smith") is read only for these, so a line
// of abstract text such as "of - the results" is never taken for a tag.
const KNOWN_TAGS = new Set(('TY ER ID T1 TI T2 T3 T4 TT CT BT ST A1 A2 A3 A4 AU ED Y1 Y2 PY DA N1 N2 AB KW RP JF JO JA J1 J2 ' +
  'VL IS CP SP EP CY PB SN AD AV M1 M2 M3 UR L1 L2 L3 L4 DO DB DP AN CN CA C1 C2 C3 C4 C5 C6 C7 C8 ET LA LB NV OP RI RN SE ' +
  'SV U1 U2 U3 U4 U5 Y3 IP').split(' '));
// A space must stand next to the dash: a wrapped line
// of abstract text such as "Au-Ag nanoparticles" or "ab-initio" is not a tag.
const LOOSE_TAG_LINE = /^([A-Za-z][A-Za-z0-9])(?:[ \t]{1,3}-[ \t]?|-(?:[ \t]|$))(.*)$/;

// Every tag line rewritten as "XX  - value", the form Citation.js reads
//: exporters and hand edits also write "TY - JOUR", "TY  -JOUR"
// or lower-case tags. Entry by entry: a loosely written "TY" line with a
// type starts a loose entry, inside which the known tags are read until its
// "ER". Lines inside a normally written entry are never re-read, so
// abstract text such as "of - the results" stays text.
const LOOSE_TYPE = /^[A-Za-z]{2,7}\s*$/;

function canonicalLines(lines) {
  let loose = false;
  return lines.map((l) => {
    const strict = l.match(TAG_LINE);
    if (strict) {
      // A correctly written TY or ER line ends a loose entry.
      if (strict[1] === 'TY' || strict[1] === 'ER') loose = false;
      return strict[1] === 'ER' ? 'ER  - ' : `${strict[1]}  - ${strict[2]}`;
    }
    const m = l.match(LOOSE_TAG_LINE);
    if (!m) return l;
    const tag = m[1].toUpperCase();
    if (tag === 'TY' && LOOSE_TYPE.test(m[2])) loose = true;
    if (!loose || !KNOWN_TAGS.has(tag)) return l;
    if (tag === 'ER') {
      loose = false;
      return 'ER  - ';
    }
    return tag === 'TY' ? `TY  - ${m[2].trim().toUpperCase()}` : `${tag}  - ${m[2]}`;
  });
}

/** [{ line, text, tags }] — `tags` maps a tag to all its values. */
export function splitRisEntries(text) {
  const lines = canonicalLines(String(text ?? '').replace(/^﻿/, '').split(/\r?\n/));
  const blocks = [];
  let cur = null;
  lines.forEach((raw, i) => {
    const m = raw.match(TAG_LINE);
    if (m && m[1] === 'TY') {
      if (cur) blocks.push(cur);
      cur = { line: i + 1, lines: [], tags: {} };
    }
    if (!cur) return; // text before the first entry
    if (m) {
      cur.lines.push(raw);
      (cur.tags[m[1]] ??= []).push(m[2].trim());
      if (m[1] === 'ER') { blocks.push(cur); cur = null; }
    } else if (raw.trim() && cur.lines.length) {
      // Continuation of a long value (some exporters wrap AB / N1).
      cur.lines.push(raw);
    }
  });
  if (cur) blocks.push(cur);
  return blocks.map((b) => {
    // Types Citation.js does not know. MTHES is EndNote's master's thesis.
    let text = b.lines.join('\n');
    const ty = b.tags.TY?.[0];
    if (ty === 'MTHES') {
      text = text.replace(/^TY  - MTHES/m, 'TY  - THES');
      if (!b.tags.M3) text = text.replace(/^(TY  - THES)$/m, "$1\nM3  - Master's thesis");
    } else if (ty === 'WEB') {
      // Citation.js reads WEB entries with a mapping that loses the title
      // and authors; ELEC is the RIS type for web pages.
      text = text.replace(/^TY  - WEB\s*$/m, 'TY  - ELEC');
    } else if (ty && !RIS_TYPES.has(ty)) {
      // Any other unknown type (CrossRef's own export writes "GENERIC")
      // made Citation.js drop every field. Read it as the generic type.
      text = text.replace(/^TY  - .*$/m, 'TY  - GEN');
    }
    if (!b.tags.ER) text += '\nER  - ';
    return { line: b.line, text: text + '\n', tags: b.tags };
  });
}

const first = (tags, ...names) => {
  for (const n of names) {
    const v = tags[n]?.find((x) => x && x.trim());
    if (v) return v.trim();
  }
  return null;
};

/** Fill fields the plugin's mapping leaves out, from the entry's own tags. */
export function completeFromTags(rec, tags) {
  const ty = tags.TY?.[0];
  if (ty === 'MTHES' && !rec.genre) rec.genre = "Master's thesis";
  // Proceedings and book titles: Zotero writes T2 (and C3), EndNote BT, some
  // exporters JF.
  if (!rec['container-title'] && (rec.type === 'paper-conference' || rec.type === 'chapter')) {
    const container = first(tags, 'T2', 'BT', 'C3', 'JF', 'JO', 'T3');
    if (container) rec['container-title'] = container;
  }
  // SN holds ISSNs and ISBNs alike, often several (series ISSN, print and
  // online ISBN). The shapes cannot be confused: an ISSN is 8 characters,
  // an ISBN 10 or 13 digits. Citation.js puts the first SN in ISBN.
  const sn = (tags.SN ?? []).flatMap((v) => v.split(/[;,]\s*|\s+/)).map((v) => v.trim()).filter(Boolean);
  const issns = sn.filter((v) => /^\d{4}-?\d{3}[\dXx]$/.test(v));
  const isbns = sn.filter((v) => /^(\d{9}[\dXx]|\d{13})$/.test(v.replace(/-/g, '')));
  if (rec.ISBN != null) {
    const given = (Array.isArray(rec.ISBN) ? rec.ISBN : [rec.ISBN]).map((v) => String(v).trim());
    const real = given.filter((v) => /^(\d{9}[\dXx]|\d{13})$/.test(v.replace(/-/g, '')));
    if (real.length) rec.ISBN = real[0];
    else delete rec.ISBN;
  }
  if (!rec.ISSN && issns.length && !['book', 'chapter', 'thesis'].includes(rec.type)) rec.ISSN = issns.length > 1 ? issns : issns[0];
  if (!rec.ISBN && isbns.length && !['article-journal', 'article-magazine', 'article-newspaper'].includes(rec.type)) rec.ISBN = isbns[0];
  // A year given only as PY (or Y1) was dropped for some types.
  if (!rec.issued) {
    const y = String(first(tags, 'PY', 'Y1', 'DA') ?? '').match(/\d{4}/)?.[0];
    if (y) rec.issued = { 'date-parts': [[Number(y)]] };
  }
  // AU / A1 are the authors in every RIS type, but the plugin drops them for
  // newspaper articles (NEWS, which Zotero writes), hearings, statutes, bills
  // and cases, so every output had no author (found with
  // DataCite RIS). For NEWS it put the first one, as text, in
  // "reporter" (a law-report field). A film's (MPCT) AU is its director,
  // which the citation styles print as "(Director)", so that one stays.
  if (!rec.author?.length && !rec.director?.length) {
    const names = [...(tags.AU ?? []), ...(tags.A1 ?? [])].map((v) => v.trim()).filter(Boolean);
    if (names.length) {
      rec.author = names.map(risName);
      const rep = Array.isArray(rec.reporter) ? rec.reporter : [rec.reporter];
      if (rec.reporter != null && rep.every((v) => typeof v === 'string' && names.includes(v.trim()))) delete rec.reporter;
    }
  }
  return rec;
}

// One RIS name: "Last, First, Suffix", or a single name (a group).
function risName(v) {
  const parts = v.split(',').map((p) => p.trim());
  if (parts.length === 1) return { literal: parts[0] };
  const name = { family: parts[0] };
  if (parts[1]) name.given = parts[1];
  if (parts[2]) name.suffix = parts.slice(2).join(', ');
  return name;
}

/** An entry with no title, no author and no identifier is not a reference. */
export function isEmptyRecord(rec) {
  return !rec.title && !(rec.author?.length) && !(rec.editor?.length) && !rec.DOI && !rec.ISBN && !rec.URL;
}
