// SPDX-License-Identifier: Apache-2.0
// Who the lookups say they are, and how a browser reaches arXiv. Empty by
// default: nothing identifying is sent until the host calls configure().
//
//   mailto      Contact address for CrossRef and DataCite (their "polite pool").
//   userAgent   User-Agent for server-side requests. Browsers never send one:
//               it would trigger a CORS preflight the services refuse.
//   arxivProxy  A URL that answers ?id=<id> and ?ids=<id>,<id> with arXiv's
//               Atom feed. arXiv sends no CORS headers, so browsers need one;
//               without it they use DataCite. Servers call arXiv directly.

const settings = { mailto: '', userAgent: '', arxivProxy: '' };

export function configure(values = {}) {
  for (const key of Object.keys(settings)) {
    if (values[key] !== undefined) settings[key] = values[key] == null ? '' : String(values[key]).trim();
  }
  return { ...settings };
}

export function setting(name) {
  return settings[name];
}

export function mailtoQuery(mailto = settings.mailto) {
  return mailto ? `?mailto=${encodeURIComponent(mailto)}` : '';
}

export function serverHeaders(headers, mailto = settings.mailto) {
  if (typeof window !== 'undefined') return headers;
  const ua = settings.userAgent || (mailto ? `@thelatexlab/bibtex-generator (mailto:${mailto})` : '');
  if (ua) headers['User-Agent'] = ua;
  return headers;
}
