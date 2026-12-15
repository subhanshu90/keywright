# Firmware+

The stock Hydra 10 firmware knows the battery level and charging state but never reports them over USB. It
also only switches modes from the keyboard itself. Firmware+ is a 449-byte add-on that adds two vendor
commands. Everything else in the firmware stays as it was.

**Status: experimental. v1 runs on a real Hydra 10.** Status, the backlight toggle, Fn lock, the
rejection of unknown commands and switching to wireless all worked as designed. Installing it rewrites the
keyboard's firmware. Don't do it without a backup and the recovery steps below.

A v2 that lets the app paint every LED directly is built and checked in the emulator only; see
[`firmware-plus/v2/README-v2.md`](../firmware-plus/v2/README-v2.md).

## What it adds

**Status:** SET feature 5 `[05 8A 00 00 00 00]`, then GET feature 6 (1032 bytes). The reply is
`[06 8A 00 00 8A 00 00 00]` followed by a 32-byte status block:

| Offset | Field |
|---|---|
| 0x00 | `46 2B 01 20`: signature, layout version 1, length 32 |
| 0x04 | Battery, 0-15, as reported by the wireless chip |
| 0x05 | Wireless link: bits 0-1 state (1 pairing, 3 connected), bits 2-3 channel |
| 0x06 | Saved channel: 0 = 2.4 GHz, 1-3 = Bluetooth |
| 0x07 | Wireless mode on |
| 0x08 | Host LEDs (bit 1 = Caps Lock) |
| 0x09-0x0A | Windows-key lock, key lock |
| 0x0B | Profile |
| 0x0C-0x10 | Saved effect, live mode, colour, brightness, speed |
| 0x11 | Wireless chip awake (0x80) |
| 0x12-0x16 | Pending and last command, executed / accepted / rejected counters |
| 0x17 | Raw port 0xF8 |
| 0x18 | Flags: b0 charger present, b1 charge line, b2 backlight off, b3 Fn lock, b4 Windows-key lock, b5 key lock, b6 session, b7 pairing |
| 0x19-0x1F | Raw internal state bytes, then zero |

**Run a system function:** SET feature 5 `[05 8B sub 00 00 00]`. The add-on queues the function and the
firmware's main loop runs it exactly as the Fn shortcut would. Only these sub-codes are accepted:
- 01 Windows-key lock
- 09 backlight on/off
- 0C-0E Bluetooth 1-3
- 0F 2.4 GHz
- 10 pair
- 12 Fn lock
- 13 wired/wireless

Anything else is counted as rejected and ignored.

Over USB the useful ones are 01, 09, 12 and 13. The keyboard is wired while USB works, the channel commands
only act in wireless mode, and 13 switches to wireless, which drops the USB connection like Fn + Tab.

**Detection:** a normal flash read of 0xB000 starts with `FW+` 01. Keywright checks this before sending 0x8A
or 0x8B; the stock firmware doesn't answer 0x8A properly.

## How it's built

- **Code location:** the code lives at 0xB000-0xB1C0. That range is empty on the stock firmware, unused by
  its code, and outside what the vendor write commands can erase, so it can't be wiped at runtime.
- **Hooks:** four 3-byte jumps hook it in:
  - the report-5 handler, to accept 0x8B;
  - the read-command check, to accept 0x8A;
  - the reply copy, to send RAM instead of flash for 0x8A;
  - one call in the main loop, to run a queued function.
- **Displaced code:** each hook re-runs the instructions it replaced.
- **Untouched:** the boot loader, the start-up stub at 0xEFFB and the settings page.

The source, assembler and patch tool are in [`firmware-plus/`](../firmware-plus).

**Emulator checks, all 52 passing:**
- booting through the real boot loader into the patched application, with the same instruction stream and
  RAM state as stock;
- flash reads returning byte-identical replies;
- every accepted sub-code having the same effect as the physical Fn key;
- invalid commands being ignored;
- stack depth staying below the stock Fn-key path.

## Installing

Installation uses the keyboard's own update-mode boot loader through
[sinowisp](https://github.com/carlossless/sinowisp) (formerly sinowealth-kb-tool). Use the 61,440-byte "ISP" image, never the
65,536-byte one: the update tool relocates the reset vector, and the full-size image would fail
verification and leave the keyboard in a boot loop.

**From the app:** Device page → Firmware+ → *Install Firmware+*. The guide reads your keyboard, builds the
patched file from it on your computer, gives you the sinowisp command to run, and walks you through the
restart. It can also take Firmware+ out again. No firmware image is ever downloaded or uploaded.

**By hand:**

1. **Prepare.** Connect the cable, put the keyboard in wired mode and switch its battery off, so unplugging
   later powers it down completely.
2. **Fresh read.** Make a fresh read with sinowisp and keep it.
3. **Patch the read:**
   `python firmware-plus/make_patched.py <fresh-read>.bin firmware-plus/hydra10-plus.bin`.
   The tool refuses if any byte it would change isn't what it expects.
4. **Write it:** `sinowisp write -d portronics-hydra10 --format bin firmware-plus/hydra10-plus.bin`. The
   keyboard stops responding during the write.
5. **Restart:** unplug the cable, wait 20 seconds and plug it back in. The keyboard usually doesn't come back
   until it has lost power once.

The boot loader erases the whole application area first. It only marks the new firmware as bootable after
every page has been written and verified, so an interrupted write leaves the keyboard in update mode, where it
can be written again.

## Recovery

- **The keyboard still appears as `258A:0049`:** write the stock backup back with the same sinowisp command.
- **It appears as `0603:1020`** (stuck in update mode): run the same command. Don't power-cycle after a
  failed verify; write again with the right file.
- **Nothing appears:** the application crashed before USB started. Recovering then needs a Sinowealth ICP
  programmer, or a timing-critical handshake on two of the chip's pins. The patched firmware boots normally in
  the emulator and on one real keyboard, so this is unlikely, but it can't be ruled out. Before assuming it,
  unplug the cable with the battery switched off, wait 20 seconds and plug it back in.

## Seen on real hardware

- **Install:** sinowisp's write verified every page. Like a sinowisp read, the keyboard didn't come back on
  USB by itself afterwards; it needed to lose power once.
- **Battery:** while wired the level reads 0. The wireless chip reports it only in wireless mode, and the
  keyboard keeps the last value after switching back. The app shows it as "last reported".
- **Switching to wireless drops USB completely,** even with the cable plugged in. The 2.4 GHz receiver
  carries typing only, so from then on no command reaches the keyboard. The only ways back are Fn + Tab and the
  factory reset (Fn + Space held for 3 s, which also restores default lighting). The app
  suggests a second Wired/Wireless key (Fn + Backspace) as a spare.

## Unknowns

- The battery scale (0-15) and the meaning of the two charge lines are inferred.
