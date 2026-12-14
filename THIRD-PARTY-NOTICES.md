# Third-party notices

## Citation styles and locales

The files in `engine/styles/csl/` and `engine/styles/locale-*.xml` come from the [Citation Style Language](https://citationstyles.org/) project ([styles](https://github.com/citation-style-language/styles), [locales](https://github.com/citation-style-language/locales)). They are licensed under [Creative Commons Attribution-ShareAlike 3.0](https://creativecommons.org/licenses/by-sa/3.0/), not Apache 2.0. Each file names its authors and contributors.

| File | Style |
|---|---|
| `apa.csl` | APA Style 7th edition |
| `modern-language-association.csl` | MLA Handbook 9th edition |
| `chicago-author-date.csl` | Chicago Manual of Style 18th edition (author-date) |
| `harvard.csl` | Cite Them Right 12th edition (Harvard), upstream `harvard-cite-them-right` |
| `ieee.csl` | IEEE Reference Guide |
| `american-medical-association.csl` | AMA Manual of Style 11th edition |
| `vancouver.csl` | Vancouver |
| `nature.csl` | Nature |
| `locale-en-US.xml`, `locale-en-GB.xml` | US and British English terms |

Our changes to these files are marked `LOCAL DEVIATION` in a comment at each change, and are under the same CC BY-SA 3.0 licence. `engine/styles/intext-narrative-patch.js` also adjusts a style's XML in memory for narrative in-text citations.

## npm dependencies

Installed by npm, not included in this repository. Each comes with its own licence. The main ones:

| Package | Licence |
|---|---|
| `@citation-js/core`, `@citation-js/plugin-bibtex`, `@citation-js/plugin-csl`, `@citation-js/plugin-ris` | MIT |
| `citeproc` (citeproc-js, used through `@citation-js/plugin-csl`) | CPAL 1.0 or AGPL 1.0 |
| `exceljs` | MIT |
| `@xmldom/xmldom` | MIT |
