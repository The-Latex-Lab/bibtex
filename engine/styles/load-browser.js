// SPDX-License-Identifier: Apache-2.0
// Browser CSL loader. esbuild's `--loader:.csl=text` rule inlines the
// XML files as string imports at build time.

import mla     from './csl/modern-language-association.csl';
import chicago from './csl/chicago-author-date.csl';
import ieee    from './csl/ieee.csl';
import ama     from './csl/american-medical-association.csl';
import vancouver from './csl/vancouver.csl';
import nature   from './csl/nature.csl';

import { registerStyles } from './render.js';

let registered = false;

export function loadStyles() {
  if (registered) return;
  registerStyles({
    'modern-language-association': mla,
    'chicago-author-date': chicago,
    ieee,
    'american-medical-association': ama,
    'vancouver': vancouver,
    'nature': nature,
  });
  registered = true;
}
