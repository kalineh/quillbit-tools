#!/usr/bin/env node
/*!
 * quillbit-font-inspector — inspect TTF/OTF/WOFF/WOFF2/TTC fonts: glyph count, names, metrics and
 * character coverage for 41 languages and 6 character blocks.
 * Copyright (c) 2026 Quillbit Press. MIT License.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const F = require('./font-inspector-core.js');

const HELP = `quillbit-font-inspector ${F.VERSION} — font info and language coverage for TTF, OTF, WOFF, WOFF2 and TTC files

USAGE
  node quillbit-font-inspector.js <font> [<font> ...] [options]
  node quillbit-font-inspector.js font.ttf [--json | --csv] [--languages de,tr,vi]

OPTIONS
      --json                 Print the full report as JSON
      --csv                  Print the coverage table as CSV (one row per language/block)
      --text                 Print the text report (default)
  -f, --format <text|json|csv>   Choose the output format
  -o, --output <file>        Write the report to a file instead of stdout
      --languages <list>     Comma-separated language codes or names (e.g. de,tr,vi,"Romanian (comma-below)")
      --blocks <list>        Comma-separated block ids (basic-latin, latin-1, currency, punctuation, symbols, arrows)
      --no-blocks            Do not check the character blocks
      --font-index <n>       Font index inside a TrueType Collection / WOFF2 collection (default 0)
      --chars                Also list all mapped code points in the text report
      --require-complete     Exit with code 1 if any checked language or block is not fully covered
      --list-languages       List the language codes, names and required character counts
  -q, --quiet                No stdout report (use the exit code and -o)
  -h, --help                 Show this help
  -v, --version              Show version

EXIT CODES
  0  font inspected successfully
  1  inspected, but --require-complete was given and some language or block is incomplete
  2  invalid usage, unreadable file, or not a valid/supported font

EXAMPLES
  node quillbit-font-inspector.js MyFont-Regular.ttf
  node quillbit-font-inspector.js MyFont-Regular.otf --languages vi,tr,ro,pl
  node quillbit-font-inspector.js fonts/*.ttf --json -o coverage.json
  node quillbit-font-inspector.js MyFont.woff2 --csv --require-complete
`;

function fail(msg, code) {
  process.stderr.write('quillbit-font-inspector: ' + msg + '\n');
  process.exit(code == null ? 2 : code);
}

function parseArgs(argv) {
  const o = { files: [] };
  const need = (i, name) => { if (i + 1 >= argv.length) fail(`option ${name} needs a value`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    let val = null;
    if (a.startsWith('--') && a.includes('=')) { const k = a.indexOf('='); val = a.slice(k + 1); a = a.slice(0, k); }
    const take = () => { if (val != null) return val; const v = need(i, a); i++; return v; };
    switch (a) {
      case '-h': case '--help': o.help = true; break;
      case '-v': case '--version': o.version = true; break;
      case '--json': o.format = 'json'; break;
      case '--csv': o.format = 'csv'; break;
      case '--text': o.format = 'text'; break;
      case '-f': case '--format': o.format = take(); break;
      case '-o': case '--output': o.output = take(); break;
      case '--languages': case '--language': case '-l': o.languages = (o.languages || []).concat([take()]); break;
      case '--blocks': o.blocks = (o.blocks || []).concat([take()]); break;
      case '--no-blocks': o.noBlocks = true; break;
      case '--font-index': o.fontIndex = take(); break;
      case '--chars': o.chars = true; break;
      case '--require-complete': o.requireComplete = true; break;
      case '--list-languages': o.listLanguages = true; break;
      case '-q': case '--quiet': o.quiet = true; break;
      default:
        if (a.startsWith('-') && a !== '-') fail(`unknown option ${a} (see --help)`);
        o.files.push(a);
    }
  }
  return o;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) { process.stdout.write(HELP); return 0; }
  if (o.version) { process.stdout.write(F.VERSION + '\n'); return 0; }
  if (o.listLanguages) {
    const l = F.listLanguages();
    if (o.format === 'json') process.stdout.write(JSON.stringify(l, null, 2) + '\n');
    else {
      process.stdout.write('Languages:\n' + l.languages.map(x => `  ${x.id.padEnd(8)} ${x.name.padEnd(24)} ${x.characters} required characters`).join('\n') + '\n');
      process.stdout.write('Blocks:\n' + l.blocks.map(x => `  ${x.id.padEnd(12)} ${x.name.padEnd(38)} ${x.characters} characters`).join('\n') + '\n');
    }
    return 0;
  }
  if (!o.files.length) fail('no font file given (see --help)');
  const format = o.format || 'text';
  if (!['text', 'json', 'csv'].includes(format)) fail(`unknown output format "${format}" (use text, json or csv)`);
  let fontIndex = 0;
  if (o.fontIndex != null) {
    fontIndex = Number(o.fontIndex);
    if (!Number.isInteger(fontIndex) || fontIndex < 0) fail(`--font-index must be a non-negative integer`);
  }
  const reports = [];
  let hadError = false, incomplete = false;
  for (const file of o.files) {
    let buf;
    try { buf = fs.readFileSync(file === '-' ? 0 : file); }
    catch (e) { process.stderr.write(`quillbit-font-inspector: cannot read ${file}: ${e.code === 'ENOENT' ? 'file not found' : e.message}\n`); hadError = true; continue; }
    try {
      const rep = await F.inspect(buf, { fileName: file === '-' ? 'stdin' : path.basename(file), languages: o.languages, blocks: o.noBlocks ? false : o.blocks, fontIndex });
      reports.push(rep);
      if (rep.languages.concat(rep.blocks).some(l => !l.complete)) incomplete = true;
    } catch (e) {
      process.stderr.write(`quillbit-font-inspector: ${file}: ${e.name === 'FontError' ? e.message : 'unexpected error: ' + e.message}\n`);
      hadError = true;
    }
  }
  let out = '';
  if (format === 'json') {
    out = reports.length === 1 && o.files.length === 1 ? F.toJSON(reports[0]) : JSON.stringify(reports, null, 2) + '\n';
  } else if (format === 'csv') {
    if (reports.length === 1) out = F.toCSV(reports[0]);
    else {
      // multi-file CSV: add a file column
      out = reports.map((r, i) => {
        const lines = F.toCSV(r).trimEnd().split('\r\n');
        return lines.map((ln, j) => (i === 0 && j === 0 ? 'file,' : j === 0 ? null : csv(r.file.name) + ',') + ln).filter(x => x !== null || i === 0).join('\r\n');
      }).join('\r\n') + '\r\n';
    }
  } else {
    out = reports.map(r => { let t = F.toText(r); if (o.chars) t += 'Mapped code points: ' + r.characters.map(F.hex4).join(' ') + '\n'; return t; }).join('\n');
  }
  if (o.output) {
    try { fs.writeFileSync(o.output, out); } catch (e) { fail(`cannot write ${o.output}: ${e.message}`); }
  } else if (!o.quiet && reports.length) process.stdout.write(out);
  if (hadError) return 2;
  if (o.requireComplete && incomplete) return 1;
  return 0;
}
function csv(s) { s = String(s == null ? '' : s); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }

main().then(code => { process.exitCode = code; }, e => { fail('unexpected error: ' + (e && e.stack || e)); });
