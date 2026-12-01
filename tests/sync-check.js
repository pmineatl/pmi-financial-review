// Checks the things that are invisible in a diff and have broken a real run.
//
//   node tests/sync-check.js
//
// 1. index.html must be a byte-for-byte copy of hoa-financial-review.html.
//    index.html is what GitHub Pages serves. When the two drift, every test
//    still passes against a file nobody loads, and the bug ships. That has
//    happened twice: once when a workbook regression went unseen because the
//    preview served a stale copy, and once when the published page was a
//    version behind for an entire session.
//
// 2. Print the version in the page header. It is hand-maintained and has no
//    other source of truth, so the only thing that reliably catches a missed
//    bump is seeing it on every run. v59 and v60 both shipped still labelled
//    v58, which is indistinguishable from the deploy having failed.

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const SOURCE = 'hoa-financial-review.html';
const COPY = 'index.html';

let fail = 0;

const src = fs.readFileSync(path.join(root, SOURCE));
let copy = null;
try { copy = fs.readFileSync(path.join(root, COPY)); }
catch (_) { console.log(`  FAIL  ${COPY} is missing — GitHub Pages serves it`); fail++; }

if (copy) {
  if (src.equals(copy)) {
    console.log(`  pass  ${COPY} matches ${SOURCE} (${src.length} bytes)`);
  } else {
    fail++;
    console.log(`  FAIL  ${COPY} has drifted from ${SOURCE}`);
    console.log(`          ${SOURCE}: ${src.length} bytes`);
    console.log(`          ${COPY}: ${copy.length} bytes`);
    console.log(`          fix:  cp ${SOURCE} ${COPY}`);
  }
}

const m = /<div class="logo-title">[^<]*<span[^>]*>(v\d+)<\/span>/.exec(src.toString('utf8'));
if (!m) {
  fail++;
  console.log('  FAIL  no version found in the page header');
} else {
  console.log(`  ----  page header reads ${m[1]} — bump it in ${SOURCE} if this change ships`);
}

console.log(fail ? `\n${fail} failed` : '\nSync OK.');
process.exit(fail ? 1 : 0);
