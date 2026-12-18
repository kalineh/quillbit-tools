# Quillbit Tools

Free language-learning and developer utilities from **Quillbit** / **Quillbit Press**.

## Quillbit Anki Verb Starter Decks (free)

25-card Anki starter decks for **Spanish**, **German**, **French** and a **combined Spanish · German · French** deck.
Every conjugated form comes verbatim from Quillbit's verified verb data, cross-checked against Wiktionary (CC BY-SA 4.0) via the kaikki.org extract.

Each starter ZIP contains:

- an Anki deck (`.apkg`)
- the same cards as an Anki-importable TSV (UTF-8, with `#separator:tab`, `#html:true`, `#deck:` headers)
- a 1-page printable cheat sheet (US Letter and A4)
- an install guide (`README.md`) for Anki desktop, AnkiDroid and AnkiMobile
- license and attribution (`LICENSE.txt`)

**Download:** [Releases → Quillbit Anki Verb Starter Decks](https://github.com/kalineh/quillbit-tools/releases/tag/anki-starters-v1.0)

**Landing page, card previews and import help:** https://quillbit-verbs.pages.dev/anki/

**Full verb flashcard & Anki packs and free samples:** https://quillbit-verbs.pages.dev/downloads/

**Free verb conjugation reference (ES, FR, DE, IT, PT):** https://quillbit-verbs.pages.dev/

## Quillbit Localization QA (free, open source, MIT)

Deterministic localization QA for **JSON, CSV and TSV** translation files: missing and extra keys, broken or renamed
placeholders (`{name}`, `{{name}}`, `%s`, `%d`, `%1$s`, `{0}`, ICU), mismatched or unbalanced HTML/XML tags, duplicate keys,
empty or whitespace-only strings, leading/trailing whitespace and double-space bugs, suspicious length ratios and
untranslated strings.

- **Source:** [`l10n-qa/`](l10n-qa/) — CLI + engine, no dependencies, Node.js 16+
- **Download:** [Releases → quillbit-l10n-qa v1.0.0](https://github.com/kalineh/quillbit-tools/releases/tag/l10n-qa-v1.0) (`quillbit-l10n-qa-1.0.0.zip`, `.tar.gz`, `sha256sums.txt`)
- **Free web tool (runs in your browser, files are never uploaded):** https://quillbit-verbs.pages.dev/l10n-qa/

```bash
node l10n-qa/quillbit-l10n-qa.js --source locales/en.json --translation locales/es.json
```

## Quillbit Font Inspector (free, open source, MIT)

Inspect **TTF, OTF, WOFF, WOFF2 and TTC** fonts: glyph count, family/style/version, units per em and metrics, and
**missing characters across 41 languages** (including Vietnamese precomposed letters, Turkish İ ı Ğ ğ Ş ş,
Romanian comma-below Ș ș Ț ț, Polish, Czech, Welsh, Maltese, Azerbaijani Ə ə, Nordic and Baltic languages) plus
currency, punctuation, symbol and arrow blocks. Text, JSON and CSV reports.

- **Source:** [`font-inspector/`](font-inspector/) — CLI + engine, no dependencies, Node.js 16+
- **Download:** [Releases → quillbit-font-inspector v1.0.0](https://github.com/kalineh/quillbit-tools/releases/tag/font-inspector-v1.0) (`quillbit-font-inspector-1.0.0.zip`, `.tar.gz`, `sha256sums.txt`)
- **Free web tool (runs in your browser, fonts are never uploaded):** https://quillbit-verbs.pages.dev/font-inspector/

```bash
node font-inspector/quillbit-font-inspector.js MyFont-Regular.ttf --languages vi,tr,ro,pl
```

Only free starter files are published here.
