// SPDX-License-Identifier: Apache-2.0
// CSL-JSON -> formatted citation string.
//
// Thin wrapper over Citation.js + plugin-csl. The four non-bundled
// styles (MLA, Chicago author-date, IEEE, AMA) are sourced from the
// official CSL repository (citation-style-language/styles, CC-BY-SA)
// under engine/styles/csl/. APA and Harvard1 ship with Citation.js.
//
// The renderer is environment-agnostic: caller supplies the XML
// strings via registerStyles(). Node tests load from disk
// (load-node.js); the browser bundle will inline them at build time.

import { Cite, plugins } from '@citation-js/core';
import '@citation-js/plugin-bibtex';
import '@citation-js/plugin-csl';

const STYLE_MAP = {
  apa: 'apa',                                        // bundled
  mla: 'modern-language-association',
  chicago: 'chicago-author-date',
  harvard: 'harvard1',                               // bundled
  ieee: 'ieee',
  ama: 'american-medical-association',
  vancouver: 'vancouver',
  nature: 'nature',
};

export const SUPPORTED_STYLES = Object.keys(STYLE_MAP);

let extrasRegistered = false;

export function registerStyles(styles) {
  const csl = plugins.config.get('@csl');
  for (const [name, xml] of Object.entries(styles)) {
    csl.templates.add(name, xml);
  }
  extrasRegistered = true;
}

export function renderCitation(record, style, opts = {}) {
  const template = STYLE_MAP[style];
  if (!template) {
    throw new Error(
      `Unknown style: "${style}". Supported: ${SUPPORTED_STYLES.join(', ')}`,
    );
  }
  // Bundled styles (apa, harvard1) work without extras; the others
  // need registerStyles() to have been called first.
  const needsExtras = !['apa', 'harvard1'].includes(template);
  if (needsExtras && !extrasRegistered) {
    throw new Error(
      `Style "${style}" requires CSL extras. Call registerStyles() with the XML strings first (Node: import './styles/load-node.js' and call loadStylesFromDisk()).`,
    );
  }

  const cite = new Cite(record);
  const format = opts.format ?? 'text';
  const rendered = cite
    .format('bibliography', {
      template,
      format,
      lang: opts.lang ?? 'en-US',
    })
    .trim();

  if (format !== 'text') return rendered;

  // Styles that align a label into its own column (`second-field-align`
  // in the CSL) get that column as LAYOUT in HTML output, but as literal
  // padding in text output — Vancouver arrives as "1.  LeCun Y." with
  // two spaces, while AMA and IEEE happen not to pad. No citation style
  // calls for a double space inside an entry, so runs are collapsed
  // rather than special-casing one style. HTML output is untouched:
  // there the spacing is markup, and the citeproc-backed renderers
  // handle the same underlying problem in styles/csl-output.js.
  return rendered.replace(/ {2,}/g, ' ');
}
