#!/usr/bin/env python3
"""Dump reference data from fontTools for cross-checking the JS engine.
Usage: fonttools_dump.py font1 font2 ...   (a .ttc can be given as path#index)
Prints JSON: per file, cmap code points (fontTools getBestCmap), glyph count, names, metrics."""
import json, sys
from fontTools.ttLib import TTFont

def dump(spec):
    path, idx = spec, 0
    if '#' in spec:
        path, i = spec.rsplit('#', 1); idx = int(i)
    f = TTFont(path, fontNumber=idx, lazy=True)
    cmap = f.getBestCmap() or {}
    name = f['name']
    def nm(i):
        # same preference as the JS engine: Windows Unicode English, other Windows, Unicode, Mac Roman English, anything
        best, score = None, -1
        for r in name.names:
            if r.nameID != i: continue
            try: v = r.toUnicode()
            except Exception: continue
            v = v.replace('\0', '').strip()
            if not v: continue
            if r.platformID == 3 and r.platEncID == 1 and r.langID == 0x409: sc = 5
            elif r.platformID == 3 and r.platEncID in (1, 10): sc = 4
            elif r.platformID == 0: sc = 3
            elif r.platformID == 1 and r.platEncID == 0 and r.langID == 0: sc = 2
            else: sc = 1
            if sc > score: best, score = v, sc
        return best
    os2 = f.get('OS/2'); hhea = f.get('hhea'); head = f['head']; post = f.get('post')
    return {
        'spec': spec,
        'flavor': 'OTTO' if f.sfntVersion == 'OTTO' else f.sfntVersion,
        'codepoints': sorted(cmap.keys()),
        'numGlyphs': f['maxp'].numGlyphs,
        'family': nm(16) or nm(1),
        'subfamily': nm(17) or nm(2),
        'fullName': nm(4),
        'postscriptName': nm(6),
        'version': nm(5),
        'unitsPerEm': head.unitsPerEm,
        'weightClass': os2.usWeightClass if os2 else None,
        'hhea': [hhea.ascent, hhea.descent, hhea.lineGap] if hhea else None,
        'typo': [os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap] if os2 else None,
        'win': [os2.usWinAscent, os2.usWinDescent] if os2 else None,
        'xHeight': getattr(os2, 'sxHeight', None) if os2 and os2.version >= 2 else None,
        'capHeight': getattr(os2, 'sCapHeight', None) if os2 and os2.version >= 2 else None,
        'italicAngle': post.italicAngle if post else None,
        'bbox': [head.xMin, head.yMin, head.xMax, head.yMax],
        'tables': sorted(k for k in f.keys() if k != 'GlyphOrder'),
    }

if __name__ == '__main__':
    out = []
    for s in sys.argv[1:]:
        try:
            out.append(dump(s))
        except Exception as e:
            out.append({'spec': s, 'error': f'{type(e).__name__}: {e}'})
    json.dump(out, sys.stdout)
