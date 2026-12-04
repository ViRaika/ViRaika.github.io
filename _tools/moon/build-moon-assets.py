#!/usr/bin/env python3
"""Bake the Moon textures the home hero loads.

    python3 _tools/moon/build-moon-assets.py            # writes assets/moon/moon-1024.webp and moon-512.webp

moon-bake.js renders the lit surface at 2x the largest asset (supersampling keeps every crater rim clean), this
script box-filters it down and compresses it. The hero draws the result as-is: the light is fixed and nothing
rotates, so the lighting is baked in and the page spends no time computing a surface.

Requires: node, Pillow (with WebP). Dependencies stay offline — nothing is fetched.
"""
import os, subprocess, sys, tempfile
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '..', '..', 'assets', 'moon'))
SIZES = {1024: 84, 512: 82}            # asset size -> WebP quality
RENDER = 2048                          # 2x the largest asset
RMIN, MINPX = '0.0029', '3'            # smallest crater ~1.5 px radius in the 1024 asset


def main():
    os.makedirs(OUT, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        raw = os.path.join(tmp, 'moon.rgba')
        subprocess.check_call(['node', os.path.join(HERE, 'moon-bake.js'), str(RENDER), raw, RMIN, MINPX])
        img = Image.frombytes('RGBA', (RENDER, RENDER), open(raw, 'rb').read()).convert('RGB')
    for size, q in SIZES.items():
        im = img.resize((size, size), Image.LANCZOS if size < RENDER // 2 else Image.BOX)
        if size < RENDER // 2:                                   # 512: go via the clean 1024 box-filtered image
            im = img.resize((RENDER // 2, RENDER // 2), Image.BOX).resize((size, size), Image.LANCZOS)
        path = os.path.join(OUT, 'moon-%d.webp' % size)
        im.save(path, 'WEBP', quality=q, method=6)
        print('%-22s %7.1f KB' % (os.path.relpath(path, os.path.join(HERE, '..', '..')), os.path.getsize(path) / 1024))


if __name__ == '__main__':
    sys.exit(main())
