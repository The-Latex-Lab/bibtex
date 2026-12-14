// SPDX-License-Identifier: Apache-2.0
// @thelatexlab/bibtex-generator: identifiers and reference files to BibTeX, RIS, CSV,
// Excel, CSL-JSON and formatted references. Node entry.

export { configure } from './config.js';
export { resolveRequest as resolve, resolveByType, MAX_BATCH } from './resolve.js';
export { detectIdentifier, parseDOI, parseArxivId, parsePMID, parseISBN, unwrapUrl } from './normalize/identifiers.js';
export { parseBibtex, parseRIS } from './parsers/cite.js';
export { parseNBIB } from './parsers/nbib.js';
export { parseEndNote } from './parsers/endnote.js';
export { writeBibtex } from './writers/bibtex.js';
export { writeRIS } from './writers/ris.js';
export { CSV_BOM, writeCSVHeader, writeCSVRow } from './writers/csv.js';
export { writeXLSX } from './writers/xlsx.js';
export { generateCitekey, assignCitekeys } from './normalize/citekey.js';
export { STYLES, formatReferenceList, formatReferences } from './format.js';
export { createInTextSession } from './styles/intext.js';
