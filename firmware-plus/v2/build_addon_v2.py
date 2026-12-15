"""Assemble addon-v2.asm and write addon-v2.lst and patch-v2.json (offline; touches no device).

Usage: python -I build_addon_v2.py <stock image (61,440 or 65,536 bytes)>
The image is only read, to take the original bytes for patch-v2.json and check they are what we expect.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from fpasm2 import assemble  # noqa: E402

# flash ranges the add-on may use
RANGES = {
    0xB000: (0xB000, 0xB200, 'sector 0x58: blank in the stock image, never referenced, outside the erase range '
                             '0xB200-0xEFFF of the vendor write commands (the only fully free sector)'),
    0xAEC0: (0xAEBF, 0xB000, 'tail of sector 0x57 after the last stock instruction (RET at 0xAEBE): blank, never '
                             'referenced, also outside the vendor erase range; used because v1 + v2 need more '
                             'than 512 bytes'),
}

# hook address, expected original bytes, opcode (LJMP 02 / LCALL 12), target label, purpose
HOOKS = [
    (0x02BD, 'ED6405', 0x02, 'fp_set5',
     'H3 SET feature 5 (v1): replaces MOV A,R5 / XRL A,#05 (report-ID test before the IRAM 0x08-0x0F store '
     'loop at 0x02C5) with LJMP fp_set5; [05 8B sub] is queued, [05 8D 00] asks to leave direct mode, '
     'everything else continues at 0x02C0'),
    (0x02F1, 'C3900C', 0x02, 'fp_s6',
     'H5 SET_REPORT data stage, wLength != 6 (v2): replaces CLR C / first 2 bytes of MOV DPTR,#0x0C19 with '
     'LJMP fp_s6; a transfer whose first packet has command 0x8D is received one packet per interrupt into '
     'XRAM 0x0E40 (never 0x06DD, never flash), every other transfer continues at 0x02F5 unchanged'),
    (0x0441, 'E4900B', 0x02, 'fp_eng',
     'H6 LED engine entry (v2): replaces CLR A / first 2 bytes of MOV DPTR,#0x0BD5 with LJMP fp_eng; while '
     'direct mode is on (and the lights are on) the engine returns at once, otherwise it continues at 0x0445'),
    (0x2739, '7809E6', 0x02, 'fp_get',
     'H1 GET feature 6 (v1): replaces MOV R0,#09 / MOV A,@R0 (pending-command fetch before the 0x83-0x89 '
     'range check at 0x273C) with LJMP fp_get; cmd 0x8A returns the status block, others continue at 0x273C'),
    (0x76E3, '12AE63', 0x12, 'fp_main',
     'H4 main loop (v1): replaces LCALL 0xAE63 (scan/key actions) with LCALL fp_main, which calls 0xAE63, '
     'runs a queued system function through 0x34F8, then the v2 direct-mode step (frame, timeout, leave)'),
    (0x99BA, '305836', 0x02, 'fp_rd',
     'H2 EP0 IN copy (v1): replaces JNB bit_2B.0,0x99F3 with LJMP fp_rd; when the 0x8A stream flag is set '
     'the 8-byte packet is copied from the XRAM status block instead of flash (MOVC)'),
]


def main():
    src = open(os.path.join(HERE, 'addon-v2.asm')).read()
    sections, listing, sym = assemble(src)
    image = open(sys.argv[1], 'rb').read()
    assert len(image) in (61440, 65536), len(image)

    blanks, patches, used = [], [], 0
    for org, blob in sections:
        lo, hi, why = RANGES[org]
        assert org + len(blob) <= hi, 'section at %04X is %d bytes, too big for %04X-%04X' % (org, len(blob), lo, hi - 1)
        assert all(b == 0 for b in image[lo:hi]), 'range %04X-%04X is not blank in this image' % (lo, hi - 1)
        blanks.append({'start': '0x%04X' % lo, 'end': '0x%04X' % (hi - 1), 'value': '00', 'why': why})
        used += len(blob)
        patches.append({'address': '0x%04X' % org, 'original': ('00 ' * len(blob)).strip(),
                        'new': blob.hex(' ').upper(),
                        'purpose': 'Firmware+ v2 code and tables, %d bytes at 0x%04X-0x%04X (%d of %d bytes in '
                                   'this range free afterwards); see addon-v2.lst'
                                   % (len(blob), org, org + len(blob) - 1, hi - org - len(blob), hi - lo)})
    for addr, orig_hex, opcode, label, purpose in HOOKS:
        orig = bytes.fromhex(orig_hex)
        assert image[addr:addr + 3] == orig, 'unexpected bytes at %04X' % addr
        tgt = sym[label]
        new = bytes([opcode, tgt >> 8, tgt & 0xFF])
        patches.append({'address': '0x%04X' % addr, 'original': orig.hex(' ').upper(),
                        'new': new.hex(' ').upper(), 'purpose': purpose})
    patches.sort(key=lambda p: int(p['address'], 16))

    doc = {
        'name': 'Hydra 10 Firmware+ v2',
        'target': 'Portronics Hydra 10, SH68F90A/BYK916, USB 258A:0049, stock app MD5 (61,440-byte ISP form) '
                  '7de8c9367b2c1aa986327edf3549378a',
        'applies_to': 'both the 61,440-byte ISP-form image and the 65,536-byte real-layout image '
                      '(no patched byte lies in 0x0000-0x0002, 0xB400-0xB7FF, 0xEE00-0xEFFF or 0xF000-0xFFFF)',
        'require_blank': blanks,
        'xram_used': '0x0E00-0x0E27 (v1), 0x0E1E-0x0E1F (status +0x1E/+0x1F, now live), 0x0E28-0x0E2E (v2 '
                     'variables), 0x0E40-0x0FA7 (frame receive buffer: 45 packets x 8 bytes, 357 used)',
        'code_bytes': used,
        'symbols': {k: '0x%04X' % v for k, v in sorted(sym.items(), key=lambda kv: kv[1])
                    if k.startswith(('fp_', 'snap_', 'get_', 'rd_', 's5_', 'm_', 's6_', 'e_', 'dm_', 'ap_', 'end_'))},
        'patches': patches,
    }
    with open(os.path.join(HERE, 'patch-v2.json'), 'w') as f:
        json.dump(doc, f, indent=2)
        f.write('\n')
    with open(os.path.join(HERE, 'addon-v2.lst'), 'w') as f:
        f.write('; Firmware+ v2 listing (fpasm2; every instruction re-decoded with dis8051.decode and matched)\n')
        for org, blob in sections:
            f.write('; section 0x%04X-0x%04X, %d bytes\n' % (org, org + len(blob) - 1, len(blob)))
        f.write('\n' + '\n'.join(listing) + '\n\n; symbols\n')
        for k, v in sorted(sym.items(), key=lambda kv: kv[1]):
            if 0xAE00 <= v < 0xB200:
                f.write(';   %-12s 0x%04X\n' % (k, v))
    for org, blob in sections:
        lo, hi, _ = RANGES[org]
        print('section 0x%04X: %d bytes (0x%04X-0x%04X), %d free in 0x%04X-0x%04X'
              % (org, len(blob), org, org + len(blob) - 1, hi - org - len(blob), lo, hi - 1))
    print('total %d bytes' % used)
    for p in patches:
        print('  %s  %s -> %s' % (p['address'], p['original'][:20], p['new'][:20]))


if __name__ == '__main__':
    main()
