// SPDX-License-Identifier: Apache-2.0
// One DOI lookup for every caller (website widget, Citation API, plugin).
//
// CrossRef first: it registers most DOIs (journals, books, conferences).
// Only when CrossRef says "not found" is DataCite asked: data and
// software repositories register there. When CrossRef could not be asked
// (network, 5xx, 429), its error stands: asking DataCite then would turn a
// temporary CrossRef problem into a false "not found".
//
// A DOI copied out of a sentence often keeps its full stop or bracket. The DOI as given is tried first, then without that punctuation, at
// CrossRef first and only then at DataCite, so the common case (a CrossRef
// DOI with a full stop) never needs a DataCite call.
//
// Every failure says which service gave it (`service`), so the error
// reports can tell a CrossRef outage from a DataCite one.

import { resolveDOI as resolveCrossref } from './crossref.js';
import { resolveDataCite } from './datacite.js';
import { doiWithoutTrailingPunctuation } from '../normalize/identifiers.js';

export async function resolveAnyDOI(doi, opts = {}) {
  const bare = doiWithoutTrailingPunctuation(doi);
  const tries = bare && bare !== doi ? [doi, bare] : [doi];

  for (const d of tries) {
    const cr = await resolveCrossref(d, opts);
    if (cr.ok) return { ...cr, source: 'crossref', doi: d };
    if (cr.error !== 'not-found') return { ...cr, service: 'crossref' };
  }
  for (const d of tries) {
    const dc = await resolveDataCite(d, opts);
    if (dc.ok) return { ...dc, doi: d };
    // DataCite could not be asked: report that, not a false "not found".
    if (dc.error !== 'not-found') return dc;
  }
  // Neither agency has it: the caller may ask doi.org why (doi-ra.js),
  // using `doi`, the form most likely to be the real one.
  return { ok: false, error: 'not-found', service: 'crossref+datacite', doi: bare ?? doi };
}
