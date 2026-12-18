#!/usr/bin/env node
/* Unit tests for the Quillbit Font Inspector engine.
 * - synthetic fixtures (tests/fixtures, "Quillbit Test Sans") for every container/cmap format
 * - malformed input
 * - when run inside the moneybags workspace: the Quillbit Orbit family and Orbit Lite files, cross-checked with fontTools
 * - system fonts if present */
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
// engine lives in ../engine in the development tree and in ../ (package root) inside the release package
const F = require(fs.existsSync(path.join(__dirname, '..', 'engine', 'font-inspector-core.js')) ? '../engine/font-inspector-core.js' : '../font-inspector-core.js');

let pass = 0, fail = 0, skipped = 0;
function ok(cond, msg) { if (cond) { pass++; } else { fail++; console.log('FAIL ' + msg); } }
function eq(a, b, msg) { ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`); }
const FX = path.join(__dirname, 'fixtures');
const rd = p => new Uint8Array(fs.readFileSync(p));
async function throws(promise, re, msg) {
  try { await promise; ok(false, msg + ' (no error thrown)'); }
  catch (e) { ok(e.name === 'FontError' && re.test(e.message), `${msg} (got ${e.name}: ${e.message})`); }
}
const lang = (r, id) => r.languages.find(l => l.id === id);
const block = (r, id) => r.blocks.find(l => l.id === id);

(async () => {
  // ---------- language definitions
  const sets = F.listLanguages();
  ok(sets.languages.length >= 25, 'at least 25 languages defined');
  eq(sets.languages.length, 41, '41 languages defined');
  const vi = sets.languages.find(l => l.id === 'vi');
  eq(vi.characters, 196, 'Vietnamese set size (62 basic + 134 extra incl. base letters already counted once)');
  for (const id of ['tr', 'ro', 'pl', 'cs', 'cy', 'mt', 'az', 'lv', 'lt', 'et', 'is', 'sv', 'da', 'no', 'fi']) ok(sets.languages.some(l => l.id === id), 'language ' + id + ' present');

  // ---------- synthetic TTF (format 4)
  const basic = await F.inspect(rd(path.join(FX, 'test-basic.ttf')), { fileName: 'test-basic.ttf' });
  eq(basic.font.container, 'TTF', 'basic container');
  eq(basic.font.outlines, 'TrueType (glyf)', 'basic outlines');
  eq(basic.font.glyphCount, 96, 'basic glyph count');
  eq(basic.font.mappedCharacters, 95, 'basic mapped characters');
  eq(basic.font.family, 'Quillbit Test Sans', 'basic family');
  eq(basic.font.subfamily, 'Basic', 'basic subfamily');
  eq(basic.font.unitsPerEm, 1000, 'basic upem');
  eq(basic.font.metrics.hheaAscender, 800, 'basic ascender');
  eq(basic.font.metrics.xHeight, 500, 'basic x-height');
  eq(basic.font.cmap.used.format, 4, 'basic cmap format 4');
  eq(lang(basic, 'en').complete, true, 'basic covers English');
  eq(lang(basic, 'de').missing.map(m => m.codePoint), ['U+00C4', 'U+00D6', 'U+00DC', 'U+00E4', 'U+00F6', 'U+00FC', 'U+00DF'], 'basic German missing');
  eq(block(basic, 'basic-latin').complete, true, 'basic covers Basic Latin block');
  eq(block(basic, 'latin-1').covered, 0, 'basic has no Latin-1');

  // ---------- synthetic OTF (CFF)
  const lat = await F.inspect(rd(path.join(FX, 'test-latin1.otf')), { fileName: 'test-latin1.otf' });
  eq(lat.font.container, 'OTF', 'latin1 container');
  eq(lat.font.outlines, 'CFF', 'latin1 outlines CFF');
  eq(lat.font.glyphCount, 192, 'latin1 glyphs');
  eq(lat.font.mappedCharacters, 191, 'latin1 mapped');
  eq(block(lat, 'latin-1').complete, true, 'latin1 block complete');
  eq(lang(lat, 'de').complete, true, 'latin1 German complete');
  eq(lang(lat, 'tr').missing.map(m => m.char).join(''), '\u011E\u0130\u0131\u015E\u011F\u015F', 'latin1 Turkish missing letters');
  eq(lang(lat, 'ro').missing.map(m => m.codePoint), ['U+0102', 'U+0218', 'U+021A', 'U+0103', 'U+0219', 'U+021B'], 'latin1 Romanian comma-below missing');

  // ---------- WOFF
  const woff = await F.inspect(rd(path.join(FX, 'test-basic.woff')), { fileName: 'test-basic.woff' });
  eq(woff.font.container, 'WOFF', 'woff container');
  eq(woff.characters, basic.characters, 'woff cmap equals ttf cmap');
  eq(woff.font.family, basic.font.family, 'woff family');

  // ---------- WOFF2 (CFF)
  const w2 = await F.inspect(rd(path.join(FX, 'test-latin1.woff2')), { fileName: 'test-latin1.woff2' });
  eq(w2.font.container, 'WOFF2', 'woff2 container');
  eq(w2.font.outlines, 'CFF', 'woff2 CFF outlines detected');
  eq(w2.characters, lat.characters, 'woff2 cmap equals otf cmap');
  eq(w2.font.metrics, lat.font.metrics, 'woff2 metrics equal otf metrics');

  // ---------- format 12 with astral code points
  const astral = await F.inspect(rd(path.join(FX, 'test-astral.ttf')));
  eq(astral.font.cmap.used.format, 12, 'astral uses format 12');
  eq(astral.font.mappedCharacters, 100, 'astral mapped count');
  ok(astral.characters.includes(0x1f600) && astral.characters.includes(0x10000), 'astral code points present');
  eq(lang(astral, 'de').missing.map(m => m.codePoint), ['U+00D6', 'U+00DC', 'U+00E4', 'U+00FC', 'U+00DF'], 'astral German missing (Ä and ö present)');

  // ---------- collections
  const ttc0 = await F.inspect(rd(path.join(FX, 'test-collection.ttc')));
  const ttc1 = await F.inspect(rd(path.join(FX, 'test-collection.ttc')), { fontIndex: 1 });
  eq(ttc0.font.collection, { numFonts: 2, fontIndex: 0 }, 'ttc info');
  eq(ttc0.characters, basic.characters, 'ttc font 0 = basic');
  eq(ttc1.characters, astral.characters, 'ttc font 1 = astral');
  await throws(F.inspect(rd(path.join(FX, 'test-collection.ttc')), { fontIndex: 2 }), /out of range/, 'ttc bad index');
  const c2a = await F.inspect(rd(path.join(FX, 'test-collection.woff2')), { fontIndex: 1 });
  eq(c2a.font.collection, { numFonts: 2, fontIndex: 1 }, 'woff2 collection info');
  eq(c2a.characters, lat.characters, 'woff2 collection font 1 = latin1');

  // ---------- ArrayBuffer input & determinism
  const ab = fs.readFileSync(path.join(FX, 'test-basic.ttf'));
  const r1 = await F.inspect(ab.buffer.slice(ab.byteOffset, ab.byteOffset + ab.byteLength), { fileName: 'test-basic.ttf' });
  eq(F.toJSON(r1), F.toJSON(basic), 'ArrayBuffer input gives same report');
  const r2 = await F.inspect(rd(path.join(FX, 'test-basic.ttf')), { fileName: 'test-basic.ttf' });
  eq(F.toJSON(r2), F.toJSON(basic), 'deterministic report');

  // ---------- language selection
  const sel = await F.inspect(rd(path.join(FX, 'test-basic.ttf')), { languages: ['tr', 'Vietnamese'], blocks: false });
  eq(sel.languages.map(l => l.id), ['tr', 'vi'], 'language selection by code and name');
  eq(sel.blocks.length, 0, 'blocks disabled');
  const sel2 = await F.inspect(rd(path.join(FX, 'test-basic.ttf')), { languages: ['de,pl'], blocks: ['arrows'] });
  eq(sel2.languages.map(l => l.id), ['de', 'pl'], 'comma list');
  eq(sel2.blocks.map(l => l.id), ['arrows'], 'block selection');
  await throws(F.inspect(rd(path.join(FX, 'test-basic.ttf')), { languages: ['klingon'] }), /Unknown language/, 'unknown language');

  // ---------- CSV / JSON / text output
  const csv = F.toCSV(lat);
  const lines = csv.trim().split('\r\n');
  eq(lines.length, 1 + 41 + 6, 'csv row count');
  ok(lines[0].startsWith('type,id,name,covered,total'), 'csv header');
  ok(lines.some(l => l.startsWith('language,tr,Turkish,68,74,6,no,91.9,')), 'csv Turkish row');
  JSON.parse(F.toJSON(lat));
  ok(F.toText(lat).includes('Languages: 21 of 41 fully covered'), 'text summary');

  // ---------- malformed input
  await throws(F.inspect(new Uint8Array(0)), /empty/, 'empty file');
  await throws(F.inspect(new Uint8Array([1, 2])), /too small/, 'tiny file');
  await throws(F.inspect(new Uint8Array(Buffer.from('%PDF-1.7\n...'))), /PDF/, 'pdf file');
  await throws(F.inspect(new Uint8Array(Buffer.from('PK\u0003\u0004zipzipzip'))), /ZIP/, 'zip file');
  await throws(F.inspect(new Uint8Array(Buffer.from('<html><body>hi</body></html>'))), /Not a supported font/, 'html file');
  await throws(F.inspect(null), /No font data/, 'null input');
  const ttf = Buffer.from(fs.readFileSync(path.join(FX, 'test-basic.ttf')));
  await throws(F.inspect(new Uint8Array(ttf.subarray(0, 8))), /end of file|truncated/i, 'truncated header');
  // truncate inside table directory
  await throws(F.inspect(new Uint8Array(ttf.subarray(0, 40))), /table directory/, 'truncated directory');
  // corrupt cmap offset
  {
    const b = Buffer.from(ttf);
    const n = b.readUInt16BE(4);
    for (let i = 0; i < n; i++) { const o = 12 + i * 16; if (b.toString('latin1', o, o + 4) === 'cmap') b.writeUInt32BE(0xfffffff0, o + 8); }
    await throws(F.inspect(new Uint8Array(b)), /cmap.*outside the file/, 'cmap offset outside file');
  }
  // truncate so that cmap data is cut
  {
    const b = Buffer.from(ttf);
    const n = b.readUInt16BE(4);
    let cmapOff = 0, cmapLen = 0;
    for (let i = 0; i < n; i++) { const o = 12 + i * 16; if (b.toString('latin1', o, o + 4) === 'cmap') { cmapOff = b.readUInt32BE(o + 8); cmapLen = b.readUInt32BE(o + 12); } }
    const cut = new Uint8Array(b.subarray(0, cmapOff + 6));
    let res = null, err = null;
    try { res = await F.inspect(cut); } catch (e) { err = e; }
    ok(err ? err.name === 'FontError' : res.warnings.length > 0, 'cmap cut short gives FontError or warning');
  }
  // random bytes with TTF signature
  {
    const b = Buffer.alloc(200); b.writeUInt32BE(0x00010000, 0); b.writeUInt16BE(3, 4);
    for (let i = 12; i < 200; i++) b[i] = (i * 37) & 0xff;
    let err = null; try { await F.inspect(new Uint8Array(b)); } catch (e) { err = e; }
    ok(err && err.name === 'FontError', 'random data with sfnt signature rejected cleanly');
  }
  // corrupt WOFF compressed data
  {
    const b = Buffer.from(fs.readFileSync(path.join(FX, 'test-basic.woff')));
    for (let i = 64; i < b.length; i += 7) b[i] ^= 0xa5;
    let err = null; try { await F.inspect(new Uint8Array(b)); } catch (e) { err = e; }
    ok(err && err.name === 'FontError', 'corrupt woff rejected cleanly: ' + (err && err.message));
  }
  // corrupt WOFF2
  {
    const b = Buffer.from(fs.readFileSync(path.join(FX, 'test-latin1.woff2')));
    for (let i = 50; i < b.length; i += 5) b[i] ^= 0x5a;
    let err = null; try { await F.inspect(new Uint8Array(b)); } catch (e) { err = e; }
    ok(err && err.name === 'FontError', 'corrupt woff2 rejected cleanly: ' + (err && err.message));
  }
  // truncated WOFF header length
  {
    const b = Buffer.from(fs.readFileSync(path.join(FX, 'test-basic.woff')));
    await throws(F.inspect(new Uint8Array(b.subarray(0, b.length - 100))), /truncated/, 'truncated woff');
  }

  // ---------- Quillbit Orbit family + Lite (only in the moneybags workspace), cross-checked with fontTools
  const M = '/workspace/moneybags/fonts/quillbit-orbit';
  if (fs.existsSync(M)) {
    const orbit = [];
    for (const d of ['fonts/ttf', 'fonts/otf', 'fonts/woff2']) for (const f of fs.readdirSync(path.join(M, d)).sort()) orbit.push(path.join(M, d, f));
    const lite = fs.readdirSync(path.join(M, 'packages/lite-build')).sort().map(f => path.join(M, 'packages/lite-build', f));
    eq(orbit.length, 18, '18 Orbit files (6 styles x TTF/OTF/WOFF2)');
    eq(lite.length, 2, '2 Lite files (TTF + OTF)');
    const py = process.env.FONTTOOLS_PYTHON || '/workspace/moneybags/fonts/.venv/bin/python';
    const ref = JSON.parse(cp.execFileSync(py, [path.join(__dirname, 'fonttools_dump.py'), ...orbit, ...lite], { maxBuffer: 64 * 1024 * 1024 }).toString());
    let i = 0;
    for (const p of orbit.concat(lite)) {
      const r = await F.inspect(rd(p), { fileName: path.basename(p) });
      const ft = ref[i++];
      eq(r.characters, ft.codepoints, path.basename(path.dirname(p)) + '/' + path.basename(p) + ' cmap == fontTools');
      eq(r.font.glyphCount, ft.numGlyphs, path.basename(p) + ' glyph count == fontTools');
      eq(r.font.family, ft.family, path.basename(p) + ' family == fontTools');
      eq(r.font.unitsPerEm, ft.unitsPerEm, path.basename(p) + ' upem == fontTools');
      const isLite = lite.includes(p);
      if (isLite) {
        eq(r.font.mappedCharacters, 201, 'Lite mapped characters = 201');
        eq(r.font.glyphCount, 202, 'Lite glyphs = 202 (201 + .notdef)');
        eq(r.font.family, 'Quillbit Orbit Lite', 'Lite family name');
        ok(block(r, 'basic-latin').complete && block(r, 'latin-1').complete, 'Lite covers Basic Latin + Latin-1 completely');
        const cps = r.characters;
        ok(cps.filter(c => c >= 0x20 && c <= 0xff).length === 191, 'Lite: 191 chars in Basic Latin + Latin-1');
        eq(r.summary.languagesComplete, 21, 'Lite fully covers 21 of 41 languages');
        ok(!lang(r, 'tr').complete && !lang(r, 'pl').complete && !lang(r, 'vi').complete, 'Lite lacks Turkish, Polish, Vietnamese');
        eq(lang(r, 'de').complete, true, 'Lite covers German');
      } else {
        eq(r.font.mappedCharacters, 524, 'Orbit mapped characters = 524');
        eq(r.font.glyphCount, 525, 'Orbit glyphs = 525');
        eq(r.summary.languagesComplete, 41, 'Orbit covers all 41 languages');
        eq(r.font.family, 'Quillbit Orbit', 'Orbit family name');
      }
    }
    // Lite from the already-public free ZIP is identical to lite-build
    const zip = path.join(M, 'packages/QuillbitOrbitLite_v1.0_free.zip');
    if (fs.existsSync(zip)) {
      for (const n of ['ttf', 'otf']) {
        const z = cp.execFileSync('unzip', ['-p', zip, `QuillbitOrbitLite/QuillbitOrbitLite-Regular.${n}`]);
        const l = fs.readFileSync(path.join(M, `packages/lite-build/QuillbitOrbitLite-Regular.${n}`));
        ok(crypto.createHash('sha256').update(z).digest('hex') === crypto.createHash('sha256').update(l).digest('hex'), `free ZIP Lite .${n} == lite-build`);
      }
    }
    // Orbit vs Lite: Lite is missing exactly the letters beyond Latin-1
    const o = await F.inspect(rd(orbit.find(p => p.endsWith('Regular.ttf'))));
    const l = await F.inspect(rd(lite.find(p => p.endsWith('.ttf'))));
    eq(lang(o, 'vi').missingCount, 0, 'Orbit Vietnamese complete');
    ok(lang(l, 'vi').missingCount > 90, 'Lite Vietnamese missing > 90');
  } else { skipped++; console.log('SKIP Quillbit Orbit checks (fonts not present in this checkout)'); }

  // ---------- system fonts
  const sys = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf',
    '/usr/share/fonts/truetype/sand-box/custom/Pretendard/Pretendard-Regular.otf',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  ].filter(p => fs.existsSync(p));
  if (sys.length) {
    const py = process.env.FONTTOOLS_PYTHON || (fs.existsSync('/workspace/moneybags/fonts/.venv/bin/python') ? '/workspace/moneybags/fonts/.venv/bin/python' : 'python3');
    let refs = null;
    try { refs = JSON.parse(cp.execFileSync(py, [path.join(__dirname, 'fonttools_dump.py'), ...sys], { maxBuffer: 64 * 1024 * 1024 }).toString()); } catch (e) { refs = null; }
    for (let k = 0; k < sys.length; k++) {
      const r = await F.inspect(rd(sys[k]));
      ok(r.font.glyphCount > 0 && r.font.mappedCharacters > 0, 'system font parsed: ' + path.basename(sys[k]));
      if (refs && !refs[k].error) {
        eq(r.characters, refs[k].codepoints, 'system font cmap == fontTools: ' + path.basename(sys[k]));
        eq(r.font.glyphCount, refs[k].numGlyphs, 'system font glyphs == fontTools: ' + path.basename(sys[k]));
      }
    }
  } else { skipped++; console.log('SKIP system font checks (none found)'); }

  console.log(`engine tests: ${pass} passed, ${fail} failed${skipped ? ', ' + skipped + ' skipped' : ''}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
