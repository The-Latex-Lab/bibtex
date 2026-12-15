// SPDX-License-Identifier: Apache-2.0
// Post-processing for raw citeproc output.
//
// citeproc renders a bibliography entry as HTML wrapped for a layout it
// assumes the page will supply. Both citeproc-backed renderers —
// styles/intext.js (the reference shown beside an in-text mark) and
// styles/reflist.js (the reference list itself) — have to undo the same
// wrapping and repair the same layout-only spacing before the result is
// fit to show, copy or download.
//
// That work lived in intext.js with reflist.js importing across to it,
// which made a sibling renderer depend on an unrelated one and left two
// near-identical copies of the unwrap. It lives here instead: neither
// renderer owns it, and there is one definition to keep correct.

/**
 * Strip citeproc's `<div class="csl-entry">` wrapper from one rendered
 * bibliography row, and make the row safe to consume.
 *
 * @param {string} html
 * @param {object} [opts]
 * @param {boolean} [opts.inlineOnly=false]
 *   Convert citeproc's inner `csl-left-margin` / `csl-right-inline`
 *   wrappers from `<div>` to `<span>`. Required when the entry will be
 *   embedded in a `<p>` — the reference list's rich clipboard payload
 *   does exactly that, and a `<div>` inside a `<p>` is invalid HTML
 *   that Word and Google Docs "repair" by splitting the paragraph at
 *   the label. The classes are preserved either way so display CSS
 *   still matches.
 */
export function unwrapCslEntry(html, { inlineOnly = false } = {}) {
  let out = String(html ?? '')
    .replace(/^\s*<div[^>]*class="csl-entry"[^>]*>/, '')
    .replace(/<\/div>\s*$/, '')
    .trim();

  if (inlineOnly) {
    out = out
      .replace(/<div class="csl-(left-margin|right-inline)">/g, '<span class="csl-$1">')
      .replace(/<\/div>/g, '</span>');
  }

  return separateCslLabel(out);
}

/**
 * Put a real space between a numbered style's label and the entry body.
 *
 * Numbered styles (IEEE, AMA, Vancouver) emit the label and the body as
 * adjacent wrappers with NO whitespace between them — citeproc expects
 * a stylesheet to open the gutter (`csl-left-margin` as an inline-block;
 * see `.bibtex-list__reference .csl-left-margin` in bibtex.css). That
 * holds on screen and nowhere else: plain text strips the tags, and
 * rich HTML reaches Word/Docs without a stylesheet, so both would
 * render "[1]Y. LeCun…".
 *
 * Conditional on the label's last character, because Vancouver and AMA
 * already end theirs with a space ("1. ") and would otherwise get two.
 * Matches `div` or `span` so it works either side of the `inlineOnly`
 * conversion above.
 *
 * The equivalent problem on the Citation.js path is handled in
 * styles/render.js, which collapses the padding it emits instead.
 */
function separateCslLabel(html) {
  return String(html ?? '').replace(
    /(\S<\/(?:div|span)>)(<(?:div|span) class="csl-right-inline">)/,
    '$1 $2',
  );
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/**
 * Plain-text form of citeproc HTML, for the clipboard and downloads.
 *
 * citeproc's entity set is small and fixed — it does not emit arbitrary
 * HTML — so an explicit table is safer here than a DOM round-trip, and
 * works unchanged in Node where these modules are also tested.
 */
export function htmlToText(html) {
  return String(html ?? '')
    .replace(/<[^>]+>/g, '')
    // One pass, so "&amp;lt;" stays the text "&lt;".
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi, (whole, d, h, name) => {
      if (d) return String.fromCharCode(Number(d));
      if (h) return String.fromCharCode(parseInt(h, 16));
      return NAMED_ENTITIES[name] ?? whole;
    })
    .trim();
}

// The engine must be started in the locale's own language: citeproc applies
// a style's <locale xml:lang="en-GB"> wording (Cite Them Right's "edited and
// translated by", "edn.") only when the engine runs in en-GB. Started as
// en-US with the en-GB file, Harvard printed "Edited & translated by"
//.
export function localeLang(localeXml) {
  const m = /<locale\b[^>]*\bxml:lang="([^"]+)"/.exec(String(localeXml ?? ''));
  return m ? m[1] : 'en-US';
}
