// SPDX-License-Identifier: Apache-2.0
// CSL-JSON -> a complete, correctly ORDERED reference list.
//
// Why this exists when render.js already renders bibliography styles:
// render.js (Citation.js) formats each record in isolation, so the
// output is in input order with no cross-record awareness. A reference
// LIST has two properties that only exist across the whole set:
//
//   1. Order. APA/MLA/Chicago/Harvard sort alphabetically by author;
//      IEEE/Vancouver/AMA number in citation order. The style decides.
//   2. Year-suffix disambiguation. Two 2015 papers by the same authors
//      must render as (2015a)/(2015b) — a per-record renderer cannot
//      know the suffix exists.
//
// citeproc's makeBibliography() gives both: meta.entry_ids returns the
// STYLE'S order, and updateItems() across the set triggers the suffix
// assignment. (Unlike in-text marks, bibliography rendering does not
// need processCitationCluster() registration — verified in
// tests/run_reflist.mjs by asserting the suffixes appear.)
//
// Same environment contract as intext.js: the caller supplies style +
// locale XML via the shared intext-assets-{node,browser} loaders.

import CSL from 'citeproc';
import { htmlToText, unwrapCslEntry, localeLang } from './csl-output.js';

// Kept citeproc engines, one per style + locale + link setting, for the
// list and single-citation paths. A caller must give every item an id no
// earlier call used and empty the registry first (see createReferenceList).
const listEngines = new Map();
let listCalls = 0;

function keptEngine(cache, styleXml, localeXml, linkUrls) {
  const key = `${linkUrls ? 1 : 0}\u0000${localeXml.length}\u0000${localeXml.slice(0, 200)}\u0000${styleXml}`;
  let hit = cache.get(key);
  if (!hit) {
    const items = {};
    const sys = { retrieveLocale: () => localeXml, retrieveItem: (id) => items[id] };
    const engine = new CSL.Engine(sys, styleXml, localeLang(localeXml));
    if (linkUrls) engine.opt.development_extensions.wrap_url_and_doi = true;
    hit = { engine, items };
    if (cache.size >= 16) cache.clear();
    cache.set(key, hit);
  }
  return hit;
}

/**
 * Build a reference list from a set of CSL-JSON records.
 *
 * @param {object}   opts
 * @param {object[]} opts.records    CSL-JSON records, in input order
 * @param {string}   opts.styleXml   CSL style XML
 * @param {string}   opts.localeXml  CSL locale XML (en-US)
 * @returns {{
 *   entries: Array<{ position, inputIndex, source, reference, referenceHtml }>,
 *   hangingIndent: boolean,
 * }}
 *   `entries` is in the STYLE'S bibliography order. `inputIndex` maps
 *   back to the caller's record order; `position` is 0-based list
 *   position. `referenceHtml` is citeproc output — its field data is
 *   entity-escaped by citeproc (verified in tests), so it is safe to
 *   assign to innerHTML for italics/small-caps rendering.
 */
export function createReferenceList({ records, styleXml, localeXml, linkUrls = false }) {
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('createReferenceList: at least one record is required.');
  }
  if (!styleXml || !localeXml) {
    throw new Error('createReferenceList: styleXml and localeXml are required.');
  }

  // Positional ids, same normalisation as intext.js: records may lack
  // ids or collide, and a null slot must not take down the batch.
  const items = {};
  const order = [];
  const sources = [];
  records.forEach((rec, i) => {
    const safe = rec && typeof rec === 'object' ? rec : {};
    const id = `r${i}`;
    const clean = {};
    for (const [k, v] of Object.entries(safe)) {
      if (!k.startsWith('__')) clean[k] = v;
    }
    items[id] = { ...clean, id };
    order.push(id);
    sources.push(safe.__sourceLabel ?? '');
  });

  // One kept engine per style (building one costs up to a second). Its
  // registry is emptied and every call uses ids no earlier call used:
  // citeproc does not re-fetch an item whose id is still registered.
  // HTML output wants DOIs and URLs as <a href>; citeproc does
  // the wrapping itself, on its already-escaped output.
  const kept = keptEngine(listEngines, styleXml, localeXml, linkUrls);
  const engine = kept.engine;
  for (const k of Object.keys(kept.items)) delete kept.items[k];
  engine.updateItems([]);
  const call = ++listCalls;
  for (const [id, item] of Object.entries(items)) kept.items[`l${call}${id}`] = { ...item, id: `l${call}${id}` };
  engine.updateItems(order.map((id) => `l${call}${id}`));

  const [meta, rendered] = engine.makeBibliography();

  const entries = (meta?.entry_ids ?? []).map((ids, position) => {
    const id = String(Array.isArray(ids) ? ids[0] : ids).replace(/^l\d+/, '');
    const inputIndex = Number(String(id).slice(1));
    const referenceHtml = unwrapCslEntry(rendered[position] ?? '', { inlineOnly: true });
    return {
      position,
      inputIndex,
      source: sources[inputIndex] ?? '',
      reference: htmlToText(referenceHtml),
      referenceHtml,
    };
  });

  // meta.hangingindent is set by the style (`hanging-indent="true"` on
  // <bibliography>) — true for APA/MLA/Chicago/Harvard, absent for the
  // numbered styles. The UI uses it for display and for the rich-copy
  // markup, so the pasted list carries the right indent in Word/Docs.
  return { entries, hangingIndent: Boolean(meta?.hangingindent) };
}

/**
 * Each record as its own one-entry reference list (the citation pages'
 * "Single citation"), with ONE citeproc engine. Building an engine from a
 * large style costs about 0.5 s (APA) to 1.2 s (Chicago), so one engine per
 * record made 50 sources take most of a minute. updateItems() with just
 * that record resets the registry, so numbering starts at 1 and nothing is
 * disambiguated against the other records: the same output as an engine of
 * its own (checked in tests/run_bugfix_2026_10.mjs).
 *
 * @returns {Array<{ reference, referenceHtml } | { error: string }>} in
 *   input order; a record citeproc cannot render gets `error` and the rest
 *   still render.
 */
// The engine is also kept between calls (one per style, locale and link
// setting), as Citation.js did for the old single-citation path: a second
// convert on the same page does not pay for building it again.
const singleEngines = new Map();
let singleCalls = 0;

function singleEngine(styleXml, localeXml, linkUrls) {
  return keptEngine(singleEngines, styleXml, localeXml, linkUrls);
}

export function createSingleReferences({ records, styleXml, localeXml, linkUrls = false }) {
  if (!styleXml || !localeXml) {
    throw new Error('createSingleReferences: styleXml and localeXml are required.');
  }
  const { engine, items } = singleEngine(styleXml, localeXml, linkUrls);
  // citeproc does not fetch an item again while its id is registered, so a
  // kept engine must never see an id twice: a reused "r0" printed the
  // previous convert's source. Ids are unique per call, and the registry is
  // emptied first.
  for (const k of Object.keys(items)) delete items[k];
  engine.updateItems([]);
  const call = ++singleCalls;
  return records.map((rec, i) => {
    try {
      const id = `s${call}r${i}`;
      const clean = {};
      for (const [k, v] of Object.entries(rec && typeof rec === 'object' ? rec : {})) {
        if (!k.startsWith('__')) clean[k] = v;
      }
      items[id] = { ...clean, id };
      engine.updateItems([id]);
      const [, rendered] = engine.makeBibliography();
      const referenceHtml = unwrapCslEntry(rendered[0] ?? '', { inlineOnly: true });
      return { reference: htmlToText(referenceHtml), referenceHtml };
    } catch (e) {
      return { error: String(e && e.message || e) };
    }
  });
}
