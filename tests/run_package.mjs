// SPDX-License-Identifier: Apache-2.0
// Offline test: the package entry (engine/index.js), its settings and the
// command-line tool. Network calls are answered by a fake fetch.
//
// Run:  node tests/run_package.mjs

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pkg from '../engine/index.js';

let passed = 0;
let failed = 0;
function ok(name, cond, detail = '') {
  if (cond) passed++;
  else {
    failed++;
    process.stdout.write(`FAIL ${name}${detail ? ` (${detail})` : ''}\n`);
  }
}

const CROSSREF = {
  status: 'ok',
  message: {
    DOI: '10.1038/nature14539', type: 'journal-article', title: ['Deep learning'],
    author: [{ given: 'Yann', family: 'LeCun' }, { given: 'Yoshua', family: 'Bengio' }],
    'container-title': ['Nature'], issued: { 'date-parts': [[2015, 5]] }, volume: '521', page: '436-444',
  },
};

const seen = [];
globalThis.fetch = async (url, init = {}) => {
  seen.push({ url: String(url), ua: init.headers?.['User-Agent'] ?? '' });
  if (String(url).startsWith('https://api.crossref.org/works/10.1038/nature14539')) {
    return new Response(JSON.stringify(CROSSREF), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return new Response('{}', { status: 404 });
};

// Exports
for (const name of ['configure', 'resolve', 'parseBibtex', 'parseRIS', 'parseNBIB', 'parseEndNote', 'writeBibtex', 'writeRIS', 'writeCSVRow', 'writeXLSX', 'formatReferences', 'formatReferenceList', 'createInTextSession']) {
  ok(`exports ${name}`, typeof pkg[name] === 'function');
}
ok('eight styles', pkg.STYLES.length === 8 && pkg.STYLES.includes('apa') && pkg.STYLES.includes('ieee'));

// Nothing identifying is sent until configure() is called
let r = await pkg.resolve({ type: 'doi', id: '10.1038/nature14539' });
ok('a DOI resolves', r.ok && r.csl.title === 'Deep learning' && /@article\{lecun2015deep/.test(r.bibtex), JSON.stringify(r).slice(0, 200));
ok('no contact address by default', seen.every((s) => !s.url.includes('mailto=')), seen.map((s) => s.url).join(' '));
ok('no User-Agent by default', seen.every((s) => s.ua === ''));

seen.length = 0;
pkg.configure({ mailto: 'me@example.org' });
await pkg.resolve({ type: 'auto', id: 'https://doi.org/10.1038/nature14539' });
ok('configured contact address is sent', seen[0]?.url.endsWith('?mailto=me%40example.org'), seen[0]?.url);
ok('User-Agent names the library and the contact', seen[0]?.ua === '@thelatexlab/bibtex-generator (mailto:me@example.org)', seen[0]?.ua);

seen.length = 0;
await pkg.resolve({ type: 'doi', id: '10.1038/nature14539' }, { mailto: 'other@example.org' });
ok('a per-call contact address wins', seen[0]?.url.endsWith('?mailto=other%40example.org'), seen[0]?.url);
pkg.configure({ mailto: '' });

r = await pkg.resolve({ type: 'doi', id: 'not a doi' });
ok('a bad identifier is a structured error', !r.ok && r.error && !r.csl);
r = await pkg.resolve({ type: 'doi', id: '10.9999/missing' });
ok('an unknown DOI is not-found, no record', !r.ok && r.error === 'not-found' && !r.csl, JSON.stringify(r));

// An identifier cannot move the request to another path on the service
seen.length = 0;
await pkg.resolve({ type: 'doi', id: '10.1038/x/../../admin' });
ok('no request leaves the lookup path', seen.every((s) => /^\/(works|dois)\/10\.1038\//.test(new URL(s.url).pathname)), seen.map((s) => new URL(s.url).pathname).join(' '));
seen.length = 0;
await pkg.resolve({ type: 'auto', id: 'https://unknown.example/path/10.1038/nature14539' });
ok('a link is never fetched itself', seen.every((s) => !s.url.includes('unknown.example')));

// arXiv on a server without a proxy asks arXiv itself, then DataCite
seen.length = 0;
await pkg.resolve({ type: 'arxiv', id: '1706.03762' });
ok('arXiv is asked directly without a proxy', seen[0]?.url.startsWith('https://export.arxiv.org/api/query?id_list=1706.03762'), seen[0]?.url);
ok('then DataCite', seen.some((s) => s.url.startsWith('https://api.datacite.org/dois/10.48550/arXiv.1706.03762')));
seen.length = 0;
pkg.configure({ arxivProxy: 'https://proxy.example/arxiv' });
await pkg.resolve({ type: 'arxiv', id: '1706.03762' });
ok('a configured proxy is used', seen[0]?.url === 'https://proxy.example/arxiv?id=1706.03762', seen[0]?.url);
pkg.configure({ arxivProxy: '' });

// Formatting
const csl = (await pkg.resolve({ type: 'doi', id: '10.1038/nature14539' })).csl;
ok('APA reference', pkg.formatReferences([csl], 'apa')[0].text.startsWith('LeCun, Y., & Bengio, Y. (2015). Deep learning. Nature, 521, 436–444.'), pkg.formatReferences([csl], 'apa')[0].text);
ok('IEEE list is numbered', pkg.formatReferenceList([csl, csl], 'ieee').map((e) => e.text.slice(0, 3)).join() === '[1],[2]');
let threw = false;
try { pkg.formatReferences([csl], 'nope'); } catch { threw = true; }
ok('an unknown style throws', threw);

// Command-line tool
const cli = fileURLToPath(new URL('../cli/latexlab-bibtex.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'bibtex-cli-'));
try {
  const bib = join(dir, 'in.bib');
  writeFileSync(bib, '@article{k, title={On {LaTeX}}, author={Knuth, Donald}, year={1984}, journal={TUGboat}}\n');
  const run = (args, input) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input, env: { ...process.env, BIBTEX_MAILTO: '' } });
  let o = run(['--help']);
  ok('--help exits 0 and lists the formats', o.status === 0 && o.stdout.includes('--to <format>') && o.stdout.includes('vancouver'));
  o = run(['--from', bib, '--to', 'apa']);
  ok('a .bib file to APA', o.status === 0 && o.stdout.trim() === 'Knuth, D. (1984). On LaTeX. TUGboat.', JSON.stringify(o.stdout + o.stderr));
  o = run(['--from', bib, '--to', 'ris']);
  ok('a .bib file to RIS', o.status === 0 && o.stdout.includes('TI  - On LaTeX') && o.stdout.includes('ER  - '));
  o = run(['--from', bib, '--to', 'csl-json']);
  ok('a .bib file to CSL-JSON, with an id', o.status === 0 && JSON.parse(o.stdout)[0].title === 'On <span class="nocase">LaTeX</span>' && JSON.parse(o.stdout)[0].id === 'k');
  const xlsx = join(dir, 'out.xlsx');
  o = run(['--from', bib, '--to', 'xlsx', '--out', xlsx]);
  ok('a .bib file to Excel', o.status === 0 && readFileSync(xlsx).subarray(0, 2).toString() === 'PK');
  o = run(['--from', bib, '--to', 'xlsx']);
  ok('Excel without --out is refused', o.status === 2 && o.stderr.includes('--out'));
  o = run(['--from', join(dir, 'x.docx')]);
  ok('an unknown file type is refused', o.status === 2 && o.stderr.includes('Cannot tell the format'));
  o = run(['--bogus']);
  ok('an unknown option is refused', o.status === 2 && o.stderr.includes('Unknown option'));
  o = run(['--to', 'nope', '--from', bib]);
  ok('an unknown --to is refused', o.status === 2 && o.stderr.includes('Unknown --to'));
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`--- ${passed} passed, ${failed} failed ---`);
process.exit(failed ? 1 : 0);
