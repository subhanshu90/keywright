"""Offline verification of Firmware+ with the project's 8051 emulator (../../emu8051.py). No device I/O.

Usage: python -I verify_emu.py <stock 65,536-byte image> <patched 65,536-byte image>

A. boot: run stock and patched from the reset vector (0x0000 -> bootloader 0xF000 -> 0xEFFB -> 0x0066)
   in lockstep; outside the add-on both must execute the same instruction stream, and end with the
   same RAM/SFR state (except stack bytes).
B. GET feature 6: cmds 0x83/0x84 give identical 1032-byte replies on both images; 0x8A gives the
   status block on the patched image; a 0x83 after 0x8A is flash again.
C. SET feature 5: [05 8B sub] is queued/rejected; every other report-5 command stores IRAM 0x08-0x0F
   exactly like stock.
D. main loop: for every whitelisted sub-code, wired and wireless, the patched hook produces the same
   RAM/SFR/bit state as the stock key path (0x38AE with entry type 0x0E, plus the 0x6EEA tail).
"""
import copy
import sys

import os  # noqa: E402
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from emu8051 import CPU  # noqa: E402

ADDON = range(0xB000, 0xB200)
FP_Q, FP_LAST, FP_EXEC, FP_REJ, FP_STRM, FP_S242, FP_SAFC, FP_ACC = range(0x0E20, 0x0E28)
FP_MAIN = 0xB138
WHITELIST = [0x01, 0x09, 0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x12, 0x13]
failures = []


def check(cond, msg):
    print(('  ok    ' if cond else '  FAIL  ') + msg)
    if not cond:
        failures.append(msg)


def clone(cpu):
    c = copy.copy(cpu)
    c.iram, c.sfr, c.xram = bytearray(cpu.iram), bytearray(cpu.sfr), bytearray(cpu.xram)
    return c


def setbit(cpu, bitaddr, v):
    cpu.wbit(bitaddr, v)


# ------------------------------------------------------------------------------------------------ A
def boot_lockstep(stock_img, patched_img, n):
    s, p = CPU(stock_img), CPU(patched_img)
    s.pc = p.pc = 0x0000
    addon_steps = 0
    for i in range(n):
        while p.pc in ADDON:
            p.step()
            addon_steps += 1
        if p.pc != s.pc:
            return False, 'diverged after %d instr: stock %04X patched %04X' % (i, s.pc, p.pc), s, p, addon_steps
        s.step()
        p.step()
    while p.pc in ADDON:
        p.step()
        addon_steps += 1
    return True, 'pc %04X' % s.pc, s, p, addon_steps


def state_diff(a, b, skip_xram=(), skip_iram=()):
    d = []
    for i in range(0x30):  # registers, bit area, data (stack starts above 0x2C)
        if i not in skip_iram and a.iram[i] != b.iram[i]:
            d.append('iram %02X %02X/%02X' % (i, a.iram[i], b.iram[i]))
    for i in range(0x10000):
        if i not in skip_xram and a.xram[i] != b.xram[i]:
            d.append('xram %04X %02X/%02X' % (i, a.xram[i], b.xram[i]))
    for i in range(0x80, 0x100):
        if i != 0x81 and a.sfr[i] != b.sfr[i]:
            d.append('sfr %02X %02X/%02X' % (i, a.sfr[i], b.sfr[i]))
    return d


# ------------------------------------------------------------------------------------------------ B
def get_feature6(cpu, cmd, hi=0, lo=0):
    cpu.iram[0x08:0x10] = bytes([0x05, cmd, hi, lo, 0, 0, 0x5A, 0x5A])
    setup = [0xA1, 0x01, 0x06, 0x03, 0x01, 0x00, 0x08, 0x04]  # GET_REPORT feature 6, iface 1, wLength 1032
    cpu.xram[0x0BFD:0x0C05] = bytes(setup)
    cpu.sfr[0x9B] = 0
    cpu.sfr[0x97] = 0
    cpu.run_call(0x25D7)
    out = bytearray(cpu.xram[0x1108:0x1108 + (cpu.sfr[0x9B] & 0x0F)])
    armed = bool(cpu.sfr[0x97] & 0x04)
    packets = 1
    while cpu.xram[0x0C1E] == 1 and len(out) < 1032 and packets < 300:
        cpu.sfr[0x97] = 0
        cpu.run_call(0xA4F7)  # EP0 IN-complete handler (calls 0x9AB7 -> 0x999D/0x99A8)
        out += cpu.xram[0x1108:0x1108 + (cpu.sfr[0x9B] & 0x0F)]
        packets += 1
    return bytes(out), armed, packets


# ------------------------------------------------------------------------------------------------ C
def set_feature5(cpu, data6):
    cpu.xram[0x0C1E] = 9            # SET_REPORT data stage
    cpu.xram[0x0C18] = 0x00         # wLength = 6
    cpu.xram[0x0C19] = 0x06
    cpu.xram[0x1100:0x1108] = bytes(data6) + b'\xEE\xEE'  # 2 stale FIFO bytes
    cpu.sfr[0x97] = 0
    cpu.run_call(0x0200)
    return bool(cpu.sfr[0x97] & 0x04)


def main():
    stock_img = open(sys.argv[1], 'rb').read()
    patched_img = open(sys.argv[2], 'rb').read()
    assert len(stock_img) == len(patched_img) == 65536

    print('A. boot lockstep from 0x0000 (bootloader entry, then app), 1,500,000 instructions')
    ok, msg, s0, p0, addon_steps = boot_lockstep(stock_img, patched_img, 1_500_000)
    check(ok, 'same app instruction stream (%s), %d add-on instructions interleaved' % (msg, addon_steps))
    d = state_diff(s0, p0)
    check(not d, 'same IRAM 0x00-0x2F / XRAM / SFR state after the run %s' % (d[:6] if d else ''))
    check(s0.sfr[0x81] == p0.sfr[0x81], 'same SP (%02X)' % s0.sfr[0x81])
    check(all(p0.xram[a] == 0 for a in range(0x0E00, 0x0E28)), 'add-on XRAM untouched while idle')

    print('B. GET feature 6')
    for cmd, hi, lo in ((0x84, 0xD4, 0x00), (0x83, 0xC8, 0x00), (0x89, 0xC8, 0x00), (0x84, 0xA8, 0x00)):
        rs, arm_s, _ = get_feature6(clone(s0), cmd, hi, lo)
        rp, arm_p, _ = get_feature6(clone(p0), cmd, hi, lo)
        check(rs == rp and arm_s and arm_p, 'cmd %02X @%02X%02X: stock and patched replies identical (%d bytes)'
              % (cmd, hi, lo, len(rs)))
    rs, _, _ = get_feature6(clone(s0), 0x84, 0xD4, 0x00)
    check(rs[:8] == bytes([6, 0x84, 0xD4, 0, 0x84, 0, 0, 0]) and rs[8:] == stock_img[0xD400:0xD800],
          'cmd 84 reply = [06 84 D4 00 84 00 00 00] + flash 0xD400-0xD7FF (matches the verified device behaviour)')
    rb, _, _ = get_feature6(clone(p0), 0x84, 0xB0, 0x00)
    check(rb[8:8 + 4] == b'FW+\x01', 'cmd 84 @B000 on the patched image shows the FW+ tag')

    p1 = clone(p0)
    # give the status sources recognisable values
    for a, v in ((0x0372, 0x0B), (0x06CA, 0x07), (0x039E, 0x02), (0x039F, 0x00), (0x0C16, 0x02),
                 (0x03A0, 0x01), (0x03A1, 0x00), (0x0B19, 0x00), (0x039C, 0x05), (0x0191, 0x05),
                 (0x0192, 0x03), (0x0B00, 0x04), (0x0B18, 0x02), (0x05BD, 0x80)):
        p1.xram[a] = v
    p1.sfr[0xF8] = 0xB0  # F8.5 = 1, F8.7 = 1, F8.4 = 1
    setbit(p1, 0x00, 1)   # backlight off
    setbit(p1, 0x3D, 1)   # Fn lock
    setbit(p1, 0x2E, 1)   # Win lock mirror
    rp, armed, packets = get_feature6(p1, 0x8A)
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
    r83p, _, _ = get_feature6(p1, 0x83, 0xC8, 0x00)
    r83s, _, _ = get_feature6(clone(s0), 0x83, 0xC8, 0x00)
    check(r83p == r83s and p1.xram[FP_STRM] == 0, 'a 0x83 read after 0x8A streams flash again (identical to stock)')
    rs8a, _, pk = get_feature6(clone(s0), 0x8A)
    print('     (stock firmware answers 0x8A with only %d packet(s): %s)' % (pk, rs8a[:8].hex(' ')))

    print('C. SET feature 5')
    for data in ([5, 0x84, 0xD4, 0, 0, 0], [5, 0xA5, 0x12, 0, 0, 0], [5, 0x5A, 0, 0, 0, 0], [6, 0x84, 0, 0, 0, 0],
                 [5, 0x8C, 0x09, 0, 0, 0]):
        a, b = clone(s0), clone(p0)
        ack_a, ack_b = set_feature5(a, data), set_feature5(b, data)
        dd = state_diff(a, b)
        check(not dd and ack_a and ack_b, 'report %s: same state as stock, status stage armed %s'
              % (bytes(data).hex(' '), dd[:4] if dd else ''))
    b = clone(p0)
    b.iram[0x08:0x10] = bytes([5, 0x8A, 0, 0, 0, 0, 0, 0])
    ack = set_feature5(b, [5, 0x8B, 0x09, 0, 0, 0])
    check(ack and b.xram[FP_Q] == 0x09 and b.xram[FP_ACC] == 1 and b.iram[0x08:0x10] == bytes([5, 0x8A, 0, 0, 0, 0, 0, 0]),
          '[05 8B 09] queued (Q=09, accepted=1), pending GET cmd in IRAM 0x08-0x0F untouched, ACKed')
    ack = set_feature5(b, [5, 0x8B, 0x05, 0, 0, 0])
    check(ack and b.xram[FP_Q] == 0x09 and b.xram[FP_REJ] == 1, '[05 8B 05] (factory reset) rejected, queue unchanged')
    ack = set_feature5(b, [5, 0x8B, 0x00, 0, 0, 0])
    check(ack and b.xram[FP_REJ] == 2, '[05 8B 00] rejected')

    print('D. queued system function == key path (0x38AE, type 0x0E) + 0x6EEA tail')
    for wireless in (0, 1):
        for sub in WHITELIST:
            base = clone(s0)
            base.xram[0x039F] = wireless
            base.xram[0x039E] = 0x01
            setbit(base, 0x20, 0)  # bit 24.0 clear: 0xAE63 does nothing
            # stock: a type-0x0E key press with this sub-code, exactly as 0x6D1F sets it up
            st = clone(base)
            st.xram[0x0AFF] = 0x0E
            st.xram[0x0AFC] = sub
            setbit(st, 0x22, 0)
            n_s, _ = st.run_call(0x38AE)
            if not st.rbit(0x4B):
                setbit(st, 0x31, 1)
            # patched: the request arrives through the queue
            pt = clone(base)
            pt.img_note = None
            pt.code = patched_img
            pt.xram[0x0AFC] = 0x55
            setbit(pt, 0x22, 1)
            pt.xram[FP_Q] = sub
            n_p, _ = pt.run_call(FP_MAIN)
            skip_x = set(range(0x0E20, 0x0E28)) | {0x0AFC, 0x0AFF, 0x0BCD}
            regs = ('iram 0', 'iram 24', 'sfr 82', 'sfr 83', 'sfr D0', 'sfr E0', 'sfr F0')
            dd = [x for x in state_diff(st, pt, skip_xram=skip_x) if not x.startswith(regs)]
            # registers differ only as scratch: run what follows the hook in the main loop on both
            st2, pt2 = clone(st), clone(pt)
            for fn in (0x0441, 0x0181):
                st2.run_call(fn)
                pt2.run_call(fn)
            dd += ['after 0441/0181: ' + x for x in state_diff(st2, pt2, skip_xram=skip_x)
                   if not x.startswith(regs)]
            same24 = (st.iram[0x24] & ~0x04) == (pt.iram[0x24] & ~0x04)
            restored = pt.xram[0x0AFC] == 0x55 and pt.rbit(0x22) == 1
            check(not dd and same24 and restored and pt.xram[FP_Q] == 0 and pt.xram[FP_LAST] == sub
                  and pt.xram[FP_EXEC] == 1,
                  'wireless=%d sub %02X: same effect as the Fn key (%d vs %d instr), 0x0AFC/bit24.2 restored %s'
                  % (wireless, sub, n_s, n_p, dd[:4] if dd else ''))
    # visible effects, wired
    for sub, what, probe in ((0x09, 'backlight bit 20.0 toggles', lambda c: c.rbit(0x00)),
                             (0x12, 'Fn lock bit 27.5 toggles', lambda c: c.rbit(0x3D)),
                             (0x01, 'Win lock 0x03A0 toggles', lambda c: c.xram[0x03A0])):
        c = clone(p0)
        c.code = patched_img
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
        dd = [x for x in state_diff(ref, c, skip_xram={FP_Q}) if not x.startswith(('iram 0', 'sfr 82', 'sfr 83', 'sfr D0', 'sfr E0'))]
        check(not dd and c.xram[FP_Q] == 0 and c.xram[FP_EXEC] == 0,
              'queue byte %02X injected directly (bypassing the USB check) is dropped by the main-loop whitelist %s'
              % (bad, dd[:3] if dd else ''))

    print('\n%s (%d failure(s))' % ('ALL CHECKS PASSED' if not failures else 'FAILURES', len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
