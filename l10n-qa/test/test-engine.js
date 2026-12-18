#!/usr/bin/env node
/* Unit tests for the Quillbit Localization QA engine. Run: node tests/test-engine.js */
'use strict';
const Q = require('../l10n-qa-core.js');
const fs = require('fs');
const path = require('path');
const SAMPLES = path.join(__dirname, '..', 'samples');

let passed = 0, failed = 0;
function ok(cond, msg) { if (cond) passed++; else { failed++; console.log('FAIL ' + msg); } }
function eq(a, b, msg) { ok(JSON.stringify(a) === JSON.stringify(b), msg + '\n   got:      ' + JSON.stringify(a) + '\n   expected: ' + JSON.stringify(b)); }
function throws(fn, re, msg) {
  try { fn(); ok(false, msg + ' (no error thrown)'); }
  catch (e) { ok(e.isInputError && re.test(e.message), msg + ' (got: ' + e.message + ')'); }
}
const J = (o) => JSON.stringify(o);
const src = (o) => ({ text: typeof o === 'string' ? o : J(o), name: 'en.json' });
const trg = (o, name) => ({ text: typeof o === 'string' ? o : J(o), name: name || 'xx.json' });
const checks = (r) => r.issues.map((i) => [i.key, i.check, i.severity]);

// ---- placeholders -----------------------------------------------------------------------------
const P = (s) => Q.extractPlaceholders(s).tokens;
const pc = String.fromCharCode(37);
eq(P('Hello {name}, you have {count} items'), ['{name}', '{count}'], 'brace placeholders');
eq(P('Hello {{name}}'), ['{{name}}'], 'double brace placeholder');
eq(P('Welcome, ' + pc + 's! ' + pc + 'd'), [pc + 's', pc + 'd'], 'printf %s %d');
eq(P(pc + '1$s: ' + pc + '2$d items'), [pc + '1$s', pc + '2$d'], 'positional printf');
eq(P('{0} of {1}'), ['{0}', '{1}'], 'positional braces');
eq(P('{count, plural, one {# item} other {# items}}'), ['{count}'], 'ICU plural');
eq(P('{count, plural, one {# item for {user}} other {# items for {user}}}'), ['{count}', '{user}', '{user}'], 'ICU plural nested placeholder');
eq(P('{g, select, female {She} male {He} other {They}}'), ['{g}'], 'ICU select literals are not placeholders');
eq(P('{price, number, ::currency/USD} on {d, date, short}'), ['{price}', '{d}'], 'ICU number/date skeletons');
eq(P('100' + pc + ' off, 50' + pc + ' done, ' + pc + pc), [], 'literal percentages are not placeholders');
eq(P('Score: ' + pc + 'd' + pc + pc), [pc + 'd'], 'printf followed by escaped percent');
eq(P('Price %-5.2f and ' + pc + '@'), [pc + 'f', pc + '@'], 'printf flags and %@');
eq(P('{ spaced } and {{ spaced }}'), ['{spaced}', '{{spaced}}'], 'inner spaces are trimmed');
eq(Q.extractPlaceholders('Hello {name').broken.length, 1, 'unclosed { detected');
eq(Q.extractPlaceholders('Hello {{name}').broken.length, 1, 'unclosed {{ detected');
eq(Q.extractPlaceholders('Use { and } freely, {json: 1}').broken, [], 'literal braces are not broken placeholders');

// ---- HTML -------------------------------------------------------------------------------------
eq(Q.balanceTags(Q.extractTags('Delete <b>{bed}</b>?')), [], 'balanced tags');
eq(Q.balanceTags(Q.extractTags('Line<br>break<br/> <img src="a.png">')), [], 'void tags need no closing');
eq(Q.balanceTags(Q.extractTags('<b>bold')), ['unclosed tag <b>'], 'unclosed tag');
eq(Q.balanceTags(Q.extractTags('<b><i>x</b></i>')), ['mismatched closing tag </b> (expected </i>)', 'unexpected closing tag </i>'], 'misnested tags');
eq(Q.balanceTags(Q.extractTags('a < b and c > d')), [], 'comparisons are not tags');
eq(Q.extractTags('<!-- <b> -->text').length, 0, 'comments ignored');

// ---- JSON parsing -----------------------------------------------------------------------------
{
  const r = Q.parseJSONStrict('{"a": 1, "a": 2, "b": {"c": 1, "c": 2}}');
  eq(r.duplicates, ['a', 'b.c'], 'duplicate keys in JSON detected (incl. nested)');
  eq(r.value, { a: 2, b: { c: 2 } }, 'last duplicate wins, like JSON.parse');
  const r2 = Q.parseJSONStrict('{"__proto__": {"x": 1}, "k": "v"}');
  ok(Object.prototype.hasOwnProperty.call(r2.value, '__proto__'), '__proto__ key kept as own property');
}
throws(() => Q.run({ source: src('{"a": "x",}'), translation: trg('{}') }), /en\.json: trailing comma before } at line 1, column 11/, 'trailing comma error message');
throws(() => Q.run({ source: src('{\n  "a": "x"\n  "b": "y"\n}'), translation: trg('{}') }), /expected "," or "}" at line 3, column 3/, 'missing comma reports line/column');
throws(() => Q.run({ source: src("{'a': 'x'}"), translation: trg('{}') }), /double-quoted property name/, 'single quotes rejected');
throws(() => Q.run({ source: src('   '), translation: trg('{}') }), /the file is empty/, 'empty file');
throws(() => Q.run({ source: src('{"a":"b"}') }), /No translation file/, 'missing translation file');
throws(() => Q.run({ combined: { text: 'key,value\na,b\n', name: 'c.csv' } }), /must contain key, source and translation columns/, 'combined file without source column');
throws(() => Q.run({ source: src('{"a":"b"}'), translation: trg('{"a":"b"}') }, { minRatio: 5 }), /minRatio.*smaller than.*maxRatio/, 'invalid thresholds');
throws(() => Q.run({ source: src('{"a":"b"}'), translation: trg('{"a":"b"}') }, { maxRatio: 'abc' }), /must be a non-negative number/, 'non-numeric threshold');
throws(() => Q.run({ source: { text: 'key,value\n"abc,def', name: 's.csv' }, translation: { text: 'key,value\na,b', name: 't.csv' } }), /unterminated quoted field/, 'unterminated CSV quote');
throws(() => Q.run({ source: { text: 'key,value\n,x\n', name: 's.csv' }, translation: { text: 'key,value\na,b', name: 't.csv' } }), /row at line 2 has an empty key/, 'empty key in CSV');
throws(() => Q.run({ source: src('{"a":"b"}'), translation: trg('{"a":"b"}'), combined: { text: 'x' } }), /either one combined file/, 'combined + separate rejected');

// ---- per-check behaviour ----------------------------------------------------------------------
{
  const r = Q.run({ source: src({ a: 'One', b: 'Two', c: 'Three' }), translation: trg({ a: 'Uno', c: 'Tres', d: 'Cuatro' }) });
  eq(checks(r), [['b', 'missing-key', 'error'], ['d', 'extra-key', 'warning']], 'missing and extra keys');
  eq([r.summary.sourceKeys, r.summary.translationKeys, r.summary.keysChecked, r.summary.missingKeys, r.summary.extraKeys], [3, 3, 2, 1, 1], 'summary key counts');
}
{
  const r = Q.run({ source: src({ a: { b: { c: 'Deep' } }, list: ['x', 'y'] }), translation: trg({ a: { b: { c: 'Profundo' } }, list: ['x'] }) });
  eq(checks(r), [['list.1', 'missing-key', 'error']], 'nested JSON flattened with dot paths, arrays indexed');
}
{
  const r = Q.run({ source: src({ a: 'Hello', b: 'World', c: 'Ok' }), translation: trg({ a: '', b: ' \t ', c: 'Bien' }) });
  eq(checks(r), [['a', 'empty-translation', 'error'], ['b', 'whitespace-only-translation', 'error']], 'empty and whitespace-only translations');
}
{
  const r = Q.run({ source: src({ a: 'Save', b: 'Save ', c: ' Save', d: 'Save' }), translation: trg({ a: 'Guardar ', b: 'Guardar ', c: 'Guardar', d: 'Guardar\n' }) });
  eq(checks(r).filter((x) => x[1] === 'edge-whitespace'), [['a', 'edge-whitespace', 'warning'], ['c', 'edge-whitespace', 'warning'], ['d', 'edge-whitespace', 'warning']], 'leading/trailing whitespace differences vs source');
}
{
  const r = Q.run({ source: src({ a: 'Hello world', b: 'Hello  world', c: 'Hello world' }), translation: trg({ a: 'Hola  mundo', b: 'Hola  mundo', c: 'Hola mundo' }) });
  eq(checks(r), [['a', 'double-space', 'warning']], 'double spaces only flagged when introduced by the translation');
}
{
  const s = { short: 'Try again', long: 'Could not reach the server. Check your connection.', ok: 'Save your changes before leaving' };
  const t = { short: 'Vuelve a intentarlo más tarde, cuando la conexión se haya restablecido por completo y el servidor responda', long: 'Error', ok: 'Guarda los cambios antes de salir' };
  let r = Q.run({ source: src(s), translation: trg(t) });
  eq(checks(r), [['long', 'length-ratio', 'warning']], 'length ratio: short strings ignored by default minLength 10');
  r = Q.run({ source: src(s), translation: trg(t) }, { minLength: 3 });
  eq(checks(r).map((x) => x[0]), ['long', 'short'], 'length ratio: configurable minLength');
  r = Q.run({ source: src(s), translation: trg(t) }, { maxRatio: 20, minRatio: 0.1 });
  eq(checks(r), [], 'length ratio: configurable thresholds');
  const lr = Q.run({ source: src(s), translation: trg(t) }).issues[0];
  ok(/ratio 0\.\d\d/.test(lr.message), 'length ratio message shows ratio');
}
{
  const r = Q.run({ source: src({ a: 'Settings', b: 'OK', c: 'Save' }), translation: trg({ a: 'Settings', b: 'OK', c: 'Guardar' }) });
  eq(checks(r), [['a', 'untranslated', 'warning']], 'identical-to-source warning, short strings ignored');
  eq(Q.run({ source: src({ a: 'Settings' }), translation: trg({ a: 'Settings' }) }, { checkUntranslated: false }).issues, [], 'untranslated check can be disabled');
}
{
  const r = Q.run({ source: src({ a: 'Line one\nLine two', b: 'Same\nlines' }), translation: trg({ a: 'Línea uno Línea dos', b: 'Mismas\nlíneas' }) });
  eq(checks(r), [['a', 'newline-mismatch', 'warning']], 'line break count difference');
}
{
  const r = Q.run({ source: src({ a: 'Hello world' }), translation: trg({ a: 'Hola\u00a0mundo' }) });
  eq(checks(r), [['a', 'invisible-character', 'warning']], 'non-breaking space introduced');
}
{
  const r = Q.run({ source: src({ a: 'Hi {name}', b: 'Open {{file}}', c: pc + 'd files', d: 'Item {0}', e: '{n, plural, one {# file} other {# files}}', f: 'Plain {text' }),
                    translation: trg({ a: 'Hola {nombre}', b: 'Abrir {{file}', c: pc + 's archivos', d: 'Elemento {1}', e: '{n, plural, one {# archivo} other {# archivos}}', f: 'Texto {text' }) });
  eq(checks(r), [['a', 'placeholder-mismatch', 'error'], ['b', 'placeholder-mismatch', 'error'], ['b', 'broken-placeholder', 'error'], ['c', 'placeholder-mismatch', 'error'], ['d', 'placeholder-mismatch', 'error'], ['f', 'broken-placeholder', 'error']], 'placeholder checks across styles');
}
{
  const r = Q.run({ source: src({ a: 'Click <a href="/x">here</a> now', b: 'Read <b>this</b>', c: 'Use <i>italics</i>' }),
                    translation: trg({ a: 'Haz clic <a href="/x">aquí</a> ahora', b: 'Lee <b>esto', c: 'Usa <em>cursiva</em>' }) });
  eq(checks(r), [['b', 'html-unbalanced', 'error'], ['b', 'html-mismatch', 'error'], ['c', 'html-mismatch', 'error']], 'HTML tag checks');
}
{
  const r = Q.run({ source: src({ 'debug.a': 'x', 'debug.b': 'z', keep: 'Alpha beta' }), translation: trg({ 'debug.b': 'z', keep: 'Alpha beta', 'debug.c': 'y' }) });
  eq(checks(r).map((x) => x[0]), ['debug.a', 'debug.c', 'keep'], 'baseline');
  eq(Q.run({ source: src({ 'debug.a': 'x', 'debug.b': 'z', keep: 'Alpha beta' }), translation: trg({ 'debug.b': 'z', keep: 'Alpha beta', 'debug.c': 'y' }) }, { ignoreKeys: ['debug.*'] }).issues.map((i) => i.key), ['keep'], 'ignoreKeys glob');
}
{
  const r = Q.run({ source: src({ a: 'Text', n: 5, z: null }), translation: trg({ a: 'Texto' }) });
  eq(checks(r), [['n', 'non-string-value', 'warning'], ['z', 'non-string-value', 'warning']], 'non-string JSON values reported');
}
{
  // duplicate rows in CSV
  const r = Q.run({ source: { text: 'key,source\na,Hello\n', name: 's.csv' }, translation: { text: 'key,translation\na,Hola\na,Buenas\n', name: 't.csv' } });
  eq(checks(r), [['a', 'duplicate-key', 'error']], 'duplicate keys in translation CSV');
  ok(/2 times in the translation file/.test(r.issues[0].message), 'duplicate message counts occurrences');
}

// ---- formats ----------------------------------------------------------------------------------
{
  const r = Q.run({ source: { text: 'id;original\na;"Hello, {name}"\nb;Bye\n', name: 's.txt' }, translation: { text: 'id;translation\na;"Hola, {name}"\nb;Adiós\n', name: 't.txt' } });
  eq(r.issues, [], 'semicolon CSV with quoted comma, header aliases id/original');
  eq(r.files[0].delimiter, ';', 'semicolon detected');
  const r2 = Q.run({ source: { text: 'a\tHello\nb\tBye\n', name: 's.tsv' }, translation: { text: 'a\tHola\nb\tAdios\n', name: 't.tsv' } });
  eq(checks(r2), [], 'headerless TSV');
  const r3 = Q.run({ combined: { text: 'Key,English,French\na,Hello world,Bonjour le monde\nb,Good night,\n', name: 'c.csv' } });
  eq(checks(r3), [['b', 'empty-translation', 'error']], 'combined CSV with custom headers via detection fallback (positional)');
  const r4 = Q.run({ combined: { text: 'id,EN,FR\na,Hello world,Bonjour le monde\n', name: 'c.csv' } }, { keyColumn: 'id', sourceColumn: 'EN', translationColumn: 'FR' });
  eq(r4.issues, [], 'configurable columns by name');
  const r5 = Q.run({ combined: { text: J([{ key: 'a', source: 'Hello world', translation: 'Bonjour' }, { key: 'b', source: 'Good night', translation: 'Bonne nuit' }]), name: 'rows.json' } });
  eq(r5.issues, [], 'combined JSON array of row objects');
  const r6 = Q.run({ combined: { text: J({ a: { source: 'Hello {name}', translation: 'Bonjour {nom}' }, b: { source: 'Bye now', translation: 'Bye now' } }), name: 'pairs.json' } });
  eq(checks(r6), [['a', 'placeholder-mismatch', 'error'], ['b', 'untranslated', 'warning']], 'combined JSON {key: {source, translation}}');
  const r7 = Q.run({ source: { text: '\uFEFF{"a": "Hello world"}', name: 's.json' }, translation: { text: '\uFEFF{"a": "Hallo Welt"}', name: 't.json' } });
  eq(r7.issues, [], 'BOM ignored');
  const r8 = Q.run({ source: { text: 'key,source\r\na,"Line 1\nLine 2"\r\n', name: 's.csv' }, translation: { text: 'key,translation\r\na,"Línea 1\nLínea 2"\r\n', name: 't.csv' } });
  eq(r8.issues, [], 'CRLF and embedded newlines in quoted CSV fields');
  const r9 = Q.run({ source: { text: 'key,value\na,"Say ""hi"" now"\n', name: 's.csv' }, translation: { text: 'key,value\na,"Di ""hola"" ahora"\n', name: 't.csv' } });
  eq(r9.issues, [], 'escaped quotes in CSV');
}
{
  // multiple translation files
  const r = Q.run({ source: src({ a: 'Hello {name}' }), translations: [trg({ a: 'Hola {name}' }, 'es.json'), trg({ a: 'Bonjour {nom}' }, 'fr.json')] });
  eq(r.issues.map((i) => [i.file, i.key, i.check]), [['fr.json', 'a', 'placeholder-mismatch']], 'multiple translation files labelled by file');
  eq(r.summary.files, 2, 'file count');
  ok(Q.toCSV(r).split('\r\n')[0] === 'severity,file,key,check,message,source,translation', 'CSV has file column for multiple files');
}

// ---- sample files: known expected results ------------------------------------------------------
const rd = (n) => fs.readFileSync(path.join(SAMPLES, n), 'utf8');
const EXPECT_JSON = [
  ['actions.cancel', 'whitespace-only-translation', 'error'],
  ['actions.learn_more', 'double-space', 'warning'],
  ['actions.retry', 'length-ratio', 'warning'],
  ['app.welcome', 'placeholder-mismatch', 'error'],
  ['beds.delete_confirm', 'html-unbalanced', 'error'],
  ['beds.delete_confirm', 'html-mismatch', 'error'],
  ['beds.harvest', 'placeholder-mismatch', 'error'],
  ['beds.harvest', 'broken-placeholder', 'error'],
  ['beds.legacy_banner', 'extra-key', 'warning'],
  ['beds.note', 'untranslated', 'warning'],
  ['beds.progress', 'placeholder-mismatch', 'error'],
  ['beds.watering', 'placeholder-mismatch', 'error'],
  ['errors.invalid_date', 'missing-key', 'error'],
  ['footer.copyright', 'edge-whitespace', 'warning'],
  ['footer.copyright', 'newline-mismatch', 'warning'],
  ['menu.help', 'empty-translation', 'error'],
  ['menu.settings', 'duplicate-key', 'error'],
];
{
  const r = Q.run({ source: { text: rd('sample-source.json'), name: 'sample-source.json' }, translation: { text: rd('sample-translation-es.json'), name: 'sample-translation-es.json' } });
  eq(checks(r), EXPECT_JSON, 'sample JSON pair: exact issue list');
  eq([r.summary.issues, r.summary.errors, r.summary.warnings, r.summary.sourceKeys, r.summary.translationKeys, r.summary.keysChecked], [17, 11, 6, 23, 23, 22], 'sample JSON pair: summary');
  const t = Q.run({ source: { text: rd('sample-source.tsv'), name: 'sample-source.tsv' }, translation: { text: rd('sample-translation-es.tsv'), name: 'sample-translation-es.tsv' } });
  eq(checks(t), EXPECT_JSON, 'sample TSV pair: same issue list as JSON pair');
  const c = Q.run({ combined: { text: rd('sample-combined.csv'), name: 'sample-combined.csv' } });
  const exp = EXPECT_JSON.filter((x) => x[1] !== 'missing-key');
  eq(checks(c), exp, 'sample combined CSV: same issues except the missing key (a combined row cannot be absent)');
  // determinism
  const again = Q.run({ source: { text: rd('sample-source.json'), name: 'sample-source.json' }, translation: { text: rd('sample-translation-es.json'), name: 'sample-translation-es.json' } });
  eq(Q.toJSON(again), Q.toJSON(r), 'deterministic JSON output');
  const csv = Q.toCSV(r).split('\r\n');
  eq(csv[0], 'severity,key,check,message,source,translation', 'CSV header');
  eq(csv.length, 19, 'CSV rows = issues + header + trailing newline');
  ok(csv.some((l) => l.startsWith('error,beds.delete_confirm,html-unbalanced,')), 'CSV row content');
}

// ---- output formats ---------------------------------------------------------------------------
{
  const r = Q.run({ source: src({ a: 'Say "hi", now' }), translation: trg({ a: '' }) });
  const csv = Q.toCSV(r);
  ok(csv.includes('"Say ""hi"", now"'), 'CSV quoting of commas and quotes');
  const txt = Q.toText(r);
  ok(/RESULT: FAIL \(1 error\(s\)\)/.test(txt), 'text output result line');
}

console.log(`engine tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
