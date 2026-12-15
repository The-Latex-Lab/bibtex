// SPDX-License-Identifier: Apache-2.0
// Runs every test suite, each in its own process.
import { spawnSync } from 'node:child_process';

const SUITES = [
  'run_corpus.mjs',
  'run_dialect.mjs',
  'run_parsers.mjs',
  'run_styles.mjs',
  'run_intext.mjs',
  'run_reflist.mjs',
  'run_url_unwrap.mjs',
  'run_xlsx.mjs',
  'run_package.mjs',
  'run_slow_input.mjs'
];

let failed = 0;
for (const suite of SUITES) {
  const r = spawnSync(process.execPath, [`tests/${suite}`], { encoding: 'utf8' });
  const last = (r.stdout || '').trim().split('\n').reverse().find((l) => /passed|PASS|written/.test(l)) || 'ok';
  if (r.status === 0) console.log(`${suite} ... OK  (${last})`);
  else {
    failed++;
    console.log(`${suite} ... FAIL\n${r.stdout}${r.stderr}`);
  }
}
console.log(`--- ${SUITES.length - failed}/${SUITES.length} suites passed ---`);
process.exit(failed ? 1 : 0);
