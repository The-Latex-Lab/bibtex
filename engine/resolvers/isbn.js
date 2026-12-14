// SPDX-License-Identifier: Apache-2.0
// Combined ISBN resolver: OpenLibrary first, Google Books as fallback.
// Returns the first source that resolves.

import { resolveISBN as resolveOpenLibrary, sameTitle } from './openlibrary.js';
import { resolveISBNGoogle } from './googlebooks.js';

// opts.googleBooks: { apiKey } on the server, { proxy } in the browser
// (see googlebooks.js). Omitted: anonymous, as before.
export async function resolveISBN(isbn, opts = {}) {
  const ol = await resolveOpenLibrary(isbn, opts);
  if (ol.ok) return { ...ol, source: 'openlibrary' };

  const gb = await resolveISBNGoogle(isbn, { ...opts, ...(opts.googleBooks ?? {}) });
  if (ol.error === 'conflict') {
    // Open Library names two different books for this ISBN.
    // Google Books decides; if it cannot, no citation rather than a guess.
    if (gb.ok && sameTitle(gb.record?.title, ol.candidates[0].title)) return { ok: true, record: ol.candidates[0], source: 'openlibrary' };
    if (gb.ok && sameTitle(gb.record?.title, ol.candidates[1].title)) return { ...gb, source: 'googlebooks' };
    return { ok: false, error: 'not-found', reason: 'sources-disagree' };
  }
  if (gb.ok) return { ...gb, source: 'googlebooks' };

  // Both failed — surface the more informative error
  if (ol.error === 'not-found' && gb.error === 'not-found') {
    return { ok: false, error: 'not-found' };
  }
  return { ok: false, error: gb.error, openLibrary: ol.error };
}
