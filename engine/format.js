// SPDX-License-Identifier: Apache-2.0
// Reference lists and single references in the eight supported styles:
// each record is prepared for the style, then rendered by citeproc-js.

import { createReferenceList, createSingleReferences } from './styles/reflist.js';
import { prepareForStyle, localeFor } from './styles/prepare.js';
import { INTEXT_STYLES, loadStyleXml, loadLocaleXml } from './styles/intext-assets-node.js';

export const STYLES = INTEXT_STYLES;

function inputs(records, style) {
  if (!STYLES.includes(style)) throw new Error(`Unknown style "${style}". Use one of: ${STYLES.join(', ')}`);
  const list = Array.isArray(records) ? records : [records];
  return {
    records: list.map((r) => prepareForStyle(r, style)),
    styleXml: loadStyleXml(style),
    localeXml: loadLocaleXml(localeFor(style)),
  };
}

/**
 * One reference list in the style's own order and numbering.
 * @returns {Array<{ inputIndex: number, text: string, html: string }>}
 */
export function formatReferenceList(records, style, { linkUrls = false } = {}) {
  const list = createReferenceList({ ...inputs(records, style), linkUrls });
  return list.entries.map((e) => ({ inputIndex: e.inputIndex, text: e.reference, html: e.referenceHtml }));
}

/**
 * Each record formatted on its own, in input order. A record the style
 * cannot render gets `error`; the rest still render.
 * @returns {Array<{ text: string, html: string } | { error: string }>}
 */
export function formatReferences(records, style, { linkUrls = false } = {}) {
  return createSingleReferences({ ...inputs(records, style), linkUrls })
    .map((r) => ('error' in r ? { error: r.error } : { text: r.reference, html: r.referenceHtml }));
}
