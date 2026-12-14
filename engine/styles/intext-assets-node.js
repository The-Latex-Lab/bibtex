// SPDX-License-Identifier: Apache-2.0
// Node-side asset loader for the in-text renderer: read CSL style +
// locale XML from disk.
//
// intext.js takes the XML as arguments rather than loading it, so the
// same core runs in Node (tests) and the browser (inlined at build
// time by intext-assets-browser.js). The two loaders MUST expose the
// same style keys — tests/run_intext.mjs asserts that.

import { readFileSync } from 'node:fs';

const CSL_DIR = new URL('./csl/', import.meta.url);

/** Widget style key -> CSL filename. */
export const INTEXT_STYLE_FILES = {
  apa: 'apa.csl',
  mla: 'modern-language-association.csl',
  chicago: 'chicago-author-date.csl',
  harvard: 'harvard.csl',
  ieee: 'ieee.csl',
  ama: 'american-medical-association.csl',
  vancouver: 'vancouver.csl',
  nature: 'nature.csl',
};

export const INTEXT_STYLES = Object.keys(INTEXT_STYLE_FILES);

// en-GB for the British style (Cite Them Right Harvard: single quotes); en-US otherwise. Keep in step with intext-assets-browser.js.
export function loadLocaleXml(lang = 'en-US') {
  const file = lang === 'en-GB' ? './locale-en-GB.xml' : './locale-en-US.xml';
  return readFileSync(new URL(file, import.meta.url), 'utf8');
}

export function loadStyleXml(style) {
  const file = INTEXT_STYLE_FILES[style];
  if (!file) {
    throw new Error(
      `Unknown in-text style: "${style}". Supported: ${INTEXT_STYLES.join(', ')}`,
    );
  }
  return readFileSync(new URL(file, CSL_DIR), 'utf8');
}
