// SPDX-License-Identifier: Apache-2.0
// Browser-side asset loader for the in-text renderer.
//
// esbuild's `.csl` / `.xml` text loaders (tools/build-widget.mjs)
// inline these as strings at build time. Six of the eight CSL files are
// already imported by load-browser.js; esbuild resolves each file to a
// single module, so importing them here adds no bytes for those. Only
// apa.csl, harvard.csl and the locale are new to the bundle.
//
// This module is only ever reached through a dynamic import in
// widget/engine/outbound.js, so it lands in a lazy chunk and never
// loads for a /doi-to-bibtex/ user.
//
// Keep the key set identical to intext-assets-node.js — tests/run_intext.mjs
// asserts the two loaders agree.

import apa from './csl/apa.csl';
import mla from './csl/modern-language-association.csl';
import chicago from './csl/chicago-author-date.csl';
import harvard from './csl/harvard.csl';
import ieee from './csl/ieee.csl';
import ama from './csl/american-medical-association.csl';
import vancouver from './csl/vancouver.csl';
import nature from './csl/nature.csl';

import localeEnUs from './locale-en-US.xml';
import localeEnGb from './locale-en-GB.xml';

const STYLE_XML = { apa, mla, chicago, harvard, ieee, ama, vancouver, nature };

export const INTEXT_STYLES = Object.keys(STYLE_XML);

// en-GB for the British style (Cite Them Right Harvard: single quotes); en-US otherwise. Keep in step with intext-assets-node.js.
export function loadLocaleXml(lang = 'en-US') {
  return lang === 'en-GB' ? localeEnGb : localeEnUs;
}

export function loadStyleXml(style) {
  const xml = STYLE_XML[style];
  if (!xml) {
    throw new Error(
      `Unknown in-text style: "${style}". Supported: ${INTEXT_STYLES.join(', ')}`,
    );
  }
  return xml;
}
