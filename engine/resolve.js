// SPDX-License-Identifier: Apache-2.0
// Identifier lookup: a DOI, arXiv ID, PMID, PMCID or ISBN (or a link to one)
// to a verified CSL-JSON record plus BibTeX. A record is returned only when
// the identifier parses and its source confirms it; otherwise a structured
// error and no record.

import {
  detectIdentifier,
  parseDOI,
  parseArxivId,
  parsePMID,
  parseISBN,
} from './normalize/identifiers.js';
import { resolveAnyDOI } from './resolvers/doi.js';
import { resolvePMID, resolvePMCID } from './resolvers/europepmc.js';
import { resolveISBN } from './resolvers/isbn.js';
import { resolveArxiv } from './resolvers/arxiv.js';
import { writeBibtex } from './writers/bibtex.js';

// Browsers have a DOMParser; Node gets one from @xmldom/xmldom.
async function xmlParser() {
  if (typeof globalThis.DOMParser === 'function') return globalThis.DOMParser;
  return (await import('@xmldom/xmldom')).DOMParser;
}

// arXiv's own DOIs (10.48550/arXiv.<id>) are registered with DataCite, so
// CrossRef never has them: they are looked up on arXiv.
const ARXIV_DOI_PREFIX = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?10\.48550\/arxiv\./i;

// The id after the prefix, less trailing ".,;)": same as
// /^...arxiv\.(\S+?)[.,;)]*$/i without its quadratic backtracking.
function arxivIdFromDoi(s) {
  const m = ARXIV_DOI_PREFIX.exec(s);
  const rest = m ? s.slice(m[0].length) : '';
  if (!rest || /\s/.test(rest)) return null;
  let end = rest.length;
  while (end > 1 && '.,;)'.includes(rest[end - 1])) end--;
  return rest.slice(0, end);
}
// "PMID: 123" / "PMID 123": the label makes the number unambiguous.
const PMID_LABEL_RX = /^pmid\s*(?::\s*)?(\d{1,9})$/i;

const SOURCE_LABEL = {
  doi: 'crossref',
  pmid: 'europepmc',
  pmc: 'europepmc',
  isbn: 'isbn',
  arxiv: 'arxiv',
};

// Resolve a known {type, value} against its authoritative source.
export async function resolveByType(type, value, opts = {}) {
  switch (type) {
    case 'doi':
      return resolveAnyDOI(value, { mailto: opts.mailto });
    case 'pmid':
      return resolvePMID(value);
    case 'pmc':
      return resolvePMCID(value);
    case 'isbn':
      // Google Books is the backup; anonymous calls share an often exhausted quota.
      return resolveISBN(value, { googleBooks: { apiKey: opts.googleBooksKey, proxy: opts.googleBooksProxy } });
    case 'arxiv':
      return resolveArxiv(value, { DOMParser: opts.DOMParser ?? (await xmlParser()), mailto: opts.mailto, direct: opts.arxivDirect, endpoint: opts.arxivProxy });
    default:
      return { ok: false, error: 'invalid-format', message: `Unknown identifier type: ${type}` };
  }
}

// Validate an explicit-type input with the engine's strict parser.
function parseExplicit(type, id) {
  switch (type) {
    case 'doi': {
      const r = parseDOI(id);
      return r.ok ? { ok: true, value: r.doi } : r;
    }
    case 'arxiv': {
      const r = parseArxivId(id);
      return r.ok ? { ok: true, value: r.arxivId } : r;
    }
    case 'pmid': {
      const r = parsePMID(id);
      return r.ok ? { ok: true, value: r.pmid } : r;
    }
    case 'isbn': {
      const r = parseISBN(id);
      return r.ok ? { ok: true, value: r.isbn } : r;
    }
    case 'pmc': {
      const s = String(id).trim().toUpperCase().replace(/\s+/g, '');
      return /^PMC\d+$/.test(s)
        ? { ok: true, value: s }
        : { ok: false, error: 'invalid-format', message: 'PMC id should look like PMC1234567.' };
    }
    default:
      return { ok: false, error: 'invalid-format', message: `Unknown identifier type: ${type}` };
  }
}

/**
 * Resolve one request into a verified citation or a structured error.
 *
 * @param {object} req         { type, id }. type may be a concrete type
 *                             (doi/pmid/pmc/isbn/arxiv) or 'auto'/'url'
 *                             for single-box paste (URL or bare id).
 * @param {object} opts        { dialect?: 'biblatex'|'bibtex', mailto?, googleBooksKey?,
 *                             googleBooksProxy?, DOMParser?, arxivDirect?, arxivProxy? }
 * @returns {Promise<object>}  on success: { ok:true, type, id, source, csl, bibtex }
 *                             on failure: { ok:false, error, message?, status? }
 */
export async function resolveRequest({ type, id }, opts = {}) {
  let resolvedType = type;
  let value = id;
  const auto = !type || type === 'auto' || type === 'url';
  const arxivDoi = (auto || type === 'doi') ? arxivIdFromDoi(String(id ?? '').trim()) : null;
  const arxivFromDoi = arxivDoi ? parseArxivId(arxivDoi) : null;
  const pmidLabel = auto ? PMID_LABEL_RX.exec(String(id ?? '').trim()) : null;

  if (arxivFromDoi?.ok) {
    resolvedType = 'arxiv';
    value = arxivFromDoi.arxivId;
  } else if (pmidLabel) {
    resolvedType = 'pmid';
    value = pmidLabel[1];
  } else if (auto) {
    const det = detectIdentifier(id);
    if (det.error) return { ok: false, error: det.error, message: det.message };
    resolvedType = det.type;
    value = det.value;
  } else {
    const parsed = parseExplicit(type, id);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error, message: parsed.message };
    }
    value = parsed.value;
  }

  // Mandatory verification. We emit nothing unless the source confirms.
  const res = await resolveByType(resolvedType, value, opts);
  if (!res.ok) {
    // `service`: which outside service gave the error.
    return { ok: false, error: res.error, status: res.status, message: res.message, service: res.service };
  }

  const dialect = opts.dialect === 'bibtex' ? 'bibtex' : 'biblatex';
  let bibtex = null;
  try {
    bibtex = writeBibtex(res.record, { dialect });
  } catch {
    // A BibTeX writer failure does not invalidate the verified record;
    // the CSL-JSON is still authoritative. Surface csl, omit bibtex.
    bibtex = null;
  }

  return {
    ok: true,
    type: resolvedType,
    id: value,
    source: res.source ?? SOURCE_LABEL[resolvedType] ?? null,
    csl: res.record,
    bibtex,
  };
}

export const MAX_BATCH = 50;
