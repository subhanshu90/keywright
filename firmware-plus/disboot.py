"""Flow-disassemble the bootloader region (0xF000-0xFFFF) of a 64 KB image with dis8051.decode."""
import sys
import os  # noqa: E402
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dis8051 import decode

code = open(sys.argv[1], 'rb').read()
entries = [int(x, 16) for x in sys.argv[3:]]
seen, xrefs = {}, {}
work = list(entries)
while work:
    pc = work.pop()
    while 0xF000 <= pc < 0x10000 and pc not in seen:
        ln, text, targets, kind = decode(code, pc)
        seen[pc] = (ln, text)
        for t in targets:
            xrefs.setdefault(t, set()).add(pc)
            if 0xF000 <= t < 0x10000 and t not in seen:
                work.append(t)
        if kind in ('jmp', 'ret', 'ind'):
            break
        pc += ln
with open(sys.argv[2], 'w') as f:
    pc = 0xF000
    while pc < 0x10000:
        if pc in seen:
            ln, text = seen[pc]
            if pc in xrefs:
                f.write('\nL_%04X:  ; from %s\n' % (pc, ' '.join('%04X' % x for x in sorted(xrefs[pc])[:16])))
            f.write('  %04X  %-9s %s\n' % (pc, ' '.join('%02X' % code[pc + i] for i in range(ln)), text))
            pc += ln
        else:
            s = pc
            while pc < 0x10000 and pc not in seen:
                pc += 1
            nz = sum(1 for x in code[s:pc] if x)
            f.write('  %04X  ; ---- data/unreached 0x%04X-0x%04X (%d bytes, %d nonzero)\n' % (s, s, pc - 1, pc - s, nz))
print('instructions', len(seen))
