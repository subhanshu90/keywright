"""fpasm: a tiny two-pass 8051 assembler for the Firmware+ add-on (only the instructions it uses).

Every emitted instruction is decoded again with the independent decoder in ../../dis8051.py and the
decoded text is compared with the text expected from the source operands; any mismatch aborts.

Usage (library): assemble(source_text) -> (origin, bytes, listing_lines, symbols)
"""
import re
import sys

import os  # noqa: E402
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dis8051  # noqa: E402

REG = {'R%d' % i: i for i in range(8)}


class AsmError(Exception):
    pass


def split_operands(s):
    return [p.strip() for p in s.split(',')] if s.strip() else []


class Assembler:
    def __init__(self, src):
        self.src = src
        self.sym = {}
        self.org = None

    # ---------------------------------------------------------------- expressions
    def ev(self, expr, final):
        expr = expr.strip()
        names = dict(self.sym)
        names['HIGH'] = lambda v: (v >> 8) & 0xFF
        names['LOW'] = lambda v: v & 0xFF
        try:
            return int(eval(expr, {'__builtins__': {}}, names))
        except NameError:
            if final:
                raise AsmError('undefined symbol in %r' % expr)
            return 0

    # ---------------------------------------------------------------- operand classes
    @staticmethod
    def kind(op):
        u = op.upper()
        if u == 'A':
            return 'A'
        if u == 'C':
            return 'C'
        if u == 'DPTR':
            return 'DPTR'
        if u == '@DPTR':
            return '@DPTR'
        if u == '@A+DPTR':
            return '@A+DPTR'
        if u in REG:
            return 'Rn'
        if u in ('@R0', '@R1'):
            return '@Ri'
        if op.startswith('#'):
            return 'imm'
        return 'dir'  # direct byte, bit address or code address depending on the mnemonic

    # ---------------------------------------------------------------- encoder
    def encode(self, mn, ops, pc, final):
        k = [self.kind(o) for o in ops]
        val = lambda i: self.ev(ops[i].lstrip('#'), final)  # noqa: E731
        reg = lambda i: REG[ops[i].upper()]  # noqa: E731

        def rel(target, nxt):
            off = target - nxt
            if final and not -128 <= off <= 127:
                raise AsmError('relative jump out of range (%d) at %04X' % (off, pc))
            return off & 0xFF

        def b8(v):
            if final and not 0 <= v <= 0xFF:
                raise AsmError('byte value out of range: %r at %04X' % (v, pc))
            return v & 0xFF

        sig = (mn, tuple(k))
        if mn == 'NOP':
            return [0x00]
        if mn == 'RET':
            return [0x22]
        if mn in ('LJMP', 'LCALL'):
            a = val(0)
            return [0x02 if mn == 'LJMP' else 0x12, (a >> 8) & 0xFF, a & 0xFF]
        if mn in ('SJMP', 'JZ', 'JNZ', 'JC', 'JNC'):
            op = {'SJMP': 0x80, 'JZ': 0x60, 'JNZ': 0x70, 'JC': 0x40, 'JNC': 0x50}[mn]
            return [op, rel(val(0), pc + 2)]
        if mn in ('JB', 'JNB', 'JBC'):
            op = {'JB': 0x20, 'JNB': 0x30, 'JBC': 0x10}[mn]
            return [op, b8(val(0)), rel(val(1), pc + 3)]
        if mn == 'CJNE':
            if k[0] == 'A' and k[1] == 'imm':
                return [0xB4, b8(val(1)), rel(val(2), pc + 3)]
            if k[0] == 'Rn' and k[1] == 'imm':
                return [0xB8 + reg(0), b8(val(1)), rel(val(2), pc + 3)]
        if mn == 'DJNZ' and k[0] == 'Rn':
            return [0xD8 + reg(0), rel(val(1), pc + 2)]
        if mn == 'MOV':
            if sig == ('MOV', ('A', 'imm')):
                return [0x74, b8(val(1))]
            if sig == ('MOV', ('A', 'Rn')):
                return [0xE8 + reg(1)]
            if sig == ('MOV', ('A', '@Ri')):
                return [0xE6 + int(ops[1][-1])]
            if sig == ('MOV', ('A', 'dir')):
                return [0xE5, b8(val(1))]
            if sig == ('MOV', ('Rn', 'A')):
                return [0xF8 + reg(0)]
            if sig == ('MOV', ('Rn', 'imm')):
                return [0x78 + reg(0), b8(val(1))]
            if sig == ('MOV', ('Rn', 'dir')):
                return [0xA8 + reg(0), b8(val(1))]
            if sig == ('MOV', ('dir', 'A')):
                return [0xF5, b8(val(0))]
            if sig == ('MOV', ('dir', 'imm')):
                return [0x75, b8(val(0)), b8(val(1))]
            if sig == ('MOV', ('dir', 'Rn')):
                return [0x88 + reg(1), b8(val(0))]
            if sig == ('MOV', ('DPTR', 'imm')):
                v = val(1)
                return [0x90, (v >> 8) & 0xFF, v & 0xFF]
            if sig == ('MOV', ('C', 'dir')):
                return [0xA2, b8(val(1))]
            if sig == ('MOV', ('dir', 'C')):
                return [0x92, b8(val(0))]
        if mn == 'MOVX':
            if sig == ('MOVX', ('A', '@DPTR')):
                return [0xE0]
            if sig == ('MOVX', ('@DPTR', 'A')):
                return [0xF0]
        if mn == 'MOVC' and sig == ('MOVC', ('A', '@A+DPTR')):
            return [0x93]
        alu = {'ADD': 0x2, 'ADDC': 0x3, 'ORL': 0x4, 'ANL': 0x5, 'XRL': 0x6, 'SUBB': 0x9}
        if mn in alu and k[0] == 'A':
            base = alu[mn] << 4
            if k[1] == 'imm':
                return [base | 0x4, b8(val(1))]
            if k[1] == 'dir':
                return [base | 0x5, b8(val(1))]
            if k[1] == 'Rn':
                return [base | 0x8 | reg(1)]
        if mn == 'INC':
            if k[0] == 'A':
                return [0x04]
            if k[0] == 'Rn':
                return [0x08 + reg(0)]
            if k[0] == 'DPTR':
                return [0xA3]
            if k[0] == 'dir':
                return [0x05, b8(val(0))]
        if mn == 'DEC' and k[0] == 'A':
            return [0x14]
        if mn == 'CLR':
            if k[0] == 'A':
                return [0xE4]
            if k[0] == 'C':
                return [0xC3]
            return [0xC2, b8(val(0))]
        if mn == 'SETB':
            if k[0] == 'C':
                return [0xD3]
            return [0xD2, b8(val(0))]
        if mn == 'CPL' and k[0] == 'dir':
            return [0xB2, b8(val(0))]
        if mn == 'RLC' and k[0] == 'A':
            return [0x33]
        if mn == 'RRC' and k[0] == 'A':
            return [0x13]
        if mn in ('PUSH', 'POP'):
            return [0xC0 if mn == 'PUSH' else 0xD0, b8(val(0))]
        raise AsmError('unsupported instruction %s %s at %04X' % (mn, ','.join(ops), pc))

    # ---------------------------------------------------------------- expected decoder text
    def expected_text(self, mn, ops, pc):
        """Render the instruction the way dis8051.decode prints it, from the *source* operands."""
        k = [self.kind(o) for o in ops]
        v = [self.ev(o.lstrip('#'), True) if k[i] in ('imm', 'dir') else None for i, o in enumerate(ops)]
        d = dis8051.direct
        bn = dis8051.bitname
        bit_mn = {'JB', 'JNB', 'JBC', 'CLR', 'SETB', 'CPL'}
        if mn in ('LJMP', 'LCALL', 'SJMP', 'JZ', 'JNZ', 'JC', 'JNC'):
            return '%s 0x%04X' % (mn, v[0])
        if mn in ('JB', 'JNB', 'JBC'):
            return '%s %s,0x%04X' % (mn, bn(v[0]), v[1])
        if mn == 'CJNE':
            return 'CJNE %s,#0x%02X,0x%04X' % (ops[0].upper(), v[1], v[2])
        if mn == 'DJNZ':
            return 'DJNZ %s,0x%04X' % (ops[0].upper(), v[1])
        parts = []
        for i, o in enumerate(ops):
            if k[i] == 'imm':
                parts.append('#0x%04X' % v[i] if (mn == 'MOV' and k[0] == 'DPTR') else '#0x%02X' % v[i])
            elif k[i] == 'dir':
                is_bit = (mn in bit_mn) or (mn == 'MOV' and 'C' in k)
                parts.append(bn(v[i]) if is_bit else d(v[i]))
            else:
                parts.append(o.upper())
        if mn in ('INC', 'DEC', 'CLR', 'SETB', 'CPL', 'RLC', 'RRC', 'PUSH', 'POP') or not ops:
            return (mn + ' ' + ','.join(parts)).strip()
        return '%s %s' % (mn, ','.join(parts))

    # ---------------------------------------------------------------- passes
    def parse(self):
        lines = []
        for n, raw in enumerate(self.src.splitlines(), 1):
            line = raw.split(';', 1)[0].rstrip()
            label = None
            m = re.match(r'^\s*([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$', line)
            if m:
                label, line = m.group(1), m.group(2)
            line = line.strip()
            mn, ops = None, []
            if line:
                m2 = re.match(r'^([A-Za-z_][A-Za-z0-9_]*)\s+EQU\s+(.+)$', line, re.I)
                if m2:
                    lines.append((n, raw, None, 'EQU', [m2.group(1), m2.group(2)]))
                    continue
                parts = line.split(None, 1)
                mn = parts[0].upper()
                ops = split_operands(parts[1]) if len(parts) > 1 else []
            lines.append((n, raw, label, mn, ops))
        return lines

    def run_pass(self, lines, final):
        pc = None
        out = bytearray()
        listing = []
        for n, raw, label, mn, ops in lines:
            if mn == 'EQU':
                self.sym[ops[0]] = self.ev(ops[1], final)
                listing.append('%-28s %s' % ('', raw))
                continue
            if mn == 'ORG':
                pc = self.ev(ops[0], final)
                if self.org is None:
                    self.org = pc
                listing.append('%-28s %s' % ('', raw))
                continue
            if label:
                if not final and label in self.sym:
                    raise AsmError('duplicate label %s' % label)
                self.sym[label] = pc
            if mn is None:
                listing.append('%-28s %s' % ('' if not label else '%04X' % pc, raw))
                continue
            if mn == 'DB':
                data = []
                for o in ops:
                    if o.startswith('"') and o.endswith('"'):
                        data += [ord(c) for c in o[1:-1]]
                    else:
                        data.append(self.ev(o, final) & 0xFF)
                code = data
            else:
                code = self.encode(mn, ops, pc, final)
            if final and pc - self.org != len(out):
                raise AsmError('non-contiguous output at %04X' % pc)
            if final and mn != 'DB':
                buf = bytes(code) + b'\x00\x00'
                image = bytearray(0x10000)
                image[pc:pc + len(buf)] = buf
                ln, text, _, _ = dis8051.decode(image, pc)
                exp = self.expected_text(mn, ops, pc)
                if ln != len(code) or text != exp:
                    raise AsmError('self-check failed at %04X: encoded %s decodes as %r (len %d), expected %r'
                                   % (pc, bytes(code).hex(), text, ln, exp))
            out += bytes(code)
            listing.append('%04X  %-22s %s' % (pc, ' '.join('%02X' % b for b in code), raw))
            pc += len(code)
        return out, listing

    def assemble(self):
        lines = self.parse()
        self.run_pass(lines, False)
        self.org = None
        out, listing = self.run_pass(lines, True)
        return self.org, bytes(out), listing, dict(self.sym)


def assemble(src):
    return Assembler(src).assemble()
