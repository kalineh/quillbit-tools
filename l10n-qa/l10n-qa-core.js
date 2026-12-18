/*!
 * Quillbit Localization QA — deterministic translation QA engine (v1.0.0)
 * Copyright (c) 2026 Quillbit Press. MIT License.
 *
 * Works unchanged in browsers (window.QuillbitL10nQA), Node.js (require/import via CJS) and the Apify Actor.
 * No dependencies. Same input + same options => byte-identical report.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QuillbitL10nQA = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '1.0.0';
  var MAX_ISSUES_DEFAULT = 100000;

  // ---------------------------------------------------------------------------------------------
  // Errors
  // ---------------------------------------------------------------------------------------------
  function InputError(message, details) {
    var e = new Error(message);
    e.name = 'L10nQAInputError';
    e.isInputError = true;
    if (details) e.details = details;
    return e;
  }

  function lineCol(text, index) {
    var line = 1, col = 1;
    for (var i = 0; i < index && i < text.length; i++) {
      if (text.charCodeAt(i) === 10) { line++; col = 1; } else col++;
    }
    return { line: line, column: col };
  }

  // ---------------------------------------------------------------------------------------------
  // Strict JSON parser (reports duplicate object keys, which JSON.parse silently drops)
  // ---------------------------------------------------------------------------------------------
  function parseJSONStrict(text, label) {
    label = label || 'JSON';
    var i = 0, n = text.length;
    var duplicates = [];
    if (text.charCodeAt(0) === 0xFEFF) i = 1;

    function err(msg, at) {
      var p = lineCol(text, at == null ? i : at);
      throw InputError(label + ': ' + msg + ' at line ' + p.line + ', column ' + p.column + '.', { line: p.line, column: p.column });
    }
    function ws() { while (i < n) { var c = text.charCodeAt(i); if (c === 32 || c === 9 || c === 10 || c === 13) i++; else break; } }
    function str() {
      // assumes text[i] === '"'
      var start = i;
      i++;
      var out = '';
      while (true) {
        if (i >= n) err('unterminated string', start);
        var c = text.charCodeAt(i);
        if (c === 34) { i++; return out; }
        if (c === 92) {
          var e = text[i + 1];
          if (e === '"' || e === '\\' || e === '/') { out += e; i += 2; }
          else if (e === 'b') { out += '\b'; i += 2; }
          else if (e === 'f') { out += '\f'; i += 2; }
          else if (e === 'n') { out += '\n'; i += 2; }
          else if (e === 'r') { out += '\r'; i += 2; }
          else if (e === 't') { out += '\t'; i += 2; }
          else if (e === 'u') {
            var h = text.substr(i + 2, 4);
            if (!/^[0-9a-fA-F]{4}$/.test(h)) err('invalid \\u escape in string', i);
            out += String.fromCharCode(parseInt(h, 16)); i += 6;
          } else err('invalid escape sequence in string', i);
        } else if (c < 32) err('unescaped control character in string', i);
        else { out += text[i]; i++; }
      }
    }
    function value(path, depth) {
      if (depth > 500) err('nesting too deep', i);
      ws();
      if (i >= n) err('unexpected end of input', i);
      var c = text[i];
      if (c === '{') return object(path, depth);
      if (c === '[') return array(path, depth);
      if (c === '"') return str();
      if (text.substr(i, 4) === 'true') { i += 4; return true; }
      if (text.substr(i, 5) === 'false') { i += 5; return false; }
      if (text.substr(i, 4) === 'null') { i += 4; return null; }
      var m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i, i + 400));
      if (m && /^[-\d]/.test(c)) { i += m[0].length; return Number(m[0]); }
      if (c === "'") err("single-quoted strings are not valid JSON (use double quotes)", i);
      err('unexpected character ' + JSON.stringify(c), i);
    }
    function object(path, depth) {
      i++; // {
      var obj = {};
      var seen = Object.create(null);
      ws();
      if (text[i] === '}') { i++; return obj; }
      while (true) {
        ws();
        if (i >= n) err('unexpected end of input inside object', i);
        if (text[i] !== '"') {
          if (text[i] === '}') err('trailing comma before }', i);
          err('expected a double-quoted property name', i);
        }
        var k = str();
        ws();
        if (text[i] !== ':') err('expected ":" after property name ' + JSON.stringify(k), i);
        i++;
        var childPath = path ? path + '.' + k : k;
        var v = value(childPath, depth + 1);
        if (seen[k]) duplicates.push(childPath);
        seen[k] = true;
        Object.defineProperty(obj, k, { value: v, enumerable: true, writable: true, configurable: true });
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return obj; }
        if (i >= n) err('unexpected end of input inside object', i);
        err('expected "," or "}"', i);
      }
    }
    function array(path, depth) {
      i++; // [
      var arr = [];
      ws();
      if (text[i] === ']') { i++; return arr; }
      while (true) {
        arr.push(value(path + '.' + arr.length, depth + 1));
        ws();
        if (text[i] === ',') { i++; ws(); if (text[i] === ']') err('trailing comma before ]', i); continue; }
        if (text[i] === ']') { i++; return arr; }
        if (i >= n) err('unexpected end of input inside array', i);
        err('expected "," or "]"', i);
      }
    }
    var v = value('', 0);
    ws();
    if (i < n) err('unexpected content after the end of the JSON value', i);
    return { value: v, duplicates: duplicates };
  }

  // ---------------------------------------------------------------------------------------------
  // CSV / TSV parser (RFC 4180 quoting, "" escapes, CRLF/LF, embedded newlines)
  // ---------------------------------------------------------------------------------------------
  function detectDelimiter(text, filename) {
    var fn = (filename || '').toLowerCase();
    if (/\.(tsv|tab)$/.test(fn)) return '\t';
    if (/\.csv$/.test(fn)) return ',';
    // count candidate delimiters outside quotes on the first non-empty lines
    var counts = { '\t': 0, ',': 0, ';': 0 };
    var inQ = false, lines = 0;
    for (var i = 0; i < text.length && lines < 20; i++) {
      var c = text[i];
      if (c === '"') { if (inQ && text[i + 1] === '"') { i++; continue; } inQ = !inQ; continue; }
      if (inQ) continue;
      if (c === '\n') { lines++; continue; }
      if (c in counts) counts[c]++;
    }
    var best = ',', bestN = -1;
    ['\t', ',', ';'].forEach(function (d) { if (counts[d] > bestN) { best = d; bestN = counts[d]; } });
    return bestN > 0 ? best : ',';
  }

  function parseDelimited(text, delim, label) {
    label = label || 'CSV';
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var rows = [], row = [], field = '', inQ = false, i = 0, n = text.length, rowStart = 1;
    var fieldQuoted = false;
    function endField() { row.push(field); field = ''; fieldQuoted = false; }
    function endRow() { endField(); rows.push({ cells: row, line: rowStart }); row = []; }
    while (i < n) {
      var c = text[i];
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQ = false; i++; continue;
        }
        field += c; i++; continue;
      }
      if (c === '"' && field === '' && !fieldQuoted) { inQ = true; fieldQuoted = true; i++; continue; }
      if (c === delim) { endField(); i++; continue; }
      if (c === '\r') { if (text[i + 1] === '\n') i++; endRow(); i++; rowStart = lineCol(text, i).line; continue; }
      if (c === '\n') { endRow(); i++; rowStart = lineCol(text, i).line; continue; }
      field += c; i++;
    }
    if (inQ) throw InputError(label + ': unterminated quoted field (a closing " is missing).');
    if (field !== '' || row.length || fieldQuoted) endRow();
    // drop fully empty lines
    return rows.filter(function (r) { return !(r.cells.length === 1 && r.cells[0] === ''); });
  }

  // ---------------------------------------------------------------------------------------------
  // Loading tables of entries
  // ---------------------------------------------------------------------------------------------
  var KEY_NAMES = ['key', 'keys', 'id', 'msgid', 'name', 'identifier', 'string_id', 'stringid'];
  var SRC_NAMES = ['source', 'src', 'source_text', 'sourcetext', 'original', 'english', 'en', 'source text'];
  var TRG_NAMES = ['translation', 'target', 'translated', 'value', 'text', 'translation_text', 'target_text', 'string', 'translated_text'];

  function normHeader(h) { return String(h).trim().toLowerCase().replace(/[\s-]+/g, '_'); }

  function flatten(value, path, out, nonStrings, label) {
    if (value !== null && typeof value === 'object') {
      var keys = Array.isArray(value) ? value.map(function (_, k) { return String(k); }) : Object.keys(value);
      if (keys.length === 0 && path !== '') {
        nonStrings.push({ key: path, type: Array.isArray(value) ? 'empty array' : 'empty object' });
        return;
      }
      keys.forEach(function (k) { flatten(value[k], path === '' ? k : path + '.' + k, out, nonStrings); });
      return;
    }
    if (typeof value === 'string') { out.push({ key: path, value: value }); return; }
    if (value === null) { nonStrings.push({ key: path, type: 'null' }); return; }
    nonStrings.push({ key: path, type: typeof value });
  }

  function guessFormat(text, filename, format) {
    if (format && format !== 'auto') return format;
    var fn = (filename || '').toLowerCase();
    if (/\.json$/.test(fn)) return 'json';
    if (/\.(csv|tsv|tab)$/.test(fn)) return 'delimited';
    var t = text.replace(/^\uFEFF/, '').replace(/^\s+/, '');
    if (t[0] === '{' || t[0] === '[') return 'json';
    return 'delimited';
  }

  function colIndex(header, spec, names) {
    if (spec != null && spec !== '') {
      if (typeof spec === 'number' || /^\d+$/.test(String(spec))) {
        var idx = Number(spec);
        if (idx < 0 || idx >= header.length) throw InputError('Column index ' + idx + ' is out of range (the file has ' + header.length + ' columns).');
        return idx;
      }
      var want = normHeader(spec);
      for (var j = 0; j < header.length; j++) if (normHeader(header[j]) === want) return j;
      throw InputError('Column "' + spec + '" was not found. Available columns: ' + header.map(function (h) { return JSON.stringify(h); }).join(', ') + '.');
    }
    for (var a = 0; a < names.length; a++) for (var b = 0; b < header.length; b++) if (normHeader(header[b]) === names[a]) return b;
    return -1;
  }

  /**
   * Load one file into a table:
   *  { kind: 'locale'|'pairs', format, delimiter?, entries: [{key, value}], pairs?: [{key, source, translation}],
   *    duplicates: [key...], nonStrings: [{key,type}], rows: n }
   * role: 'source' | 'translation' | 'combined'
   */
  function loadTable(input, opts) {
    opts = opts || {};
    var text = input.text == null ? '' : String(input.text);
    var label = input.name || (opts.role === 'source' ? 'Source file' : opts.role === 'translation' ? 'Translation file' : 'File');
    if (text.replace(/^\uFEFF/, '').trim() === '') throw InputError(label + ': the file is empty.');
    var fmt = guessFormat(text, input.name, opts.format);
    if (fmt === 'json') return loadJSON(text, label, opts);
    return loadDelimited(text, label, opts, input.name);
  }

  function loadJSON(text, label, opts) {
    var parsed = parseJSONStrict(text, label);
    var v = parsed.value;
    var duplicates = parsed.duplicates.slice();
    var nonStrings = [];
    var entries = [];

    // Array of row objects => table-like JSON (e.g. exported from a spreadsheet)
    if (Array.isArray(v) && v.length && v.every(function (r) { return r && typeof r === 'object' && !Array.isArray(r); })) {
      var cols = [];
      v.forEach(function (r) { Object.keys(r).forEach(function (k) { if (cols.indexOf(k) < 0) cols.push(k); }); });
      var header = cols;
      var ki = colIndex(header, opts.keyColumn, KEY_NAMES);
      var si = colIndex(header, opts.sourceColumn, SRC_NAMES);
      var ti = colIndex(header, opts.translationColumn, TRG_NAMES);
      if (ki < 0) ki = 0;
      var rows = v.map(function (r, idx) {
        return { cells: header.map(function (h) { var x = r[h]; return x == null ? '' : (typeof x === 'string' ? x : (typeof x === 'object' ? JSON.stringify(x) : String(x))); }), line: idx + 1 };
      });
      return tableFromRows(rows, header, ki, si, ti, label, opts, 'json-rows');
    }
    if (v === null || typeof v !== 'object') throw InputError(label + ': the top-level JSON value must be an object (or an array of row objects).');

    // Object whose values are {source, translation} objects => pairs
    var topKeys = Object.keys(v);
    var pairLike = topKeys.length > 0 && topKeys.every(function (k) {
      var x = v[k]; return x && typeof x === 'object' && !Array.isArray(x) && ('source' in x || 'translation' in x || 'target' in x);
    });
    if (pairLike && opts.role !== 'source' && opts.role !== 'translation') {
      var pairs = [];
      topKeys.forEach(function (k) {
        var x = v[k];
        var s = x.source, t = ('translation' in x) ? x.translation : x.target;
        pairs.push({ key: k, source: typeof s === 'string' ? s : null, translation: typeof t === 'string' ? t : null, line: null,
                     sourceMissingField: !('source' in x), translationMissingField: !(('translation' in x) || ('target' in x)) });
        if ('source' in x && typeof s !== 'string' && s !== null) nonStrings.push({ key: k + '.source', type: typeof s });
      });
      return { kind: 'pairs', format: 'json-pairs', pairs: pairs, duplicates: duplicates, nonStrings: nonStrings };
    }

    flatten(v, '', entries, nonStrings);
    // duplicates reported by the parser are paths; nested duplicates are reported per occurrence
    return { kind: 'locale', format: 'json', entries: entries, duplicates: duplicates, nonStrings: nonStrings };
  }

  function loadDelimited(text, label, opts, filename) {
    var delim = opts.delimiter && opts.delimiter !== 'auto' ? ({ tab: '\t', '\\t': '\t', comma: ',', semicolon: ';', ';': ';', ',': ',', '\t': '\t' })[opts.delimiter] : null;
    if (opts.delimiter && opts.delimiter !== 'auto' && !delim) throw InputError('Unknown delimiter "' + opts.delimiter + '" (use auto, comma, tab or semicolon).');
    if (!delim) delim = detectDelimiter(text, filename);
    var rows = parseDelimited(text, delim, label);
    if (!rows.length) throw InputError(label + ': no rows found.');
    var first = rows[0].cells;
    var hasHeader;
    if (opts.header === true || opts.header === 'yes') hasHeader = true;
    else if (opts.header === false || opts.header === 'no') hasHeader = false;
    else {
      var known = KEY_NAMES.concat(SRC_NAMES, TRG_NAMES);
      hasHeader = first.some(function (h) { return known.indexOf(normHeader(h)) >= 0; });
    }
    var header = hasHeader ? first : first.map(function (_, k) { return String(k); });
    var data = hasHeader ? rows.slice(1) : rows;
    var width = header.length;
    data.forEach(function (r) { if (r.cells.length > width) width = r.cells.length; });
    if (!hasHeader) header = [];
    for (var w = 0; w < width; w++) if (header.length <= w && !hasHeader) header.push(String(w));

    var ki = colIndex(header, opts.keyColumn, KEY_NAMES);
    var si = colIndex(header, opts.sourceColumn, SRC_NAMES);
    var ti = colIndex(header, opts.translationColumn, TRG_NAMES);
    if (ki < 0) ki = 0;
    return tableFromRows(data, header, ki, si, ti, label, Object.assign({}, opts, { hasHeader: hasHeader }), 'delimited', delim);
  }

  function tableFromRows(data, header, ki, si, ti, label, opts, format, delim) {
    var role = opts.role || 'combined';
    var ncol = header.length;
    // Decide layout
    var layout;
    if (role === 'source' || role === 'translation') {
      layout = 'locale';
      if (ti < 0 && si >= 0 && role === 'source') ti = si;
      if (ti < 0) {
        // value column: first column that is not the key column
        for (var c = 0; c < ncol; c++) if (c !== ki) { ti = c; break; }
      }
      if (ti < 0) throw InputError(label + ': expected at least 2 columns (key and text), found ' + ncol + '.');
    } else if (si >= 0 && ti >= 0 && si !== ti) {
      layout = 'pairs';
    } else if (ti >= 0 && si < 0 && ncol === 2) {
      layout = 'locale';
    } else if (ncol >= 3) {
      layout = 'pairs';
      // positional fallback: key, source, translation
      if (ki === si || ki === ti) ki = [0, 1, 2].filter(function (x) { return x !== si && x !== ti; })[0];
      if (si < 0) si = [0, 1, 2].filter(function (x) { return x !== ki && x !== ti; })[0];
      if (ti < 0) ti = [0, 1, 2].filter(function (x) { return x !== ki && x !== si; })[0];
    } else if (ncol === 2) {
      layout = 'locale';
      if (ti < 0) ti = ki === 0 ? 1 : 0;
    } else {
      throw InputError(label + ': expected a key column and a text column, found ' + ncol + ' column(s).');
    }
    if (layout === 'pairs' && (si === ti || si === ki || ti === ki)) throw InputError(label + ': key, source and translation columns must be different columns.');

    var out = { kind: layout, format: format, delimiter: delim, entries: [], pairs: [], duplicates: [], nonStrings: [], columns: { key: header[ki], source: layout === 'pairs' ? header[si] : undefined, translation: header[ti] } };
    var seen = Object.create(null);
    data.forEach(function (r) {
      var cells = r.cells;
      var key = (cells[ki] == null ? '' : cells[ki]);
      if (key.trim() === '' && cells.every(function (x) { return x === ''; })) return;
      if (key === '') throw InputError(label + ': row at line ' + r.line + ' has an empty key.');
      if (seen[key]) out.duplicates.push(key);
      seen[key] = true;
      if (layout === 'pairs') {
        out.pairs.push({ key: key, source: cells[si] == null ? '' : cells[si], translation: cells[ti] == null ? '' : cells[ti], line: r.line });
      } else {
        out.entries.push({ key: key, value: cells[ti] == null ? '' : cells[ti], line: r.line });
      }
    });
    return out;
  }

  // ---------------------------------------------------------------------------------------------
  // Placeholder extraction
  // ---------------------------------------------------------------------------------------------
  // flags exclude the space flag so ordinary text like "100% off" is not read as a "%o" placeholder
  var PRINTF_RE = /%(?:(\d+)\$)?[-+#0]*(\d+|\*)?(?:\.(?:\d+|\*))?(hh|h|ll|l|L|z|j|t|q)?([sdifuoxXeEgGaAcCpn@])/y;
  var BRACE_NAME_RE = /^\s*([A-Za-z0-9_][A-Za-z0-9_.\-]*)\s*(?:,([\s\S]*))?$/;

  function findMatchingBrace(s, open) {
    var depth = 0;
    for (var i = open; i < s.length; i++) {
      if (s[i] === '{') depth++;
      else if (s[i] === '}') { depth--; if (depth === 0) return i; }
    }
    return -1;
  }

  function icuSubMessages(s, hasComma) {
    var out = [], i = 0;
    if (!hasComma) return out;
    while (i < s.length) {
      var open = s.indexOf('{', i);
      if (open < 0) break;
      var close = findMatchingBrace(s, open);
      if (close < 0) { out.push(s.slice(open)); break; }
      out.push(s.slice(open + 1, close));
      i = close + 1;
    }
    return out;
  }

  function preview(s, a, b) { var t = s.slice(a, Math.min(b, a + 40)); return t.length < b - a ? t + '…' : t; }

  /** Returns { tokens: [normalized placeholder...], broken: [description...] } */
  function extractPlaceholders(s) {
    var tokens = [], broken = [];
    var i = 0, n = s.length;
    while (i < n) {
      var c = s[i];
      if (c === '%') {
        if (s[i + 1] === '%') { i += 2; continue; }
        PRINTF_RE.lastIndex = i;
        var m = PRINTF_RE.exec(s);
        if (m) {
          var conv = m[4];
          tokens.push('%' + (m[1] ? m[1] + '$' : '') + conv);
          i += m[0].length; continue;
        }
        i++; continue;
      }
      if (c === '{') {
        if (s[i + 1] === '{') {
          var close = s.indexOf('}}', i + 2);
          var single = s.indexOf('}', i + 2);
          if (close < 0 || (single >= 0 && single < close)) {
            broken.push('unclosed "{{" in placeholder "' + preview(s, i, single >= 0 ? single + 1 : n) + '"');
            i += 2; continue;
          }
          var inner = s.slice(i + 2, close).trim();
          if (!inner || /[{}]/.test(inner)) broken.push('malformed placeholder "{{' + preview(s, i + 2, close) + '}}"');
          else tokens.push('{{' + inner + '}}');
          i = close + 2; continue;
        }
        var end = findMatchingBrace(s, i);
        if (end < 0) {
          // only flag as a broken placeholder if it looks like one: {name...
          if (/^\{[A-Za-z0-9_]/.test(s.slice(i, i + 2))) broken.push('unclosed "{" in placeholder "' + preview(s, i, n) + '"');
          i++; continue;
        }
        var body = s.slice(i + 1, end);
        var bm = BRACE_NAME_RE.exec(body);
        if (!bm) { i = end + 1; continue; } // literal braces such as { } or JSON-looking text
        var name = bm[1];
        if (bm[2] != null) {
          // ICU-style: {name, plural, one {...} other {...}} or {name, number, ::percent}
          tokens.push('{' + name + '}');
          var rest = bm[2];
          var type = rest.split(',')[0].trim();
          if (/^(plural|select|selectordinal)$/.test(type)) {
            // each clause is "selector {sub-message}"; only scan inside the sub-messages
            var clauses = icuSubMessages(rest.slice(rest.indexOf(',') + 1), rest.indexOf(',') >= 0);
            clauses.forEach(function (msg) {
              var sub = extractPlaceholders(msg);
              sub.tokens.forEach(function (t) { tokens.push(t); });
              sub.broken.forEach(function (b) { broken.push(b); });
            });
            if (!clauses.length) broken.push('malformed ICU ' + type + ' placeholder "{' + preview(body, 0, body.length) + '}"');
          } else {
            // {name, number, ...} / {name, date, ...}: the tail is a format skeleton, not text
            if (!/^[A-Za-z]+$/.test(type)) {
              var sub2 = extractPlaceholders(rest);
              sub2.tokens.forEach(function (t) { tokens.push(t); });
            }
          }
        } else {
          tokens.push('{' + name + '}');
        }
        i = end + 1; continue;
      }
      i++;
    }
    return { tokens: tokens, broken: broken };
  }

  function multisetDiff(a, b) {
    // items in a that are not matched in b (respecting counts)
    var counts = Object.create(null);
    b.forEach(function (x) { counts[x] = (counts[x] || 0) + 1; });
    var missing = [];
    a.forEach(function (x) { if (counts[x] > 0) counts[x]--; else missing.push(x); });
    return missing;
  }

  function uniqList(arr) { var seen = {}, out = []; arr.forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push(x); } }); return out; }

  // ---------------------------------------------------------------------------------------------
  // HTML / XML tag checks
  // ---------------------------------------------------------------------------------------------
  var VOID_TAGS = { br: 1, hr: 1, img: 1, input: 1, meta: 1, link: 1, wbr: 1, area: 1, base: 1, col: 1, embed: 1, source: 1, track: 1, param: 1 };
  var TAG_RE = /<(\/?)([A-Za-z][A-Za-z0-9_.:\-]*)((?:\s+[^<>]*?)?)(\/?)>/g;

  function extractTags(s) {
    var tags = [];
    var t = s.replace(/<!--[\s\S]*?-->/g, '');
    var m;
    TAG_RE.lastIndex = 0;
    while ((m = TAG_RE.exec(t))) {
      tags.push({ closing: m[1] === '/', name: m[2], selfClosing: m[4] === '/', raw: m[0] });
    }
    return tags;
  }

  function balanceTags(tags) {
    var stack = [], problems = [];
    tags.forEach(function (tg) {
      var lower = tg.name.toLowerCase();
      if (tg.selfClosing || (!tg.closing && VOID_TAGS[lower])) return;
      if (!tg.closing) { stack.push(tg.name); return; }
      if (!stack.length) { problems.push('unexpected closing tag </' + tg.name + '>'); return; }
      var top = stack[stack.length - 1];
      if (top === tg.name) { stack.pop(); return; }
      var idx = stack.lastIndexOf(tg.name);
      if (idx >= 0) {
        problems.push('mismatched closing tag </' + tg.name + '> (expected </' + top + '>)');
        stack.length = idx;
      } else {
        problems.push('unexpected closing tag </' + tg.name + '>');
      }
    });
    stack.forEach(function (nm) { problems.push('unclosed tag <' + nm + '>'); });
    return problems;
  }

  function tagSignature(tags) {
    return tags.map(function (tg) { return (tg.closing ? '/' : '') + tg.name + (tg.selfClosing ? '/' : ''); });
  }

  // ---------------------------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------------------------
  function cpLen(s) { var k = 0; for (var it = s[Symbol.iterator](), r = it.next(); !r.done; r = it.next()) k++; return k; }
  function lead(s) { var m = /^\s+/.exec(s); return m ? m[0] : ''; }
  function trail(s) { var m = /\s+$/.exec(s); return m ? m[0] : ''; }
  function show(s) { return JSON.stringify(s); }
  function showWs(s) { return JSON.stringify(s).slice(1, -1) || '(none)'; }
  function countDouble(s) { var m = s.replace(/^\s+|\s+$/g, '').match(/[^ \t\n\r]( {2,})[^ \t\n\r]/g); return m ? m.length : 0; }
  function countTabsInside(s) { var m = s.replace(/^\s+|\s+$/g, '').match(/\t/g); return m ? m.length : 0; }
  function hasLetter(s) { return /\p{L}/u.test(s); }
  function escapeInvisible(s) {
    return s.replace(/[\u0000-\u001F\u007F\u00A0\u2000-\u200F\u2028-\u202F\u2060\uFEFF]/g, function (ch) {
      return '\\u' + ('0000' + ch.charCodeAt(0).toString(16)).slice(-4);
    });
  }

  var CHECKS = {
    'duplicate-key': { severity: 'error', title: 'Duplicate key' },
    'missing-key': { severity: 'error', title: 'Missing key (in source, not in translation)' },
    'extra-key': { severity: 'warning', title: 'Extra key (in translation, not in source)' },
    'empty-translation': { severity: 'error', title: 'Empty translation' },
    'whitespace-only-translation': { severity: 'error', title: 'Whitespace-only translation' },
    'placeholder-mismatch': { severity: 'error', title: 'Placeholder mismatch' },
    'broken-placeholder': { severity: 'error', title: 'Broken placeholder' },
    'html-unbalanced': { severity: 'error', title: 'Unbalanced HTML/XML tags' },
    'html-mismatch': { severity: 'error', title: 'HTML/XML tags differ from source' },
    'edge-whitespace': { severity: 'warning', title: 'Leading/trailing whitespace differs from source' },
    'double-space': { severity: 'warning', title: 'Double spaces' },
    'length-ratio': { severity: 'warning', title: 'Suspicious length ratio' },
    'untranslated': { severity: 'warning', title: 'Identical to source (possibly untranslated)' },
    'non-string-value': { severity: 'warning', title: 'Non-string value' },
    'newline-mismatch': { severity: 'warning', title: 'Line break count differs from source' },
    'invisible-character': { severity: 'warning', title: 'Invisible / unusual whitespace character' }
  };
  var CHECK_ORDER = Object.keys(CHECKS);

  var DEFAULTS = {
    minLength: 10,
    maxRatio: 3.0,
    minRatio: 0.3,
    checkUntranslated: true,
    untranslatedMinLength: 4,
    checkNewlines: true,
    checkInvisible: true,
    ignoreKeys: [],
    maxIssues: MAX_ISSUES_DEFAULT
  };

  function normalizeOptions(o) {
    o = o || {};
    var r = Object.assign({}, DEFAULTS);
    Object.keys(DEFAULTS).forEach(function (k) { if (o[k] !== undefined && o[k] !== null && o[k] !== '') r[k] = o[k]; });
    ['minLength', 'maxRatio', 'minRatio', 'untranslatedMinLength', 'maxIssues'].forEach(function (k) {
      var v = Number(r[k]);
      if (!isFinite(v) || v < 0) throw InputError('Option "' + k + '" must be a non-negative number (got ' + JSON.stringify(r[k]) + ').');
      r[k] = v;
    });
    if (r.minRatio >= r.maxRatio) throw InputError('Option "minRatio" (' + r.minRatio + ') must be smaller than "maxRatio" (' + r.maxRatio + ').');
    ['checkUntranslated', 'checkNewlines', 'checkInvisible'].forEach(function (k) {
      if (typeof r[k] === 'string') r[k] = !/^(false|0|no|off)$/i.test(r[k]);
      r[k] = !!r[k];
    });
    if (typeof r.ignoreKeys === 'string') r.ignoreKeys = r.ignoreKeys.split(/[\n,]/).map(function (x) { return x.trim(); }).filter(Boolean);
    if (!Array.isArray(r.ignoreKeys)) r.ignoreKeys = [];
    return r;
  }

  function globToRe(g) {
    var re = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp('^' + re + '$');
  }

  // ---------------------------------------------------------------------------------------------
  // Pair building
  // ---------------------------------------------------------------------------------------------
  /**
   * input = {
   *   combined?:     { text, name }            // key,source,translation (CSV/TSV/JSON rows) or {key:{source,translation}}
   *   source?:       { text, name }
   *   translation?:  { text, name }
   *   translations?: [{ text, name }]          // several translation files (e.g. fr.json, de.json)
   * }
   */
  function buildPairs(input, options) {
    var opts = options || {};
    var files = [];
    if (input.combined && input.combined.text != null) {
      if (input.source || input.translation) throw InputError('Provide either one combined file (key, source, translation) or separate source and translation files, not both.');
      var t = loadTable(input.combined, Object.assign({}, opts, { role: 'combined' }));
      var name = input.combined.name || 'combined';
      if (t.kind !== 'pairs') {
        throw InputError(name + ': a single file must contain key, source and translation columns. Found columns ' +
          JSON.stringify(t.columns ? [t.columns.key, t.columns.translation] : []) + '. Add the translation file separately, or use a file with source and translation columns.');
      }
      var src = {}, trg = {}, srcDup = t.duplicates.slice(), order = [];
      t.pairs.forEach(function (p) {
        if (!(p.key in src)) order.push(p.key);
        if (p.source != null) src[p.key] = p.source;
        if (p.translation != null || !(p.key in trg)) trg[p.key] = p.translation;
      });
      // rows whose source is empty but key exists only as translation: keep
      var missingSrcField = t.pairs.filter(function (p) { return p.sourceMissingField; }).map(function (p) { return p.key; });
      files.push({
        file: name, format: t.format, delimiter: t.delimiter,
        source: src, translation: trg, keys: order,
        sourceDuplicates: srcDup, translationDuplicates: srcDup.slice(),
        sourceNonStrings: [], translationNonStrings: t.nonStrings,
        translationMissingKeysFromPairs: t.pairs.filter(function (p) { return p.translationMissingField; }).map(function (p) { return p.key; }),
        missingSrcField: missingSrcField,
        combined: true
      });
      return files;
    }
    if (!input.source || input.source.text == null) throw InputError('No source file provided. Provide a source file plus one or more translation files, or one combined file with key, source and translation columns.');
    var trs = [];
    if (input.translation && input.translation.text != null) trs.push(input.translation);
    (input.translations || []).forEach(function (x) { if (x && x.text != null) trs.push(x); });
    if (!trs.length) throw InputError('No translation file provided. Provide at least one translation file to compare with the source.');
    var st = loadTable(input.source, Object.assign({}, opts, { role: 'source' }));
    if (st.kind === 'pairs') {
      // a "source" file that actually holds source+translation columns
      st = pairsToLocale(st, 'source');
    }
    var smap = {}, skeys = [];
    st.entries.forEach(function (e) { if (!(e.key in smap)) skeys.push(e.key); smap[e.key] = e.value; });
    trs.forEach(function (tr, idx) {
      var tt = loadTable(tr, Object.assign({}, opts, { role: 'translation' }));
      var tmap = {}, tkeys = [];
      if (tt.kind === 'pairs') {
        tt.pairs.forEach(function (p) { if (!(p.key in tmap)) tkeys.push(p.key); tmap[p.key] = p.translation == null ? '' : p.translation; });
      } else {
        tt.entries.forEach(function (e) { if (!(e.key in tmap)) tkeys.push(e.key); tmap[e.key] = e.value; });
      }
      files.push({
        file: tr.name || ('translation' + (trs.length > 1 ? '-' + (idx + 1) : '')), format: tt.format, delimiter: tt.delimiter,
        source: smap, translation: tmap, keys: skeys.concat(tkeys.filter(function (k) { return !(k in smap); })),
        sourceKeys: skeys, translationKeys: tkeys,
        sourceDuplicates: st.duplicates, translationDuplicates: tt.duplicates,
        sourceNonStrings: st.nonStrings, translationNonStrings: tt.nonStrings
      });
    });
    return files;
  }

  function pairsToLocale(t, which) {
    return { kind: 'locale', format: t.format, delimiter: t.delimiter, duplicates: t.duplicates, nonStrings: t.nonStrings,
      entries: t.pairs.map(function (p) { var v = which === 'source' ? p.source : p.translation; return { key: p.key, value: v == null ? '' : v }; }) };
  }

  // ---------------------------------------------------------------------------------------------
  // The QA checks
  // ---------------------------------------------------------------------------------------------
  function checkFile(f, o, multi) {
    var issues = [];
    function add(check, key, message, extra) {
      var it = { severity: CHECKS[check].severity, key: key, check: check, message: message };
      if (multi) it.file = f.file;
      if (extra) Object.keys(extra).forEach(function (k) { it[k] = extra[k]; });
      issues.push(it);
    }
    var ignore = o.ignoreKeys.map(globToRe);
    function ignored(k) { return ignore.some(function (re) { return re.test(k); }); }

    // duplicates (count occurrences)
    function dupReport(list, side) {
      var counts = {};
      list.forEach(function (k) { counts[k] = (counts[k] || 0) + 1; });
      Object.keys(counts).sort(cmp).forEach(function (k) {
        if (ignored(k)) return;
        add('duplicate-key', k, 'Key appears ' + (counts[k] + 1) + ' times in the ' + side + '; only the last occurrence is used.', { side: side });
      });
    }
    if (f.combined) dupReport(f.sourceDuplicates, 'file');
    else { dupReport(f.sourceDuplicates, 'source file'); dupReport(f.translationDuplicates, 'translation file'); }

    (f.sourceNonStrings || []).forEach(function (x) { if (!ignored(x.key)) add('non-string-value', x.key, 'Source value is ' + x.type + ', not a string; skipped.', { side: 'source' }); });
    (f.translationNonStrings || []).forEach(function (x) { if (!ignored(x.key)) add('non-string-value', x.key, 'Translation value is ' + x.type + ', not a string; skipped.', { side: 'translation' }); });

    var stats = { keysChecked: 0, sourceKeys: 0, translationKeys: 0, missingKeys: 0, extraKeys: 0 };
    var srcKeys = f.sourceKeys || Object.keys(f.source);
    var trgKeys = f.translationKeys || Object.keys(f.translation);
    stats.sourceKeys = uniqList(srcKeys).filter(function (k) { return !ignored(k); }).length;
    stats.translationKeys = uniqList(trgKeys).filter(function (k) { return !ignored(k); }).length;

    uniqList(f.keys).forEach(function (key) {
      if (ignored(key)) return;
      var hasS = Object.prototype.hasOwnProperty.call(f.source, key);
      var hasT = Object.prototype.hasOwnProperty.call(f.translation, key);
      var s = f.source[key], t = f.translation[key];
      if (f.combined) {
        // a combined row always has both columns; null means the field was absent in JSON pairs
        // in a combined file an empty source cell means "no source text" (reported as an extra key below)
        if (hasS && (s == null || (String(s).trim() === '' && t != null && String(t).trim() !== ''))) hasS = false;
        if (hasT && t == null) hasT = false;
      }
      if (hasS && !hasT) {
        stats.missingKeys++;
        add('missing-key', key, f.combined ? 'Row has no translation.' : 'Key is in the source file but missing from the translation file.', { source: s });
        return;
      }
      if (!hasS && hasT) {
        stats.extraKeys++;
        add('extra-key', key, f.combined ? 'Row has a translation but no source text.' : 'Key is in the translation file but not in the source file.', { translation: t });
        // still check the translation itself for self-contained problems
        selfChecks(key, t);
        return;
      }
      if (!hasS && !hasT) return;
      stats.keysChecked++;
      s = String(s); t = String(t);

      var tEmpty = t === '', tBlank = !tEmpty && t.trim() === '';
      if (tEmpty && s.trim() !== '') { add('empty-translation', key, 'Translation is empty.', { source: s, translation: t }); return; }
      if (tBlank && s.trim() !== '') { add('whitespace-only-translation', key, 'Translation contains only whitespace (' + showWs(t) + ').', { source: s, translation: t }); return; }

      // placeholders
      var ps = extractPlaceholders(s), pt = extractPlaceholders(t);
      pt.broken.forEach(function (b) { add('broken-placeholder', key, 'Translation has a' + (/^[aeiou]/i.test(b) ? 'n ' : ' ') + b + '.', { source: s, translation: t }); });
      var miss = multisetDiff(ps.tokens, pt.tokens), extra = multisetDiff(pt.tokens, ps.tokens);
      if (miss.length || extra.length) {
        var parts = [];
        if (miss.length) parts.push('missing in translation: ' + uniqList(miss).map(show).join(', '));
        if (extra.length) parts.push('not in source: ' + uniqList(extra).map(show).join(', '));
        add('placeholder-mismatch', key, 'Placeholders differ (' + parts.join('; ') + ').', { source: s, translation: t, missingPlaceholders: uniqList(miss), extraPlaceholders: uniqList(extra) });
      }

      // HTML
      var ts = extractTags(s), tt = extractTags(t);
      if (ts.length || tt.length) {
        var balT = balanceTags(tt), balS = balanceTags(ts);
        var newProblems = balT.filter(function (p) { return balS.indexOf(p) < 0; });
        if (newProblems.length) add('html-unbalanced', key, 'Translation has unbalanced markup: ' + newProblems.join('; ') + '.', { source: s, translation: t });
        var sigS = tagSignature(ts).slice().sort(cmp), sigT = tagSignature(tt).slice().sort(cmp);
        var tm = multisetDiff(sigS, sigT), te = multisetDiff(sigT, sigS);
        if (tm.length || te.length) {
          var hp = [];
          if (tm.length) hp.push('missing in translation: ' + uniqList(tm).map(function (x) { return '<' + x + '>'; }).join(', '));
          if (te.length) hp.push('not in source: ' + uniqList(te).map(function (x) { return '<' + x + '>'; }).join(', '));
          add('html-mismatch', key, 'HTML/XML tags differ (' + hp.join('; ') + ').', { source: s, translation: t });
        }
      }

      if (s.trim() === '' && t.trim() === '') return;

      // edge whitespace
      var ls = lead(s), lt = lead(t), rs = trail(s), rt = trail(t);
      var ew = [];
      if (ls !== lt) ew.push('leading whitespace ' + showWs(lt) + ' vs source ' + showWs(ls));
      if (rs !== rt) ew.push('trailing whitespace ' + showWs(rt) + ' vs source ' + showWs(rs));
      if (ew.length) add('edge-whitespace', key, 'Whitespace at the edges differs: ' + ew.join('; ') + '.', { source: s, translation: t });

      // double spaces
      var ds = countDouble(s), dt = countDouble(t);
      if (dt > ds) add('double-space', key, 'Translation contains ' + dt + ' run(s) of repeated spaces, source has ' + ds + '.', { source: s, translation: t });
      var tbs = countTabsInside(s), tbt = countTabsInside(t);
      if (tbt > tbs) add('double-space', key, 'Translation contains ' + tbt + ' tab character(s) inside the text, source has ' + tbs + '.', { source: s, translation: t });

      // newlines
      if (o.checkNewlines) {
        var ns = (s.match(/\n/g) || []).length, nt = (t.match(/\n/g) || []).length;
        if (ns !== nt) add('newline-mismatch', key, 'Translation has ' + nt + ' line break(s), source has ' + ns + '.', { source: s, translation: t });
      }

      // invisible characters
      if (o.checkInvisible) {
        var inv = /[\u00A0\u2000-\u200B\u200E\u200F\u202F\u2060\uFEFF]/g;
        var is_ = uniqList(s.match(inv) || []), it_ = uniqList(t.match(inv) || []);
        var newInv = it_.filter(function (ch) { return is_.indexOf(ch) < 0; });
        if (newInv.length) add('invisible-character', key, 'Translation contains invisible/unusual character(s) not in source: ' + newInv.map(function (ch) { return escapeInvisible(ch); }).join(', ') + '.', { source: s, translation: t });
      }

      // length ratio (code points)
      var sl = cpLen(s.trim()), tl = cpLen(t.trim());
      if (sl >= o.minLength && tl > 0) {
        var ratio = tl / sl;
        if (ratio > o.maxRatio || ratio < o.minRatio) {
          add('length-ratio', key, 'Translation length ' + tl + ' vs source length ' + sl + ' (ratio ' + ratio.toFixed(2) + ', allowed ' + o.minRatio + '–' + o.maxRatio + ').', { source: s, translation: t, ratio: Math.round(ratio * 1000) / 1000 });
        }
      }

      // untranslated
      if (o.checkUntranslated && s === t && sl >= o.untranslatedMinLength && hasLetter(s)) {
        add('untranslated', key, 'Translation is identical to the source.', { source: s, translation: t });
      }
    });

    function selfChecks(key, t) {
      if (t == null) return;
      extractPlaceholders(String(t)).broken.forEach(function (b) { add('broken-placeholder', key, 'Translation has a' + (/^[aeiou]/i.test(b) ? 'n ' : ' ') + b + '.', { translation: t }); });
      var tg = extractTags(String(t));
      if (tg.length) { var bp = balanceTags(tg); if (bp.length) add('html-unbalanced', key, 'Translation has unbalanced markup: ' + bp.join('; ') + '.', { translation: t }); }
    }

    return { issues: issues, stats: stats };
  }

  function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  function sortIssues(issues, multi) {
    var fileOrder = {};
    issues.forEach(function (it) { if (multi && !(it.file in fileOrder)) fileOrder[it.file] = Object.keys(fileOrder).length; });
    return issues.sort(function (a, b) {
      if (multi) { var d = fileOrder[a.file] - fileOrder[b.file]; if (d) return d; }
      var c = cmp(a.key, b.key); if (c) return c;
      if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1;
      c = CHECK_ORDER.indexOf(a.check) - CHECK_ORDER.indexOf(b.check); if (c) return c;
      return cmp(a.message, b.message);
    });
  }

  /**
   * Run QA. Returns a deterministic report object.
   */
  function run(input, options) {
    var o = normalizeOptions(options);
    var files = buildPairs(input, options || {});
    var multi = files.length > 1;
    var all = [], perFile = [];
    var totals = { sourceKeys: 0, translationKeys: 0, keysChecked: 0, missingKeys: 0, extraKeys: 0 };
    files.forEach(function (f) {
      var r = checkFile(f, o, multi);
      all = all.concat(r.issues);
      Object.keys(totals).forEach(function (k) { totals[k] += r.stats[k]; });
      perFile.push({ file: f.file, format: f.format, delimiter: f.delimiter === '\t' ? 'tab' : f.delimiter, stats: r.stats, issues: r.issues });
    });
    sortIssues(all, multi);
    var truncated = false;
    if (all.length > o.maxIssues) { all = all.slice(0, o.maxIssues); truncated = true; }
    var byCheck = {}, bySeverity = { error: 0, warning: 0 };
    CHECK_ORDER.forEach(function (c) { byCheck[c] = 0; });
    all.forEach(function (it) { byCheck[it.check]++; bySeverity[it.severity]++; });
    Object.keys(byCheck).forEach(function (c) { if (!byCheck[c]) delete byCheck[c]; });
    var summary = {
      files: files.length,
      sourceKeys: totals.sourceKeys,
      translationKeys: totals.translationKeys,
      keysChecked: totals.keysChecked,
      missingKeys: totals.missingKeys,
      extraKeys: totals.extraKeys,
      issues: all.length,
      errors: bySeverity.error,
      warnings: bySeverity.warning,
      byCheck: byCheck,
      passed: bySeverity.error === 0
    };
    if (truncated) summary.truncated = true;
    var report = {
      tool: 'quillbit-l10n-qa',
      version: VERSION,
      options: { minLength: o.minLength, minRatio: o.minRatio, maxRatio: o.maxRatio, checkUntranslated: o.checkUntranslated, untranslatedMinLength: o.untranslatedMinLength, checkNewlines: o.checkNewlines, checkInvisible: o.checkInvisible, ignoreKeys: o.ignoreKeys },
      summary: summary,
      files: perFile.map(function (p) {
        var e = 0, w = 0; p.issues.forEach(function (x) { if (x.severity === 'error') e++; else w++; });
        return { file: p.file, format: p.format, delimiter: p.delimiter, sourceKeys: p.stats.sourceKeys, translationKeys: p.stats.translationKeys, keysChecked: p.stats.keysChecked, missingKeys: p.stats.missingKeys, extraKeys: p.stats.extraKeys, errors: e, warnings: w };
      }),
      issues: all
    };
    return report;
  }

  function csvEscape(v) {
    v = v == null ? '' : String(v);
    return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }

  function toCSV(report) {
    var multi = report.summary.files > 1;
    var cols = ['severity', 'key', 'check', 'message', 'source', 'translation'];
    if (multi) cols.splice(1, 0, 'file');
    var lines = [cols.join(',')];
    report.issues.forEach(function (it) { lines.push(cols.map(function (c) { return csvEscape(it[c]); }).join(',')); });
    return lines.join('\r\n') + '\r\n';
  }

  function toJSON(report) { return JSON.stringify(report, null, 2) + '\n'; }

  function toText(report) {
    var s = report.summary;
    var out = [];
    out.push('Quillbit Localization QA ' + VERSION);
    report.files.forEach(function (f) {
      out.push('File: ' + f.file + ' (' + f.format + (f.delimiter ? ', delimiter ' + f.delimiter : '') + ')  source keys: ' + f.sourceKeys + '  translation keys: ' + f.translationKeys + '  compared: ' + f.keysChecked);
    });
    out.push('Issues: ' + s.issues + '  errors: ' + s.errors + '  warnings: ' + s.warnings + '  missing keys: ' + s.missingKeys + '  extra keys: ' + s.extraKeys);
    var bc = Object.keys(s.byCheck);
    if (bc.length) out.push('By check: ' + bc.map(function (c) { return c + '=' + s.byCheck[c]; }).join(', '));
    if (report.issues.length) out.push('');
    report.issues.forEach(function (it) {
      out.push((it.severity === 'error' ? 'ERROR  ' : 'WARNING') + '  ' + (it.file ? '[' + it.file + '] ' : '') + it.key + '  ' + it.check + '  ' + it.message);
    });
    out.push('');
    out.push(s.passed ? 'RESULT: PASS (no errors)' : 'RESULT: FAIL (' + s.errors + ' error(s))');
    return out.join('\n') + '\n';
  }

  return {
    VERSION: VERSION,
    CHECKS: CHECKS,
    DEFAULTS: DEFAULTS,
    InputError: InputError,
    parseJSONStrict: parseJSONStrict,
    parseDelimited: parseDelimited,
    detectDelimiter: detectDelimiter,
    loadTable: loadTable,
    extractPlaceholders: extractPlaceholders,
    extractTags: extractTags,
    balanceTags: balanceTags,
    normalizeOptions: normalizeOptions,
    run: run,
    toCSV: toCSV,
    toJSON: toJSON,
    toText: toText
  };
});
