// SPDX-License-Identifier: Apache-2.0
// Names that stand for "no author". Some publishers deposit them at CrossRef
// and DataCite as a real name: 10.1093/jof/78.6.374 has the author "none",
// and every citation style printed "none (1980)".
// "Anonymous" stays: a work signed "Anonymous" is cited that way (APA 9.12).
// Also DataCite's standard codes for unknown values (":unav" = unavailable,
// ":unkn" = unknown, ":tba", ...), never a name (engine/styles/
// prepare.js drops them at render time for records from files).
const PLACEHOLDER = /^(?::(?:unac|unal|unap|unas|unav|unkn|none|null|tba|etal|at)|none|n\/?a|null|undefined|unknown|unknown author|no author|no authors?|author|authors|\[?no name\]?|not available|-+|\.+|\?+)$/i;

export function isPlaceholderName(n) {
  if (!n) return true;
  const parts = [n.literal, n.family, n.given].filter((v) => v != null && String(v).trim());
  if (!parts.length) return true;
  const whole = [n.given, n.family].filter(Boolean).join(' ').trim() || String(n.literal ?? '').trim();
  return PLACEHOLDER.test(whole) || (n.literal != null && PLACEHOLDER.test(String(n.literal).trim()));
}

export function withoutPlaceholders(names) {
  return (names ?? []).filter((n) => !isPlaceholderName(n));
}
