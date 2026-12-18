#!/usr/bin/env node
/* CLI tests: exit codes, output formats, options. Run: node test/test-cli.js */
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const CLI = path.join(__dirname, '..', 'quillbit-l10n-qa.js');
const S = (n) => path.join(__dirname, '..', 'samples', n);
let passed = 0, failed = 0;
function ok(c, m) { if (c) passed++; else { failed++; console.log('FAIL ' + m); } }
function run(args, input) { const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', input }); return r; }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'l10nqa-'));

let r = run(['--version']); ok(r.status === 0 && r.stdout.trim() === '1.0.0', 'version');
r = run(['--help']); ok(r.status === 0 && /EXIT CODES/.test(r.stdout), 'help');
r = run([]); ok(r.status === 2, 'no args -> exit 2');
r = run(['-s', S('sample-source.json'), '-t', S('sample-translation-es.json')]);
ok(r.status === 1 && /RESULT: FAIL \(11 error\(s\)\)/.test(r.stdout) && /Issues: 17  errors: 11  warnings: 6/.test(r.stdout), 'sample JSON -> exit 1, 17 issues');
r = run(['-c', S('sample-combined.csv'), '-f', 'json']);
let j = JSON.parse(r.stdout); ok(r.status === 1 && j.summary.issues === 16 && j.summary.errors === 10, 'sample CSV JSON output');
r = run(['-s', S('sample-source.tsv'), '-t', S('sample-translation-es.tsv'), '-f', 'csv']);
ok(r.status === 1 && r.stdout.split('\r\n').length === 19 && r.stdout.startsWith('severity,key,check,message'), 'sample TSV CSV output');
r = run([S('sample-source.json'), S('sample-translation-es.json'), '-f', 'json']);
ok(JSON.parse(r.stdout).summary.issues === 17, 'positional files');
r = run(['-s', S('sample-source.json'), '-t', S('sample-source.json')]);
ok(r.status === 0 && /warnings: /.test(r.stdout), 'warnings only -> exit 0');
r = run(['-s', S('sample-source.json'), '-t', S('sample-source.json'), '--warnings-as-errors']);
ok(r.status === 1, 'warnings-as-errors -> exit 1');
r = run(['-s', S('sample-source.json'), '-t', S('sample-source.json'), '--ignore-key', '*', '-q']);
ok(r.status === 0 && r.stdout === '', 'quiet + ignore all');
fs.writeFileSync(path.join(tmp, 'bad.json'), '{"a": "x",}');
r = run(['-s', path.join(tmp, 'bad.json'), '-t', S('sample-source.json')]);
ok(r.status === 2 && /trailing comma before } at line 1/.test(r.stderr), 'malformed JSON -> exit 2 with message');
r = run(['-s', 'does-not-exist.json', '-t', S('sample-source.json')]);
ok(r.status === 2 && /file not found/.test(r.stderr), 'missing file -> exit 2');
r = run(['--frobnicate']); ok(r.status === 2 && /unknown option/.test(r.stderr), 'unknown option -> exit 2');
r = run(['-s', S('sample-source.json')]); ok(r.status === 2 && /No translation file/.test(r.stderr), 'no translation -> exit 2');
r = run(['-s', S('sample-source.json'), '-t', S('sample-translation-es.json'), '--min-ratio', '9']);
ok(r.status === 2 && /minRatio/.test(r.stderr), 'bad option value -> exit 2');
r = run(['-s', '-', '-t', S('sample-translation-es.json'), '-f', 'json'], fs.readFileSync(S('sample-source.json'), 'utf8'));
ok(r.status === 1 && JSON.parse(r.stdout).summary.issues === 17, 'source from stdin');
const out = path.join(tmp, 'report.json');
r = run(['-s', S('sample-source.json'), '-t', S('sample-translation-es.json'), '-o', out, '--csv-report', path.join(tmp, 'report.csv')]);
ok(r.status === 1 && r.stdout === '' && JSON.parse(fs.readFileSync(out, 'utf8')).summary.issues === 17 && fs.readFileSync(path.join(tmp, 'report.csv'), 'utf8').startsWith('severity,'), '-o infers json from extension; --csv-report');
r = run(['-s', S('sample-source.json'), '-t', S('sample-translation-es.json'), '--errors-only', '-f', 'json']);
j = JSON.parse(r.stdout); ok(j.issues.every((i) => i.severity === 'error') && j.issues.length === 11 && j.summary.warnings === 6, '--errors-only');
r = run(['-s', S('sample-source.json'), '-t', S('sample-translation-es.json'), '--max-ratio', '10', '-f', 'json']);
ok(!JSON.parse(r.stdout).issues.some((i) => i.check === 'length-ratio'), '--max-ratio disables length warning');
fs.writeFileSync(path.join(tmp, 'u16.json'), Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from('{"a":"b"}', 'utf16le')]));
r = run(['-s', path.join(tmp, 'u16.json'), '-t', S('sample-source.json')]);
ok(r.status === 2 && /UTF-16/.test(r.stderr), 'UTF-16 rejected');
console.log(`cli tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
