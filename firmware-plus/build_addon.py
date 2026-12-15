"""Assemble addon.asm and write addon.bin, addon.lst and patch.json (offline; touches no device).

Usage: python -I build_addon.py <stock image (61,440 or 65,536 bytes)>
The image is only read, to take the original bytes for patch.json and check they are what we expect.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from fpasm import assemble  # noqa: E402

ADDON_BASE = 0xB000
ADDON_SECTOR_END = 0xB200

# hook address, expected original bytes, opcode (LJMP 02 / LCALL 12), target label, purpose
HOOKS = [
    (0x02BD, 'ED6405', 0x02, 'fp_set5',
     'H3 SET feature 5: replaces MOV A,R5 / XRL A,#05 (report-ID test before the IRAM 0x08-0x0F store '
     'loop at 0x02C5) with LJMP fp_set5; [05 8B sub] is queued, everything else continues at 0x02C0'),
    (0x2739, '7809E6', 0x02, 'fp_get',
     'H1 GET feature 6: replaces MOV R0,#09 / MOV A,@R0 (pending-command fetch before the 0x83-0x89 '
     'range check at 0x273C) with LJMP fp_get; cmd 0x8A returns the status block, others continue at 0x273C'),
    (0x76E3, '12AE63', 0x12, 'fp_main',
     'H4 main loop: replaces LCALL 0xAE63 (scan/key actions) with LCALL fp_main, which calls 0xAE63 '
     'and then runs a queued system function through 0x34F8'),
    (0x99BA, '305836', 0x02, 'fp_rd',
     'H2 EP0 IN copy (0x99A8): replaces JNB bit_2B.0,0x99F3 with LJMP fp_rd; when the 0x8A stream flag '
     'is set the 8-byte packet is copied from the XRAM status block instead of flash (MOVC)'),
]


def main():
    src = open(os.path.join(HERE, 'addon.asm')).read()
    org, blob, listing, sym = assemble(src)
    assert org == ADDON_BASE, hex(org)
    assert ADDON_BASE + len(blob) <= ADDON_SECTOR_END, 'add-on does not fit in 0xB000-0xB1FF'

    image = open(sys.argv[1], 'rb').read()
    assert len(image) in (61440, 65536), len(image)
    assert all(b == 0 for b in image[ADDON_BASE:ADDON_SECTOR_END]), 'sector 0x58 is not blank in this image'

    patches = []
    for addr, orig_hex, opcode, label, purpose in HOOKS:
        orig = bytes.fromhex(orig_hex)
        assert image[addr:addr + 3] == orig, 'unexpected bytes at %04X' % addr
        tgt = sym[label]
        new = bytes([opcode, tgt >> 8, tgt & 0xFF])
        patches.append({'address': '0x%04X' % addr, 'original': orig.hex(' ').upper(),
                        'new': new.hex(' ').upper(), 'purpose': purpose})
    patches.append({'address': '0x%04X' % ADDON_BASE, 'original': ('00 ' * len(blob)).strip(),
                    'new': blob.hex(' ').upper(),
                    'purpose': 'Firmware+ add-on code and tables (%d bytes, 0x%04X-0x%04X) in blank, never-referenced '
                               'sector 0x58; see addon.lst' % (len(blob), ADDON_BASE, ADDON_BASE + len(blob) - 1)})
    patches.sort(key=lambda p: int(p['address'], 16))

    doc = {
        'name': 'Hydra 10 Firmware+ v1',
        'target': 'Portronics Hydra 10, SH68F90A/BYK916, USB 258A:0049, stock app MD5 (61,440-byte ISP form) '
                  '7de8c9367b2c1aa986327edf3549378a',
        'applies_to': 'both the 61,440-byte ISP-form image and the 65,536-byte real-layout image '
                      '(no patched byte lies in 0x0000-0x0002, 0xB400-0xB7FF or 0xEFFB-0xEFFD)',
        'require_blank': {'start': '0x%04X' % ADDON_BASE, 'end': '0x%04X' % (ADDON_SECTOR_END - 1), 'value': '00'},
        'xram_used': '0x0E00-0x0E27 (status block 0x0E00-0x0E1F, variables 0x0E20-0x0E27)',
        'symbols': {k: '0x%04X' % v for k, v in sorted(sym.items(), key=lambda kv: kv[1])
                    if k.startswith(('fp_', 'snap_', 'get_', 'rd_', 's5_', 'm_'))},
        'patches': patches,
    }
    with open(os.path.join(HERE, 'patch.json'), 'w') as f:
        json.dump(doc, f, indent=2)
        f.write('\n')
    with open(os.path.join(HERE, 'addon.bin'), 'wb') as f:
        f.write(blob)
    with open(os.path.join(HERE, 'addon.lst'), 'w') as f:
        f.write('; Firmware+ v1 listing (fpasm; every instruction re-decoded with dis8051.decode and matched)\n')
        f.write('; size %d bytes, 0x%04X-0x%04X\n\n' % (len(blob), ADDON_BASE, ADDON_BASE + len(blob) - 1))
        f.write('\n'.join(listing) + '\n')
        f.write('\n; symbols\n')
        for k, v in sorted(sym.items(), key=lambda kv: kv[1]):
            if v >= 0xB000:
                f.write(';   %-12s 0x%04X\n' % (k, v))
    print('add-on: %d bytes at 0x%04X-0x%04X' % (len(blob), ADDON_BASE, ADDON_BASE + len(blob) - 1))
    for p in patches:
        print('  %s  %s -> %s' % (p['address'], p['original'][:20], p['new'][:20]))


if __name__ == '__main__':
    main()
