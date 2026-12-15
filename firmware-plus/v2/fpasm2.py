"""fpasm2: the v1 assembler (../fpasm.py) extended for Firmware+ v2. Offline only.

Additions over fpasm:
  * several ORG sections in one source (the v2 add-on uses 0xB000-0xB1FF and 0xAEC0-0xAFFF);
  * MUL AB, XCH A,Rn, DEC Rn, ANL/ORL/XRL direct,#imm.
Every emitted instruction is still decoded again with ../dis8051.py and compared with the text expected from
the source operands (the v1 self-check), so an encoding mistake aborts the build.

Usage (library): assemble(source_text) -> (sections [(origin, bytes)], listing_lines, symbols)
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import fpasm  # noqa: E402
import dis8051  # noqa: E402

AsmError = fpasm.AsmError


class Assembler2(fpasm.Assembler):
    def encode(self, mn, ops, pc, final):
        k = [self.kind(o) for o in ops]
        if mn == 'MUL' and [o.upper() for o in ops] == ['AB']:
            return [0xA4]
        if mn == 'XCH' and k == ['A', 'Rn']:
            return [0xC8 + fpasm.REG[ops[1].upper()]]
        if mn == 'DEC' and k == ['Rn']:
            return [0x18 + fpasm.REG[ops[0].upper()]]
        if mn in ('ANL', 'ORL', 'XRL') and k == ['dir', 'imm']:
            d = self.ev(ops[0], final)
            v = self.ev(ops[1].lstrip('#'), final)
            if final and not (0 <= d <= 0xFF and 0 <= v <= 0xFF):
                raise AsmError('operand out of range at %04X' % pc)
            return [{'ORL': 0x43, 'ANL': 0x53, 'XRL': 0x63}[mn], d & 0xFF, v & 0xFF]
        return super().encode(mn, ops, pc, final)

    def expected_text(self, mn, ops, pc):
        if mn == 'MUL':
            return 'MUL AB'
        return super().expected_text(mn, ops, pc)

    def run_pass(self, lines, final):
        pc = None
        sections = []          # [origin, bytearray]
        listing = []
        for n, raw, label, mn, ops in lines:
            if mn == 'EQU':
                self.sym[ops[0]] = self.ev(ops[1], final)
                listing.append('%-28s %s' % ('', raw))
                continue
            if mn == 'ORG':
                pc = self.ev(ops[0], final)
                sections.append([pc, bytearray()])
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
                code = []
                for o in ops:
                    if o.startswith('"') and o.endswith('"'):
                        code += [ord(c) for c in o[1:-1]]
                    else:
                        v = self.ev(o, final)
                        if final and not 0 <= v <= 0xFF:
                            raise AsmError('DB value out of range at %04X: %r' % (pc, o))
                        code.append(v & 0xFF)
            else:
                code = self.encode(mn, ops, pc, final)
            org, out = sections[-1]
            if final and pc - org != len(out):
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
        return sections, listing

    def assemble(self):
        lines = self.parse()
        self.run_pass(lines, False)
        sections, listing = self.run_pass(lines, True)
        # sections must not overlap
        spans = sorted((o, o + len(b)) for o, b in sections)
        for (a0, a1), (b0, b1) in zip(spans, spans[1:]):
            if b0 < a1:
                raise AsmError('sections overlap: %04X-%04X and %04X-%04X' % (a0, a1 - 1, b0, b1 - 1))
        return [(o, bytes(b)) for o, b in sections], listing, dict(self.sym)


def assemble(src):
    return Assembler2(src).assemble()
