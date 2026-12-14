// SPDX-License-Identifier: Apache-2.0
// Style-specific corrections for NARRATIVE (composite) in-text citations.
//
// Why this exists
// ---------------
// APA 7 §8.17 distinguishes the two in-text forms by conjunction:
//
//   parenthetical  (Smith & Lee, 2020)      <- ampersand
//   narrative      Smith and Lee (2020)     <- the word "and"
//
// CSL has no way to express "use & here, 'and' there" within one
// citation layout, so the official APA style hardcodes and="symbol".
// citeproc therefore renders "Smith & Lee (2020)" in composite mode,
// which is wrong for the single most visible rule on an APA page.
//
// The fix is declarative rather than textual. `author-short` is the
// macro the APA <citation> layout uses for names, and it is referenced
// from nowhere else in the style (the bibliography uses `author`), so
// flipping the conjunction inside that one macro changes the narrative
// form and nothing else. The parenthetical form and the reference list
// are rendered from the untouched stock XML by a separate engine.
//
// Post-processing the rendered string was the alternative and was
// rejected: an organisational author ("Smith & Wesson Corp.") would be
// silently corrupted by a blind " & " -> " and " replacement.
//
// If a future CSL release renames or restructures the macro, the patch
// becomes a no-op — and tests/run_intext.mjs asserts on the "and", so
// that regression fails the build instead of shipping.

/** Styles needing no narrative correction render identically to stock. */
const PATCHES = {
  apa: patchApaConjunction,
};

/**
 * Return the CSL XML to use for the narrative engine of `style`.
 * Falls back to the stock XML when the style needs no correction.
 *
 * @param {string} style  widget style key ('apa', 'mla', …)
 * @param {string} xml    stock CSL style XML
 * @returns {string}
 */
export function narrativeStyleXml(style, xml) {
  const patch = PATCHES[style];
  return patch ? patch(xml) : xml;
}

/**
 * Flip and="symbol" -> and="text" inside the `author-short` macro only.
 */
function patchApaConjunction(xml) {
  const slice = macroSlice(xml, 'author-short');
  if (!slice) return xml;
  const [start, end] = slice;
  const patched = xml.slice(start, end).replace(/and="symbol"/g, 'and="text"');
  return xml.slice(0, start) + patched + xml.slice(end);
}

/**
 * Byte range of a named <macro> element. CSL macros cannot nest, so the
 * first closing tag after the opening tag is the right one.
 *
 * @returns {[number, number]|null}
 */
function macroSlice(xml, name) {
  const open = xml.indexOf(`<macro name="${name}">`);
  if (open === -1) return null;
  const close = xml.indexOf('</macro>', open);
  if (close === -1) return null;
  return [open, close];
}
