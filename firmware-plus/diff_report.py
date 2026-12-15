"""Diff stock vs patched images and disassemble every patched area with dis8051.decode (offline).

Usage: python -I diff_report.py <stock> <patched> [<stock2> <patched2> ...]
"""
import sys

import os  # noqa: E402
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dis8051 import decode  # noqa: E402

import json  # noqa: E402
import os  # noqa: E402
DATA_START = int(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'patch.json')))['symbols']['fp_wl'], 16)  # tables


def ranges(addrs):
    out = []
    for a in addrs:
        if out and a == out[-1][1] + 1:
            out[-1][1] = a
        else:
            out.append([a, a])
    return out


def dis(code, start, end, data_from=None):
    pc, lines = start, []
    while pc < end:
        if data_from is not None and pc >= data_from:
            chunk = code[pc:min(end, pc + 10)]
            lines.append('  %04X  %-29s db' % (pc, ' '.join('%02X' % b for b in chunk)))
            pc += len(chunk)
            continue
        ln, text, _, _ = decode(code, pc)
        lines.append('  %04X  %-9s %s' % (pc, ' '.join('%02X' % code[pc + i] for i in range(ln)), text))
        pc += ln
    return lines


def main():
    args = sys.argv[1:]
    for i in range(0, len(args), 2):
        s, p = open(args[i], 'rb').read(), open(args[i + 1], 'rb').read()
        assert len(s) == len(p)
        diff = [a for a in range(len(s)) if s[a] != p[a]]
        print('=' * 100)
        print('%s -> %s : %d bytes differ' % (args[i], args[i + 1], len(diff)))
        for a, b in ranges(diff):
            print('  0x%04X-0x%04X (%d bytes)' % (a, b, b - a + 1))
        print('  changed addresses: ' + ' '.join('%04X' % a for a in diff if a < 0xB000))
        print('  plus every byte of 0xB000-0x%04X that is not 00 in the add-on (%d of %d)'
              % (max(diff), sum(1 for a in diff if a >= 0xB000), max(diff) - 0xB000 + 1))
    s, p = open(args[0], 'rb').read(), open(args[1], 'rb').read()
    hooks = [(0x02BD, 0x02B5, 0x02C5), (0x2739, 0x2731, 0x2746), (0x76E3, 0x76DE, 0x76EC), (0x99BA, 0x99B0, 0x99C4)]
    for h, a, b in hooks:
        print('\n--- hook 0x%04X: stock' % h)
        print('\n'.join(dis(s, a, b)))
        print('--- hook 0x%04X: patched' % h)
        print('\n'.join(dis(p, a, b)))
    end = max(x for x in range(0xB000, 0xB200) if p[x] != 0) + 1
    print('\n--- add-on 0xB000-0x%04X (patched image, dis8051.decode; 0xB000-0xB003 is the "FW+",01 tag)' % (end - 1))
    print('  B000  46 57 2B 01                    db "FW+",01')
    print('\n'.join(dis(p, 0xB004, end, DATA_START)))


if __name__ == '__main__':
    main()
