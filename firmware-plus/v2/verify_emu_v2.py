"""Offline verification of Firmware+ v2 with the project's 8051 emulator (../emu8051.py). No device I/O.

Usage: python -I verify_emu_v2.py <stock 65,536-byte image> <v2-patched 65,536-byte image>

Extends ../verify_emu.py (v1). Sections A-D are the 52 v1 checks, run against the v2 image:
A. boot from 0x0000 through the boot loader in lockstep with stock (now aware of LJMP hooks that replace
   two stock instructions, e.g. the engine entry 0x0441); same final RAM/SFR state; add-on XRAM untouched.
B. GET feature 6 (flash reads identical to stock, 0x8A status block, 0x83 after 0x8A).
C. SET feature 5 (8B queued/rejected; other commands, including [05 8C ..], stored exactly like stock).
D. every whitelisted system function == the Fn-key path; injected bad queue bytes dropped.
New for v2:
E. a frame through the real USB ISR (vector 0x3B -> A72C -> 0x927A): SETUP, 129 OUT packets, one interrupt
   each; the stock flash-write preparation never runs; IRAM 0x08-0x0F and the 0x06DD buffer untouched.
F. the frame appears in the LED frame buffer (brightness, indicators, row 6) and survives engine steps and
   key events of animated and key-reactive effects, which do repaint the stock image from the same state.
G. timeout: direct mode ends between (t-1)*128 and t*128 ticks after the last frame; afterwards the firmware
   runs in lockstep with stock from the same state (the user's effect re-initialised).
H. leave command [05 8D 00].
I. garbage: malformed 0x8D transfers and fuzzed reports end in exactly the stock state; aborted frames are
   never shown; [05 8D xx] with xx != 0 changes nothing.
J. stack depth (USB ISR and main loop) against stock.
K. timing estimate (emulator cycle model, 24 MHz).
L. frames streamed with every packet interrupting the main loop at pseudo-random instructions.
M. brightness levels 0-4 and raw frames; N. lights off; O. indicators; P. idle equivalence over effects.
"""
import copy
import os
import random
import sys
from collections import deque

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)
from emu8051 import CPU  # noqa: E402
from fpasm2 import assemble  # noqa: E402
import verify_emu as v1  # noqa: E402  (helpers only: get_feature6, set_feature5, state_diff)

SECTIONS, _, SYM = assemble(open(os.path.join(HERE, 'addon-v2.asm')).read())
ADDON = [(o, o + len(b)) for o, b in SECTIONS]
FP_Q, FP_LAST, FP_EXEC, FP_REJ, FP_STRM, FP_S242, FP_SAFC, FP_ACC = range(0x0E20, 0x0E28)
FP_MAIN = SYM['fp_main']
DM_ACT, DM_NFR, FR_RDY, RX_LEFT, DM_TMO = SYM['DM_ACT'], SYM['DM_NFR'], SYM['FR_RDY'], SYM['RX_LEFT'], SYM['DM_TMO']
FBUF, FLEN = SYM['FBUF'], SYM['FLEN']
PRIVATE = set(range(0x0E00, 0x1000))
WHITELIST = [0x01, 0x09, 0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x12, 0x13]
FRAME = 0x01AE
LJMP_HOOKS = {0x02BD, 0x02F1, 0x0441, 0x2739, 0x99BA}
SCALE = {0: 17, 1: 68, 2: 119, 3: 178}
failures = []
notes = []


def check(cond, msg):
    print(('  ok    ' if cond else '  FAIL  ') + msg)
    if not cond:
        failures.append(msg)


def in_addon(pc):
    return any(a <= pc < b for a, b in ADDON)


# ------------------------------------------------------------------------------------------------ machine
class Host(CPU):
    """The CPU plus the host side of EP0: packets the stock code fetches by polling 0x93.4 at 0xACEE."""

    def __init__(self, code):
        super().__init__(code)
        self.pending = deque()
        self.max_sp = 0

    def load_out(self, pkt):
        self.xram[0x1100:0x1100 + len(pkt)] = pkt
        self.sfr[0x9E] = (self.sfr[0x9E] & 0xF0) | len(pkt)
        self.sfr[0x93] |= 0x10

    def step(self):
        if self.pc == 0xACEE and not (self.sfr[0x93] & 0x10):
            if not self.pending:
                raise RuntimeError('device polls for an OUT packet the host does not have')
            self.load_out(self.pending.popleft())
        super().step()
        if self.sfr[0x81] > self.max_sp:
            self.max_sp = self.sfr[0x81]


def clone(c, code=None):
    n = copy.copy(c)
    n.iram, n.sfr, n.xram = bytearray(c.iram), bytearray(c.sfr), bytearray(c.xram)
    n.pending = deque(c.pending)
    if code is not None:
        n.code = bytes(code)
    return n


REGS = ('iram 00', 'iram 01', 'iram 02', 'iram 03', 'iram 04', 'iram 05', 'iram 06', 'iram 07',
        'sfr 82', 'sfr 83', 'sfr D0', 'sfr E0', 'sfr F0')


USB_BOOKKEEPING = ('sfr 9', 'xram 11', 'xram 0C0', 'xram 0C1', 'xram 0BF', 'xram 0BE', 'xram 0374', 'xram 0375')


def diff(a, b, skip_xram=PRIVATE):
    """State differences except scratch registers and dead stack bytes above SP (same SP required)."""
    sp = min(a.sfr[0x81], b.sfr[0x81])
    dead = tuple('iram %02X' % i for i in range(sp + 1, 0x30))
    return [x for x in v1.state_diff(a, b, skip_xram=skip_xram) if not x.startswith(REGS + dead)]


def not_usb(d):
    return [x for x in d if not x.startswith(USB_BOOKKEEPING)]


def isr(cpu):
    """One USB interrupt through the real vector 0x3B (A72C saves/restores, 0x927A dispatches)."""
    sp = cpu.sfr[0x81]
    cpu.max_sp = sp
    n, cyc = cpu.run_call(0x003B)
    assert cpu.sfr[0x81] == sp
    return n, cyc, cpu.max_sp - sp


def usb_setup(cpu, pkt):
    cpu.xram[0x1100:0x1108] = bytes(pkt)
    cpu.sfr[0x92] = 0x10
    cpu.sfr[0x93] = 0
    return isr(cpu)


def usb_out(cpu, pkt):
    """Deliver one OUT data packet; the host may only do so after the device handed the buffer back."""
    cpu.sfr[0x92] = 0
    cpu.sfr[0x93] = 0
    cpu.sfr[0x97] &= ~0x04
    cpu.load_out(pkt)
    return isr(cpu)


def set_report(cpu, rid, data, wlength=None, stop_after=None):
    """SET_REPORT feature <rid>, interface 1. Returns (ok, per-packet stats). ok = every packet was accepted
    (buffer handed back) and the status stage was armed at the end."""
    wl = len(data) if wlength is None else wlength
    usb_setup(cpu, [0x21, 0x09, rid, 0x03, 0x01, 0x00, wl & 0xFF, wl >> 8])
    pk = [bytes(data[i:i + 8]) for i in range(0, len(data), 8)]
    cpu.pending = deque(pk[1:])
    stats = [usb_out(cpu, pk[0])]
    sent = 1
    ok = True
    while cpu.pending:
        if stop_after is not None and sent >= stop_after:
            cpu.pending.clear()
            return ok, stats
        if not (cpu.sfr[0x97] & 0x04 and (cpu.sfr[0x9E] & 0x0F) == 0):
            ok = False
            break
        stats.append(usb_out(cpu, cpu.pending.popleft()))
        sent += 1
    ok = ok and bool(cpu.sfr[0x97] & 0x04) and (cpu.sfr[0x9B] & 0x0F) == 0   # status stage armed
    return ok, stats


def frame_report(payload, flags=0, tmo=0, magic=(0x46, 0x2B), cmd=0x8D):
    body = bytes(payload) + bytes(1024 - len(payload))
    return bytes([0x06, cmd, flags, tmo, magic[0], magic[1], 0, 0]) + body


def tick(cpu, n):
    x = cpu.xram
    for _ in range(n):
        v = ((x[0x0391] << 8) | x[0x0392]) + 1
        x[0x0391], x[0x0392] = (v >> 8) & 0xFF, v & 0xFF
        for a in (0x069C, 0x05DB, 0x0395, 0x05A9, 0x06B0):
            x[a] = (x[a] + 1) & 0xFF


def main_pass(cpu, ticks=2, inject=None):
    """One main-loop pass 0x7685-0x76EC: settings recompute, 0x76E3 (scan + Firmware+), 0x0441, 0x0181.
    inject: dict {instruction index: callable(cpu)} run as interrupts (only while EA = 1)."""
    tick(cpu, ticks)
    cpu.pc = 0x7685
    sp = cpu.sfr[0x81]
    n = 0
    while cpu.pc != 0x76EC:
        if inject and n in inject and (cpu.sfr[0xA8] & 0x80):
            pc = cpu.pc
            inject.pop(n)(cpu)
            cpu.pc = pc
        cpu.step()
        n += 1
        if n > 5_000_000:
            raise RuntimeError('main pass runaway at %04X' % cpu.pc)
    assert cpu.sfr[0x81] == sp
    return n


def boot(img):
    c = Host(img)
    c.pc = 0x0000
    n = 0
    while c.pc != 0x7608:
        c.step()
        n += 1
        if n > 5_000_000:
            raise RuntimeError('boot did not reach the main loop')
    return c


def use_effect(c, mode, colour=0, bright=4, speed=4):
    """Select an effect the way a settings load + end of the boot animation leave it."""
    x = c.xram
    x[0x0191] = mode
    x[0x039C] = mode
    x[0x03AB + 2 * mode] = colour
    x[0x03AC + 2 * mode] = (speed << 4) | bright
    x[0x05A8] = 0xFF          # force init
    c.wbit(0x4B, 0)           # bit 29.3: boot animation over
    c.wbit(0x00, 0)           # backlight on


def frame_of(c):
    return bytes(c.xram[FRAME:FRAME + FLEN])


def reserved(c):
    out = set()
    for ch in range(17):
        for row in range(6):
            t = clone(c)
            t.run_call(0x85F3, regs={7: row, 5: ch})
            if t.R(7):
                out.add((ch, row))
    return out


def expected(c_before, payload, s, rsv):
    exp = bytearray(frame_of(c_before))
    for ch in range(17):
        for row in range(6):
            if (ch, row) in rsv:
                continue
            for k in range(3):
                i = ch * 21 + row * 3 + k
                exp[i] = (payload[i] * s + 255) >> 8
    return bytes(exp)


def pattern(seed, n=FLEN):
    r = random.Random(seed)
    return bytes(r.randrange(256) for _ in range(n))


def push(c, payload, flags=0, tmo=0):
    ok, st = set_report(c, 6, frame_report(payload, flags, tmo))
    return ok, st


# ------------------------------------------------------------------------------------------------ A
def boot_lockstep(stock_img, patched_img, n):
    s, p = Host(stock_img), Host(patched_img)
    s.pc = p.pc = 0x0000
    addon_steps = 0
    hook_hits = {}
    for i in range(n):
        while in_addon(p.pc):
            p.step()
            addon_steps += 1
        if p.pc != s.pc:
            return False, 'diverged after %d instr: stock %04X patched %04X' % (i, s.pc, p.pc), s, p, addon_steps, hook_hits
        if s.pc in LJMP_HOOKS:
            hook_hits[s.pc] = hook_hits.get(s.pc, 0) + 1
            p.step()                       # LJMP into the add-on
            while in_addon(p.pc):
                p.step()
                addon_steps += 1
            k = 0
            while s.pc != p.pc and k < 4:  # stock runs the displaced instructions
                s.step()
                k += 1
            if s.pc != p.pc:
                return False, 'hook %04X: add-on returned to %04X, stock reached %04X' % (s.pc, p.pc, s.pc), s, p, addon_steps, hook_hits
            continue
        s.step()
        p.step()
    while in_addon(p.pc):
        p.step()
        addon_steps += 1
    return True, 'pc %04X' % s.pc, s, p, addon_steps, hook_hits


def main():
    stock_img = open(sys.argv[1], 'rb').read()
    patched_img = open(sys.argv[2], 'rb').read()
    assert len(stock_img) == len(patched_img) == 65536
    check(patched_img[0xB000:0xB004] == b'FW+\x02', 'tag at 0xB000 = "FW+" 02')

    # ================================================================ v1 checks (52)
    if '--v2-only' not in sys.argv:          # development shortcut; the full run is the default
        v1_checks(stock_img, patched_img)
    v2_checks(stock_img, patched_img)


def v1_checks(stock_img, patched_img):
    print('A. boot lockstep from 0x0000 (bootloader entry, then app), 1,500,000 instructions')
    ok, msg, s0, p0, addon_steps, hits = boot_lockstep(stock_img, patched_img, 1_500_000)
    check(ok, 'same app instruction stream (%s), %d add-on instructions interleaved, LJMP hooks hit %s'
          % (msg, addon_steps, {'%04X' % k: v for k, v in hits.items()}))
    d = v1.state_diff(s0, p0)
    check(not d, 'same IRAM 0x00-0x2F / XRAM / SFR state after the run %s' % (d[:6] if d else ''))
    check(s0.sfr[0x81] == p0.sfr[0x81], 'same SP (%02X)' % s0.sfr[0x81])
    check(all(p0.xram[a] == 0 for a in range(0x0E00, 0x1000)), 'add-on XRAM 0x0E00-0x0FFF untouched while idle')

    print('B. GET feature 6')
    for cmd, hi, lo in ((0x84, 0xD4, 0x00), (0x83, 0xC8, 0x00), (0x89, 0xC8, 0x00), (0x84, 0xA8, 0x00)):
        rs, arm_s, _ = v1.get_feature6(clone(s0), cmd, hi, lo)
        rp, arm_p, _ = v1.get_feature6(clone(p0), cmd, hi, lo)
        check(rs == rp and arm_s and arm_p, 'cmd %02X @%02X%02X: stock and patched replies identical (%d bytes)'
              % (cmd, hi, lo, len(rs)))
    rs, _, _ = v1.get_feature6(clone(s0), 0x84, 0xD4, 0x00)
    check(rs[:8] == bytes([6, 0x84, 0xD4, 0, 0x84, 0, 0, 0]) and rs[8:] == stock_img[0xD400:0xD800],
          'cmd 84 reply = [06 84 D4 00 84 00 00 00] + flash 0xD400-0xD7FF (matches the verified device behaviour)')
    rb, _, _ = v1.get_feature6(clone(p0), 0x84, 0xB0, 0x00)
    check(rb[8:8 + 4] == b'FW+\x02', 'cmd 84 @B000 on the patched image shows the FW+ tag (version byte now 02)')
    p1 = clone(p0)
    for a, v in ((0x0372, 0x0B), (0x06CA, 0x07), (0x039E, 0x02), (0x039F, 0x00), (0x0C16, 0x02),
                 (0x03A0, 0x01), (0x03A1, 0x00), (0x0B19, 0x00), (0x039C, 0x05), (0x0191, 0x05),
                 (0x0192, 0x03), (0x0B00, 0x04), (0x0B18, 0x02), (0x05BD, 0x80)):
        p1.xram[a] = v
    p1.sfr[0xF8] = 0xB0
    p1.wbit(0x00, 1)
    p1.wbit(0x3D, 1)
    p1.wbit(0x2E, 1)
    rp, armed, packets = v1.get_feature6(p1, 0x8A)
    sb = rp[8:40]
    print('     8A reply header %s, status block %s' % (rp[:8].hex(' '), sb.hex(' ')))
    check(len(rp) == 1032 and armed, '0x8A reply is 1032 bytes in %d packets' % packets)
    check(rp[:8] == bytes([6, 0x8A, 0, 0, 0x8A, 0, 0, 0]), '0x8A header = 06 8A hi lo 8A 00 00 00')
    exp = bytes([0x46, 0x2B, 0x01, 0x20, 0x0B, 0x07, 0x02, 0x00, 0x02, 0x01, 0x00, 0x00, 0x05, 0x05, 0x03, 0x04,
                 0x02, 0x80, 0, 0, 0, 0, 0, 0xB0, 0x1F])
    check(sb[:25] == exp, 'status block fields 0x00-0x18 as expected (got %s)' % sb[:25].hex(' '))
    check(sb[0x19] == p1.iram[0x20] and sb[0x1A] == p1.iram[0x25] and sb[0x1B] == p1.iram[0x27]
          and sb[0x1C] == p1.iram[0x28] and sb[0x1D] == p1.iram[0x29], 'raw bit bytes 0x20/25/27/28/29')
    check(all(b == 0 for b in rp[40:]), 'bytes after the 32-byte block are 0')
    check(p1.xram[FP_STRM] == 1 and (p1.iram[0x2B] & 1) == 1, 'stream flag and bit 2B.0 set after 0x8A')
    r83p, _, _ = v1.get_feature6(p1, 0x83, 0xC8, 0x00)
    r83s, _, _ = v1.get_feature6(clone(s0), 0x83, 0xC8, 0x00)
    check(r83p == r83s and p1.xram[FP_STRM] == 0, 'a 0x83 read after 0x8A streams flash again (identical to stock)')

    print('C. SET feature 5')
    for data in ([5, 0x84, 0xD4, 0, 0, 0], [5, 0xA5, 0x12, 0, 0, 0], [5, 0x5A, 0, 0, 0, 0], [6, 0x84, 0, 0, 0, 0],
                 [5, 0x8C, 0x09, 0, 0, 0]):
        a, b = clone(s0), clone(p0)
        ack_a, ack_b = v1.set_feature5(a, data), v1.set_feature5(b, data)
        dd = v1.state_diff(a, b)
        check(not dd and ack_a and ack_b, 'report %s: same state as stock, status stage armed %s'
              % (bytes(data).hex(' '), dd[:4] if dd else ''))
    b = clone(p0)
    b.iram[0x08:0x10] = bytes([5, 0x8A, 0, 0, 0, 0, 0, 0])
    ack = v1.set_feature5(b, [5, 0x8B, 0x09, 0, 0, 0])
    check(ack and b.xram[FP_Q] == 0x09 and b.xram[FP_ACC] == 1 and b.iram[0x08:0x10] == bytes([5, 0x8A, 0, 0, 0, 0, 0, 0]),
          '[05 8B 09] queued (Q=09, accepted=1), pending GET cmd in IRAM 0x08-0x0F untouched, ACKed')
    ack = v1.set_feature5(b, [5, 0x8B, 0x05, 0, 0, 0])
    check(ack and b.xram[FP_Q] == 0x09 and b.xram[FP_REJ] == 1, '[05 8B 05] (factory reset) rejected, queue unchanged')
    ack = v1.set_feature5(b, [5, 0x8B, 0x00, 0, 0, 0])
    check(ack and b.xram[FP_REJ] == 2, '[05 8B 00] rejected')

    print('D. queued system function == key path (0x38AE, type 0x0E) + 0x6EEA tail')
    for wireless in (0, 1):
        for sub in WHITELIST:
            base = clone(s0)
            base.xram[0x039F] = wireless
            base.xram[0x039E] = 0x01
            base.wbit(0x20, 0)
            st = clone(base)
            st.xram[0x0AFF] = 0x0E
            st.xram[0x0AFC] = sub
            st.wbit(0x22, 0)
            n_s, _ = st.run_call(0x38AE)
            if not st.rbit(0x4B):
                st.wbit(0x31, 1)
            pt = clone(base, patched_img)
            pt.xram[0x0AFC] = 0x55
            pt.wbit(0x22, 1)
            pt.xram[FP_Q] = sub
            n_p, _ = pt.run_call(FP_MAIN)
            skip_x = set(range(0x0E20, 0x0E28)) | {0x0AFC, 0x0AFF, 0x0BCD}
            regs = ('iram 0', 'iram 24', 'sfr 82', 'sfr 83', 'sfr D0', 'sfr E0', 'sfr F0')
            dd = [x for x in v1.state_diff(st, pt, skip_xram=skip_x) if not x.startswith(regs)]
            st2, pt2 = clone(st), clone(pt)
            for fn in (0x0441, 0x0181):
                st2.run_call(fn)
                pt2.run_call(fn)
            dd += ['after 0441/0181: ' + x for x in v1.state_diff(st2, pt2, skip_xram=skip_x) if not x.startswith(regs)]
            same24 = (st.iram[0x24] & ~0x04) == (pt.iram[0x24] & ~0x04)
            restored = pt.xram[0x0AFC] == 0x55 and pt.rbit(0x22) == 1
            check(not dd and same24 and restored and pt.xram[FP_Q] == 0 and pt.xram[FP_LAST] == sub
                  and pt.xram[FP_EXEC] == 1,
                  'wireless=%d sub %02X: same effect as the Fn key (%d vs %d instr), 0x0AFC/bit24.2 restored %s'
                  % (wireless, sub, n_s, n_p, dd[:4] if dd else ''))
    for sub, what, probe in ((0x09, 'backlight bit 20.0 toggles', lambda c: c.rbit(0x00)),
                             (0x12, 'Fn lock bit 27.5 toggles', lambda c: c.rbit(0x3D)),
                             (0x01, 'Win lock 0x03A0 toggles', lambda c: c.xram[0x03A0])):
        c = clone(p0)
        before = probe(c)
        c.xram[FP_Q] = sub
        c.run_call(FP_MAIN)
        check(probe(c) != before, 'sub %02X: %s (%s -> %s)' % (sub, what, before, probe(c)))
    c = clone(p0)
    c.run_call(FP_MAIN)
    check(c.xram[FP_EXEC] == 0, 'empty queue: hook only calls 0xAE63')
    for bad in (0x05, 0x11, 0x02, 0x04, 0xFF):
        c = clone(p0)
        ref = clone(p0)
        c.xram[FP_Q] = bad
        c.run_call(FP_MAIN)
        ref.run_call(0xAE63)
        dd = [x for x in v1.state_diff(ref, c, skip_xram={FP_Q}) if not x.startswith(('iram 0', 'sfr 82', 'sfr 83', 'sfr D0', 'sfr E0'))]
        check(not dd and c.xram[FP_Q] == 0 and c.xram[FP_EXEC] == 0,
              'queue byte %02X injected directly (bypassing the USB check) is dropped by the main-loop whitelist %s'
              % (bad, dd[:3] if dd else ''))



def v2_checks(stock_img, patched_img):
    # a clean main-loop state on both images, effect 3 (spectrum cycle: repaints every LED each step)
    S = boot(stock_img)
    P = boot(patched_img)
    for c in (S, P):
        use_effect(c, 3, colour=0, bright=4, speed=4)
    for _ in range(40):
        main_pass(S)
        main_pass(P)
    check(not diff(S, P, skip_xram=set()), 'P0 setup: 40 passes of effect 3 on both images give identical state')

    print('E. a frame through the real USB ISR')
    pay = pattern(1)
    c = clone(P)
    before = clone(c)
    ok, st = push(c, pay)
    n_isr = [x[0] for x in st]
    cyc_isr = [x[1] for x in st]
    depth = [x[2] for x in st]
    check(ok and len(st) == 129 and c.xram[0x0C1E] == 0, 'SETUP + 129 OUT packets, one interrupt each; every '
          'packet handed back, status stage armed, EP0 idle afterwards')
    check(c.xram[FR_RDY] == 1 and c.xram[DM_NFR] == 1 and c.xram[RX_LEFT] == 0,
          'frame complete: FR_RDY = 1, frames received = 1')
    check(bytes(c.xram[FBUF:FBUF + FLEN]) == pay, 'receive buffer 0x%04X holds the 357 payload bytes' % FBUF)
    check(c.iram[0x08:0x10] == before.iram[0x08:0x10], 'IRAM 0x08-0x0F (pending GET command) untouched')
    check(c.xram[0x06DD:0x0ADD] == before.xram[0x06DD:0x0ADD], 'XRAM 0x06DD-0x0ADC (settings save buffer) untouched')
    check(not c.rbit(0x06) and c.sfr[0x80] == before.sfr[0x80] and c.sfr[0xB0] == before.sfr[0xB0]
          and c.sfr[0xC0] == before.sfr[0xC0] and c.sfr[0xF8] == before.sfr[0xF8]
          and c.xram[0xFF80:0xFF93] == before.xram[0xFF80:0xFF93],
          'no flash-write preparation: bit 20.6 (LED refresh pause) clear, P0/P3/0xC0/0xF8 and LED regs 0xFF80+ unchanged')
    dd = not_usb(diff(before, c))
    check(not dd, 'outside the add-on XRAM only USB bookkeeping (setup copy, EP0 state/counters, FIFO, USB SFRs) '
          'changed %s' % dd[:6])
    print('     per OUT packet: max %d instructions / %d cycles in the ISR (header %d), ISR stack use %d bytes'
          % (max(n_isr[1:]), max(cyc_isr[1:]), n_isr[0], max(depth)))
    cs = clone(S)
    cs.pending = deque()
    ok_s, st_s = set_report(cs, 6, frame_report(pay))
    print('     (stock, same transfer: %s, %d interrupt(s), longest %d instructions with the tick ISR held off; '
          'bit 20.6 = %d)' % ('handled' if ok_s else 'not completed', len(st_s), max(x[0] for x in st_s), cs.rbit(0x06)))
    notes.append('stock receives the same 1032-byte transfer in %d interrupt(s), the longest %d instructions'
                 % (len(st_s), max(x[0] for x in st_s)))

    print('F. the frame is painted and held')
    rsv = reserved(c)
    pre = clone(c)
    main_pass(c)
    exp = expected(pre, pay, 255, rsv)
    check(c.xram[DM_ACT] == 32 and c.xram[FR_RDY] == 0, 'first pass after the frame: direct mode on (DM_ACT = timeout 32)')
    check(frame_of(c) == exp, 'frame buffer = payload on all %d LEDs not owned by an indicator (brightness 4)'
          % (102 - len(rsv)))
    check(all(frame_of(c)[ch * 21 + 18 + k] == frame_of(pre)[ch * 21 + 18 + k] for ch in range(17) for k in range(3)),
          'row 6 (slots 18-20 of every channel) never written')
    for eff in (3, 11, 15, 1, 6, 10):
        a = clone(P)
        use_effect(a, eff, colour=7, bright=4, speed=4)
        for _ in range(30):
            main_pass(a)
        push(a, pay)
        main_pass(a)
        held = frame_of(a)
        sref = clone(a, stock_img)                   # stock from exactly this state, engine free to run
        changed_a = changed_s = 0
        for _ in range(200):
            main_pass(a, ticks=4)
            main_pass(sref, ticks=4)
            changed_a += frame_of(a) != held
            changed_s += frame_of(sref) != held
        check(changed_a == 0 and changed_s > 0 and a.xram[DM_ACT],
              'effect %2d: frame unchanged over 200 passes / 800 ticks of engine time (stock from the same state '
              'changed it in %d passes)' % (eff, changed_s))
    for eff, colour in ((12, 0), (7, 0), (9, 1)):
        a = clone(P)
        use_effect(a, eff, colour=colour, bright=4, speed=4)
        for _ in range(10):
            main_pass(a)
        push(a, pay)
        main_pass(a)
        held = frame_of(a)
        sref = clone(a, stock_img)
        for cpu in (a, sref):           # key events: 0x6D1F sets bit 26.1 and calls 0x0441 (from 0x6EEF)
            for idx, ev in ((0x0E, 0x01), (0x14, 0x01), (0x0E, 0x81)):
                cpu.xram[0x0B17] = idx
                cpu.xram[0x05C4] = ev
                cpu.wbit(0x31, 1)
                cpu.run_call(0x0441)
                main_pass(cpu, ticks=20)
        check(frame_of(a) == held and frame_of(sref) != held,
              'effect %2d (key-reactive): key presses through 0x0441 leave the frame alone (stock repaints)' % eff)

    print('G. timeout and release')
    for tmo, phase in ((0, 0x00), (0, 0x7F), (4, 0x40), (2, 0x7E)):
        a = clone(P)
        a.xram[0x05A9] = phase
        push(a, pay, tmo=tmo)
        main_pass(a, ticks=0)
        t_eff = tmo or 32
        elapsed = 0
        while a.xram[DM_ACT] and elapsed < 40000:
            main_pass(a, ticks=2)
            elapsed += 2
        lo, hi = (t_eff - 1) * 128, t_eff * 128 + 2
        check(lo < elapsed <= hi, 'timeout byte %d (%d half-periods), tick counter %02X at the frame: released after %d '
              'ticks (allowed %d < t <= %d; %.2f s at the inferred 0.495 ms/tick)'
              % (tmo, t_eff, phase, elapsed, lo, hi, elapsed * 0.000495))
    a = clone(P)
    use_effect(a, 11, colour=7)
    for _ in range(20):
        main_pass(a)
    push(a, pay, tmo=1)
    main_pass(a)
    host = frame_of(a)
    while a.xram[DM_ACT]:
        main_pass(a, ticks=2)
    mode = a.xram[0x0191]
    check(a.xram[0x05A8] == mode, 'after the timeout pass the engine has re-initialised the user effect (0x05A8 = %d)' % mode)
    # from here on the patched firmware must behave exactly like stock started from the same state
    s_ref = clone(a, stock_img)
    bad = []
    for i in range(300):
        main_pass(a, ticks=3)
        main_pass(s_ref, ticks=3)
        dd = diff(s_ref, a)
        if dd:
            bad = dd
            break
    check(not bad and frame_of(a) != host, 'after release: 300 passes in lockstep with stock from the same state, '
          'identical RAM/SFR (add-on XRAM aside) %s' % (bad[:4] if bad else ''))

    print('H. leave command [05 8D 00]')
    a = clone(P)
    push(a, pay)
    main_pass(a)
    ok, _ = set_report(a, 5, [5, 0x8D, 0, 0, 0, 0])
    check(ok and a.xram[DM_ACT] and a.xram[DM_TMO] == 0, '[05 8D 00] ACKed; direct mode still on until the next pass')
    main_pass(a, ticks=1)
    check(a.xram[DM_ACT] == 0 and a.xram[0x05A8] == a.xram[0x0191], 'next pass: direct mode off, effect re-initialised')
    a = clone(P)
    push(a, pay)
    set_report(a, 5, [5, 0x8D, 0, 0, 0, 0])
    main_pass(a)
    check(a.xram[DM_ACT] == 0 and a.xram[FR_RDY] == 0 and a.xram[DM_NFR] == 1,
          'leave sent while a frame waits: the frame is dropped, direct mode never entered')
    a, b = clone(S), clone(P)
    set_report(a, 5, [5, 0x8D, 0, 0, 0, 0])
    set_report(b, 5, [5, 0x8D, 0, 0, 0, 0])
    for _ in range(20):
        main_pass(a)
        main_pass(b)
    dd = [x for x in not_usb(diff(a, b)) if not x.startswith(tuple('iram %02X' % i for i in range(8, 16)))]
    check(not dd and not b.xram[DM_ACT], 'leave while not in direct mode: no effect (same as stock apart from the '
          'pending-command bytes IRAM 0x08-0x0F stock stores and its copy-loop counter 0x0BED) %s' % dd[:4])

    print('I. garbage')
    malformed = [
        ('bad magic', frame_report(pay, magic=(0x46, 0x2C)), None),
        ('flags 02', frame_report(pay, flags=0x02), None),
        ('flags 80', frame_report(pay, flags=0x80), None),
        ('wLength 1024', frame_report(pay)[:1024], None),
        ('wLength 1040', frame_report(pay) + bytes(8), None),
        ('cmd 8C', frame_report(pay, cmd=0x8C), None),
        ('cmd 02 random data', bytes([6, 2]) + pattern(7, 1030), None),
        ('cmd FF random data', bytes([6, 0xFF]) + pattern(8, 1030), None),
        ('report ID 5, 1032 bytes, cmd 8B', bytes([5, 0x8B, 0x09, 0, 0x46, 0x2B, 0, 0]) + bytes(1024), None),
    ]
    for name, data, wl in malformed:
        a, b = clone(S), clone(P)
        ok_a, _ = set_report(a, data[0], data, wl)
        ok_b, _ = set_report(b, data[0], data, wl)
        for _ in range(3):
            main_pass(a)
            main_pass(b)
        dd = diff(a, b)
        check(not dd and ok_a == ok_b and not b.xram[DM_ACT] and not b.xram[FR_RDY] and b.xram[DM_NFR] == 0,
              'malformed transfer (%s): handled by the stock code, final state identical to stock %s' % (name, dd[:4]))
    hang = []
    for cpu in (clone(S), clone(P)):
        try:
            set_report(cpu, 6, frame_report(pay)[:365])
            hang.append(False)
        except RuntimeError:
            hang.append(True)
    check(hang == [True, True], 'wLength 365 (not a multiple of 8): stock polls forever for a missing packet, and '
          'so does v2 (the transfer is not a frame, so the stock code handles it unchanged)')
    notes.append('stock hazard, unchanged by v2: a feature-6 SET_REPORT whose length is not a multiple of 8 '
                 '(or is exactly 8) leaves the USB ISR polling forever')
    for op in (0x01, 0x8D, 0xFF):
        b = clone(P)
        push(b, pay)
        main_pass(b)
        ref = clone(b)
        ok, _ = set_report(b, 5, [5, 0x8D, op, 0, 0, 0])
        dd = not_usb(diff(ref, b, skip_xram=set()))
        check(ok and not dd, '[05 8D %02X]: ACKed, nothing else changes (stock would store it as a pending command) %s'
              % (op, dd[:4]))
    # aborted frame, then a good one / a stock transfer
    b = clone(P)
    good = pattern(3)
    set_report(b, 6, frame_report(pattern(2)), stop_after=40)
    check(b.xram[RX_LEFT] > 0 and not b.xram[FR_RDY], 'frame aborted after 40 packets: not complete')
    main_pass(b)
    check(not b.xram[DM_ACT], 'aborted frame never enters direct mode')
    ok, _ = push(b, good)
    main_pass(b)
    check(ok and b.xram[DM_NFR] == 1 and bytes(b.xram[FBUF:FBUF + FLEN]) == good and b.xram[DM_ACT],
          'next SETUP restarts cleanly: the following frame is received and shown')
    a, b = clone(S), clone(P)
    set_report(b, 6, frame_report(pattern(2)), stop_after=40)
    ok_a, _ = set_report(a, 6, bytes([6, 0x22]) + pattern(9, 1030))
    ok_b, _ = set_report(b, 6, bytes([6, 0x22]) + pattern(9, 1030))
    check(ok_a and ok_b and b.xram[RX_LEFT] == 0 and not diff(a, b), 'aborted frame followed by a stock transfer: '
          'the stock transfer is handled exactly as on stock')
    rng = random.Random(1234)
    fuzz_bad = []
    n_frames = 0
    for i in range(60):
        wl = rng.choice((1032, 1032, 1032, 1024, 16, 64, 1040))
        cmd = rng.choice((0x8D, 0x8D, 0x8D, 0x8C, 0x8E, 0x00, 0x8A, 0xF0))
        hdr = [6, cmd, rng.choice((0, 1, 2, rng.randrange(256))), rng.randrange(256),
               rng.choice((0x46, 0x46, rng.randrange(256))), rng.choice((0x2B, 0x2B, rng.randrange(256))),
               rng.randrange(256), rng.randrange(256)]
        data = bytes(hdr) + bytes(rng.randrange(256) for _ in range(wl - 8))
        is_frame = wl == 1032 and cmd == 0x8D and hdr[2] in (0, 1) and hdr[4] == 0x46 and hdr[5] == 0x2B
        a, b = clone(S), clone(P)
        ok_a, _ = set_report(a, 6, data)
        ok_b, _ = set_report(b, 6, data)
        main_pass(a)
        main_pass(b)
        if is_frame:
            n_frames += 1
            if not (ok_b and b.xram[DM_ACT] and b.xram[DM_NFR] == 1
                    and bytes(b.xram[FBUF:FBUF + FLEN]) == data[8:8 + FLEN]):
                fuzz_bad.append('frame %d not shown' % i)
        else:
            dd = diff(a, b)
            if dd or ok_a != ok_b or b.xram[DM_ACT]:
                fuzz_bad.append('%d: %s' % (i, dd[:3]))
    check(not fuzz_bad, '60 fuzzed feature-6 transfers (%d well-formed frames): frames shown, everything else '
          'identical to stock %s' % (n_frames, fuzz_bad[:3]))

    print('J. stack depth')
    # USB ISR depth over the paths that exist on both images
    depth_s = {}
    a = clone(S)
    _, st_s = set_report(a, 6, bytes([6, 0x22]) + pattern(9, 1030))
    depth_s['stock SET feature 6 (polling receive)'] = max(x[2] for x in st_s)
    a = clone(S)
    _, st_s5 = set_report(a, 5, [5, 0x84, 0xD4, 0, 0, 0])
    depth_s['stock SET feature 5'] = max(x[2] for x in st_s5)
    b = clone(P)
    _, st_p = push(b, pay)
    _, st_p5 = set_report(b, 5, [5, 0x8D, 0, 0, 0, 0])
    _, st_p8b = set_report(b, 5, [5, 0x8B, 0x09, 0, 0, 0])
    d_frame = max(x[2] for x in st_p)
    d_5 = max(max(x[2] for x in st_p5), max(x[2] for x in st_p8b))
    print('     ISR stack use (bytes above the interrupted SP): ' + ', '.join('%s %d' % kv for kv in depth_s.items())
          + ', v2 frame packets %d, v2 report 5 (8D / 8B) %d' % (d_frame, d_5))
    check(d_frame <= max(depth_s.values()) and d_5 <= max(depth_s.values()),
          'USB ISR: v2 paths use no more stack than the stock SET_REPORT paths')
    # main loop: deepest SP in a pass that applies a frame vs. stock engine steps over all effects
    b = clone(P)
    push(b, pay)
    b.max_sp = 0
    main_pass(b)
    mp = b.max_sp
    ms = 0
    for eff in range(1, 21):
        a = clone(S)
        use_effect(a, eff, colour=7)
        a.max_sp = 0
        for _ in range(60):
            main_pass(a, ticks=6)
        ms = max(ms, a.max_sp)
    print('     main loop: max SP 0x%02X in a pass that paints a frame; stock max SP 0x%02X over 60 passes of each of the '
          '20 effects (main-loop SP 0x%02X)' % (mp, ms, P.sfr[0x81]))
    check(mp <= ms, 'main loop: painting a frame (fp_main -> dm_apply -> 0x85F3) stays below the stock engine depth')
    check(mp + d_frame <= ms + max(depth_s.values()) and ms + max(depth_s.values()) < 0xFF,
          'worst case main loop + USB ISR: 0x%02X (stock worst case 0x%02X), below 0xFF'
          % (mp + d_frame, ms + max(depth_s.values())))

    print('K. timing (emulator cycle model, 24 MHz)')
    b = clone(P)
    push(b, pay)
    t0 = b.cycles
    main_pass(b, ticks=0)
    apply_cyc = b.cycles - t0
    t0 = b.cycles
    main_pass(b, ticks=0)
    idle_cyc = b.cycles - t0
    pkt_us = max(cyc_isr[1:]) / 24.0
    print('     OUT packet in the ISR: %d cycles = %.1f us; whole frame (129 packets): %.2f ms of CPU'
          % (max(cyc_isr[1:]), pkt_us, sum(cyc_isr) / 24000.0))
    print('     main-loop pass that paints a frame: %d cycles = %.2f ms; held pass without a frame: %d cycles = %.3f ms'
          % (apply_cyc, apply_cyc / 24000.0, idle_cyc, idle_cyc / 24000.0))
    cpu_ms = sum(cyc_isr) / 24000.0 + apply_cyc / 24000.0
    print('     CPU per frame %.2f ms -> %.0f%% of the CPU at 30 frames/s, %.0f%% at 60' % (cpu_ms, cpu_ms * 3, cpu_ms * 6))
    notes.append('ISR per packet %.1f us, frame CPU %.2f ms' % (pkt_us, cpu_ms))
    check(pkt_us < 100, 'one OUT packet keeps the tick ISR waiting < 100 us (slot 500 us)')

    print('L. streaming with packets interrupting the main loop at random instructions')
    b = clone(P)
    rng = random.Random(99)
    frames = [pattern(100 + i) for i in range(5)]
    events = []
    for f in frames:
        rep = frame_report(f)
        events.append(('setup', [0x21, 0x09, 0x06, 0x03, 0x01, 0x00, 0x08, 0x04]))
        for i in range(0, 1032, 8):
            events.append(('out0' if i == 0 else 'out', rep[i:i + 8]))
    q = deque(events)
    blocked = []
    passes = 0
    while q and passes < 2000:
        inj = {}
        k = 0
        for _ in range(rng.randrange(1, 6)):
            k += rng.randrange(1, 400)
            inj[k] = None
        def fire(cpu):
            if not q:
                return
            kind, pkt = q[0]
            if kind == 'out' and not (cpu.sfr[0x97] & 0x04 and (cpu.sfr[0x9E] & 0x0F) == 0):
                blocked.append(1)
                return
            q.popleft()
            if kind == 'setup':
                usb_setup(cpu, pkt)
            else:
                usb_out(cpu, pkt)
        for key in list(inj):
            inj[key] = fire
        main_pass(b, ticks=1, inject=inj)
        passes += 1
    main_pass(b)
    main_pass(b)
    rsv = reserved(b)
    expf = bytearray(frame_of(b))
    for ch in range(17):
        for row in range(6):
            if (ch, row) not in rsv:
                for kk in range(3):
                    expf[ch * 21 + row * 3 + kk] = frames[-1][ch * 21 + row * 3 + kk]
    check(not q and b.xram[DM_NFR] == 5 and frame_of(b) == bytes(expf) and b.xram[DM_ACT],
          '5 frames (650 interrupts) delivered at random instructions inside %d main-loop passes: all received, the '
          'last one shown (%d deliveries had to wait for the buffer)' % (passes, len(blocked)))

    print('M. brightness')
    for lvl in range(5):
        for raw in (0, 1):
            a = clone(P)
            mode = a.xram[0x0191]
            a.xram[0x03AC + 2 * mode] = (a.xram[0x03AC + 2 * mode] & 0xF0) | lvl
            main_pass(a)
            grad = bytes((i * 7) & 0xFF for i in range(FLEN))
            grad = bytes([255]) + grad[1:]
            r = reserved(a)
            pre = clone(a)
            push(a, grad, flags=raw)
            main_pass(a, ticks=0)
            s = 255 if (raw or lvl >= 4) else SCALE[lvl]
            check(frame_of(a) == expected(pre, grad, s, r),
                  'brightness %d%s: v -> (v*%d+255)>>8 (255 -> %d, 0 -> 0)' % (lvl, ', raw frame' if raw else '', s,
                                                                          (255 * s + 255) >> 8))
    print('     effects at full colour 255 give 17/68/119/178/255 for levels 0-4 (k = 2/8/14/21/30 of 30)')

    print('N. lights off')
    a = clone(P)
    push(a, pay)
    main_pass(a)
    a.wbit(0x00, 1)                                    # Fn+X: backlight off
    for _ in range(60):
        main_pass(a, ticks=2)
    blank = frame_of(a)
    rs = reserved(a)
    nz = [i for i in range(FLEN) if blank[i] and (i // 21, (i % 21) // 3) not in rs]
    check(a.xram[DM_ACT] and not nz, 'backlight off in direct mode: the engine off path blanked every LED that no '
          'indicator owns (direct mode still on)')
    push(a, pattern(5))
    main_pass(a)
    check(a.xram[DM_ACT] and a.xram[DM_NFR] == 2 and frame_of(a) == blank,
          'backlight off: a frame keeps direct mode alive (frames received = %d) but is not painted' % a.xram[DM_NFR])
    a.wbit(0x00, 0)
    pre = clone(a)
    push(a, pay)
    main_pass(a)
    check(frame_of(a) == expected(pre, pay, 255, reserved(pre)), 'backlight on again: the next frame is painted')

    print('O. indicators')
    a = clone(P)
    a.xram[0x0C16] |= 0x02         # host LED report: Caps Lock on
    a.wbit(0x3D, 1)                # Fn lock on
    a.xram[0x03A0] = 1             # Win lock (bit 25.6 mirrors it in 0x0181)
    for _ in range(15):
        main_pass(a, ticks=2)      # 0x0181 runs 0x6514 every 19 ticks
    dim = bytes(40 for _ in range(FLEN))
    push(a, dim)
    for _ in range(15):
        main_pass(a, ticks=2)
    fr = frame_of(a)
    led = lambda ch, row: fr[ch * 21 + row * 3: ch * 21 + row * 3 + 3]  # noqa: E731
    check(led(0, 3) == b'\xff\xff\xff' and led(0, 5) == b'\xff\xff\xff' and led(1, 5) == b'\xff\xff\xff',
          'Caps Lock, Fn lock and Win lock LEDs stay white (indicator colour) under a host frame')
    check(led(2, 3) == bytes([40, 40, 40]) and led(5, 2) == bytes([40, 40, 40]),
          'neighbouring LEDs show the host colour')
    rs = reserved(a)
    check({(0, 3), (0, 5), (1, 5)} <= rs, 'the skipped LEDs are exactly the ones 0x85F3 reports (%s)' % sorted(rs))

    print('P. idle equivalence (no frames) over effects')
    bad = []
    for eff in (1, 2, 4, 5, 7, 8, 12, 13, 14, 16, 17, 18, 19, 20):
        a, b = clone(S), clone(P)
        for cpu in (a, b):
            use_effect(cpu, eff, colour=7, bright=2, speed=3)
        for i in range(80):
            main_pass(a, ticks=5)
            main_pass(b, ticks=5)
        dd = diff(a, b, skip_xram=set())
        if dd:
            bad.append((eff, dd[:3]))
    check(not bad, '14 more effects, 80 passes each: patched and stock identical in every byte of RAM/SFR %s' % bad[:2])



def finish():
    print('\nnotes: ' + '; '.join(notes))
    print('\n%s (%d failure(s))' % ('ALL CHECKS PASSED' if not failures else 'FAILURES', len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
    finish()
