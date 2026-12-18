#!/usr/bin/env node
/* CLI tests for quillbit-font-inspector. */
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const CLI = path.join(__dirname, '..', 'quillbit-font-inspector.js');
// fixtures live in ../../tests/fixtures in the development tree and in ./fixtures inside the release package
const FX = [path.join(__dirname, '..', '..', 'tests', 'fixtures'), path.join(__dirname, 'fixtures')].find(p => fs.existsSync(p));
const ENGINE = path.join(__dirname, '..', 'font-inspector-core.js');
let pass = 0, fail = 0;
function ok(c, m) { if (c) pass++; else { fail++; console.log('FAIL ' + m); } }
function run(args, opts) {
  const r = cp.spawnSync(process.execPath, [CLI, ...args], Object.assign({ encoding: 'utf8' }, opts || {}));
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const fx = n => path.join(FX, n);

let r = run(['--help']); ok(r.code === 0 && r.out.includes('USAGE'), '--help');
r = run(['--version']); ok(r.code === 0 && r.out.trim() === '1.0.0', '--version');
r = run(['--list-languages']); ok(r.code === 0 && r.out.includes('vi') && r.out.includes('Vietnamese'), '--list-languages');
r = run([]); ok(r.code === 2 && /no font file/.test(r.err), 'no args -> 2');
r = run(['--bogus', fx('test-basic.ttf')]); ok(r.code === 2 && /unknown option/.test(r.err), 'unknown option -> 2');
r = run([fx('does-not-exist.ttf')]); ok(r.code === 2 && /file not found/.test(r.err), 'missing file -> 2');
r = run([CLI]); ok(r.code === 2 && /Not a supported font/.test(r.err), 'JS file is not a font -> 2');
r = run([fx('test-basic.ttf'), '--format', 'xml']); ok(r.code === 2 && /unknown output format/.test(r.err), 'bad format -> 2');
r = run([fx('test-basic.ttf'), '--languages', 'elvish']); ok(r.code === 2 && /Unknown language/.test(r.err), 'unknown language -> 2');
r = run([fx('test-basic.ttf'), '-o']); ok(r.code === 2 && /needs a value/.test(r.err), 'option missing value -> 2');

r = run([fx('test-basic.ttf')]); ok(r.code === 0 && r.out.includes('Glyphs: 96') && r.out.includes('Mapped characters: 95'), 'text report');
r = run([fx('test-latin1.otf'), '--json']);
let j = null; try { j = JSON.parse(r.out); } catch (e) {}
ok(r.code === 0 && j && j.font.outlines === 'CFF' && j.languages.length === 41 && j.blocks.length === 6, '--json report');
r = run([fx('test-latin1.woff2'), '--json']);
j = JSON.parse(r.out); ok(r.code === 0 && j.font.container === 'WOFF2' && j.font.mappedCharacters === 191, 'woff2 --json');
r = run([fx('test-basic.woff'), '--csv']);
ok(r.code === 0 && r.out.startsWith('type,id,name,covered') && r.out.trim().split('\r\n').length === 48, '--csv report');
r = run([fx('test-basic.ttf'), '--languages', 'de,tr,vi', '--no-blocks', '--csv']);
ok(r.code === 0 && r.out.trim().split('\r\n').length === 4 && !r.out.includes('block,'), '--languages + --no-blocks csv');
r = run([fx('test-basic.ttf'), '--languages=vi,tr', '--json']);
j = JSON.parse(r.out); ok(j.languages.map(l => l.id).join() === 'vi,tr', '--languages=vi,tr');
r = run([fx('test-basic.ttf'), '--require-complete']); ok(r.code === 1, '--require-complete incomplete -> 1');
r = run([fx('test-latin1.otf'), '--languages', 'de,es,fr', '--blocks', 'latin-1', '--require-complete']); ok(r.code === 1, '--require-complete with missing French OE -> 1');
r = run([fx('test-latin1.otf'), '--languages', 'de,es', '--blocks', 'latin-1', '--require-complete']); ok(r.code === 0, '--require-complete complete -> 0');
r = run([fx('test-collection.ttc'), '--font-index', '1', '--json']);
j = JSON.parse(r.out); ok(r.code === 0 && j.font.collection.fontIndex === 1 && j.font.mappedCharacters === 100, '--font-index 1');
r = run([fx('test-collection.ttc'), '--font-index', '5']); ok(r.code === 2 && /out of range/.test(r.err), 'bad font index -> 2');
r = run([fx('test-collection.woff2'), '--font-index', '1', '--json']);
j = JSON.parse(r.out); ok(r.code === 0 && j.font.mappedCharacters === 191, 'woff2 collection index');

// multiple files
r = run([fx('test-basic.ttf'), fx('test-latin1.otf'), '--json']);
j = JSON.parse(r.out); ok(r.code === 0 && Array.isArray(j) && j.length === 2, 'multi-file json array');
r = run([fx('test-basic.ttf'), fx('test-latin1.otf'), '--csv']);
ok(r.code === 0 && r.out.startsWith('file,type,id') && r.out.includes('test-latin1.otf,language,en'), 'multi-file csv has file column');
r = run([fx('test-basic.ttf'), fx('nope.ttf')]); ok(r.code === 2 && r.out.includes('test-basic.ttf') && /file not found/.test(r.err), 'multi-file with one error -> 2 but reports the good one');

// output file & quiet
const tmp = path.join(require('os').tmpdir(), 'qfi-test-' + process.pid + '.json');
r = run([fx('test-basic.ttf'), '--json', '-o', tmp]);
ok(r.code === 0 && r.out === '' && JSON.parse(fs.readFileSync(tmp, 'utf8')).font.glyphCount === 96, '-o writes JSON file');
fs.unlinkSync(tmp);
r = run([fx('test-basic.ttf'), '-q']); ok(r.code === 0 && r.out === '', '--quiet');

// stdin
r = run(['-', '--json'], { input: fs.readFileSync(fx('test-astral.ttf')) });
j = JSON.parse(r.out); ok(r.code === 0 && j.font.cmap.used.format === 12 && j.file.name === 'stdin', 'stdin input');

// malformed
const bad = path.join(require('os').tmpdir(), 'qfi-bad-' + process.pid + '.ttf');
fs.writeFileSync(bad, Buffer.from('%PDF-1.4 not a font'));
r = run([bad]); ok(r.code === 2 && /PDF/.test(r.err), 'pdf -> 2 with clear message');
fs.writeFileSync(bad, fs.readFileSync(fx('test-basic.ttf')).subarray(0, 30));
r = run([bad]); ok(r.code === 2 && /truncated|end of file/i.test(r.err), 'truncated font -> 2');
fs.unlinkSync(bad);

// CLI JSON equals engine output
const F = require(ENGINE);
(async () => {
  const rep = await F.inspect(new Uint8Array(fs.readFileSync(fx('test-latin1.otf'))), { fileName: 'test-latin1.otf' });
  r = run([fx('test-latin1.otf'), '--json']);
  ok(r.out === F.toJSON(rep), 'CLI JSON identical to engine toJSON');

  // Quillbit Orbit (workspace only)
  const M = '/workspace/moneybags/fonts/quillbit-orbit';
  if (fs.existsSync(M)) {
    r = run([path.join(M, 'fonts/ttf/QuillbitOrbit-Regular.ttf'), '--json']);
    j = JSON.parse(r.out); ok(r.code === 0 && j.font.mappedCharacters === 524 && j.summary.languagesComplete === 41, 'Orbit Regular TTF via CLI');
    r = run([path.join(M, 'fonts/otf/QuillbitOrbit-Regular.otf'), '--require-complete', '--no-blocks']); ok(r.code === 0, 'Orbit Regular OTF complete (all languages) -> 0');
    r = run([path.join(M, 'packages/lite-build/QuillbitOrbitLite-Regular.ttf'), '--json']);
    j = JSON.parse(r.out); ok(r.code === 0 && j.font.mappedCharacters === 201 && j.summary.languagesComplete === 21, 'Lite TTF via CLI');
    r = run([path.join(M, 'packages/lite-build/QuillbitOrbitLite-Regular.otf'), '--require-complete']); ok(r.code === 1, 'Lite incomplete -> 1');
  }
  console.log(`cli tests: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
