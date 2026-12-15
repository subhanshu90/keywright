"""Apply patch.json (Firmware+) to a COPY of a Hydra 10 backup image. Offline only: no device I/O.

Usage: python -I make_patched.py <input image> <output image> [patch.json]

* Accepts the 61,440-byte ISP form (sinowisp read: 0x0000 = 02 00 66, 0xEFFB-0xEFFD = 00 00 00) and the
  65,536-byte real-flash form (vendor-channel read: 0x0000 = 02 F0 00, 0xEFFB-0xEFFD = 02 00 66).
* Refuses unless every original byte listed in patch.json matches, the add-on sector is blank, and the
  output path is not the input path. The input file is opened read-only and never modified.
* Only the 61,440-byte ISP-form output may be given to `sinowisp write`.
"""
import hashlib
import json
import os
import sys

STOCK_ISP_MD5 = '7de8c9367b2c1aa986327edf3549378a'


def form_of(img):
    if len(img) == 61440 and img[0:3] == b'\x02\x00\x66' and img[0xEFFB:0xEFFE] == b'\x00\x00\x00':
        return 'isp'
    if len(img) == 65536 and img[0:3] == b'\x02\xF0\x00' and img[0xEFFB:0xEFFE] == b'\x02\x00\x66':
        return 'real'
    return None


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    src, dst = sys.argv[1], sys.argv[2]
    pj = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'patch.json')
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

    doc = json.load(open(pj))
    blank = doc['require_blank']
    b0, b1, bv = int(blank['start'], 16), int(blank['end'], 16), int(blank['value'], 16)
    if any(x != bv for x in img[b0:b1 + 1]):
        sys.exit('refusing: 0x%04X-0x%04X is not blank (already patched, or a different firmware)' % (b0, b1))

    protected = list(range(0x0000, 0x0003)) + list(range(0xEFFB, 0xEFFE)) + list(range(0xF000, 0x10000))
    for p in doc['patches']:
        a = int(p['address'], 16)
        orig = bytes.fromhex(p['original'])
        new = bytes.fromhex(p['new'])
        if len(orig) != len(new):
            sys.exit('bad patch entry at %s: length mismatch' % p['address'])
        if any(x in protected for x in range(a, a + len(new))):
            sys.exit('bad patch entry at %s: touches the reset vector, the 0xEFFB stub or the bootloader' % p['address'])
        if a + len(new) > len(img):
            sys.exit('refusing: patch at %s lies outside this image' % p['address'])
        have = bytes(img[a:a + len(orig)])
        if have != orig:
            sys.exit('refusing: bytes at %s are %s, expected %s' % (p['address'], have.hex(' '), orig.hex(' ')))
    for p in doc['patches']:
        a = int(p['address'], 16)
        new = bytes.fromhex(p['new'])
        img[a:a + len(new)] = new

    with open(dst, 'xb') as f:
        f.write(img)
    print('input  %s (%s form, %d bytes, MD5 %s%s)' % (src, form, len(img), md5_in,
                                                       ', stock ISP image' if md5_in == STOCK_ISP_MD5 else ''))
    print('output %s (MD5 %s)' % (dst, hashlib.md5(img).hexdigest()))
    print('applied %d patch entries' % len(doc['patches']))
    if form == 'real':
        print('NOTE: real-flash layout (0x0000 = LJMP 0xF000, stub at 0xEFFB). For reference/ICP only - do NOT give '
              'this file to sinowisp; use the 61,440-byte ISP-form output for `sinowisp write`.')


if __name__ == '__main__':
    main()
