#!/usr/bin/env node
/*!
 * quillbit-l10n-qa — command-line translation QA for JSON, CSV and TSV files.
 * Copyright (c) 2026 Quillbit Press. MIT License.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Q = require('./l10n-qa-core.js');

const HELP = `quillbit-l10n-qa ${Q.VERSION} — deterministic localization QA for JSON, CSV and TSV translation files

USAGE
  quillbit-l10n-qa --source en.json --translation es.json [more translations...] [options]
  quillbit-l10n-qa --combined strings.csv [options]
  quillbit-l10n-qa en.json es.json de.json          (first positional = source, the rest = translations)

INPUT
  -s, --source <file>          Source (reference) locale file: JSON (flat or nested), CSV or TSV
  -t, --translation <file>     Translation file (repeat for several languages)
  -c, --combined <file>        One file with key, source and translation columns (CSV/TSV/JSON rows)
      --format <auto|json|delimited>   Force the input format (default: auto by extension/content)
      --delimiter <auto|comma|tab|semicolon>  CSV/TSV delimiter (default: auto)
      --header <auto|yes|no>   Whether CSV/TSV files have a header row (default: auto)
      --key-column <name|index>          Key column (default: "key"/"id" or first column)
      --source-column <name|index>       Source column
      --translation-column <name|index>  Translation column

CHECKS (options)
      --min-length <n>         Minimum source length (characters) for the length-ratio check (default ${Q.DEFAULTS.minLength})
      --max-ratio <r>          Warn if translation/source length ratio is above this (default ${Q.DEFAULTS.maxRatio})
      --min-ratio <r>          Warn if translation/source length ratio is below this (default ${Q.DEFAULTS.minRatio})
      --no-untranslated        Do not warn when a translation is identical to the source
      --untranslated-min-length <n>  Minimum source length for the untranslated check (default ${Q.DEFAULTS.untranslatedMinLength})
      --no-newlines            Do not warn about line-break count differences
      --no-invisible           Do not warn about invisible characters (NBSP, zero-width...) introduced in translations
      --ignore-key <glob>      Skip keys matching a glob such as "debug.*" (repeatable)

OUTPUT
  -f, --output-format <text|json|csv>   Report format on stdout (default: text)
  -o, --output <file>          Write the report to a file instead of stdout (.json/.csv select the format)
      --json-report <file>     Also write the JSON report to a file
      --csv-report <file>      Also write the CSV report to a file
      --errors-only            Only list errors (summary still counts warnings)
      --warnings-as-errors     Exit with code 1 if there are warnings
  -q, --quiet                  No stdout report (use exit code and report files)
  -h, --help                   Show this help
  -v, --version                Show version

EXIT CODES
  0  no errors (warnings allowed unless --warnings-as-errors)
  1  errors found (or warnings with --warnings-as-errors)
  2  invalid usage, unreadable file, or malformed input

EXAMPLES
  quillbit-l10n-qa -s locales/en.json -t locales/es.json
  quillbit-l10n-qa locales/en.json locales/*.json --warnings-as-errors
  quillbit-l10n-qa -c export.csv --csv-report qa-report.csv
  quillbit-l10n-qa -s en.tsv -t fr.tsv --delimiter tab -f json -o report.json
`;

function fail(msg, code) {
  process.stderr.write('quillbit-l10n-qa: ' + msg + '\n');
  process.exit(code == null ? 2 : code);
}

function parseArgs(argv) {
  const o = { translations: [], positional: [], ignoreKeys: [] };
  const need = (i, name) => { if (i + 1 >= argv.length) fail(`option ${name} needs a value`); return argv[i + 1]; };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    let val = null;
    if (a.startsWith('--') && a.includes('=')) { const k = a.indexOf('='); val = a.slice(k + 1); a = a.slice(0, k); }
    const take = (name) => { if (val != null) return val; const v = need(i, name); i++; return v; };
    switch (a) {
      case '-h': case '--help': o.help = true; break;
      case '-v': case '--version': o.version = true; break;
      case '-s': case '--source': o.source = take(a); break;
      case '-t': case '--translation': o.translations.push(take(a)); break;
      case '-c': case '--combined': o.combined = take(a); break;
      case '--format': o.format = take(a); break;
      case '--delimiter': o.delimiter = take(a); break;
      case '--header': o.header = take(a); break;
      case '--key-column': o.keyColumn = take(a); break;
      case '--source-column': o.sourceColumn = take(a); break;
      case '--translation-column': o.translationColumn = take(a); break;
      case '--min-length': o.minLength = take(a); break;
      case '--max-ratio': o.maxRatio = take(a); break;
      case '--min-ratio': o.minRatio = take(a); break;
      case '--untranslated-min-length': o.untranslatedMinLength = take(a); break;
      case '--no-untranslated': o.checkUntranslated = false; break;
      case '--no-newlines': o.checkNewlines = false; break;
      case '--no-invisible': o.checkInvisible = false; break;
      case '--ignore-key': o.ignoreKeys.push(take(a)); break;
      case '-f': case '--output-format': o.outputFormat = take(a); break;
      case '-o': case '--output': o.output = take(a); break;
      case '--json-report': o.jsonReport = take(a); break;
      case '--csv-report': o.csvReport = take(a); break;
      case '--errors-only': o.errorsOnly = true; break;
      case '--warnings-as-errors': o.warningsAsErrors = true; break;
      case '-q': case '--quiet': o.quiet = true; break;
      default:
        if (a.startsWith('-') && a !== '-') fail(`unknown option ${a} (see --help)`);
        o.positional.push(a);
    }
  }
  return o;
}

function readInput(file) {
  let buf;
  try { buf = fs.readFileSync(file === '-' ? 0 : file); }
  catch (e) { fail(`cannot read ${file === '-' ? 'stdin' : file}: ${e.code === 'ENOENT' ? 'file not found' : e.message}`); }
  if (buf.length >= 2 && ((buf[0] === 0xFF && buf[1] === 0xFE) || (buf[0] === 0xFE && buf[1] === 0xFF))) fail(`${file}: UTF-16 files are not supported; save the file as UTF-8.`);
  let text = buf.toString('utf8');
  if (text.includes('\uFFFD') && !buf.equals(Buffer.from(text, 'utf8'))) fail(`${file}: the file is not valid UTF-8. Save it as UTF-8 and try again.`);
  return { text, name: file === '-' ? 'stdin' : path.basename(file) };
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) { process.stdout.write(HELP); return 0; }
  if (o.version) { process.stdout.write(Q.VERSION + '\n'); return 0; }
  if (o.positional.length) {
    if (o.source || o.translations.length || o.combined) fail('do not mix positional files with --source/--translation/--combined');
    if (o.positional.length === 1) o.combined = o.positional[0];
    else { o.source = o.positional[0]; o.translations = o.positional.slice(1); }
  }
  if (!o.combined && !o.source) { process.stderr.write(HELP); return 2; }
  if (o.outputFormat && !['text', 'json', 'csv'].includes(o.outputFormat)) fail(`--output-format must be text, json or csv (got ${o.outputFormat})`);
  if (o.format && !['auto', 'json', 'delimited', 'csv', 'tsv'].includes(o.format)) fail(`--format must be auto, json or delimited (got ${o.format})`);
  if (o.format === 'csv' || o.format === 'tsv') o.format = 'delimited';
  if (o.header && !['auto', 'yes', 'no', 'true', 'false'].includes(o.header)) fail('--header must be auto, yes or no');
  if (o.header === 'true') o.header = 'yes';
  if (o.header === 'false') o.header = 'no';

  const input = {};
  if (o.combined) input.combined = readInput(o.combined);
  if (o.source) input.source = readInput(o.source);
  if (o.translations.length) input.translations = o.translations.map(readInput);

  let report;
  try { report = Q.run(input, o); }
  catch (e) { if (e.isInputError) fail(e.message); throw e; }

  if (o.errorsOnly) {
    report = Object.assign({}, report, { issues: report.issues.filter((x) => x.severity === 'error') });
  }
  let fmt = o.outputFormat;
  if (!fmt && o.output) fmt = /\.json$/i.test(o.output) ? 'json' : /\.csv$/i.test(o.output) ? 'csv' : 'text';
  fmt = fmt || 'text';
  const render = (f) => (f === 'json' ? Q.toJSON(report) : f === 'csv' ? Q.toCSV(report) : Q.toText(report));
  try {
    if (o.output) fs.writeFileSync(o.output, render(fmt));
    else if (!o.quiet) process.stdout.write(render(fmt));
    if (o.jsonReport) fs.writeFileSync(o.jsonReport, Q.toJSON(report));
    if (o.csvReport) fs.writeFileSync(o.csvReport, Q.toCSV(report));
  } catch (e) { fail('cannot write report: ' + e.message); }

  const s = report.summary;
  if (s.errors > 0) return 1;
  if (o.warningsAsErrors && s.warnings > 0) return 1;
  return 0;
}

process.exitCode = main();
