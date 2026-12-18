# quillbit-font-inspector

Font inspection and language coverage checker from **Quillbit Press**.

Open a font and see its glyph count, names and metrics, and find out which characters are missing for
**41 languages** and 6 character blocks — with the same engine and the same report in the CLI and the free web tool.

- **Web tool (browser-only, fonts are never uploaded):** https://quillbit-verbs.pages.dev/font-inspector/
- **Release download:** https://github.com/kalineh/quillbit-tools/releases/tag/font-inspector-v1.0

No dependencies. Requires Node.js 16 or newer.

## Install / run

Download `quillbit-font-inspector-1.0.0.zip` (or `.tar.gz`) from the release, verify it with `sha256sums.txt`, unzip, then:

```bash
unzip quillbit-font-inspector-1.0.0.zip
cd quillbit-font-inspector-1.0.0
node quillbit-font-inspector.js --help
# optional: npm install -g .    (adds the "quillbit-font-inspector" command)
```

## Usage

```bash
node quillbit-font-inspector.js MyFont-Regular.ttf                  # text report
node quillbit-font-inspector.js MyFont-Regular.otf --json           # full JSON report
node quillbit-font-inspector.js MyFont.woff2 --csv -o coverage.csv  # CSV: one row per language/block
node quillbit-font-inspector.js MyFont.ttf --languages vi,tr,ro,pl  # only selected languages
node quillbit-font-inspector.js fonts/*.ttf --csv                   # several files (adds a "file" column)
cat MyFont.ttf | node quillbit-font-inspector.js -                  # read from stdin
node quillbit-font-inspector.js family.ttc --font-index 1           # pick a font inside a collection
node quillbit-font-inspector.js MyFont.ttf --require-complete       # exit 1 if anything is missing
node quillbit-font-inspector.js --list-languages
```

Options: `--json`, `--csv`, `--text`, `-f/--format <text|json|csv>`, `-o/--output <file>`,
`--languages <list>` (codes or names, comma-separated), `--blocks <list>`, `--no-blocks`,
`--font-index <n>`, `--chars` (list all mapped code points), `--require-complete`, `--list-languages`,
`-q/--quiet`, `-h/--help`, `-v/--version`.

## Supported fonts

| Format | CLI | Web tool |
|---|---|---|
| TTF (TrueType `glyf` outlines) | yes | yes |
| OTF (OpenType `CFF ` outlines, also `CFF2`) | yes | yes |
| WOFF 1.0 | yes | yes |
| WOFF2 | yes | only if the browser supports Brotli in `DecompressionStream`; otherwise a clear message asks for TTF/OTF/WOFF |
| TTC / WOFF2 collections | yes (`--font-index`, default 0) | yes (first font) |

The character map is read from the Unicode `cmap` (formats 0, 4, 6, 12 and 13; a symbol cmap is used only if
there is no Unicode cmap). A character counts as covered when it maps to a glyph other than `.notdef`.
Font information comes from the `name`, `OS/2`, `head`, `hhea`, `maxp` and `post` tables.

## Exit codes

| Code | Meaning |
|---:|---|
| 0 | Font inspected successfully |
| 1 | Inspected, but `--require-complete` was given and at least one checked language or block is incomplete |
| 2 | Invalid usage, unreadable file, or not a valid/supported font (the error message explains why) |

## Languages and character sets

Every language set contains the basic Latin letters `A–Z`, `a–z` and the digits `0–9`, plus the
language-specific letters listed below (both upper and lower case unless noted). Spanish adds `¡ ¿` and
Catalan adds the middle dot `·`.

| Code | Language | Required characters |
|---|---|---:|
| `en` | English | 62 |
| `de` | German | 69 |
| `fr` | French | 94 |
| `es` | Spanish | 78 |
| `it` | Italian | 82 |
| `pt` | Portuguese | 88 |
| `nl` | Dutch | 72 |
| `ca` | Catalan | 83 |
| `gl` | Galician | 76 |
| `eu` | Basque | 68 |
| `da` | Danish | 68 |
| `no` | Norwegian | 70 |
| `sv` | Swedish | 70 |
| `fi` | Finnish | 72 |
| `is` | Icelandic | 82 |
| `fo` | Faroese | 78 |
| `ga` | Irish | 72 |
| `cy` | Welsh | 104 |
| `pl` | Polish | 80 |
| `cs` | Czech | 92 |
| `sk` | Slovak | 96 |
| `hu` | Hungarian | 80 |
| `ro` | Romanian (comma-below) | 72 |
| `hr` | Croatian | 72 |
| `sl` | Slovenian | 68 |
| `bs` | Bosnian | 72 |
| `sr-Latn` | Serbian (Latin) | 72 |
| `sq` | Albanian | 66 |
| `lt` | Lithuanian | 80 |
| `lv` | Latvian | 84 |
| `et` | Estonian | 74 |
| `tr` | Turkish | 74 |
| `az` | Azerbaijani | 76 |
| `mt` | Maltese | 70 |
| `eo` | Esperanto | 74 |
| `vi` | Vietnamese | 196 |
| `id` | Indonesian | 62 |
| `ms` | Malay | 62 |
| `tl` | Filipino (Tagalog) | 64 |
| `sw` | Swahili | 62 |
| `af` | Afrikaans | 90 |

| Block id | Block | Characters |
|---|---|---:|
| `basic-latin` | Basic Latin (U+0020–U+007E) | 95 |
| `latin-1` | Latin-1 Supplement (U+00A0–U+00FF) | 96 |
| `currency` | Currency signs | 18 |
| `punctuation` | Punctuation & typography | 26 |
| `symbols` | Common symbols | 20 |
| `arrows` | Arrows | 15 |

Language-specific letters include, for example: Vietnamese all precomposed letters (`Ă Â Đ Ê Ô Ơ Ư` and the
tone letters U+1EA0–U+1EF9), Turkish `Ç Ğ İ ı Ö Ş Ü` (and lower case), Polish `Ą Ć Ę Ł Ń Ó Ś Ź Ż`,
Czech `Č Ď Ě Ň Ř Š Ť Ů Ž`, Romanian comma-below `Ă Â Î Ș Ț` (U+0218–U+021B, not the cedilla forms),
Welsh `Ŵ Ŷ Ẁ Ẁ̈ Ẅ` with circumflex, grave and diaeresis vowels, Maltese `Ċ Ġ Ħ Ż`, Azerbaijani `Ə ə`,
the Nordic `Æ Ø Å Ä Ö`, the Baltic `Ā Ē Ī Ū Č Š Ž Ģ Ķ Ļ Ņ` and more.

## Library use

```js
const F = require('./font-inspector-core.js');
const report = await F.inspect(fs.readFileSync('MyFont.ttf'), { fileName: 'MyFont.ttf', languages: ['vi', 'tr'] });
console.log(F.toText(report));
fs.writeFileSync('report.csv', F.toCSV(report));
```

`inspect()` resolves to a report object (`font`, `summary`, `languages`, `blocks`, `characters`, `warnings`)
and rejects with a `FontError` (`err.name === 'FontError'`) for invalid input. The same file runs in browsers
as `window.QuillbitFontInspector`.

## Tests

```bash
npm test        # engine tests + CLI tests
```

The tests use the tiny synthetic fonts in `test/fixtures/` ("Quillbit Test Sans", generated for testing).
No Quillbit Orbit font files are included in this repository or release.

## Try it with a free font

The free **Quillbit Orbit Lite** sample (Regular, Basic Latin + Latin-1, 201 characters) can be downloaded from
https://quillbit-verbs.pages.dev/downloads/samples/QuillbitOrbitLite_v1.0_free.zip and opened with this tool
or with the web tool's "Try Quillbit Orbit Lite (free)" button. The full Quillbit Orbit family (6 styles,
524 characters per style, Latin Extended and complete Vietnamese) is presented at
https://quillbit-verbs.pages.dev/downloads/quillbit-orbit/ (direct checkout launching soon).

## License

MIT License, Copyright (c) 2026 Quillbit Press. See [LICENSE](LICENSE). Fonts you inspect keep their own licenses.
