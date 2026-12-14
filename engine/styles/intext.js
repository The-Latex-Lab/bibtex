// SPDX-License-Identifier: Apache-2.0
// CSL-JSON -> in-text citations (parenthetical + narrative) plus the
// matching reference-list entry.
//
// This module talks to citeproc-js directly instead of going through
// Citation.js (engine/styles/render.js). That is deliberate: the
// Citation.js bibliography wrapper cannot express any of the three
// things an in-text generator needs —
//
//   1. narrative / "composite" form   -> LeCun et al. (2015)
//   2. per-citation locators          -> (LeCun et al., 2015, p. 14)
//   3. year-suffix disambiguation     -> (LeCun et al., 2015a)
//
// (3) in particular only happens for citations that are REGISTERED with
// the processor via processCitationCluster(). previewCitationCluster()
// renders without registering and silently drops the suffix, which
// would put the in-text mark out of sync with the reference list — a
// correctness bug of exactly the kind FIELD_MAPPING/ESCAPING_CORPUS
// exist to prevent.
//
// Environment-agnostic by the same contract render.js uses: the caller
// supplies the style + locale XML (Node reads from disk, the browser
// bundle inlines them at build time). See intext-assets-{node,browser}.js.

import CSL from 'citeproc';
import { narrativeStyleXml } from './intext-narrative-patch.js';
import { htmlToText, unwrapCslEntry, localeLang } from './csl-output.js';

/**
 * Build an in-text citation session over a fixed set of records.
 *
 * The session owns two citeproc engines (one rendering parenthetical
 * clusters, one rendering composite/narrative clusters) and keeps them
 * alive so a locator change re-renders a single cluster instead of
 * rebuilding the world. Both engines see the identical item set, so
 * their disambiguation decisions agree.
 *
 * The narrative engine may run a style-corrected copy of the XML — see
 * intext-narrative-patch.js for why APA needs one.
 *
 * @param {object}   opts
 * @param {object[]} opts.records    CSL-JSON records, in display order
 * @param {string}   opts.styleXml   CSL style XML
 * @param {string}   opts.localeXml  CSL locale XML (en-US)
 * @param {string}  [opts.style]     widget style key, selects narrative corrections
 * @returns {{ entries: object[], setLocator: Function, hasNarrative: boolean }}
 */
export function createInTextSession({ records, styleXml, localeXml, style }) {
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('createInTextSession: at least one record is required.');
  }
  if (!styleXml || !localeXml) {
    throw new Error('createInTextSession: styleXml and localeXml are required.');
  }
  // `style` is required, not optional-with-a-default: it selects the
  // narrative corrections in intext-narrative-patch.js. Defaulting it
  // would mean a caller who forgets the argument silently ships
  // APA-incorrect narrative citations ("Smith & Lee (2020)"), which is
  // precisely the class of quiet wrongness this engine refuses to have.
  if (!style) {
    throw new Error('createInTextSession: style key is required (e.g. "apa").');
  }

  // ---- Normalize ids -----------------------------------------------
  // citeproc keys everything off item.id. Records arriving from the
  // resolvers/parsers may have no id, or duplicate ids across a batch
  // (two lookups of the same DOI). Assign a positional id so every row
  // stays addressable and no record silently shadows another.
  const items = {};
  const order = [];
  const sources = [];
  records.forEach((rec, i) => {
    // A null/undefined slot in the batch must not take down the other
    // records — treat it as an empty record, consistent with how a
    // record citeproc can't render leaves its reference blank.
    const safe = rec && typeof rec === 'object' ? rec : {};
    const id = `r${i}`;
    items[id] = { ...stripInternal(safe), id };
    order.push(id);
    sources.push(safe.__sourceLabel ?? '');
  });

  const sys = {
    retrieveLocale: () => localeXml,
    retrieveItem: (id) => items[id],
  };

  const parenEngine = newEngine(sys, styleXml, order, localeLang(localeXml));
  const narrEngine = newEngine(sys, narrativeStyleXml(style, styleXml), order, localeLang(localeXml));

  // Per-cluster locator state, indexed the same as `order`.
  const locators = order.map(() => null);

  // ---- Initial registration ----------------------------------------
  // Register one cluster per record, in order, feeding each call the
  // clusters already registered. Registration is what makes year-suffix
  // disambiguation happen at all.
  const parenText = registerAll(parenEngine, order, locators, false);
  const narrText = registerAll(narrEngine, order, locators, true);

  // ---- Reference-list entries --------------------------------------
  // makeBibliography() returns [meta, entryHtml[]]; meta.entry_ids maps
  // each rendered entry back to its item id, which is what lets us show
  // the reference next to its own in-text mark rather than assuming the
  // bibliography comes back in input order (it does not — it is sorted).
  const bibByed = {};
  try {
    const [meta, rendered] = parenEngine.makeBibliography();
    (meta?.entry_ids ?? []).forEach((ids, i) => {
      const id = Array.isArray(ids) ? ids[0] : ids;
      bibByed[id] = unwrapCslEntry(rendered[i] ?? '');
    });
  } catch {
    // A record too sparse for the style to render a bibliography entry
    // must not take down the in-text marks, which are the point of the
    // page. Leave the reference blank for that row.
  }

  // Does this ENTRY have a distinct narrative form?
  //
  // Two reasons it may not. Numeric styles (IEEE "[1]", Vancouver
  // "(1)") never do: composite mode renders the same mark. And within
  // an author-date style, a record too sparse to carry an author
  // renders identically in both modes — e.g. "(n.d.)" — so labelling
  // that duplicate "narrative" would be a lie for that row even though
  // its batch-mates have real narrative forms. Both cases fall out of
  // the same per-entry comparison, done AFTER cleaning because
  // composite mode leaves a [NO_PRINTED_FORM] sentinel wherever a
  // piece has no rendering.
  const narrativeFor = (id) => {
    const narr = cleanNarrative(narrText[id]);
    return narr && narr !== htmlToText(parenText[id] ?? '') ? narr : null;
  };

  const entries = order.map((id, i) => {
    const narrative = narrativeFor(id);
    return {
      id,
      index: i,
      source: sources[i],
      parenthetical: htmlToText(parenText[id] ?? ''),
      parentheticalHtml: parenText[id] ?? '',
      narrative,
      narrativeHtml: narrative === null ? null : stripSentinel(narrText[id] ?? ''),
      reference: htmlToText(bibByed[id] ?? ''),
      referenceHtml: bibByed[id] ?? '',
    };
  });

  // Session-level flag: does ANY entry have a narrative form? Drives
  // whether the UI offers the narrative concept at all and whether the
  // download includes narrative lines.
  const hasNarrative = entries.some((e) => e.narrative !== null);

  /**
   * Re-render one row with a locator (page number, chapter, …).
   *
   * Updates the cluster in place on both engines. citeproc returns only
   * the clusters whose rendering actually changed, so this stays O(1)
   * in the common case even with a 50-record batch.
   *
   * @param {number} index          row index
   * @param {object|null} locator   { label, locator } or null to clear
   * @returns {{ parenthetical: string, narrative: string|null }}
   */
  function setLocator(index, locator) {
    if (index < 0 || index >= order.length) {
      throw new RangeError(`setLocator: index ${index} out of range.`);
    }
    const raw = locator ? String(locator.locator ?? '').trim() : '';
    locators[index] = raw
      ? {
          label: (locator && locator.label) || 'page',
          // citeproc normalises a single hyphen in a range to an en
          // dash but leaves the TeX-style double hyphen alone; collapse
          // it so "14--17" and "14-17" render identically.
          locator: raw.replace(/-{2,}/g, '-'),
        }
      : null;

    const paren = updateOne(parenEngine, order, locators, index, false);
    const narr = updateOne(narrEngine, order, locators, index, true);

    const entry = entries[index];
    entry.parentheticalHtml = paren;
    entry.parenthetical = htmlToText(paren);
    // Re-derive the per-entry narrative: same rule as at build time
    // (null when it would duplicate the parenthetical).
    const narrClean = stripSentinel(htmlToText(narr));
    const isDistinct = narrClean && narrClean !== entry.parenthetical;
    entry.narrative = isDistinct ? narrClean : null;
    entry.narrativeHtml = isDistinct ? stripSentinel(narr) : null;
    return { parenthetical: entry.parenthetical, narrative: entry.narrative };
  }

  return { entries, setLocator, hasNarrative };
}

// ---------------------------------------------------------------------
// citeproc plumbing
// ---------------------------------------------------------------------

function newEngine(sys, styleXml, order, lang) {
  const engine = new CSL.Engine(sys, styleXml, lang);
  engine.updateItems(order);
  return engine;
}

function clusterFor(order, locators, i, composite) {
  const item = { id: order[i] };
  const loc = locators[i];
  if (loc) {
    item.label = loc.label;
    item.locator = loc.locator;
  }
  const properties = { noteIndex: 0 };
  if (composite) properties.mode = 'composite';
  return { citationID: `c${i}`, citationItems: [item], properties };
}

const positionsBefore = (i) => Array.from({ length: i }, (_, k) => [`c${k}`, 0]);
const positionsAfter = (i, n) =>
  Array.from({ length: Math.max(0, n - i - 1) }, (_, k) => [`c${i + 1 + k}`, 0]);

/**
 * Register every cluster in order. Returns { itemId: html }.
 */
function registerAll(engine, order, locators, composite) {
  const out = {};
  for (let i = 0; i < order.length; i++) {
    const res = engine.processCitationCluster(
      clusterFor(order, locators, i, composite),
      positionsBefore(i),
      [],
    );
    applyUpdates(out, order, res);
  }
  return out;
}

/**
 * Re-process a single cluster after a locator change.
 */
function updateOne(engine, order, locators, index, composite) {
  const res = engine.processCitationCluster(
    clusterFor(order, locators, index, composite),
    positionsBefore(index),
    positionsAfter(index, order.length),
  );
  const out = {};
  applyUpdates(out, order, res);
  return out[order[index]] ?? '';
}

/**
 * processCitationCluster returns [status, [[position, html, citationID], …]].
 * Every returned pair is applied, not just the one we asked for: a
 * locator or disambiguation change can renumber or re-render OTHER
 * clusters, and dropping those updates is how in-text marks drift out
 * of sync with the reference list.
 */
function applyUpdates(out, order, res) {
  for (const update of res?.[1] ?? []) {
    const [, html, citationID] = update;
    const idx = Number(String(citationID).slice(1));
    if (Number.isInteger(idx) && order[idx] !== undefined) {
      out[order[idx]] = html;
    }
  }
}

// ---------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------

/** Drop widget-internal fields (`__sourceLabel`) before handing to citeproc. */
function stripInternal(rec) {
  const clean = {};
  for (const [k, v] of Object.entries(rec ?? {})) {
    if (!k.startsWith('__')) clean[k] = v;
  }
  return clean;
}

// citeproc marks a cluster piece that has no rendering in the current
// mode with this sentinel — composite mode emits it for the year in a
// numeric style, and for the absent date in MLA. It is an internal
// marker, never something a user should see.
const NO_PRINTED_FORM = /\s*\[NO_PRINTED_FORM\]\s*/g;

/** Remove the sentinel and collapse the whitespace it leaves behind. */
function stripSentinel(s) {
  return String(s ?? '').replace(NO_PRINTED_FORM, ' ').replace(/\s+/g, ' ').trim();
}

/** Plain-text narrative form with the sentinel removed. */
function cleanNarrative(html) {
  return stripSentinel(htmlToText(html ?? ''));
}
