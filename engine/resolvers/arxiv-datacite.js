// SPDX-License-Identifier: Apache-2.0
// arXiv papers through DataCite, when arXiv's own API does not answer
// (arXiv's firewall has refused automated requests from
// our server, Cloudflare and other callers for a night; others reported the
// same on 1 December).
//
// Every arXiv paper has a DataCite DOI, 10.48550/arXiv.<id> (arXiv registers
// them, back to 1991; arXiv lists DataCite as a source of its metadata). The
// record carries everything the arXiv reader (parsers/arxiv-atom.js) gives,
// so the citation comes out the same, field for field:
//   title          titles[0]
//   authors        creators (given and family names already split)
//   year, month    the date version 1 was submitted (arXiv's "published")
//   eprint, URL    the ID with the latest version (identifiers + version);
//                  keepRequestedVersion in arxiv.js then applies what was asked
//   primaryClass   the first subject with an arXiv code: "(cs.CL)"
//   DOI            the published version's DOI (relatedIdentifiers IsVersionOf),
//                  arXiv's <arxiv:doi>
// DataCite allows cross-origin requests, so browsers call it directly.

import { fetchWithRetry, idPath } from './_fetch.js';
import { mailtoQuery, serverHeaders } from '../config.js';
import { decodeEntities } from '../normalize/richtext.js';

const ENDPOINT = 'https://api.datacite.org/dois/10.48550/arXiv.';

export async function resolveArxivViaDataCite(arxivId, { fetch: f = fetch, sleep, timeoutMs, mailto } = {}) {
  const requested = String(arxivId ?? '').trim();
  const base = requested.replace(/v\d+$/, '');
  if (!base) return { ok: false, error: 'invalid-format', service: 'datacite' };
  const url = `${ENDPOINT}${idPath(base)}${mailtoQuery(mailto)}`;
  // A User-Agent would add a CORS preflight in Firefox and Safari:
  // only server-side callers send one.
  const headers = { Accept: 'application/vnd.api+json' };
  serverHeaders(headers, mailto);

  const got = await fetchWithRetry(url, { headers }, { fetch: f, ...(sleep ? { sleep } : {}), ...(timeoutMs ? { timeoutMs } : {}) });
  if (!got.res) return { ok: false, error: 'network-error', message: got.error?.message, timeout: !!got.timeout, service: 'datacite' };
  const res = got.res;
  if (res.status === 404) return { ok: false, error: 'not-found', service: 'datacite' };
  if (res.status === 429) return { ok: false, error: 'rate-limited', status: 429, service: 'datacite' };
  if (!res.ok) return { ok: false, error: 'upstream-error', status: res.status, service: 'datacite' };
  let body;
  try {
    body = await got.read();
  } catch (e) {
    if (got.timedOut()) return { ok: false, error: 'network-error', message: e?.message, timeout: true, service: 'datacite' };
    return { ok: false, error: 'malformed-response', service: 'datacite' };
  }
  const attrs = body?.data?.attributes;
  if (!attrs || typeof attrs !== 'object') return { ok: false, error: 'malformed-response', service: 'datacite' };
  const record = arxivRecordFromDataCite(attrs, base);
  // A requested version is kept exactly (DataCite can lag a day behind a new
  // version: 2 of 60 recent papers).
  if (/v\d+$/.test(requested)) {
    record.eprint = requested;
    record.URL = `https://arxiv.org/abs/${requested}`;
  }
  if (!record.title || !record.author?.length) {
    return { ok: false, error: 'incomplete-record', service: 'datacite' };
  }
  return { ok: true, record, source: 'datacite' };
}

/** The arXiv-reader record (parsers/arxiv-atom.js) from a DataCite arXiv record. */
export function arxivRecordFromDataCite(a, base) {
  const record = { type: 'preprint' };

  const titles = Array.isArray(a.titles) ? a.titles : [];
  const main = titles.find((t) => t?.title && !t.titleType) ?? titles.find((t) => t?.title);
  // DataCite writes some characters as HTML entities ("-&gt;", "&amp;"); arXiv's feed does not.
  if (main) record.title = collapse(decodeEntities(String(main.title)));

  const authors = (Array.isArray(a.creators) ? a.creators : []).map(creatorName).filter(Boolean);
  if (authors.length) record.author = authors;

  const issued = firstVersionDate(a);
  if (issued) record.issued = { 'date-parts': [issued] };

  // The ID as arXiv writes it, with the latest version (arXiv's <id>).
  const idFromRecord = (Array.isArray(a.identifiers) ? a.identifiers : [])
    .find((i) => /^arxiv$/i.test(String(i?.identifierType ?? '')))?.identifier;
  const id = String(idFromRecord || base).trim();
  const version = /^\d+$/.test(String(a.version ?? '').trim()) ? String(a.version).trim() : '';
  record.eprint = version ? `${id}v${version}` : id;
  record.archivePrefix = 'arXiv';
  record.URL = `https://arxiv.org/abs/${record.eprint}`;

  const primary = primaryCategory(a.subjects);
  if (primary) record.primaryClass = primary;

  const published = (Array.isArray(a.relatedIdentifiers) ? a.relatedIdentifiers : [])
    .find((r) => r?.relationType === 'IsVersionOf' && /^doi$/i.test(String(r.relatedIdentifierType ?? '')) && /^10\.\d{4,9}\//.test(String(r.relatedIdentifier ?? '')));
  if (published) record.DOI = String(published.relatedIdentifier).trim();

  return record;
}

function creatorName(c) {
  if (!c) return null;
  const family = clean(c.familyName);
  const given = clean(c.givenName);
  if (family) return given ? { family, given } : { family };
  const name = clean(c.name);
  if (!name) return null;
  if (c.nameType === 'Organizational') return { literal: name };
  const comma = name.indexOf(',');
  if (comma > 0 && name.indexOf(',', comma + 1) === -1) {
    const fam = name.slice(0, comma).trim();
    const giv = name.slice(comma + 1).trim();
    if (fam && giv) return { family: fam, given: giv };
  }
  return { literal: name };
}

// Version 1's submission date: arXiv's <published>, year and month.
function firstVersionDate(a) {
  const dates = Array.isArray(a.dates) ? a.dates : [];
  const pick = dates.find((d) => d?.dateType === 'Submitted' && /^v1$/i.test(String(d.dateInformation ?? '')))
    ?? dates.find((d) => d?.dateType === 'Available' && /^v1$/i.test(String(d.dateInformation ?? '')));
  const m = pick ? /^(\d{4})(?:-(\d{2}))?/.exec(String(pick.date)) : null;
  if (m) {
    const parts = [Number(m[1])];
    if (m[2] && Number(m[2]) >= 1 && Number(m[2]) <= 12) parts.push(Number(m[2]));
    return parts;
  }
  const year = Number.parseInt(a.publicationYear, 10);
  return Number.isFinite(year) ? [year] : null;
}

// "Computation and Language (cs.CL)" -> cs.CL; "High Energy Physics - Theory (hep-th)" -> hep-th.
// arXiv lists the primary category first.
function primaryCategory(subjects) {
  for (const s of Array.isArray(subjects) ? subjects : []) {
    const m = /\(([a-z][a-z-]*(?:\.[A-Za-z][A-Za-z-]*)?)\)\s*$/.exec(String(s?.subject ?? ''));
    if (m) return m[1];
  }
  return null;
}

function clean(v) {
  return v == null ? '' : String(decodeEntities(String(v))).replace(/\s+/g, ' ').trim();
}

function collapse(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}
