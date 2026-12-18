/*!
 * Quillbit Font Inspector — dependency-free font parsing & language coverage engine (v1.0.0)
 * Copyright (c) 2026 Quillbit Press. MIT License.
 *
 * Works unchanged in browsers (window.QuillbitFontInspector) and Node.js (CommonJS require).
 * Parses TTF (TrueType glyf), OTF (CFF / CFF2), TrueType Collections (first font, or a chosen index),
 * WOFF 1.0 and WOFF2 (decompression is done by the host: Node zlib or the browser's DecompressionStream).
 * Reads cmap (formats 0, 4, 6, 12, 13), name, OS/2, head, hhea, maxp, post and reports glyph count,
 * names, metrics and coverage for 38 languages + 6 character blocks.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QuillbitFontInspector = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '1.0.0';

  function FontError(message, code) {
    var e = new Error(message);
    e.name = 'FontError';
    e.code = code || 'INVALID_FONT';
    return e;
  }

  // ---------------------------------------------------------------- binary reader
  function Reader(u8, base, length) {
    this.b = u8;
    this.base = base || 0;
    this.len = length == null ? u8.length - this.base : length;
  }
  Reader.prototype.need = function (off, n, what) {
    if (off < 0 || n < 0 || off + n > this.len) {
      throw FontError('Unexpected end of file while reading ' + (what || 'data') + ' (offset ' + off + ', need ' + n + ' bytes, available ' + Math.max(0, this.len - off) + ').', 'TRUNCATED');
    }
  };
  Reader.prototype.u8 = function (o, w) { this.need(o, 1, w); return this.b[this.base + o]; };
  Reader.prototype.i8 = function (o, w) { var v = this.u8(o, w); return v > 127 ? v - 256 : v; };
  Reader.prototype.u16 = function (o, w) { this.need(o, 2, w); var i = this.base + o; return (this.b[i] << 8) | this.b[i + 1]; };
  Reader.prototype.i16 = function (o, w) { var v = this.u16(o, w); return v > 32767 ? v - 65536 : v; };
  Reader.prototype.u32 = function (o, w) { this.need(o, 4, w); var i = this.base + o; return ((this.b[i] << 24) >>> 0) + (this.b[i + 1] << 16) + (this.b[i + 2] << 8) + this.b[i + 3]; };
  Reader.prototype.i32 = function (o, w) { this.need(o, 4, w); var i = this.base + o; return (this.b[i] << 24) | (this.b[i + 1] << 16) | (this.b[i + 2] << 8) | this.b[i + 3]; };
  Reader.prototype.tag = function (o, w) { this.need(o, 4, w); var i = this.base + o, s = ''; for (var k = 0; k < 4; k++) s += String.fromCharCode(this.b[i + k]); return s; };
  Reader.prototype.base128 = function (pos, w) {
    // WOFF2 UIntBase128: 1-5 bytes, big-endian base 128, no leading zero
    var result = 0;
    for (var i = 0; i < 5; i++) {
      var b = this.u8(pos.p++, w);
      if (i === 0 && b === 0x80) throw FontError('Invalid UIntBase128 (leading zero) in WOFF2 table directory.', 'INVALID_WOFF2');
      if (result & 0xfe000000) throw FontError('UIntBase128 overflow in WOFF2 table directory.', 'INVALID_WOFF2');
      result = (result << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) return result >>> 0;
    }
    throw FontError('UIntBase128 longer than 5 bytes in WOFF2 table directory.', 'INVALID_WOFF2');
  };

  function toU8(input) {
    if (input == null) throw FontError('No font data given.', 'EMPTY');
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer && Buffer.isBuffer(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    throw FontError('Font data must be an ArrayBuffer or Uint8Array.', 'BAD_INPUT');
  }

  function hex4(n) { var s = n.toString(16).toUpperCase(); while (s.length < 4) s = '0' + s; return 'U+' + s; }
  function cpChar(cp) { try { return String.fromCodePoint(cp); } catch (e) { return ''; } }

  // ---------------------------------------------------------------- decompression (host provided)
  function nodeZlib() {
    try {
      if (typeof process !== 'undefined' && process.versions && process.versions.node && typeof require === 'function') return require('zlib');
    } catch (e) { /* ignore */ }
    return null;
  }
  async function streamDecompress(u8, format) {
    if (typeof DecompressionStream === 'undefined') throw FontError('This environment cannot decompress ' + format + ' fonts (no DecompressionStream).', 'NO_DECOMPRESSOR');
    var ds;
    try { ds = new DecompressionStream(format); }
    catch (e) { throw FontError(format === 'brotli' ? 'WOFF2 files cannot be decoded in this browser (it has no Brotli decompressor). Please upload the TTF, OTF or WOFF version of the font, or use the command-line tool, which supports WOFF2.' : 'This browser cannot decompress ' + format + ' data. Please upload the TTF or OTF version of the font.', 'NO_DECOMPRESSOR'); }
    var stream = new Blob([u8]).stream().pipeThrough(ds);
    try { return new Uint8Array(await new Response(stream).arrayBuffer()); }
    catch (e) { throw FontError('Compressed font data is corrupt (' + format + ' decompression failed).', 'CORRUPT_COMPRESSION'); }
  }
  async function inflateZlib(u8) {
    var z = nodeZlib();
    if (z) {
      try { return new Uint8Array(z.inflateSync(u8)); }
      catch (e) { throw FontError('Compressed WOFF table data is corrupt (zlib decompression failed).', 'CORRUPT_COMPRESSION'); }
    }
    return streamDecompress(u8, 'deflate');
  }
  async function inflateBrotli(u8) {
    var z = nodeZlib();
    if (z && z.brotliDecompressSync) {
      try { return new Uint8Array(z.brotliDecompressSync(u8)); }
      catch (e) { throw FontError('Compressed WOFF2 data is corrupt (brotli decompression failed).', 'CORRUPT_COMPRESSION'); }
    }
    return streamDecompress(u8, 'brotli');
  }

  // ---------------------------------------------------------------- container detection
  function detectContainer(u8) {
    if (u8.length === 0) throw FontError('The file is empty.', 'EMPTY');
    if (u8.length < 4) throw FontError('The file is too small to be a font (' + u8.length + ' bytes).', 'NOT_A_FONT');
    var r = new Reader(u8);
    var tag = r.tag(0);
    if (tag === 'wOFF') return 'woff';
    if (tag === 'wOF2') return 'woff2';
    if (tag === 'ttcf') return 'ttc';
    if (tag === 'OTTO') return 'otf';
    if (tag === '\u0000\u0001\u0000\u0000' || tag === 'true' || tag === 'typ1') return 'ttf';
    var head = '';
    for (var i = 0; i < Math.min(16, u8.length); i++) head += String.fromCharCode(u8[i]);
    if (head.indexOf('%PDF') === 0) throw FontError('This is a PDF file, not a font. Please choose a .ttf, .otf, .woff, .woff2 or .ttc file.', 'NOT_A_FONT');
    if (u8[0] === 0x50 && u8[1] === 0x4b) throw FontError('This is a ZIP archive, not a font file. Unzip it first and choose the .ttf or .otf file inside.', 'NOT_A_FONT');
    if (u8[0] === 0x89 && head.indexOf('PNG') === 1) throw FontError('This is a PNG image, not a font.', 'NOT_A_FONT');
    throw FontError('Not a supported font file (unrecognized signature). Supported: TTF, OTF, WOFF, WOFF2, TTC.', 'NOT_A_FONT');
  }

  // ---------------------------------------------------------------- WOFF 1.0
  async function unwrapWoff(u8) {
    var r = new Reader(u8);
    r.need(0, 44, 'WOFF header');
    var flavor = r.tag(4, 'WOFF header');
    var length = r.u32(8, 'WOFF header');
    var numTables = r.u16(12, 'WOFF header');
    var totalSfntSize = r.u32(16, 'WOFF header');
    if (length > u8.length) throw FontError('WOFF header says the file is ' + length + ' bytes but only ' + u8.length + ' bytes are present (truncated file).', 'TRUNCATED');
    if (numTables === 0 || numTables > 4096) throw FontError('WOFF header has an invalid table count (' + numTables + ').', 'INVALID_WOFF');
    r.need(44, numTables * 20, 'WOFF table directory');
    var entries = [];
    for (var i = 0; i < numTables; i++) {
      var o = 44 + i * 20;
      entries.push({ tag: r.tag(o, 'WOFF table directory'), offset: r.u32(o + 4), compLength: r.u32(o + 8), origLength: r.u32(o + 12) });
    }
    var tables = {};
    var size = 12 + numTables * 16;
    for (i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (e.offset + e.compLength > u8.length) throw FontError('WOFF table "' + e.tag + '" lies outside the file (truncated or corrupt).', 'TRUNCATED');
      if (e.origLength > 64 * 1024 * 1024) throw FontError('WOFF table "' + e.tag + '" is unreasonably large.', 'INVALID_WOFF');
      var raw = u8.subarray(e.offset, e.offset + e.compLength);
      var data;
      if (e.compLength < e.origLength) {
        data = await inflateZlib(raw);
        if (data.length !== e.origLength) throw FontError('WOFF table "' + e.tag + '" decompressed to ' + data.length + ' bytes, expected ' + e.origLength + '.', 'CORRUPT_COMPRESSION');
      } else {
        if (e.compLength !== e.origLength) throw FontError('WOFF table "' + e.tag + '" has compLength > origLength.', 'INVALID_WOFF');
        data = raw;
      }
      tables[e.tag] = data;
      size += (e.origLength + 3) & ~3;
    }
    if (totalSfntSize && Math.abs(totalSfntSize - size) > 3 && totalSfntSize < size) { /* informational only */ }
    return { flavor: flavor, tables: tables, container: 'woff' };
  }

  // ---------------------------------------------------------------- WOFF2
  var WOFF2_TAGS = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];
  async function unwrapWoff2(u8) {
    var r = new Reader(u8);
    r.need(0, 48, 'WOFF2 header');
    var flavor = r.tag(4, 'WOFF2 header');
    var length = r.u32(8, 'WOFF2 header');
    var numTables = r.u16(12, 'WOFF2 header');
    var totalCompressedSize = r.u32(20, 'WOFF2 header');
    if (length > u8.length) throw FontError('WOFF2 header says the file is ' + length + ' bytes but only ' + u8.length + ' bytes are present (truncated file).', 'TRUNCATED');
    if (numTables === 0 || numTables > 4096) throw FontError('WOFF2 header has an invalid table count (' + numTables + ').', 'INVALID_WOFF2');
    var pos = { p: 48 };
    var entries = [];
    var isCollection = flavor === 'ttcf';
    for (var i = 0; i < numTables; i++) {
      var flags = r.u8(pos.p++, 'WOFF2 table directory');
      var idx = flags & 0x3f;
      var transform = (flags >> 6) & 3;
      var tag;
      if (idx === 63) { tag = r.tag(pos.p, 'WOFF2 table tag'); pos.p += 4; }
      else tag = WOFF2_TAGS[idx];
      var origLength = r.base128(pos, 'WOFF2 table directory');
      var transformed = (tag === 'glyf' || tag === 'loca') ? transform !== 3 : transform !== 0;
      var len = origLength;
      if (transformed) len = r.base128(pos, 'WOFF2 table directory');
      entries.push({ tag: tag, length: len });
    }
    var comp = u8.subarray(pos.p, pos.p + totalCompressedSize);
    if (pos.p + totalCompressedSize > u8.length) throw FontError('WOFF2 compressed data lies outside the file (truncated).', 'TRUNCATED');
    var data = await inflateBrotli(comp);
    var tables = {};
    var off = 0;
    for (i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (off + e.length > data.length) throw FontError('WOFF2 table "' + e.tag + '" lies outside the decompressed data (corrupt file).', 'INVALID_WOFF2');
      if (!(e.tag in tables)) tables[e.tag] = data.subarray(off, off + e.length);
      off += e.length;
    }
    var result = { flavor: flavor, tables: tables, container: 'woff2', collection: null };
    if (isCollection) {
      // Collection directory follows the table directory: version, numFonts, then per font numTables + table indices.
      var version = r.u32(pos.p, 'WOFF2 collection directory'); pos.p += 4;
      var numFonts = read255(r, pos, 'WOFF2 collection directory');
      var fonts = [];
      for (var f = 0; f < numFonts; f++) {
        var n = read255(r, pos, 'WOFF2 collection directory');
        var ft = {};
        var flav = null;
        for (var k = 0; k < n; k++) {
          var ti = read255(r, pos, 'WOFF2 collection directory');
          if (ti >= entries.length) throw FontError('WOFF2 collection references a missing table.', 'INVALID_WOFF2');
          ft[entries[ti].tag] = tables[entries[ti].tag];
        }
        fonts.push(ft);
      }
      result.collection = { numFonts: numFonts, fonts: fonts, version: version };
    }
    return result;
  }
  function read255(r, pos, w) {
    var code = r.u8(pos.p++, w);
    if (code === 253) { var v = r.u16(pos.p, w); pos.p += 2; return v; }
    if (code === 255) { var v1 = r.u8(pos.p++, w); return v1 + 253; }
    if (code === 254) { var v2 = r.u8(pos.p++, w); return v2 + 506; }
    return code;
  }

  // ---------------------------------------------------------------- sfnt directory
  function readSfntTables(u8, offset) {
    var r = new Reader(u8);
    r.need(offset, 12, 'font header');
    var flavor = r.tag(offset, 'font header');
    var numTables = r.u16(offset + 4, 'font header');
    if (numTables === 0 || numTables > 4096) throw FontError('Font header has an invalid table count (' + numTables + ').', 'INVALID_FONT');
    r.need(offset + 12, numTables * 16, 'table directory');
    var tables = {};
    var warnings = [];
    for (var i = 0; i < numTables; i++) {
      var o = offset + 12 + i * 16;
      var tag = r.tag(o, 'table directory');
      var toff = r.u32(o + 8, 'table directory');
      var tlen = r.u32(o + 12, 'table directory');
      if (toff > u8.length || toff + tlen > u8.length) {
        if (tag === 'cmap' || tag === 'name' || tag === 'head' || tag === 'maxp') throw FontError('Table "' + tag + '" lies outside the file (truncated or corrupt font).', 'TRUNCATED');
        warnings.push('Table "' + tag + '" lies outside the file and was ignored.');
        tlen = Math.max(0, u8.length - Math.min(toff, u8.length));
        toff = Math.min(toff, u8.length);
      }
      if (!(tag in tables)) tables[tag] = u8.subarray(toff, toff + tlen);
    }
    return { flavor: flavor, tables: tables, warnings: warnings };
  }

  // ---------------------------------------------------------------- table parsers
  function parseHead(d) {
    if (!d) return null;
    var r = new Reader(d);
    return {
      unitsPerEm: r.u16(18, 'head table'),
      xMin: r.i16(36, 'head table'), yMin: r.i16(38, 'head table'), xMax: r.i16(40, 'head table'), yMax: r.i16(42, 'head table'),
      macStyle: r.u16(44, 'head table'),
      indexToLocFormat: r.i16(50, 'head table'),
      glyphDataFormat: r.i16(52, 'head table')
    };
  }
  function parseHhea(d) {
    if (!d) return null;
    var r = new Reader(d);
    return { ascender: r.i16(4, 'hhea table'), descender: r.i16(6, 'hhea table'), lineGap: r.i16(8, 'hhea table'), advanceWidthMax: r.u16(10, 'hhea table'), numberOfHMetrics: r.u16(34, 'hhea table') };
  }
  function parseMaxp(d) {
    if (!d) return null;
    var r = new Reader(d);
    return { version: r.u32(0, 'maxp table'), numGlyphs: r.u16(4, 'maxp table') };
  }
  function fixed(r, o, w) { return r.i32(o, w) / 65536; }
  function parsePost(d) {
    if (!d) return null;
    var r = new Reader(d);
    var v = r.u32(0, 'post table');
    return { format: (v >>> 16) + ((v & 0xffff) / 65536) * (v === 0x00025000 ? 0 : 1) * 0 + (v === 0x00025000 ? 0.5 : 0), formatRaw: v, italicAngle: fixed(r, 4, 'post table'), underlinePosition: r.i16(8, 'post table'), underlineThickness: r.i16(10, 'post table'), isFixedPitch: r.u32(12, 'post table') !== 0 };
  }
  function parseOS2(d) {
    if (!d) return null;
    var r = new Reader(d);
    var version = r.u16(0, 'OS/2 table');
    var o = {
      version: version,
      xAvgCharWidth: r.i16(2, 'OS/2 table'),
      usWeightClass: r.u16(4, 'OS/2 table'),
      usWidthClass: r.u16(6, 'OS/2 table'),
      fsType: r.u16(8, 'OS/2 table'),
      sTypoAscender: r.i16(68, 'OS/2 table'),
      sTypoDescender: r.i16(70, 'OS/2 table'),
      sTypoLineGap: r.i16(72, 'OS/2 table'),
      usWinAscent: r.u16(74, 'OS/2 table'),
      usWinDescent: r.u16(76, 'OS/2 table'),
      fsSelection: r.u16(62, 'OS/2 table'),
      achVendID: r.tag(58, 'OS/2 table').replace(/\0/g, ' ').trim()
    };
    if (d.length >= 86) { o.usFirstCharIndex = r.u16(64, 'OS/2 table'); o.usLastCharIndex = r.u16(66, 'OS/2 table'); }
    if (version >= 2 && d.length >= 96) { o.sxHeight = r.i16(86, 'OS/2 table'); o.sCapHeight = r.i16(88, 'OS/2 table'); o.usDefaultChar = r.u16(90, 'OS/2 table'); o.usBreakChar = r.u16(92, 'OS/2 table'); }
    o.embedding = embeddingText(o.fsType);
    return o;
  }
  function embeddingText(fsType) {
    var bits = fsType & 0x000f;
    var s;
    if (bits === 0) s = 'Installable embedding allowed';
    else if (bits & 2) s = 'Restricted license embedding (preview & print only)';
    else if (bits & 4) s = 'Preview & print embedding allowed';
    else if (bits & 8) s = 'Editable embedding allowed';
    else s = 'Installable embedding allowed';
    if (fsType & 0x0100) s += '; no subsetting';
    if (fsType & 0x0200) s += '; bitmap embedding only';
    return s;
  }

  var MAC_ROMAN_HIGH = '\u00C4\u00C5\u00C7\u00C9\u00D1\u00D6\u00DC\u00E1\u00E0\u00E2\u00E4\u00E3\u00E5\u00E7\u00E9\u00E8\u00EA\u00EB\u00ED\u00EC\u00EE\u00EF\u00F1\u00F3\u00F2\u00F4\u00F6\u00F5\u00FA\u00F9\u00FB\u00FC\u2020\u00B0\u00A2\u00A3\u00A7\u2022\u00B6\u00DF\u00AE\u00A9\u2122\u00B4\u00A8\u2260\u00C6\u00D8\u221E\u00B1\u2264\u2265\u00A5\u00B5\u2202\u2211\u220F\u03C0\u222B\u00AA\u00BA\u03A9\u00E6\u00F8\u00BF\u00A1\u00AC\u221A\u0192\u2248\u2206\u00AB\u00BB\u2026\u00A0\u00C0\u00C3\u00D5\u0152\u0153\u2013\u2014\u201C\u201D\u2018\u2019\u00F7\u25CA\u00FF\u0178\u2044\u20AC\u2039\u203A\uFB01\uFB02\u2021\u00B7\u201A\u201E\u2030\u00C2\u00CA\u00C1\u00CB\u00C8\u00CD\u00CE\u00CF\u00CC\u00D3\u00D4\uF8FF\u00D2\u00DA\u00DB\u00D9\u0131\u02C6\u02DC\u00AF\u02D8\u02D9\u02DA\u00B8\u02DD\u02DB\u02C7';
  function decodeName(bytes, platformID, platEncID) {
    var s = '', i;
    if (platformID === 0 || platformID === 3) {
      for (i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
      return s;
    }
    if (platformID === 1 && platEncID === 0) {
      for (i = 0; i < bytes.length; i++) s += bytes[i] < 128 ? String.fromCharCode(bytes[i]) : MAC_ROMAN_HIGH.charAt(bytes[i] - 128);
      return s;
    }
    for (i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }
  function parseName(d) {
    var out = { records: [] };
    if (!d) return out;
    var r = new Reader(d);
    var format = r.u16(0, 'name table');
    var count = r.u16(2, 'name table');
    var stringOffset = r.u16(4, 'name table');
    var best = {};
    for (var i = 0; i < count; i++) {
      var o = 6 + i * 12;
      if (o + 12 > d.length) break;
      var pid = r.u16(o), eid = r.u16(o + 2), lid = r.u16(o + 4), nid = r.u16(o + 6), len = r.u16(o + 8), off = r.u16(o + 10);
      var start = stringOffset + off;
      if (start + len > d.length) continue;
      var str = decodeName(d.subarray(start, start + len), pid, eid).replace(/\0/g, '').trim();
      if (!str) continue;
      var score = 0;
      if (pid === 3 && eid === 1 && lid === 0x409) score = 5;
      else if (pid === 3 && (eid === 1 || eid === 10)) score = 4;
      else if (pid === 0) score = 3;
      else if (pid === 1 && eid === 0 && lid === 0) score = 2;
      else score = 1;
      out.records.push({ platformID: pid, encodingID: eid, languageID: lid, nameID: nid, value: str });
      if (!best[nid] || best[nid].score < score) best[nid] = { score: score, value: str };
    }
    function g(id) { return best[id] ? best[id].value : null; }
    out.copyright = g(0); out.family = g(1); out.subfamily = g(2); out.uniqueID = g(3); out.fullName = g(4);
    out.version = g(5); out.postscriptName = g(6); out.trademark = g(7); out.manufacturer = g(8); out.designer = g(9);
    out.description = g(10); out.vendorURL = g(11); out.license = g(13); out.licenseURL = g(14);
    out.typographicFamily = g(16); out.typographicSubfamily = g(17);
    out.format = format;
    return out;
  }

  // ---------------------------------------------------------------- cmap
  function parseCmapTable(d, warnings) {
    var r = new Reader(d);
    var version = r.u16(0, 'cmap table');
    var numTables = r.u16(2, 'cmap table');
    var subtables = [];
    for (var i = 0; i < numTables; i++) {
      var o = 4 + i * 8;
      if (o + 8 > d.length) { warnings.push('cmap encoding records are truncated; stopped after ' + i + ' record(s).'); break; }
      var pid = r.u16(o), eid = r.u16(o + 2), off = r.u32(o + 4);
      if (off + 2 > d.length) { warnings.push('cmap subtable at offset ' + off + ' lies outside the cmap table; skipped.'); continue; }
      var fmt = r.u16(off, 'cmap subtable');
      var st = { platformID: pid, platEncID: eid, format: fmt, offset: off, map: null, language: null };
      try {
        if (fmt === 0) st.map = parseCmap0(d, off, st);
        else if (fmt === 4) st.map = parseCmap4(d, off, st);
        else if (fmt === 6) st.map = parseCmap6(d, off, st);
        else if (fmt === 12 || fmt === 13) st.map = parseCmap12(d, off, st, fmt);
        else st.unsupported = true;
      } catch (e) {
        if (e.name !== 'FontError') throw e;
        warnings.push('cmap subtable (platform ' + pid + ', encoding ' + eid + ', format ' + fmt + ') could not be read: ' + e.message);
        st.map = null;
      }
      subtables.push(st);
    }
    return { version: version, subtables: subtables };
  }
  function parseCmap0(d, off, st) {
    var r = new Reader(d);
    var len = r.u16(off + 2, 'cmap format 0');
    st.language = r.u16(off + 4, 'cmap format 0');
    r.need(off + 6, 256, 'cmap format 0 glyph array');
    var m = new Map();
    for (var c = 0; c < 256; c++) { var g = d[off + 6 + c]; if (g) m.set(c, g); }
    return m;
  }
  function parseCmap4(d, off, st) {
    var r = new Reader(d);
    var len = r.u16(off + 2, 'cmap format 4');
    st.language = r.u16(off + 4, 'cmap format 4');
    var segCount = r.u16(off + 6, 'cmap format 4') >> 1;
    var endO = off + 14, startO = endO + segCount * 2 + 2, deltaO = startO + segCount * 2, rangeO = deltaO + segCount * 2;
    r.need(rangeO, segCount * 2, 'cmap format 4 segments');
    var limit = Math.min(d.length, len ? off + len : d.length);
    var m = new Map();
    for (var s = 0; s < segCount; s++) {
      var end = r.u16(endO + s * 2), start = r.u16(startO + s * 2);
      var delta = r.i16(deltaO + s * 2), range = r.u16(rangeO + s * 2);
      if (start > end) continue;
      for (var c = start; c <= end; c++) {
        if (c === 0xffff && start === 0xffff) continue;
        var g;
        if (range === 0) g = (c + delta) & 0xffff;
        else {
          var gi = rangeO + s * 2 + range + (c - start) * 2;
          if (gi + 2 > limit) continue;
          g = (d[gi] << 8) | d[gi + 1];
          if (g !== 0) g = (g + delta) & 0xffff;
        }
        if (g !== 0) m.set(c, g);
        else m.delete(c);
      }
    }
    return m;
  }
  function parseCmap6(d, off, st) {
    var r = new Reader(d);
    st.language = r.u16(off + 4, 'cmap format 6');
    var first = r.u16(off + 6, 'cmap format 6'), count = r.u16(off + 8, 'cmap format 6');
    r.need(off + 10, count * 2, 'cmap format 6 glyph array');
    var m = new Map();
    for (var i = 0; i < count; i++) { var g = r.u16(off + 10 + i * 2); if (g) m.set(first + i, g); }
    return m;
  }
  function parseCmap12(d, off, st, fmt) {
    var r = new Reader(d);
    st.language = r.u32(off + 4, 'cmap format 12');
    var nGroups = r.u32(off + 12, 'cmap format 12');
    if (nGroups > 1000000) throw FontError('cmap format ' + fmt + ' declares too many groups.', 'INVALID_CMAP');
    r.need(off + 16, nGroups * 12, 'cmap format ' + fmt + ' groups');
    var m = new Map();
    for (var i = 0; i < nGroups; i++) {
      var o = off + 16 + i * 12;
      var start = r.u32(o), end = r.u32(o + 4), sg = r.u32(o + 8);
      if (end < start) continue;
      if (end - start > 0x110000) throw FontError('cmap format ' + fmt + ' group is too large.', 'INVALID_CMAP');
      for (var c = start; c <= end; c++) {
        if (c > 0x10ffff) break;
        var g = fmt === 13 ? sg : sg + (c - start);
        if (g !== 0) m.set(c, g); else m.delete(c);
      }
    }
    return m;
  }
  var CMAP_PREFERENCE = [[3, 10], [0, 6], [0, 4], [3, 1], [0, 3], [0, 2], [0, 1], [0, 0]];
  function chooseCmap(subtables) {
    for (var p = 0; p < CMAP_PREFERENCE.length; p++) {
      for (var i = 0; i < subtables.length; i++) {
        var st = subtables[i];
        if (st.platformID === CMAP_PREFERENCE[p][0] && st.platEncID === CMAP_PREFERENCE[p][1] && st.map) return st;
      }
    }
    // symbol cmap (3,0): map 0xF000-0xF0FF to 0x0000-0x00FF like fontTools does when nothing better exists
    for (var j = 0; j < subtables.length; j++) {
      var s = subtables[j];
      if (s.platformID === 3 && s.platEncID === 0 && s.map) {
        var m = new Map();
        s.map.forEach(function (g, c) { m.set(c >= 0xf000 && c <= 0xf0ff ? c - 0xf000 : c, g); });
        return { platformID: s.platformID, platEncID: s.platEncID, format: s.format, map: m, symbol: true };
      }
    }
    for (var k = 0; k < subtables.length; k++) if (subtables[k].map) return subtables[k];
    return null;
  }

  // ---------------------------------------------------------------- language character sets
  var BASIC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  function chars(s) { return Array.from(s); }
  // Language definitions: extra = letters beyond basic Latin that the language needs (both cases).
  var LANGUAGES = [
    { id: 'en', name: 'English', extra: '' },
    { id: 'de', name: 'German', extra: '\u00C4\u00D6\u00DC\u00E4\u00F6\u00FC\u00DF' },
    { id: 'fr', name: 'French', extra: '\u00C0\u00C2\u00C6\u00C7\u00C8\u00C9\u00CA\u00CB\u00CE\u00CF\u00D4\u0152\u00D9\u00DB\u00DC\u0178\u00E0\u00E2\u00E6\u00E7\u00E8\u00E9\u00EA\u00EB\u00EE\u00EF\u00F4\u0153\u00F9\u00FB\u00FC\u00FF' },
    { id: 'es', name: 'Spanish', extra: '\u00C1\u00C9\u00CD\u00D1\u00D3\u00DA\u00DC\u00E1\u00E9\u00ED\u00F1\u00F3\u00FA\u00FC\u00A1\u00BF' },
    { id: 'it', name: 'Italian', extra: '\u00C0\u00C8\u00C9\u00CC\u00CD\u00CE\u00D2\u00D3\u00D9\u00DA\u00E0\u00E8\u00E9\u00EC\u00ED\u00EE\u00F2\u00F3\u00F9\u00FA' },
    { id: 'pt', name: 'Portuguese', extra: '\u00C0\u00C1\u00C2\u00C3\u00C7\u00C9\u00CA\u00CD\u00D3\u00D4\u00D5\u00DA\u00DC\u00E0\u00E1\u00E2\u00E3\u00E7\u00E9\u00EA\u00ED\u00F3\u00F4\u00F5\u00FA\u00FC' },
    { id: 'nl', name: 'Dutch', extra: '\u00C9\u00CB\u00CF\u00D6\u00DC\u00E9\u00EB\u00EF\u00F6\u00FC' },
    { id: 'ca', name: 'Catalan', extra: '\u00C0\u00C7\u00C8\u00C9\u00CD\u00CF\u00D2\u00D3\u00DA\u00DC\u00E0\u00E7\u00E8\u00E9\u00ED\u00EF\u00F2\u00F3\u00FA\u00FC\u00B7' },
    { id: 'gl', name: 'Galician', extra: '\u00C1\u00C9\u00CD\u00D1\u00D3\u00DA\u00DC\u00E1\u00E9\u00ED\u00F1\u00F3\u00FA\u00FC' },
    { id: 'eu', name: 'Basque', extra: '\u00D1\u00F1\u00C7\u00E7\u00DC\u00FC' },
    { id: 'da', name: 'Danish', extra: '\u00C6\u00D8\u00C5\u00E6\u00F8\u00E5' },
    { id: 'no', name: 'Norwegian', extra: '\u00C6\u00D8\u00C5\u00E6\u00F8\u00E5\u00C9\u00E9' },
    { id: 'sv', name: 'Swedish', extra: '\u00C5\u00C4\u00D6\u00E5\u00E4\u00F6\u00C9\u00E9' },
    { id: 'fi', name: 'Finnish', extra: '\u00C4\u00D6\u00E4\u00F6\u00C5\u00E5\u0160\u0161\u017D\u017E' },
    { id: 'is', name: 'Icelandic', extra: '\u00C1\u00D0\u00C9\u00CD\u00D3\u00DA\u00DD\u00DE\u00C6\u00D6\u00E1\u00F0\u00E9\u00ED\u00F3\u00FA\u00FD\u00FE\u00E6\u00F6' },
    { id: 'fo', name: 'Faroese', extra: '\u00C1\u00D0\u00CD\u00D3\u00DA\u00DD\u00C6\u00D8\u00E1\u00F0\u00ED\u00F3\u00FA\u00FD\u00E6\u00F8' },
    { id: 'ga', name: 'Irish', extra: '\u00C1\u00C9\u00CD\u00D3\u00DA\u00E1\u00E9\u00ED\u00F3\u00FA' },
    { id: 'cy', name: 'Welsh', extra: '\u00C2\u00CA\u00CE\u00D4\u00DB\u0174\u0176\u00E2\u00EA\u00EE\u00F4\u00FB\u0175\u0177\u00C0\u00C8\u00CC\u00D2\u00D9\u1E80\u1EF2\u00E0\u00E8\u00EC\u00F2\u00F9\u1E81\u1EF3\u00C4\u00CB\u00CF\u00D6\u00DC\u1E84\u0178\u00E4\u00EB\u00EF\u00F6\u00FC\u1E85\u00FF' },
    { id: 'pl', name: 'Polish', extra: '\u0104\u0106\u0118\u0141\u0143\u00D3\u015A\u0179\u017B\u0105\u0107\u0119\u0142\u0144\u00F3\u015B\u017A\u017C' },
    { id: 'cs', name: 'Czech', extra: '\u00C1\u010C\u010E\u00C9\u011A\u00CD\u0147\u00D3\u0158\u0160\u0164\u00DA\u016E\u00DD\u017D\u00E1\u010D\u010F\u00E9\u011B\u00ED\u0148\u00F3\u0159\u0161\u0165\u00FA\u016F\u00FD\u017E' },
    { id: 'sk', name: 'Slovak', extra: '\u00C1\u00C4\u010C\u010E\u00C9\u00CD\u0139\u013D\u0147\u00D3\u00D4\u0154\u0160\u0164\u00DA\u00DD\u017D\u00E1\u00E4\u010D\u010F\u00E9\u00ED\u013A\u013E\u0148\u00F3\u00F4\u0155\u0161\u0165\u00FA\u00FD\u017E' },
    { id: 'hu', name: 'Hungarian', extra: '\u00C1\u00C9\u00CD\u00D3\u00D6\u0150\u00DA\u00DC\u0170\u00E1\u00E9\u00ED\u00F3\u00F6\u0151\u00FA\u00FC\u0171' },
    { id: 'ro', name: 'Romanian (comma-below)', extra: '\u0102\u00C2\u00CE\u0218\u021A\u0103\u00E2\u00EE\u0219\u021B' },
    { id: 'hr', name: 'Croatian', extra: '\u010C\u0106\u0110\u0160\u017D\u010D\u0107\u0111\u0161\u017E' },
    { id: 'sl', name: 'Slovenian', extra: '\u010C\u0160\u017D\u010D\u0161\u017E' },
    { id: 'bs', name: 'Bosnian', extra: '\u010C\u0106\u0110\u0160\u017D\u010D\u0107\u0111\u0161\u017E' },
    { id: 'sr-Latn', name: 'Serbian (Latin)', extra: '\u010C\u0106\u0110\u0160\u017D\u010D\u0107\u0111\u0161\u017E' },
    { id: 'sq', name: 'Albanian', extra: '\u00C7\u00CB\u00E7\u00EB' },
    { id: 'lt', name: 'Lithuanian', extra: '\u0104\u010C\u0118\u0116\u012E\u0160\u0172\u016A\u017D\u0105\u010D\u0119\u0117\u012F\u0161\u0173\u016B\u017E' },
    { id: 'lv', name: 'Latvian', extra: '\u0100\u010C\u0112\u0122\u012A\u0136\u013B\u0145\u0160\u016A\u017D\u0101\u010D\u0113\u0123\u012B\u0137\u013C\u0146\u0161\u016B\u017E' },
    { id: 'et', name: 'Estonian', extra: '\u0160\u017D\u00D5\u00C4\u00D6\u00DC\u0161\u017E\u00F5\u00E4\u00F6\u00FC' },
    { id: 'tr', name: 'Turkish', extra: '\u00C7\u011E\u0130\u0131\u00D6\u015E\u00DC\u00E7\u011F\u00F6\u015F\u00FC' },
    { id: 'az', name: 'Azerbaijani', extra: '\u00C7\u018F\u011E\u0130\u0131\u00D6\u015E\u00DC\u00E7\u0259\u011F\u00F6\u015F\u00FC' },
    { id: 'mt', name: 'Maltese', extra: '\u010A\u0120\u0126\u017B\u010B\u0121\u0127\u017C' },
    { id: 'eo', name: 'Esperanto', extra: '\u0108\u011C\u0124\u0134\u015C\u016C\u0109\u011D\u0125\u0135\u015D\u016D' },
    { id: 'vi', name: 'Vietnamese', extra: vietnameseLetters() },
    { id: 'id', name: 'Indonesian', extra: '' },
    { id: 'ms', name: 'Malay', extra: '' },
    { id: 'tl', name: 'Filipino (Tagalog)', extra: '\u00D1\u00F1' },
    { id: 'sw', name: 'Swahili', extra: '' },
    { id: 'af', name: 'Afrikaans', extra: '\u00C1\u00C9\u00CD\u00D3\u00DA\u00DD\u00C8\u00CA\u00CB\u00CF\u00D4\u00D6\u00DB\u00DC\u00E1\u00E9\u00ED\u00F3\u00FA\u00FD\u00E8\u00EA\u00EB\u00EF\u00F4\u00F6\u00FB\u00FC' }
  ];
  function vietnameseLetters() {
    // Base vowels with all diacritics used in Vietnamese, plus the modified letters.
    var groups = [
      'A\u00C0\u00C1\u1EA2\u00C3\u1EA0', 'a\u00E0\u00E1\u1EA3\u00E3\u1EA1',
      '\u0102\u1EB0\u1EAE\u1EB2\u1EB4\u1EB6', '\u0103\u1EB1\u1EAF\u1EB3\u1EB5\u1EB7',
      '\u00C2\u1EA6\u1EA4\u1EA8\u1EAA\u1EAC', '\u00E2\u1EA7\u1EA5\u1EA9\u1EAB\u1EAD',
      'E\u00C8\u00C9\u1EBA\u1EBC\u1EB8', 'e\u00E8\u00E9\u1EBB\u1EBD\u1EB9',
      '\u00CA\u1EC0\u1EBE\u1EC2\u1EC4\u1EC6', '\u00EA\u1EC1\u1EBF\u1EC3\u1EC5\u1EC7',
      'I\u00CC\u00CD\u1EC8\u0128\u1ECA', 'i\u00EC\u00ED\u1EC9\u0129\u1ECB',
      'O\u00D2\u00D3\u1ECE\u00D5\u1ECC', 'o\u00F2\u00F3\u1ECF\u00F5\u1ECD',
      '\u00D4\u1ED2\u1ED0\u1ED4\u1ED6\u1ED8', '\u00F4\u1ED3\u1ED1\u1ED5\u1ED7\u1ED9',
      '\u01A0\u1EDC\u1EDA\u1EDE\u1EE0\u1EE2', '\u01A1\u1EDD\u1EDB\u1EDF\u1EE1\u1EE3',
      'U\u00D9\u00DA\u1EE6\u0168\u1EE4', 'u\u00F9\u00FA\u1EE7\u0169\u1EE5',
      '\u01AF\u1EEA\u1EE8\u1EEC\u1EEE\u1EF0', '\u01B0\u1EEB\u1EE9\u1EED\u1EEF\u1EF1',
      'Y\u1EF2\u00DD\u1EF6\u1EF8\u1EF4', 'y\u1EF3\u00FD\u1EF7\u1EF9\u1EF5',
      '\u0110\u0111'
    ];
    return groups.join('');
  }
  function range(a, b) { var s = ''; for (var c = a; c <= b; c++) s += cpChar(c); return s; }
  var BLOCKS = [
    { id: 'basic-latin', name: 'Basic Latin (U+0020\u2013U+007E)', chars: range(0x20, 0x7e) },
    { id: 'latin-1', name: 'Latin-1 Supplement (U+00A0\u2013U+00FF)', chars: range(0xa0, 0xff) },
    { id: 'currency', name: 'Currency signs', chars: '$\u00A2\u00A3\u00A4\u00A5\u20AC\u20AB\u20B9\u20A9\u20BA\u20BD\u20B4\u20BF\u20AA\u20A6\u20B1\u0E3F\u20A1' },
    { id: 'punctuation', name: 'Punctuation & typography', chars: '\u2010\u2011\u2012\u2013\u2014\u2015\u2018\u2019\u201A\u201C\u201D\u201E\u2020\u2021\u2022\u2026\u2030\u2032\u2033\u2039\u203A\u00AB\u00BB\u00B7\u2044\u00A0' },
    { id: 'symbols', name: 'Common symbols', chars: '\u00A9\u00AE\u2122\u2116\u00B0\u00B1\u00D7\u00F7\u2248\u2260\u2264\u2265\u221E\u221A\u2713\u2717\u2605\u2606\u00A7\u00B6' },
    { id: 'arrows', name: 'Arrows', chars: '\u2190\u2191\u2192\u2193\u2194\u2195\u21D0\u21D2\u21D4\u21A9\u21AA\u27A1\u2B05\u2B06\u2B07' }
  ];

  function uniqueCps(str) {
    var seen = {}, out = [];
    chars(str).forEach(function (ch) { var cp = ch.codePointAt(0); if (!seen[cp]) { seen[cp] = 1; out.push(cp); } });
    return out;
  }
  function languageSets() {
    return LANGUAGES.map(function (l) { return { id: l.id, name: l.name, cps: uniqueCps(BASIC + l.extra) }; });
  }
  function blockSets() {
    return BLOCKS.map(function (b) { return { id: b.id, name: b.name, cps: uniqueCps(b.chars) }; });
  }

  function resolveSelection(list, available, kind) {
    if (!list || !list.length || (list.length === 1 && String(list[0]).toLowerCase() === 'all')) return available;
    var byKey = {};
    available.forEach(function (a) { byKey[a.id.toLowerCase()] = a; byKey[a.name.toLowerCase()] = a; });
    var out = [], seen = {};
    list.forEach(function (x) {
      String(x).split(',').forEach(function (part) {
        var k = part.trim().toLowerCase();
        if (!k) return;
        if (k === 'all') { available.forEach(function (a) { if (!seen[a.id]) { seen[a.id] = 1; out.push(a); } }); return; }
        var a = byKey[k];
        if (!a) throw FontError('Unknown ' + kind + ' "' + part.trim() + '". Use --list-languages to see the available codes.', 'UNKNOWN_LANGUAGE');
        if (!seen[a.id]) { seen[a.id] = 1; out.push(a); }
      });
    });
    return out;
  }

  function checkSet(set, cmap) {
    var missing = [], covered = 0;
    set.cps.forEach(function (cp) {
      if (cmap.has(cp)) covered++;
      else missing.push({ char: cpChar(cp), codePoint: hex4(cp), cp: cp });
    });
    return { id: set.id, name: set.name, covered: covered, total: set.cps.length, missingCount: missing.length, complete: missing.length === 0, percent: set.cps.length ? Math.round(covered * 1000 / set.cps.length) / 10 : 100, missing: missing };
  }

  // ---------------------------------------------------------------- main parse
  async function loadTables(input, options) {
    options = options || {};
    var u8 = toU8(input);
    var container = detectContainer(u8);
    var warnings = [];
    var flavor, tables, collectionInfo = null, fontIndex = 0;
    if (container === 'woff') {
      var w = await unwrapWoff(u8);
      flavor = w.flavor; tables = w.tables;
    } else if (container === 'woff2') {
      var w2 = await unwrapWoff2(u8);
      flavor = w2.flavor; tables = w2.tables;
      if (w2.collection) {
        fontIndex = options.fontIndex || 0;
        if (fontIndex < 0 || fontIndex >= w2.collection.numFonts) throw FontError('Font index ' + fontIndex + ' is out of range; the collection has ' + w2.collection.numFonts + ' fonts.', 'BAD_INDEX');
        tables = w2.collection.fonts[fontIndex];
        collectionInfo = { numFonts: w2.collection.numFonts, fontIndex: fontIndex };
      }
    } else if (container === 'ttc') {
      var r = new Reader(u8);
      r.need(0, 12, 'TTC header');
      var numFonts = r.u32(8, 'TTC header');
      if (numFonts === 0 || numFonts > 4096) throw FontError('TTC header has an invalid font count.', 'INVALID_FONT');
      fontIndex = options.fontIndex || 0;
      if (fontIndex < 0 || fontIndex >= numFonts) throw FontError('Font index ' + fontIndex + ' is out of range; the collection has ' + numFonts + ' fonts.', 'BAD_INDEX');
      r.need(12, numFonts * 4, 'TTC offsets');
      var off = r.u32(12 + fontIndex * 4, 'TTC offsets');
      var s = readSfntTables(u8, off);
      flavor = s.flavor; tables = s.tables; warnings = s.warnings;
      collectionInfo = { numFonts: numFonts, fontIndex: fontIndex };
    } else {
      var sf = readSfntTables(u8, 0);
      flavor = sf.flavor; tables = sf.tables; warnings = sf.warnings;
    }
    return { u8: u8, container: container, flavor: flavor, tables: tables, warnings: warnings, collection: collectionInfo };
  }

  function outlineType(tables, flavor) {
    if (tables['glyf']) return 'TrueType (glyf)';
    if (tables['CFF ']) return 'CFF';
    if (tables['CFF2']) return 'CFF2';
    if (tables['CBDT'] || tables['CBLC']) return 'bitmap (CBDT/CBLC)';
    if (tables['sbix']) return 'bitmap (sbix)';
    if (tables['SVG ']) return 'SVG';
    return flavor === 'OTTO' ? 'CFF' : 'unknown';
  }

  function weightName(w) {
    var names = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };
    return names[w] || String(w);
  }

  /**
   * Inspect a font. input: ArrayBuffer | Uint8Array. options: { fileName, fileSize, languages: [ids], blocks: [ids]|false, fontIndex }
   * Resolves to a report object. Rejects with FontError (err.name === 'FontError') for invalid input.
   */
  async function inspect(input, options) {
    options = options || {};
    var L = await loadTables(input, options);
    var t = L.tables, warnings = L.warnings.slice();
    if (!t.cmap) throw FontError('The font has no "cmap" table, so its character coverage cannot be determined.', 'NO_CMAP');
    var cmapInfo = parseCmapTable(t.cmap, warnings);
    var chosen = chooseCmap(cmapInfo.subtables);
    if (!chosen) throw FontError('The font has no readable Unicode cmap subtable (formats 0, 4, 6, 12 or 13).', 'NO_UNICODE_CMAP');
    if (chosen.symbol) warnings.push('Only a symbol cmap (platform 3, encoding 0) was found; characters in the U+F000\u2013U+F0FF range are reported as U+0000\u2013U+00FF.');
    var cmap = chosen.map;

    var head = safe(function () { return parseHead(t.head); }, warnings, 'head');
    var hhea = safe(function () { return parseHhea(t.hhea); }, warnings, 'hhea');
    var maxp = safe(function () { return parseMaxp(t.maxp); }, warnings, 'maxp');
    var os2 = safe(function () { return parseOS2(t['OS/2']); }, warnings, 'OS/2');
    var post = safe(function () { return parsePost(t.post); }, warnings, 'post');
    var name = safe(function () { return parseName(t.name); }, warnings, 'name') || { records: [] };
    ['head', 'maxp', 'hhea', 'name'].forEach(function (n) { if (!t[n]) warnings.push('The font has no "' + n + '" table.'); });

    var cps = Array.from(cmap.keys()).sort(function (a, b) { return a - b; });
    var glyphIds = {};
    cmap.forEach(function (g) { glyphIds[g] = 1; });

    var langs = resolveSelection(options.languages, languageSets(), 'language');
    var blocks = options.blocks === false ? [] : resolveSelection(options.blocks, blockSets(), 'block');

    var langResults = langs.map(function (s) { return checkSet(s, cmap); });
    var blockResults = blocks.map(function (s) { return checkSet(s, cmap); });

    var flavorName = L.flavor === 'OTTO' ? 'OTTO (OpenType with CFF outlines)' : L.flavor === 'true' ? 'true (TrueType)' : 'TrueType';
    var containerNames = { ttf: 'TTF', otf: 'OTF', ttc: 'TTC (TrueType Collection)', woff: 'WOFF', woff2: 'WOFF2' };

    var isItalic = !!(os2 && (os2.fsSelection & 1)) || !!(head && (head.macStyle & 2));
    var isBold = !!(os2 && (os2.fsSelection & 32)) || !!(head && (head.macStyle & 1));

    var report = {
      tool: 'quillbit-font-inspector',
      version: VERSION,
      file: { name: options.fileName || null, size: options.fileSize != null ? options.fileSize : L.u8.length },
      font: {
        container: containerNames[L.container],
        sfntFlavor: flavorName,
        outlines: outlineType(t, L.flavor),
        collection: L.collection,
        family: name.typographicFamily || name.family || null,
        subfamily: name.typographicSubfamily || name.subfamily || null,
        nameFamily: name.family || null,
        nameSubfamily: name.subfamily || null,
        fullName: name.fullName || null,
        postscriptName: name.postscriptName || null,
        version: name.version || null,
        copyright: name.copyright || null,
        license: name.license || null,
        manufacturer: name.manufacturer || null,
        designer: name.designer || null,
        unitsPerEm: head ? head.unitsPerEm : null,
        glyphCount: maxp ? maxp.numGlyphs : null,
        mappedCharacters: cps.length,
        mappedGlyphs: Object.keys(glyphIds).length,
        weightClass: os2 ? os2.usWeightClass : null,
        weightName: os2 ? weightName(os2.usWeightClass) : null,
        widthClass: os2 ? os2.usWidthClass : null,
        bold: isBold,
        italic: isItalic,
        fixedPitch: post ? post.isFixedPitch : null,
        italicAngle: post ? post.italicAngle : null,
        embedding: os2 ? os2.embedding : null,
        vendorID: os2 ? os2.achVendID : null,
        metrics: {
          hheaAscender: hhea ? hhea.ascender : null,
          hheaDescender: hhea ? hhea.descender : null,
          hheaLineGap: hhea ? hhea.lineGap : null,
          typoAscender: os2 ? os2.sTypoAscender : null,
          typoDescender: os2 ? os2.sTypoDescender : null,
          typoLineGap: os2 ? os2.sTypoLineGap : null,
          winAscent: os2 ? os2.usWinAscent : null,
          winDescent: os2 ? os2.usWinDescent : null,
          xHeight: os2 && os2.sxHeight != null ? os2.sxHeight : null,
          capHeight: os2 && os2.sCapHeight != null ? os2.sCapHeight : null,
          underlinePosition: post ? post.underlinePosition : null,
          underlineThickness: post ? post.underlineThickness : null,
          boundingBox: head ? { xMin: head.xMin, yMin: head.yMin, xMax: head.xMax, yMax: head.yMax } : null
        },
        tables: Object.keys(t).sort(),
        cmap: {
          used: { platformID: chosen.platformID, platEncID: chosen.platEncID, format: chosen.format },
          subtables: cmapInfo.subtables.map(function (s) { return { platformID: s.platformID, platEncID: s.platEncID, format: s.format, entries: s.map ? s.map.size : null }; })
        }
      },
      summary: {
        languagesChecked: langResults.length,
        languagesComplete: langResults.filter(function (l) { return l.complete; }).length,
        blocksChecked: blockResults.length,
        blocksComplete: blockResults.filter(function (b) { return b.complete; }).length
      },
      languages: langResults,
      blocks: blockResults,
      characters: cps,
      warnings: warnings
    };
    return report;
  }
  function safe(fn, warnings, what) {
    try { return fn(); }
    catch (e) { if (e.name !== 'FontError') throw e; warnings.push('Could not read the "' + what + '" table: ' + e.message); return null; }
  }

  /** Return the sorted list of Unicode code points mapped by the font (for glyph grids). */
  async function codepoints(input, options) {
    var rep = await inspect(input, Object.assign({}, options || {}, { languages: ['en'], blocks: false }));
    return rep.characters;
  }

  // ---------------------------------------------------------------- report formatting
  function csvCell(v) {
    if (v == null) return '';
    var s = String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(report) {
    var rows = [['type', 'id', 'name', 'covered', 'total', 'missing_count', 'complete', 'percent', 'missing_characters', 'missing_code_points']];
    function add(type, r) {
      rows.push([type, r.id, r.name, r.covered, r.total, r.missingCount, r.complete ? 'yes' : 'no', r.percent.toFixed(1),
        r.missing.map(function (m) { return m.char; }).join(' '), r.missing.map(function (m) { return m.codePoint; }).join(' ')]);
    }
    report.languages.forEach(function (r) { add('language', r); });
    report.blocks.forEach(function (r) { add('block', r); });
    return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n';
  }
  function toJSON(report) { return JSON.stringify(report, null, 2) + '\n'; }
  function pad(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }
  function padL(s, n) { s = String(s); while (s.length < n) s = ' ' + s; return s; }
  function toText(report, opts) {
    opts = opts || {};
    var f = report.font, out = [];
    out.push('Quillbit Font Inspector ' + report.version);
    out.push('File: ' + (report.file.name || '(buffer)') + ' (' + report.file.size + ' bytes)');
    out.push('Format: ' + f.container + ', outlines: ' + f.outlines + (f.collection ? ', collection font ' + (f.collection.fontIndex + 1) + ' of ' + f.collection.numFonts : ''));
    out.push('Family: ' + (f.family || '?') + '   Style: ' + (f.subfamily || '?') + (f.fullName ? '   Full name: ' + f.fullName : ''));
    out.push('Version: ' + (f.version || '?'));
    out.push('Glyphs: ' + (f.glyphCount == null ? '?' : f.glyphCount) + '   Mapped characters: ' + f.mappedCharacters + '   Units per em: ' + (f.unitsPerEm == null ? '?' : f.unitsPerEm));
    var m = f.metrics;
    out.push('Weight: ' + (f.weightClass == null ? '?' : f.weightClass + ' (' + f.weightName + ')') + '   Ascender/descender/line gap (hhea): ' + m.hheaAscender + '/' + m.hheaDescender + '/' + m.hheaLineGap + '   x-height/cap height: ' + (m.xHeight == null ? '?' : m.xHeight) + '/' + (m.capHeight == null ? '?' : m.capHeight));
    out.push('cmap used: platform ' + f.cmap.used.platformID + ', encoding ' + f.cmap.used.platEncID + ', format ' + f.cmap.used.format);
    out.push('');
    out.push('Languages: ' + report.summary.languagesComplete + ' of ' + report.summary.languagesChecked + ' fully covered');
    report.languages.forEach(function (l) {
      var line = '  ' + pad(l.id, 8) + pad(l.name, 24) + padL(l.covered + '/' + l.total, 8) + '  ' + padL(l.percent.toFixed(1) + '%', 7) + '  ' + (l.complete ? 'OK' : 'missing: ' + l.missing.map(function (x) { return x.char + ' ' + x.codePoint; }).join(', '));
      out.push(line);
    });
    if (report.blocks.length) {
      out.push('');
      out.push('Character blocks: ' + report.summary.blocksComplete + ' of ' + report.summary.blocksChecked + ' fully covered');
      report.blocks.forEach(function (l) {
        out.push('  ' + pad(l.id, 14) + pad(l.name, 38) + padL(l.covered + '/' + l.total, 8) + '  ' + padL(l.percent.toFixed(1) + '%', 7) + '  ' + (l.complete ? 'OK' : 'missing: ' + l.missing.map(function (x) { return x.char + ' ' + x.codePoint; }).join(', ')));
      });
    }
    if (report.warnings.length) { out.push(''); report.warnings.forEach(function (w) { out.push('Warning: ' + w); }); }
    return out.join('\n') + '\n';
  }

  function listLanguages() {
    return { languages: languageSets().map(function (s) { return { id: s.id, name: s.name, characters: s.cps.length }; }), blocks: blockSets().map(function (s) { return { id: s.id, name: s.name, characters: s.cps.length }; }) };
  }

  return {
    VERSION: VERSION,
    FontError: FontError,
    inspect: inspect,
    codepoints: codepoints,
    detectContainer: function (input) { return detectContainer(toU8(input)); },
    toCSV: toCSV,
    toJSON: toJSON,
    toText: toText,
    listLanguages: listLanguages,
    hex4: hex4
  };
});
