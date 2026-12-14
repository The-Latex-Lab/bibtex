# Security

## Reporting

Email **help@thelatexlab.com** with "Security" in the subject. Don't open a public issue. You can also use GitHub's private vulnerability reporting on this repo.

Send what you found, how to reproduce it, and what someone could do with it. We'll confirm we got it, tell you what we're doing about it, and credit you in the fix if you want.

## Scope

The code in this repo. What we care about most:

- Input (an identifier, a link, a reference file) that makes the engine contact a host other than the services it names, or a URL it builds from your input.
- A reference file or service answer that turns into a LaTeX command in the BibTeX output (`engine/normalize/escape.js`, `engine/normalize/richtext.js`).
- A reference file or service answer that hangs the process, uses unbounded memory or pollutes prototypes.
- HTML from a service answer that survives into formatted output as markup instead of text.

Don't point scanners or heavy traffic at our website or at the services the engine uses. Run it locally. We'll ignore reports that are only scanner output.

## How it is built

| Threat | What stops it |
|---|---|
| Your input reaching other hosts or paths | Identifiers are parsed strictly (`engine/normalize/identifiers.js`) and encoded into fixed service URLs; `.` and `..` segments are double-encoded so a request cannot climb to another path. From a link only the identifier is read; the link itself is never fetched |
| LaTeX injection in BibTeX | Every field goes through the escaper; braces and backslashes from sources are escaped, not passed through |
| Markup in formatted references | citeproc-js escapes field text in its HTML output; service markup is reduced to a small set of tags first |
| Hostile reference files | Parsed entry by entry; a broken entry is reported and skipped |
| Your contact address or keys leaking | Nothing identifying is sent until you call `configure()`. Keys are passed per call and never logged |
| Supply chain | Exact versions in `package-lock.json`, `npm ci` in CI, GitHub Actions pinned to commit SHAs, read-only workflow tokens, Dependabot, gitleaks on every push, npm releases built by GitHub Actions with provenance |

## Known and accepted

`npm audit` reports issues in packages that `exceljs` 4.4.0 (the latest) pulls in. None is reachable from this engine, which only writes Excel files, in memory:

- `unzipper` (Zip Slip): affects extracting zip archives to disk. The engine never reads or extracts a zip.
- `uuid`: affects the v3, v5 and v6 functions with a caller's buffer. `exceljs` doesn't use them that way.
- `glob`, `archiver`, `archiver-utils`, `zip-stream`, `rimraf`: affect file patterns and folders given by the caller. The engine passes none.

`npm audit fix --force` would replace `exceljs` with a version from 2019, so we wait for an `exceljs` update instead.
