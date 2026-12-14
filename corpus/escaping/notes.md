# Corpus notes — starter 12

For each record: why the expected BibTeX output is what it is. When a
test fails, read this to decide whether the writer is wrong or the
golden is wrong.

Records are 0-indexed in `input.csl.json`.

## 0 — smith2020simple — ASCII baseline
Plain article. No special characters anywhere. Exercises the basic
field-mapping path: author, title, journal, year, volume, issue→number,
page-range normalization (`12-20` → `12--20`), DOI. Trailing comma after
the last field by convention.

## 1 — brown2019cats — BibTeX special characters
`&` and `%` in title must escape to `\&` and `\%`. Missing fields
(no volume, no DOI, no pages) are silently omitted — no empty
`field = {}` lines.

## 2 — muller2019quantum — Latin diacritic (umlaut)
`Müller` is kept as Unicode in output (not `M\"uller`). The journal
name "Zeitschrift für Physik" likewise. Citekey ASCII-folds `Müller` to
`muller`.

## 3 — erdos1959evolution — Double-acute + Czech accent + multi-author
`Erdős` (ő, double-acute) and `Rényi` (é) both preserved as Unicode.
Citekey starts with `erdos`. Title begins with stop word `On` → skipped;
next is `the` → skipped; `evolution` → first content word.

## 4 — garcialopez2021spanish — Hyphenated name
`García-López` preserved in the author field. Citekey strips hyphen and
ASCII-folds: `garcialopez`. The hyphen is part of the family name, not
a particle.

## 5 — vaswani2017attention — Multi-author conference paper
4 authors joined with ` and `. `paper-conference` maps to
`@inproceedings` and `container-title` becomes `booktitle`. Title:
`Attention` is the first content word (no leading article).

## 6 — vanderwaals1873equations — Non-dropping particle
CSL `non-dropping-particle: "van der"` is emitted braced before the
family name: `{van der} Waals, Johannes Diderik`. BibTeX uses the
braces to keep "van der" attached to the surname for sorting and
abbreviation. Citekey prepends particle: `vanderwaals`.

## 7 — green2018dna — Acronym in title
`DNA` is all-caps, length 3, so it's brace-protected in the title:
`{DNA} replication in eukaryotes`. Without protection many BibTeX
styles lowercase to "dna". Citekey: `DNA` cleans to "dna", not a
stop word, taken as the word segment.

## 8 — hoare1962sorting — Math in title
Region `$O(n \log n)$` is preserved literally — no escape, no
smart-punct substitution, no brace protection. The math is stripped
before computing the citekey word segment so we don't get
`hoare1962log` or worse. Citekey word becomes `sorting` (first
non-stop, non-math token).

## 9 — lee2015modern — Smart punctuation
Smart double quotes `“ ”` → `` `` `` `` `'' ``. Em-dash `—` → `---`.
Citekey: smart quotes strip to nothing, leaving `modern` as the
content word.

## 10 — knuth1968art — Book
`@book` entry. `publisher` and `address` (CSL `publisher-place`)
populated. No `journal`/`booktitle` for books. Title: `The` is the
leading article (stop word), so citekey word is `art`. Author given
name ends in `.` — preserved as-is (it's a middle initial, not BibTeX
syntax).

## 11 — devlin2018bert — arXiv preprint
CSL type `preprint` maps to `@misc`, not `@article`. arXiv fields
`eprint`, `archivePrefix`, `primaryClass` emitted in that order. URL
becomes `howpublished = {\url{...}}` because the entry is `@misc`.
Month (10 → `oct`) emitted. `BERT` is acronym-protected in title.

## 12 — walker2022generic — Publisher dropped on @article (regression record)
CSL source has a `publisher` field ("Springer Science and Business Media LLC")
because CrossRef returns publisher on every record, including journal articles.
The writer must NOT emit `publisher` on `@article` entries — per the field
mapping spec, publisher only applies to book / incollection / report / thesis /
misc / unpublished. Added after a live CrossRef run on 2026-06-04 surfaced
publisher leaking into every article. Empirical bug, now locked.

## 13 — patel2017nfb — Greek letters in title (preserve as Unicode)
Title contains κ (U+03BA) and α (U+03B1). The writer preserves these as
Unicode in the BibTeX output — same posture as Latin diacritics. User
needs XeLaTeX / LuaLaTeX, or pdfLaTeX with `inputenc utf8` plus a font
that supports Greek. Note that the acronym-protection regex matches `NF`
and `TNF` (ASCII uppercase only) but does NOT extend into the κ / α
characters because they're not ASCII letters — so we get `{NF}-κB` and
`{TNF}α`, which is the right answer (the all-caps acronym is protected;
the Greek letter and its attached B / nothing aren't). Citekey ASCII-
folds the κ away, yielding `patel2017nfb`.

## Things this starter corpus deliberately doesn't cover yet
- Combining-form Unicode (NFD-form input)
- Mid-caps tokens (iPhone, pH, mRNA) — needs an explicit case
- CJK / Arabic / Cyrillic-only author names
- Backslash, tilde, caret as raw input (not yet in any title here)
- Editor field
- Long author lists (10+)
- Empty / missing critical fields

These come in the expansion to ~80 records during Phase 1.
