// SPDX-License-Identifier: Apache-2.0
// arXiv Atom XML -> CSL-JSON adapter.
//
// Takes a parsed DOM Document (caller supplies a DOMParser: native in
// browser, @xmldom/xmldom in Node tests). The adapter is pure — no
// I/O, no DOM-construction concerns — so it can be unit-tested
// against captured fixtures without touching the network.
//
// arXiv records map to CSL `preprint`, which the BibTeX writer emits
// as `@misc` with eprint / archivePrefix / primaryClass fields (the
// convention arXiv itself recommends).

import { splitAuthorName } from '../resolvers/_authorsplit.js';

const ATOM_NS = 'http://www.w3.org/2005/Atom';
const ARXIV_NS = 'http://arxiv.org/schemas/atom';

export function adaptArxivAtom(doc) {
  if (!doc) return { ok: false, error: 'empty-document' };

  // arXiv returns 200 with a feed containing zero entries for unknown
  // IDs. Detect by absence of an <entry> child.
  const entry = doc.getElementsByTagNameNS(ATOM_NS, 'entry')[0];
  if (!entry) return { ok: false, error: 'not-found' };
  return adaptArxivEntry(entry);
}

/**
 * Every entry of a feed (a batch answer: id_list=a,b,c), keyed by arXiv ID
 * with and without its version, so callers can match what they asked for.
 */
export function adaptArxivFeed(doc) {
  const out = new Map();
  if (!doc) return out;
  const entries = doc.getElementsByTagNameNS(ATOM_NS, 'entry');
  for (let i = 0; i < entries.length; i++) {
    const res = adaptArxivEntry(entries[i]);
    if (!res.ok) continue;
    const id = res.record.eprint;
    out.set(id, res);
    out.set(id.replace(/v\d+$/, ''), res);
  }
  return out;
}

function adaptArxivEntry(entry) {
  // An invalid id comes back as an entry whose <id> is under /api/errors.
  const idText0 = text(entry, ATOM_NS, 'id') ?? '';
  if (/\/api\/errors/.test(idText0)) return { ok: false, error: 'not-found' };

  const record = { type: 'preprint' };

  // <title> — arXiv wraps multi-line titles with internal whitespace
  const title = text(entry, ATOM_NS, 'title');
  if (title) record.title = collapse(title);

  // <author><name>...</name></author> repeats per author
  const authorEls = entry.getElementsByTagNameNS(ATOM_NS, 'author');
  const authors = [];
  for (let i = 0; i < authorEls.length; i++) {
    const name = text(authorEls[i], ATOM_NS, 'name');
    if (!name) continue;
    const parsed = splitAuthorName(name);
    if (parsed) authors.push(parsed);
  }
  if (authors.length) record.author = authors;

  // <published> — ISO 8601, take year (and optionally month)
  const published = text(entry, ATOM_NS, 'published');
  if (published) {
    const m = published.match(/^(\d{4})(?:-(\d{2}))?/);
    if (m) {
      const parts = [Number(m[1])];
      if (m[2]) parts.push(Number(m[2]));
      record.issued = { 'date-parts': [parts] };
    }
  }

  // <id> — strip prefix to get the arXiv ID and the version
  // e.g. "http://arxiv.org/abs/1706.03762v7" -> "1706.03762v7"
  const idText = text(entry, ATOM_NS, 'id');
  const arxivId = idText?.match(/abs\/(.+)$/)?.[1];
  if (arxivId) {
    record.eprint = arxivId;
    record.archivePrefix = 'arXiv';
    record.URL = `https://arxiv.org/abs/${arxivId}`;
  }

  // <arxiv:primary_category term="cs.CL"/>
  const primary = entry.getElementsByTagNameNS(ARXIV_NS, 'primary_category')[0];
  const primaryTerm = primary?.getAttribute('term');
  if (primaryTerm) record.primaryClass = primaryTerm;

  // <arxiv:doi> — present on papers arXiv has registered a DOI for
  // (post-2022, opt-in). When present, use it; the user can still
  // resolve by DOI separately if they prefer the journal version.
  const doi = text(entry, ARXIV_NS, 'doi');
  if (doi) record.DOI = doi;

  return { ok: true, record };
}

function text(parent, ns, tag) {
  const el = parent.getElementsByTagNameNS(ns, tag)[0];
  return el?.textContent ?? null;
}

function collapse(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}
