"""Model `sinowisp write` (v2.1.0 source) + the 0x2d169670 ISP bootloader on a file, offline.

Host side (flasher.rs write_cycle): copy image[1..3] -> image[fw-4..fw-2]; erase; write 30 x 2048 bytes from 0;
zero image[fw-4..fw-2]; read back 0..fw; verify; enable_firmware; reboot.
Bootloader side (decoded at 0xF4AC-0xF62C): cmd 0x45 erases sectors 0x00-0x77 (0x0000-0xEFFF, erased = 00) and
programs 02 F0 00 at 0x0000; page writes skip image bytes 0-2 but program bytes 1-2 at 0xEFFC/0xEFFD, then every
byte from 0x0003 up (no special case for 0xEFFB); writes at >= 0xF000 are ignored; cmd 0x55 programs 0x02 at
0xEFFB. Read-back (0xF056-0xF2CC) returns 02,[EFFC],[EFFD] for 0x0000-0x0002 and 00 00 00 for 0xEFFB-0xEFFD.

Usage: python -I simulate_sinowisp.py <file given to sinowisp> <real 65,536-byte image for the bootloader part>
"""
import sys

FW = 61440


def simulate(fname, real):
    img = bytearray(open(fname, 'rb').read())
    if len(img) < FW:
        img += bytes(FW - len(img))
    img[FW - 4:FW - 2] = img[1:3]                       # write_cycle: copy_within(1..3, fw-4)
    flash = bytearray(real)                           # bootloader 0xF000-0xFFFF as on the device
    flash[0:FW] = bytes(FW)                           # 0x45: erase 0x0000-0xEFFF
    flash[0:3] = b'\x02\xF0\x00'                      # ... and LJMP 0xF000 at the reset vector
    data = img[0:FW]                                  # 30 pages x 2048 (only the first 61,440 bytes are sent)
    flash[0xEFFC], flash[0xEFFD] = data[1], data[2]   # first packet: bytes 1-2 relocated
    for a in range(3, FW):                            # then every byte from 0x0003 (erased cells: program = value)
        flash[a] |= data[a]
    readback = bytearray(flash[0:FW])
    readback[0:3] = bytes([0x02, flash[0xEFFC], flash[0xEFFD]])
    readback[0xEFFB:0xEFFE] = b'\x00\x00\x00'
    expected = bytearray(img)
    expected[FW - 4:FW - 2] = b'\x00\x00'             # write_cycle zeroes fw-4..fw-2 before verify
    mism = [a for a in range(FW) if expected[a] != readback[a]]
    verified = not mism
    if verified:
        flash[0xEFFB] = 0x02                          # 0x55 enable_firmware (only reached after verify)
    return flash, verified, mism


def boot_target(flash):
    if flash[0xEFFB] != 0x02:
        return 'bootloader stays in ISP mode (0xEFFB != 02) - sinowisp can reconnect'
    tgt = (flash[0xEFFC] << 8) | flash[0xEFFD]
    if tgt >= 0xF000:
        return 'LJMP 0x%04X from the 0xEFFB stub -> back into the bootloader -> endless loop, no USB (BRICK)' % tgt
    return 'bootloader jumps via 0xEFFB to the application at 0x%04X' % tgt


def main():
    real = open(sys.argv[2], 'rb').read()
    flash, verified, mism = simulate(sys.argv[1], real)
    print('file: %s' % sys.argv[1])
    print('  verify: %s%s' % ('PASS' if verified else 'FAIL', '' if verified else ' first mismatch at 0x%04X' % mism[0]))
    print('  resulting flash: 0000=%s EFFB=%s' % (flash[0:3].hex(' '), flash[0xEFFB:0xEFFE].hex(' ')))
    print('  next power-up: %s' % boot_target(flash))
    diffs = [a for a in range(0x10000) if flash[a] != real[a]]
    print('  differs from the reference real-layout image at %d byte(s)%s' % (
        len(diffs), (': ' + ' '.join('%04X' % a for a in diffs[:12])) if diffs else ''))


if __name__ == '__main__':
    main()
