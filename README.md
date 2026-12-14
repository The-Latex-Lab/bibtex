# BibTeX generator: DOI to BibTeX, arXiv to BibTeX, PubMed and ISBN to BibTeX

`@thelatexlab/bibtex-generator` turns DOIs, arXiv IDs, PubMed IDs, PMC IDs and ISBNs into BibTeX (doi2bib, arxiv2bib, pmid2bib in one tool), and converts reference files between BibTeX, RIS, PubMed (.nbib), EndNote (.enw), CSV, Excel and CSL-JSON. It also formats references in APA, MLA, Chicago, Harvard, IEEE, AMA, Vancouver and Nature.

It's the engine behind the free BibTeX and citation tools at [thelatexlab.com](https://thelatexlab.com/tools/), as a Node library and a command-line tool.

- **Verified records only.** A record is returned only when the identifier parses and its source confirms it. Otherwise you get an error and no record, never a guess.
- **Your own accounts.** Lookups go straight from your machine to CrossRef, DataCite, arXiv, Europe PMC, Open Library and Google Books. Nothing goes to us. Contact details and keys are yours to set (see [Settings](#settings)).
- **BibTeX that compiles.** Special characters, accents, math and protected capitals are escaped for LaTeX, in biblatex or classic BibTeX form.

## Use it online

No install needed: the same engine runs these free tools on thelatexlab.com.

| | |
|---|---|
| **Get BibTeX** | [BibTeX generator](https://thelatexlab.com/bibtex-generator/) · [DOI to BibTeX](https://thelatexlab.com/doi-to-bibtex/) · [arXiv to BibTeX](https://thelatexlab.com/arxiv-to-bibtex/) · [PubMed to BibTeX](https://thelatexlab.com/pubmed-to-bibtex/) · [ISBN to BibTeX](https://thelatexlab.com/isbn-to-bibtex/) |
| **Convert reference files** | [RIS to BibTeX](https://thelatexlab.com/ris-to-bibtex/) · [NBIB to BibTeX](https://thelatexlab.com/nbib-to-bibtex/) · [EndNote to BibTeX](https://thelatexlab.com/endnote-to-bibtex/) · [BibTeX to RIS](https://thelatexlab.com/bibtex-to-ris/) · [BibTeX to Excel](https://thelatexlab.com/bibtex-to-excel/) · [BibTeX to CSV](https://thelatexlab.com/bibtex-to-csv/) · [BibTeX to JSON](https://thelatexlab.com/bibtex-to-json/) · [BibTeX to HTML](https://thelatexlab.com/bibtex-to-html/) |
| **Citation generators** | [Citation generator](https://thelatexlab.com/citation-generator/) · [APA](https://thelatexlab.com/apa-citation-generator/) · [MLA](https://thelatexlab.com/mla-citation-generator/) · [Chicago](https://thelatexlab.com/chicago-citation-generator/) · [Harvard](https://thelatexlab.com/harvard-citation-generator/) · [IEEE](https://thelatexlab.com/ieee-citation-generator/) · [AMA](https://thelatexlab.com/ama-citation-generator/) · [Vancouver](https://thelatexlab.com/vancouver-citation-generator/) · [APA in-text](https://thelatexlab.com/apa-in-text-citation-generator/) · [MLA in-text](https://thelatexlab.com/mla-in-text-citation-generator/) |
| **Format from an identifier** | [DOI to APA](https://thelatexlab.com/doi-to-apa/) · [DOI to MLA](https://thelatexlab.com/doi-to-mla/) · [ISBN to APA](https://thelatexlab.com/isbn-to-apa/) · [ISBN to MLA](https://thelatexlab.com/isbn-to-mla/) |
| **Format BibTeX** | [BibTeX to APA](https://thelatexlab.com/bibtex-to-apa/) · [BibTeX to MLA](https://thelatexlab.com/bibtex-to-mla/) · [BibTeX to Chicago](https://thelatexlab.com/bibtex-to-chicago/) · [BibTeX to Harvard](https://thelatexlab.com/bibtex-to-harvard/) · [BibTeX to IEEE](https://thelatexlab.com/bibtex-to-ieee/) · [BibTeX to AMA](https://thelatexlab.com/bibtex-to-ama/) · [BibTeX to Vancouver](https://thelatexlab.com/bibtex-to-vancouver/) |
| **In your editor** | [Google Docs citation add-on](https://thelatexlab.com/google-docs-citation-generator/) · [WordPress citation plugin](https://thelatexlab.com/academic-citations-bibliography-wordpress-plugin/) |

## Install

Node 18 or later.

```bash
npm install @thelatexlab/bibtex-generator
```

Or run the command-line tool without installing:

```bash
npx @thelatexlab/bibtex-generator 10.1038/nature14539
```

## Command line

```bash
latexlab-bibtex 10.1038/nature14539 arxiv.org/abs/1706.03762 PMID:26017442
latexlab-bibtex --to ieee 10.1038/nature14539
latexlab-bibtex --from library.ris --to bibtex > library.bib
latexlab-bibtex --from refs.bib --to xlsx --out refs.xlsx
latexlab-bibtex --mailto you@example.org < dois.txt
```

| Option | What it does |
|---|---|
| `--to <format>` | `bibtex` (biblatex, the default), `bibtex-legacy`, `ris`, `csl-json`, `csv`, `xlsx`, or a style: `apa`, `mla`, `chicago`, `harvard`, `ieee`, `ama`, `vancouver`, `nature` |
| `--from <file>` | Convert a `.bib`, `.ris`, `.nbib` or `.enw` file instead of looking anything up |
| `--list` | With a style: one reference list in the style's own order and numbering |
| `--out <file>` | Write to a file (needed for `xlsx`) |
| `--mailto <email>` | Your contact address for CrossRef and DataCite (or `BIBTEX_MAILTO`) |
| `--google-books-key <key>` | Your Google Books key for the ISBN backup (or `GOOGLE_BOOKS_API_KEY`) |

With no identifiers and no `--from`, identifiers are read from standard input, one per line, at most 50. Failures go to standard error. The exit code is 0 when everything worked, 3 when some identifiers failed, 1 when none worked and 2 for a usage error.

## Library

```js
import { configure, resolve, writeBibtex, parseRIS, formatReferences } from '@thelatexlab/bibtex-generator';

configure({ mailto: 'you@example.org' });

const r = await resolve({ type: 'auto', id: 'https://doi.org/10.1038/nature14539' });
if (r.ok) {
  console.log(r.bibtex);   // @article{lecun2015deep, ...}
  console.log(r.csl);      // the verified CSL-JSON record
} else {
  console.log(r.error);    // 'not-found', 'invalid-format', 'network-error', ...
}

const { records } = parseRIS(risText);
const bib = records.map((rec) => writeBibtex(rec, { dialect: 'bibtex' })).join('\n\n');

const [apa] = formatReferences([r.csl], 'apa');
console.log(apa.text);     // LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. ...
```

What it exports:

| Area | Functions |
|---|---|
| Lookup | `resolve({ type, id }, opts)` with `type` one of `auto`, `url`, `doi`, `arxiv`, `pmid`, `pmc`, `isbn`; `detectIdentifier`, `parseDOI`, `parseArxivId`, `parsePMID`, `parseISBN`, `unwrapUrl` |
| Reading | `parseBibtex`, `parseRIS`, `parseNBIB`, `parseEndNote`. Each returns `{ ok, records }`; for BibTeX, one broken entry doesn't stop the file and `errors` lists what was skipped |
| Writing | `writeBibtex(record, { dialect })`, `writeRIS`, `writeCSVHeader` and `writeCSVRow`, `writeXLSX(records)` (a Uint8Array) |
| Formatting | `formatReferences(records, style)` (each on its own), `formatReferenceList(records, style)` (one list, sorted and numbered as the style wants), `createInTextSession` (in-text citations), `STYLES` |
| Keys | `generateCitekey`, `assignCitekeys` |

Records are [CSL-JSON](https://citeproc-js.readthedocs.io/en/latest/csl-json/markup.html), so they also work with Zotero, Pandoc and citeproc-js.

## Settings

`configure()` sets these for the whole process. Most can also be passed per call (`resolve(input, { mailto })`).

| Setting | What it's for | Default |
|---|---|---|
| `mailto` | CrossRef and DataCite ask for a contact address. Requests that include one get a faster, more reliable pool. | none: requests go without one |
| `userAgent` | The User-Agent sent from Node. Browsers never send one. | `@thelatexlab/bibtex-generator (mailto:<your mailto>)` when `mailto` is set |
| `arxivProxy` | arXiv sends no CORS headers, so a browser can't call it. Point this at a server of yours that answers `?id=<id>` and `?ids=<id>,<id>` with arXiv's Atom feed. | none: Node calls arXiv directly; browsers use DataCite's copy of the arXiv record |

The Google Books backup for ISBNs takes your key per call: `resolve({ type: 'isbn', id }, { googleBooksKey })`. Without a key it uses Google's shared anonymous quota, which is often used up; Open Library is always asked first.

Please follow each service's terms: [CrossRef](https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/), [DataCite](https://support.datacite.org/docs/api), [arXiv](https://info.arxiv.org/help/api/tou.html) (no more than one request every 3 seconds), [Europe PMC](https://europepmc.org/RestfulWebService), [Open Library](https://openlibrary.org/developers/api) and [Google Books](https://developers.google.com/books/terms).

## Tests

```bash
npm install
npm test
```

The tests run offline. Lookups are tested against a fake network.

## Licence

Apache 2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). The citation styles and locales in `engine/styles/` are by the [Citation Style Language](https://citationstyles.org/) project and its authors, under CC BY-SA 3.0 ([THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)).

The licence doesn't cover our name or logo ([TRADEMARKS.md](TRADEMARKS.md)).

Security issues: see [SECURITY.md](SECURITY.md). Contributions: see [CONTRIBUTING.md](CONTRIBUTING.md).
