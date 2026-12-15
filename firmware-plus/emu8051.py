"""Minimal 8051 emulator for static-analysis experiments on the Hydra 10 image (read-only).

Not cycle exact. Cycle model is an approximation of a 1T core: bytes + 1, +2 when a jump is taken,
MUL 4, DIV 8, LCALL/ACALL 6, RET/RETI 6, MOVX +1, MOVC +2.
"""


import sys as _sys
_sys.path.insert(0, __file__.rsplit('\\', 1)[0].rsplit('/', 1)[0])
from dis8051 import decode as _decode
LEN = [_decode(bytes([op, 0, 0]), 0)[0] for op in range(256)]


class CPU:
    def __init__(self, code):
        self.code = bytes(code)
        self.iram = bytearray(256)
        self.sfr = bytearray(256)
        self.xram = bytearray(65536)
        self.pc = 0
        self.cycles = 0
        self.instr = 0
        self.sfr[0x81] = 0x07  # SP
        self.trace_calls = None

    # ---- registers
    @property
    def A(self):
        return self.sfr[0xE0]

    @A.setter
    def A(self, v):
        self.sfr[0xE0] = v & 0xFF

    @property
    def B(self):
        return self.sfr[0xF0]

    @B.setter
    def B(self, v):
        self.sfr[0xF0] = v & 0xFF

    @property
    def psw(self):
        return self.sfr[0xD0]

    @property
    def CY(self):
        return (self.sfr[0xD0] >> 7) & 1

    @CY.setter
    def CY(self, v):
        self.sfr[0xD0] = (self.sfr[0xD0] & 0x7F) | (0x80 if v else 0)

    def set_ac(self, v):
        self.sfr[0xD0] = (self.sfr[0xD0] & ~0x40 & 0xFF) | (0x40 if v else 0)

    def set_ov(self, v):
        self.sfr[0xD0] = (self.sfr[0xD0] & ~0x04 & 0xFF) | (0x04 if v else 0)

    @property
    def dptr(self):
        return (self.sfr[0x83] << 8) | self.sfr[0x82]

    @dptr.setter
    def dptr(self, v):
        v &= 0xFFFF
        self.sfr[0x83] = v >> 8
        self.sfr[0x82] = v & 0xFF

    def rbase(self):
        return self.sfr[0xD0] & 0x18

    def R(self, n):
        return self.iram[self.rbase() + n]

    def setR(self, n, v):
        self.iram[self.rbase() + n] = v & 0xFF

    # ---- memory
    def rd(self, a):  # direct
        return self.iram[a] if a < 0x80 else self.sfr[a]

    def wr(self, a, v):
        if a < 0x80:
            self.iram[a] = v & 0xFF
        else:
            self.sfr[a] = v & 0xFF

    def bitaddr(self, b):
        if b < 0x80:
            return 0x20 + (b >> 3), b & 7
        return b & 0xF8, b & 7

    def rbit(self, b):
        a, n = self.bitaddr(b)
        return (self.rd(a) >> n) & 1

    def wbit(self, b, v):
        a, n = self.bitaddr(b)
        x = self.rd(a)
        x = (x | (1 << n)) if v else (x & ~(1 << n))
        self.wr(a, x)

    def push(self, v):
        sp = (self.sfr[0x81] + 1) & 0xFF
        self.sfr[0x81] = sp
        self.iram[sp] = v & 0xFF

    def pop(self):
        sp = self.sfr[0x81]
        v = self.iram[sp]
        self.sfr[0x81] = (sp - 1) & 0xFF
        return v

    def fetch(self, off):
        return self.code[(self.pc + off) & 0xFFFF]

    # ---- arithmetic helpers
    def add(self, v, c=0):
        a = self.A
        r = a + v + c
        self.set_ac(((a & 0xF) + (v & 0xF) + c) > 0xF)
        self.set_ov(((a ^ r) & (v ^ r) & 0x80) != 0)
        self.CY = r > 0xFF
        self.A = r

    def subb(self, v):
        a = self.A
        c = self.CY
        r = a - v - c
        self.set_ac(((a & 0xF) - (v & 0xF) - c) < 0)
        self.set_ov(((a ^ v) & (a ^ r) & 0x80) != 0)
        self.CY = r < 0
        self.A = r & 0xFF

    def call(self, addr, ret):
        self.push(ret & 0xFF)
        self.push(ret >> 8)
        self.pc = addr

    # ---- execution
    def step(self):
        pc = self.pc
        op = self.code[pc]
        b1 = self.code[(pc + 1) & 0xFFFF]
        b2 = self.code[(pc + 2) & 0xFFFF]
        lo = op & 0xF
        hi = op >> 4
        cyc = 0
        nxt = pc + 1
        taken = False

        def rel(base, off):
            return (base + (off - 256 if off > 127 else off)) & 0xFFFF

        # operand fetch helper for ALU group (lo 4..F)
        def alu_src():
            if lo == 4:
                return b1, 2
            if lo == 5:
                return self.rd(b1), 2
            if lo in (6, 7):
                return self.iram[self.R(lo & 1)], 1
            return self.R(lo - 8), 1

        if lo == 1:  # AJMP/ACALL
            addr = ((pc + 2) & 0xF800) | ((op & 0xE0) << 3) | b1
            if op & 0x10:
                self.call(addr, pc + 2)
                cyc = 6
            else:
                self.pc = addr
                cyc = 4
            self.cycles += cyc
            self.instr += 1
            return
        if op == 0x00:
            nxt = pc + 1
        elif op == 0x02:
            self.pc = (b1 << 8) | b2
            self.cycles += 4
            self.instr += 1
            return
        elif op == 0x12:
            self.call((b1 << 8) | b2, pc + 3)
            self.cycles += 6
            self.instr += 1
            return
        elif op == 0x22 or op == 0x32:
            h = self.pop()
            l = self.pop()
            self.pc = (h << 8) | l
            self.cycles += 6
            self.instr += 1
            return
        elif op == 0x03:  # RR A
            a = self.A
            self.A = (a >> 1) | ((a & 1) << 7)
        elif op == 0x13:  # RRC A
            a = self.A
            c = self.CY
            self.CY = a & 1
            self.A = (a >> 1) | (c << 7)
        elif op == 0x23:  # RL A
            a = self.A
            self.A = ((a << 1) | (a >> 7)) & 0xFF
        elif op == 0x33:  # RLC A
            a = self.A
            c = self.CY
            self.CY = a >> 7
            self.A = ((a << 1) | c) & 0xFF
        elif op == 0x04:
            self.A = self.A + 1
        elif op == 0x14:
            self.A = self.A - 1
        elif op == 0x05:
            self.wr(b1, self.rd(b1) + 1)
            nxt = pc + 2
        elif op == 0x15:
            self.wr(b1, self.rd(b1) - 1)
            nxt = pc + 2
        elif hi == 0 and lo in (6, 7):
            r = self.R(lo & 1)
            self.iram[r] = (self.iram[r] + 1) & 0xFF
        elif hi == 1 and lo in (6, 7):
            r = self.R(lo & 1)
            self.iram[r] = (self.iram[r] - 1) & 0xFF
        elif hi == 0 and lo >= 8:
            self.setR(lo - 8, self.R(lo - 8) + 1)
        elif hi == 1 and lo >= 8:
            self.setR(lo - 8, self.R(lo - 8) - 1)
        elif op in (0x10, 0x20, 0x30):  # JBC JB JNB
            bit = self.rbit(b1)
            t = rel(pc + 3, b2)
            nxt = pc + 3
            if op == 0x10 and bit:
                self.wbit(b1, 0)
                nxt = t
                taken = True
            elif op == 0x20 and bit:
                nxt = t
                taken = True
            elif op == 0x30 and not bit:
                nxt = t
                taken = True
        elif op in (0x40, 0x50, 0x60, 0x70, 0x80):
            t = rel(pc + 2, b1)
            nxt = pc + 2
            cond = {0x40: self.CY == 1, 0x50: self.CY == 0, 0x60: self.A == 0, 0x70: self.A != 0, 0x80: True}[op]
            if cond:
                nxt = t
                taken = True
        elif hi in (2, 3) and lo >= 4:
            v, ln = alu_src()
            self.add(v, self.CY if hi == 3 else 0)
            nxt = pc + ln
        elif hi == 4 and lo >= 4:
            v, ln = alu_src()
            self.A = self.A | v
            nxt = pc + ln
        elif hi == 5 and lo >= 4:
            v, ln = alu_src()
            self.A = self.A & v
            nxt = pc + ln
        elif hi == 6 and lo >= 4:
            v, ln = alu_src()
            self.A = self.A ^ v
            nxt = pc + ln
        elif hi == 9 and lo >= 4:
            v, ln = alu_src()
            self.subb(v)
            nxt = pc + ln
        elif op in (0x42, 0x52, 0x62):
            v = self.rd(b1)
            v = {0x42: v | self.A, 0x52: v & self.A, 0x62: v ^ self.A}[op]
            self.wr(b1, v)
            nxt = pc + 2
        elif op in (0x43, 0x53, 0x63):
            v = self.rd(b1)
            v = {0x43: v | b2, 0x53: v & b2, 0x63: v ^ b2}[op]
            self.wr(b1, v)
            nxt = pc + 3
        elif op == 0x72:
            self.CY = self.CY | self.rbit(b1)
            nxt = pc + 2
        elif op == 0x82:
            self.CY = self.CY & self.rbit(b1)
            nxt = pc + 2
        elif op == 0xA0:
            self.CY = self.CY | (1 - self.rbit(b1))
            nxt = pc + 2
        elif op == 0xB0:
            self.CY = self.CY & (1 - self.rbit(b1))
            nxt = pc + 2
        elif op == 0x73:
            self.pc = (self.A + self.dptr) & 0xFFFF
            self.cycles += 4
            self.instr += 1
            return
        elif op == 0x74:
            self.A = b1
            nxt = pc + 2
        elif op == 0x75:
            self.wr(b1, b2)
            nxt = pc + 3
        elif op in (0x76, 0x77):
            self.iram[self.R(op & 1)] = b1
            nxt = pc + 2
        elif 0x78 <= op <= 0x7F:
            self.setR(op - 0x78, b1)
            nxt = pc + 2
        elif op == 0x83:
            self.A = self.code[(self.A + pc + 1) & 0xFFFF]
            cyc += 2
        elif op == 0x84:  # DIV AB
            a, b = self.A, self.B
            self.CY = 0
            if b == 0:
                self.set_ov(1)
            else:
                self.A, self.B = a // b, a % b
                self.set_ov(0)
            cyc += 7
        elif op == 0x85:
            self.wr(b2, self.rd(b1))
            nxt = pc + 3
        elif op in (0x86, 0x87):
            self.wr(b1, self.iram[self.R(op & 1)])
            nxt = pc + 2
        elif 0x88 <= op <= 0x8F:
            self.wr(b1, self.R(op - 0x88))
            nxt = pc + 2
        elif op == 0x90:
            self.dptr = (b1 << 8) | b2
            nxt = pc + 3
        elif op == 0x92:
            self.wbit(b1, self.CY)
            nxt = pc + 2
        elif op == 0x93:
            self.A = self.code[(self.A + self.dptr) & 0xFFFF]
            cyc += 2
        elif op == 0xA2:
            self.CY = self.rbit(b1)
            nxt = pc + 2
        elif op == 0xA3:
            self.dptr = self.dptr + 1
        elif op == 0xA4:  # MUL
            r = self.A * self.B
            self.A, self.B = r & 0xFF, r >> 8
            self.CY = 0
            self.set_ov(r > 0xFF)
            cyc += 3
        elif op in (0xA6, 0xA7):
            self.iram[self.R(op & 1)] = self.rd(b1)
            nxt = pc + 2
        elif 0xA8 <= op <= 0xAF:
            self.setR(op - 0xA8, self.rd(b1))
            nxt = pc + 2
        elif op == 0xB2:
            self.wbit(b1, 1 - self.rbit(b1))
            nxt = pc + 2
        elif op == 0xB3:
            self.CY = 1 - self.CY
        elif op in (0xB4, 0xB5, 0xB6, 0xB7) or 0xB8 <= op <= 0xBF:
            if op == 0xB4:
                x, y = self.A, b1
            elif op == 0xB5:
                x, y = self.A, self.rd(b1)
            elif op in (0xB6, 0xB7):
                x, y = self.iram[self.R(op & 1)], b1
            else:
                x, y = self.R(op - 0xB8), b1
            self.CY = 1 if x < y else 0
            nxt = pc + 3
            if x != y:
                nxt = rel(pc + 3, b2)
                taken = True
        elif op == 0xC0:
            self.push(self.rd(b1))
            nxt = pc + 2
        elif op == 0xD0:
            self.wr(b1, self.pop())
            nxt = pc + 2
        elif op == 0xC2:
            self.wbit(b1, 0)
            nxt = pc + 2
        elif op == 0xC3:
            self.CY = 0
        elif op == 0xD2:
            self.wbit(b1, 1)
            nxt = pc + 2
        elif op == 0xD3:
            self.CY = 1
        elif op == 0xC4:
            a = self.A
            self.A = ((a << 4) | (a >> 4)) & 0xFF
        elif op == 0xC5:
            a = self.A
            self.A = self.rd(b1)
            self.wr(b1, a)
            nxt = pc + 2
        elif op in (0xC6, 0xC7):
            r = self.R(op & 1)
            a = self.A
            self.A = self.iram[r]
            self.iram[r] = a
        elif 0xC8 <= op <= 0xCF:
            n = op - 0xC8
            a = self.A
            self.A = self.R(n)
            self.setR(n, a)
        elif op == 0xD4:  # DA A (rare)
            a = self.A
            if (a & 0xF) > 9 or (self.psw & 0x40):
                a += 6
            if (a >> 4) > 9 or self.CY or a > 0xFF:
                a += 0x60
                self.CY = 1
            self.A = a & 0xFF
        elif op == 0xD5:
            v = (self.rd(b1) - 1) & 0xFF
            self.wr(b1, v)
            nxt = pc + 3
            if v:
                nxt = rel(pc + 3, b2)
                taken = True
        elif op in (0xD6, 0xD7):
            r = self.R(op & 1)
            a = self.A
            m = self.iram[r]
            self.A = (a & 0xF0) | (m & 0x0F)
            self.iram[r] = (m & 0xF0) | (a & 0x0F)
        elif 0xD8 <= op <= 0xDF:
            n = op - 0xD8
            v = (self.R(n) - 1) & 0xFF
            self.setR(n, v)
            nxt = pc + 2
            if v:
                nxt = rel(pc + 2, b1)
                taken = True
        elif op == 0xE0:
            self.A = self.xram[self.dptr]
            cyc += 1
        elif op in (0xE2, 0xE3):
            self.A = self.xram[(self.sfr[0xA0] << 8) | self.R(op & 1)]
            cyc += 1
        elif op == 0xE4:
            self.A = 0
        elif op == 0xE5:
            self.A = self.rd(b1)
            nxt = pc + 2
        elif op in (0xE6, 0xE7):
            self.A = self.iram[self.R(op & 1)]
        elif 0xE8 <= op <= 0xEF:
            self.A = self.R(op - 0xE8)
        elif op == 0xF0:
            self.xram[self.dptr] = self.A
            cyc += 1
        elif op in (0xF2, 0xF3):
            self.xram[(self.sfr[0xA0] << 8) | self.R(op & 1)] = self.A
            cyc += 1
        elif op == 0xF4:
            self.A = (~self.A) & 0xFF
        elif op == 0xF5:
            self.wr(b1, self.A)
            nxt = pc + 2
        elif op in (0xF6, 0xF7):
            self.iram[self.R(op & 1)] = self.A
        elif 0xF8 <= op <= 0xFF:
            self.setR(op - 0xF8, self.A)
        elif op == 0xA5:
            raise RuntimeError('undefined opcode at %04X' % pc)
        else:
            raise RuntimeError('unhandled opcode %02X at %04X' % (op, pc))
        self.cycles += LEN[op] + 1 + cyc + (2 if taken else 0)
        self.instr += 1
        self.pc = nxt & 0xFFFF

    def run_call(self, addr, max_instr=50_000_000, regs=None):
        """Call a subroutine and run until it returns. Returns (instructions, cycles)."""
        if regs:
            for k, v in regs.items():
                self.setR(k, v)
        sentinel = 0xFFFE
        sp0 = self.sfr[0x81]
        self.push(sentinel & 0xFF)
        self.push(sentinel >> 8)
        self.pc = addr
        i0, c0 = self.instr, self.cycles
        while self.pc != sentinel:
            self.step()
            if self.instr - i0 > max_instr:
                raise RuntimeError('runaway at %04X' % self.pc)
        self.sfr[0x81] = sp0
        return self.instr - i0, self.cycles - c0
