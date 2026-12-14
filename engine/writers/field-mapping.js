// SPDX-License-Identifier: Apache-2.0
// CSL `type` -> BibTeX entry type. Source of truth: FIELD_MAPPING.md.

export function mapEntryType(record) {
  const t = record.type;
  switch (t) {
    case 'article-journal':
    case 'article-magazine':
    case 'article-newspaper':
    case 'article':
      return 'article';

    case 'paper-conference':
      return 'inproceedings';

    case 'book':
      return 'book';

    case 'chapter':
      return 'incollection';

    case 'thesis': {
      const g = (record.genre ?? '').toLowerCase();
      if (g.includes('master')) return 'mastersthesis';
      return 'phdthesis';
    }

    case 'report':
      return 'techreport';

    case 'manuscript':
      return 'unpublished';

    case 'webpage':
    case 'software':
    case 'dataset':
    case 'preprint':
      return 'misc';

    default:
      return 'misc';
  }
}

// One name as "Family, Given" for RIS, CSV and Excel. The particle stays
// with the family name and a suffix goes last ("van der Berg, Jan",
// "King, Martin Luther, Jr."): before, all three dropped them, so "van der
// Berg" became "Berg". RIS names are
// "Lastname, Firstname, Suffix".
export function nameLastFirst(a) {
  if (!a) return '';
  if (a.literal) return a.literal;
  const family = [a['dropping-particle'], a['non-dropping-particle'], a.family].filter((x) => x && String(x).trim()).join(' ');
  const given = a.given ?? '';
  const suffix = a.suffix ? `, ${a.suffix}` : '';
  if (family && given) return `${family}, ${given}${suffix}`;
  return (family || given || '') + (family || given ? suffix : '');
}

// Who a record is by, for formats with only an author field: the authors,
// or for a film or broadcast (RIS MPCT, DataCite video) its director (otherwise
// RIS, CSV, Excel and BibTeX output have no name).
export function creatorsOf(record) {
  if (Array.isArray(record.author) && record.author.length) return record.author;
  if (Array.isArray(record.director) && record.director.length) return record.director;
  return null;
}
