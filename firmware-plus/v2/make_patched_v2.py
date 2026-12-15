"""Apply patch-v2.json (Firmware+ v2) to a COPY of a Hydra 10 image. Offline only: no device I/O.

Usage: python -I make_patched_v2.py <input image> <output image> [patch-v2.json]

* Accepts the 61,440-byte ISP form (sinowisp read: 0x0000 = 02 00 66, 0xEFFB-0xEFFD = 00 00 00) and the
  65,536-byte real-flash form (vendor-channel read: 0x0000 = 02 F0 00, 0xEFFB-0xEFFD = 02 00 66).
* The input may be stock, or stock with Firmware+ v1 installed: v1 is recognised byte for byte from
  ../patch.json and taken out again (every v1 byte back to its original) before v2 goes in.
* Refuses unless every original byte listed in patch-v2.json matches, both add-on ranges are blank, no
  patch touches the reset vector, the settings pages 0xB400-0xB7FF, 0xEE00-0xEFFF or the boot loader, and
  the output path is new. The input file is opened read-only and never modified.
* Only the 61,440-byte ISP-form output may be given to `sinowisp write`.
"""
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
STOCK_ISP_MD5 = '7de8c9367b2c1aa986327edf3549378a'
PROTECTED = [(0x0000, 0x0002), (0xB400, 0xB7FF), (0xEE00, 0xEFFF), (0xF000, 0xFFFF)]


def form_of(img):
    if len(img) == 61440 and img[0:3] == b'\x02\x00\x66' and img[0xEFFB:0xEFFE] == b'\x00\x00\x00':
        return 'isp'
    if len(img) == 65536 and img[0:3] == b'\x02\xF0\x00' and img[0xEFFB:0xEFFE] == b'\x02\x00\x66':
        return 'real'
    return None


def entries(doc):
    for p in doc['patches']:
        a = int(p['address'], 16)
        orig, new = bytes.fromhex(p['original']), bytes.fromhex(p['new'])
        if len(orig) != len(new):
            raise SystemExit('bad patch entry at %s: length mismatch' % p['address'])
        for lo, hi in PROTECTED:
            if a <= hi and a + len(new) - 1 >= lo:
                raise SystemExit('bad patch entry at %s: touches protected range 0x%04X-0x%04X' % (p['address'], lo, hi))
        yield a, orig, new


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    src, dst = sys.argv[1], sys.argv[2]
    pj = sys.argv[3] if len(sys.argv) > 3 else os.path.join(HERE, 'patch-v2.json')
    if os.path.abspath(src) == os.path.abspath(dst):
        sys.exit('refusing: output would overwrite the input')
    if os.path.exists(dst):
        sys.exit('refusing: %s already exists' % dst)

    with open(src, 'rb') as f:
        img = bytearray(f.read())
    form = form_of(img)
    if form is None:
        sys.exit('refusing: %s is neither the 61,440-byte ISP form nor the 65,536-byte real-flash form' % src)
    md5_in = hashlib.md5(img).hexdigest()

    # Firmware+ v1 present? Then take it out first (only if every v1 byte is exactly as v1 wrote it).
    v1 = json.load(open(os.path.join(os.path.dirname(HERE), 'patch.json')))
    v1e = list(entries(v1))
    had_v1 = all(img[a:a + len(new)] == new for a, _, new in v1e)
    if had_v1:
        for a, orig, _ in v1e:
            img[a:a + len(orig)] = orig
    elif img[0xB000:0xB003] == b'FW+':
        sys.exit('refusing: 0xB000 holds a Firmware+ tag (version %d) that is not the v1 this tool knows' % img[0xB003])

    doc = json.load(open(pj))
    for blank in doc['require_blank']:
        b0, b1, bv = int(blank['start'], 16), int(blank['end'], 16), int(blank['value'], 16)
        if any(x != bv for x in img[b0:b1 + 1]):
            sys.exit('refusing: 0x%04X-0x%04X is not blank (already patched, or a different firmware)' % (b0, b1))
    v2e = list(entries(doc))
    for a, orig, _ in v2e:
        if a + len(orig) > len(img):
            sys.exit('refusing: patch at 0x%04X lies outside this image' % a)
        have = bytes(img[a:a + len(orig)])
        if have != orig:
            sys.exit('refusing: bytes at 0x%04X are %s, expected %s' % (a, have.hex(' '), orig.hex(' ')))
    for a, _, new in v2e:
        img[a:a + len(new)] = new

    with open(dst, 'xb') as f:
        f.write(img)
    print('input  %s (%s form, %d bytes, MD5 %s%s%s)' % (src, form, len(img), md5_in,
                                                         ', stock ISP image' if md5_in == STOCK_ISP_MD5 else '',
                                                         ', Firmware+ v1 found and removed first' if had_v1 else ''))
    print('output %s (MD5 %s)' % (dst, hashlib.md5(img).hexdigest()))
    print('applied %d patch entries (%d add-on bytes)' % (len(v2e), doc.get('code_bytes', 0)))
    if form == 'real':
        print('NOTE: real-flash layout (0x0000 = LJMP 0xF000, stub at 0xEFFB). For reference/ICP only - do NOT give '
              'this file to sinowisp; use the 61,440-byte ISP-form output for `sinowisp write`.')


if __name__ == '__main__':
    main()
