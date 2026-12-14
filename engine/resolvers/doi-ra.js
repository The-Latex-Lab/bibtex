// SPDX-License-Identifier: Apache-2.0
// Which registration agency a DOI belongs to, from doi.org itself
// (https://doi.org/ra/<doi>; it allows cross-origin requests). Used only to
// explain a CrossRef "not found": a DataCite DOI (Zenodo, figshare, arXiv's
// own DOIs) is real but not in CrossRef, and a DOI that doi.org does not
// know does not exist. Never used to build a citation.
//
// @returns {Promise<{ra: string}|{exists: false}|null>} null when doi.org
//   could not be asked or gave no clear answer.

import { idPath } from './_fetch.js';

export async function doiRegistrationAgency(doi, { fetch: f = globalThis.fetch } = {}) {
  try {
    const res = await f(`https://doi.org/ra/${idPath(doi)}`);
    if (!res.ok) return null;
    const body = await res.json();
    const item = Array.isArray(body) ? body[0] : null;
    if (!item) return null;
    if (item.RA) return { ra: String(item.RA) };
    if (/does not exist/i.test(String(item.status ?? ''))) return { exists: false };
    return null;
  } catch {
    return null;
  }
}
