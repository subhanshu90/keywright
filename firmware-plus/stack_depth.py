"""Max stack depth of a system function: stock key path vs Firmware+ hook (offline, emulator)."""
import sys
import os  # noqa: E402
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from emu8051 import CPU

def boot_to_main(img):
    c = CPU(img); c.pc = 0
    while c.pc != 0x76E3:
        c.step()
    return c

def run_max_sp(c, addr):
    sp0 = c.sfr[0x81]
    c.push(0xFE); c.push(0xFF); c.pc = addr
    mx = c.sfr[0x81]
    while c.pc != 0xFFFE:
        c.step()
        mx = max(mx, c.sfr[0x81])
    c.sfr[0x81] = sp0
    return mx

stock = open(sys.argv[1], 'rb').read(); patched = open(sys.argv[2], 'rb').read()
s0, p0 = boot_to_main(stock), boot_to_main(patched)
main_sp = s0.sfr[0x81]
print('SP at the main-loop hook site 0x76E3: 0x%02X' % main_sp)
for wireless, sub in ((1, 0x13), (0, 0x13), (1, 0x10)):
    s = CPU(stock); s.iram, s.sfr, s.xram = bytearray(s0.iram), bytearray(s0.sfr), bytearray(s0.xram)
    s.xram[0x039F] = wireless; s.xram[0x0AFF] = 0x0E; s.xram[0x0AFC] = sub; s.wbit(0x22, 0)
    s.sfr[0x81] = main_sp + 4          # stock nesting: main -> AE63 -> 6D1F -> (LCALL) 38AE
    ms = run_max_sp(s, 0x38AE)
    p = CPU(patched); p.iram, p.sfr, p.xram = bytearray(p0.iram), bytearray(p0.sfr), bytearray(p0.xram)
    p.xram[0x039F] = wireless; p.xram[0x0E20] = sub; p.wbit(0x20, 0)
    p.sfr[0x81] = main_sp              # main -> (LCALL) fp_main
    mp = run_max_sp(p, 0xB138)
    print('wireless=%d sub %02X: max SP stock key path 0x%02X, Firmware+ hook 0x%02X' % (wireless, sub, ms, mp))
