// SPDX-License-Identifier: Apache-2.0
// Node-only loader: read CSL XML from disk and register with the
// renderer. The browser bundle uses a different loader (inlined
// strings at build time) but exposes the same registration API.

import { readFileSync } from 'node:fs';
import { registerStyles } from './render.js';

const CSL_DIR = new URL('./csl/', import.meta.url);

const FILES = {
  'modern-language-association': 'modern-language-association.csl',
  'chicago-author-date': 'chicago-author-date.csl',
  'ieee': 'ieee.csl',
  'american-medical-association': 'american-medical-association.csl',
  'vancouver': 'vancouver.csl',
  'nature': 'nature.csl',
};

export function loadStylesFromDisk() {
  const styles = {};
  for (const [name, file] of Object.entries(FILES)) {
    styles[name] = readFileSync(new URL(file, CSL_DIR), 'utf8');
  }
  registerStyles(styles);
}
