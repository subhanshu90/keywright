"""Minimal flow-following 8051 disassembler for the Hydra 10 firmware dump.

Usage: python -I dis8051.py <firmware.bin> <listing.txt> [extra_entry_hex ...]
"""
import sys

SFR = {
    0x80: 'P0', 0x81: 'SP', 0x82: 'DPL', 0x83: 'DPH', 0x87: 'PCON', 0x88: 'TCON', 0x89: 'TMOD',
    0x8A: 'TL0', 0x8B: 'TL1', 0x8C: 'TH0', 0x8D: 'TH1', 0x90: 'P1', 0x98: 'SCON', 0x99: 'SBUF',
    0xA0: 'P2', 0xA8: 'IE', 0xB0: 'P3', 0xB8: 'IP', 0xD0: 'PSW', 0xE0: 'ACC', 0xF0: 'B',
}


def direct(v):
    return SFR.get(v, '0x%02X' % v) if v >= 0x80 else 'ram_%02X' % v


def bitname(b):
    if b < 0x80:
        return 'bit_%02X.%d' % (0x20 + b // 8, b % 8)
    base = b & 0xF8
    return '%s.%d' % (SFR.get(base, '0x%02X' % base), b & 7)


def rel(pc_next, off):
    return (pc_next + (off - 256 if off > 127 else off)) & 0xFFFF


def decode(code, pc):
    """Return (length, text, targets, kind). kind: 'jmp' (no fallthrough), 'cond', 'call', 'ret', 'ind', None."""
    op = code[pc]
    b1 = code[pc + 1] if pc + 1 < len(code) else 0
    b2 = code[pc + 2] if pc + 2 < len(code) else 0
    lo = op & 0x0F
    hi = op >> 4
    ri = '@R%d' % (op & 1)
    rn = 'R%d' % (op & 7)

    if lo == 0x01:  # AJMP / ACALL
        addr = ((pc + 2) & 0xF800) | ((op & 0xE0) << 3) | b1
        if op & 0x10:
            return 2, 'ACALL 0x%04X' % addr, [addr], 'call'
        return 2, 'AJMP 0x%04X' % addr, [addr], 'jmp'

    simple = {
        0x00: 'NOP', 0x03: 'RR A', 0x04: 'INC A', 0x13: 'RRC A', 0x14: 'DEC A', 0x23: 'RL A', 0x33: 'RLC A',
        0x83: 'MOVC A,@A+PC', 0x84: 'DIV AB', 0x93: 'MOVC A,@A+DPTR', 0xA3: 'INC DPTR', 0xA4: 'MUL AB',
        0xA5: '???', 0xB3: 'CPL C', 0xC3: 'CLR C', 0xC4: 'SWAP A', 0xD3: 'SETB C', 0xD4: 'DA A',
        0xE0: 'MOVX A,@DPTR', 0xE4: 'CLR A', 0xF0: 'MOVX @DPTR,A', 0xF4: 'CPL A',
        0xE2: 'MOVX A,@R0', 0xE3: 'MOVX A,@R1', 0xF2: 'MOVX @R0,A', 0xF3: 'MOVX @R1,A',
    }
    if op in simple:
        return 1, simple[op], [], None
    if op == 0x22:
        return 1, 'RET', [], 'ret'
    if op == 0x32:
        return 1, 'RETI', [], 'ret'
    if op == 0x73:
        return 1, 'JMP @A+DPTR', [], 'ind'
    if op == 0x02:
        a = (b1 << 8) | b2
        return 3, 'LJMP 0x%04X' % a, [a], 'jmp'
    if op == 0x12:
        a = (b1 << 8) | b2
        return 3, 'LCALL 0x%04X' % a, [a], 'call'
    if op == 0x80:
        t = rel(pc + 2, b1)
        return 2, 'SJMP 0x%04X' % t, [t], 'jmp'
    if op in (0x40, 0x50, 0x60, 0x70):
        t = rel(pc + 2, b1)
        return 2, '%s 0x%04X' % ({0x40: 'JC', 0x50: 'JNC', 0x60: 'JZ', 0x70: 'JNZ'}[op], t), [t], 'cond'
    if op in (0x10, 0x20, 0x30):
        t = rel(pc + 3, b2)
        return 3, '%s %s,0x%04X' % ({0x10: 'JBC', 0x20: 'JB', 0x30: 'JNB'}[op], bitname(b1), t), [t], 'cond'
    if op == 0x90:
        return 3, 'MOV DPTR,#0x%04X' % ((b1 << 8) | b2), [], None
    if op == 0x75:
        return 3, 'MOV %s,#0x%02X' % (direct(b1), b2), [], None
    if op == 0x85:
        return 3, 'MOV %s,%s' % (direct(b2), direct(b1)), [], None
    if op in (0x43, 0x53, 0x63):
        return 3, '%s %s,#0x%02X' % ({0x43: 'ORL', 0x53: 'ANL', 0x63: 'XRL'}[op], direct(b1), b2), [], None
    if op in (0x42, 0x52, 0x62):
        return 2, '%s %s,A' % ({0x42: 'ORL', 0x52: 'ANL', 0x62: 'XRL'}[op], direct(b1)), [], None
    if op == 0xB4:
        t = rel(pc + 3, b2)
        return 3, 'CJNE A,#0x%02X,0x%04X' % (b1, t), [t], 'cond'
    if op == 0xB5:
        t = rel(pc + 3, b2)
        return 3, 'CJNE A,%s,0x%04X' % (direct(b1), t), [t], 'cond'
    if op in (0xB6, 0xB7):
        t = rel(pc + 3, b2)
        return 3, 'CJNE %s,#0x%02X,0x%04X' % (ri, b1, t), [t], 'cond'
    if 0xB8 <= op <= 0xBF:
        t = rel(pc + 3, b2)
        return 3, 'CJNE %s,#0x%02X,0x%04X' % (rn, b1, t), [t], 'cond'
    if op == 0xD5:
        t = rel(pc + 3, b2)
        return 3, 'DJNZ %s,0x%04X' % (direct(b1), t), [t], 'cond'
    if 0xD8 <= op <= 0xDF:
        t = rel(pc + 2, b1)
        return 2, 'DJNZ %s,0x%04X' % (rn, t), [t], 'cond'
    bitops = {0x72: 'ORL C,%s', 0x82: 'ANL C,%s', 0x92: 'MOV %s,C', 0xA0: 'ORL C,/%s', 0xA2: 'MOV C,%s',
              0xB0: 'ANL C,/%s', 0xB2: 'CPL %s', 0xC2: 'CLR %s', 0xD2: 'SETB %s'}
    if op in bitops:
        return 2, bitops[op] % bitname(b1), [], None
    if op in (0xC0, 0xD0):
        return 2, '%s %s' % ('PUSH' if op == 0xC0 else 'POP', direct(b1)), [], None

    # Regular arithmetic/logic grid: rows 0x2-0x9 etc.
    alu = {0x2: 'ADD A,', 0x3: 'ADDC A,', 0x4: 'ORL A,', 0x5: 'ANL A,', 0x6: 'XRL A,', 0x9: 'SUBB A,'}
    if hi in alu and lo >= 4:
        if lo == 4:
            return 2, alu[hi] + '#0x%02X' % b1, [], None
        if lo == 5:
            return 2, alu[hi] + direct(b1), [], None
        if lo in (6, 7):
            return 1, alu[hi] + ri, [], None
        return 1, alu[hi] + rn, [], None
    if hi == 0x0 and lo >= 4:
        return (2, 'INC ' + direct(b1), [], None) if lo == 5 else (1, 'INC ' + (ri if lo in (6, 7) else rn), [], None)
    if hi == 0x1 and lo >= 4:
        return (2, 'DEC ' + direct(b1), [], None) if lo == 5 else (1, 'DEC ' + (ri if lo in (6, 7) else rn), [], None)
    if hi == 0x7 and lo >= 4:
        if lo == 4:
            return 2, 'MOV A,#0x%02X' % b1, [], None
        if lo in (6, 7):
            return 2, 'MOV %s,#0x%02X' % (ri, b1), [], None
        return 2, 'MOV %s,#0x%02X' % (rn, b1), [], None
    if hi == 0x8 and lo >= 6:
        return 2, 'MOV %s,%s' % (direct(b1), ri if lo in (6, 7) else rn), [], None
    if hi == 0xA and lo >= 6:
        return 2, 'MOV %s,%s' % (ri if lo in (6, 7) else rn, direct(b1)), [], None
    if hi == 0xC and lo >= 5:
        return (2, 'XCH A,' + direct(b1), [], None) if lo == 5 else (1, 'XCH A,' + (ri if lo in (6, 7) else rn), [], None)
    if hi == 0xD and lo in (6, 7):
        return 1, 'XCHD A,' + ri, [], None
    if hi == 0xE and lo >= 5:
        return (2, 'MOV A,' + direct(b1), [], None) if lo == 5 else (1, 'MOV A,' + (ri if lo in (6, 7) else rn), [], None)
    if hi == 0xF and lo >= 5:
        return (2, 'MOV %s,A' % direct(b1), [], None) if lo == 5 else (1, 'MOV %s,A' % (ri if lo in (6, 7) else rn), [], None)
    return 1, 'db 0x%02X' % op, [], None


def disassemble(code, entries, limit):
    seen = {}
    xrefs = {}
    work = list(entries)
    while work:
        pc = work.pop()
        while 0 <= pc < limit and pc not in seen:
            ln, text, targets, kind = decode(code, pc)
            seen[pc] = (ln, text)
            for t in targets:
                xrefs.setdefault(t, set()).add(pc)
                if t < limit and t not in seen:
                    work.append(t)
            if kind in ('jmp', 'ret', 'ind'):
                break
            pc += ln
    return seen, xrefs


def main():
    code = open(sys.argv[1], 'rb').read()
    out = sys.argv[2]
    extra = [int(x, 16) for x in sys.argv[3:]]
    vectors = [0x0000] + [0x03 + 8 * i for i in range(16)]
    entries = [v for v in vectors if code[v] in (0x02, 0x01, 0x21, 0x41, 0x61, 0x81, 0xA1, 0xC1, 0xE1)] + extra
    seen, xrefs = disassemble(code, entries, len(code))
    with open(out, 'w') as f:
        pc = 0
        while pc < len(code):
            if pc in seen:
                ln, text = seen[pc]
                if pc in xrefs:
                    f.write('\nL_%04X:  ; from %s\n' % (pc, ' '.join('%04X' % x for x in sorted(xrefs[pc])[:12])))
                raw = ' '.join('%02X' % code[pc + i] for i in range(ln))
                f.write('  %04X  %-9s %s\n' % (pc, raw, text))
                pc += ln
            else:
                start = pc
                while pc < len(code) and pc not in seen:
                    pc += 1
                f.write('  %04X  ; ---- data/unreached 0x%04X-0x%04X (%d bytes)\n' % (start, start, pc - 1, pc - start))
    print('code bytes reached: %d, instructions: %d' % (sum(v[0] for v in seen.values()), len(seen)))


if __name__ == '__main__':
    main()
