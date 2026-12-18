# quillbit-l10n-qa

Deterministic localization QA for JSON, CSV and TSV translation files, from **Quillbit Press**.

Find missing and extra keys, broken or renamed placeholders, mismatched HTML/XML tags, duplicate keys,
empty strings, whitespace bugs, suspicious length differences and untranslated strings — with the same
rules and the same report in the CLI, the free web tool and (Node) library.

- **Web tool (browser-only, nothing uploaded):** https://quillbit-verbs.pages.dev/l10n-qa/
- **Release download:** https://github.com/kalineh/quillbit-tools/releases/tag/l10n-qa-v1.0

No dependencies. Requires Node.js 16 or newer.

## Install / run

Download `quillbit-l10n-qa-1.0.0.zip` (or `.tar.gz`) from the release, verify it with `sha256sums.txt`, unzip, then:

```bash
unzip quillbit-l10n-qa-1.0.0.zip
cd quillbit-l10n-qa-1.0.0
node quillbit-l10n-qa.js --help
# optional: npm install -g .    (adds the "quillbit-l10n-qa" command)
```

## Usage

```bash
# separate source + translation files (repeat -t for more languages)
node quillbit-l10n-qa.js --source locales/en.json --translation locales/es.json
node quillbit-l10n-qa.js -s locales/en.json -t locales/es.json -t locales/de.json -t locales/fr.json

# positional: first file is the source, the rest are translations
node quillbit-l10n-qa.js locales/en.json locales/*.json

# one combined file with key, source and translation columns
node quillbit-l10n-qa.js --combined export.csv

# reports
node quillbit-l10n-qa.js -s en.json -t es.json --output-format json --output report.json
node quillbit-l10n-qa.js -s en.json -t es.json --json-report report.json --csv-report report.csv
```

Try it with the included samples (they contain deliberate issues):

```bash
node quillbit-l10n-qa.js -s samples/sample-source.json -t samples/sample-translation-es.json
node quillbit-l10n-qa.js -c samples/sample-combined.csv
node quillbit-l10n-qa.js -s samples/sample-source.tsv -t samples/sample-translation-es.tsv
```

## Exit codes (for CI)

| Code | Meaning |
|---:|---|
| 0 | No errors (warnings are allowed unless `--warnings-as-errors`) |
| 1 | Errors found (or warnings found with `--warnings-as-errors`) |
| 2 | Invalid usage, unreadable file, or malformed input (the error message says what and where) |

GitHub Actions example:

```yaml
- uses: actions/setup-node@v4
  with:
    node-version: 20
- run: node tools/quillbit-l10n-qa/quillbit-l10n-qa.js -s locales/en.json -t locales/es.json -t locales/de.json --csv-report l10n-qa.csv
```

## Checks

| Check | Severity | What it finds |
|---|---|---|
| `duplicate-key` | error | The same key appears more than once (including duplicate keys inside JSON objects, which `JSON.parse` silently drops) |
| `missing-key` | error | Key exists in the source but not in the translation |
| `extra-key` | warning | Key exists in the translation but not in the source |
| `empty-translation` | error | Translation is an empty string |
| `whitespace-only-translation` | error | Translation contains only whitespace |
| `placeholder-mismatch` | error | Placeholders differ: `{name}`, `{{name}}`, `%s`, `%d`, `%1$s`, `{0}`, ICU-style `{count, plural, …}` |
| `broken-placeholder` | error | Unclosed or malformed placeholder such as `{name` or `{{name}` |
| `html-unbalanced` | error | HTML/XML tags in the translation are unclosed or misnested |
| `html-mismatch` | error | Translation has different HTML/XML tags from the source |
| `edge-whitespace` | warning | Leading/trailing whitespace differs from the source |
| `double-space` | warning | Translation introduces repeated spaces or tabs inside the text |
| `length-ratio` | warning | Translation much longer/shorter than the source (`--min-ratio`, `--max-ratio`, `--min-length`) |
| `untranslated` | warning | Translation identical to the source (`--no-untranslated` to disable) |
| `newline-mismatch` | warning | Number of line breaks differs from the source |
| `invisible-character` | warning | Non-breaking spaces, zero-width characters etc. introduced in the translation |
| `non-string-value` | warning | JSON value is not a string |

## Input formats

- **JSON**: flat or nested objects. Nested keys are flattened to dot paths (`menu.settings`); arrays are indexed (`items.0`).
- **CSV / TSV**: delimiter auto-detected (comma, tab, semicolon) or set with `--delimiter`. Quoted fields, escaped quotes (`""`), CRLF and embedded line breaks are supported. Header names `key`/`id`, `source`/`original`, `translation`/`target`/`value` are recognised; otherwise the first column is the key. Use `--key-column`, `--source-column`, `--translation-column` (name or 0-based index) for other layouts.
- **Combined files**: CSV/TSV with key, source and translation columns; JSON arrays of row objects; or `{ "key": { "source": "…", "translation": "…" } }`.
- Files must be UTF-8 (a BOM is fine). `-` reads the source from stdin.

## Report

The JSON report contains `summary` (counts, `byCheck`, `passed`), per-file statistics and an `issues` list with
`severity`, `key`, `check`, `message`, and the `source` / `translation` texts. The CSV report has the columns
`severity,key,check,message,source,translation` (plus `file` when several translation files are checked).
Issues are sorted deterministically: by file, key, severity, check and message.

## Options

```
  -s, --source <file>          Source (reference) locale file
  -t, --translation <file>     Translation file (repeatable)
  -c, --combined <file>        One file with key, source and translation columns
      --format <auto|json|delimited>
      --delimiter <auto|comma|tab|semicolon>
      --header <auto|yes|no>
      --key-column / --source-column / --translation-column <name|index>
      --min-length <n>         (default 10)
      --max-ratio <r>          (default 3)
      --min-ratio <r>          (default 0.3)
      --no-untranslated
      --untranslated-min-length <n>  (default 4)
      --no-newlines
      --no-invisible
      --ignore-key <glob>      (repeatable)
  -f, --output-format <text|json|csv>
  -o, --output <file>
      --json-report <file>
      --csv-report <file>
      --errors-only
      --warnings-as-errors
  -q, --quiet
  -h, --help
  -v, --version
```

## Library use

```js
const QA = require('./l10n-qa-core.js');
const report = QA.run({ source: { text: enText, name: 'en.json' }, translation: { text: esText, name: 'es.json' } }, { maxRatio: 2.5 });
console.log(QA.toText(report));
```

## Tests

```bash
npm test
```

## License

MIT License. Copyright (c) 2026 Quillbit Press. See [LICENSE](LICENSE).
