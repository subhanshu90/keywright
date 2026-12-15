# Firmware+ v2: host-driven per-key lighting

v2 keeps everything Firmware+ v1 does and adds **direct mode**: a PC app streams complete per-key frames,
for music visualisers, notifications or game integration. The keyboard's own lighting engine is paused while
frames arrive. The indicators keep working. If the app stops sending, the keyboard goes back to the user's
effect on its own after about 2 seconds.

**Status: built and checked in the emulator only. It has never run on a keyboard.** Installing it rewrites
the firmware. Don't do it without a fresh backup and the recovery steps below.

Everything in this folder works on files only. Nothing here talks to a keyboard.

## Command formats

All commands go to interface 1 (usage page 0xFF00) as HID feature reports, the same channel as v1.

### Push a frame: SET feature report 6, exactly 1032 bytes

| Offset | Value | Meaning |
|---|---|---|
| 0 | `06` | Report ID |
| 1 | `8D` | Command: direct frame |
| 2 | flags | Bit 0 = raw: don't apply the user's brightness. Bits 1-7 must be 0. |
| 3 | timeout | Leave direct mode after this many 128-tick periods with no frame (about 63 ms each). `00` = default 32, about 2.0 s. The range is 1-255, or 63 ms to 16 s. |
| 4-5 | `46 2B` | Magic, "F+" |
| 6-7 | `00 00` | Reserved, ignored |
| 8-364 | 357 bytes | The frame (see Frame layout) |
| 365-1031 | `00` … | Padding, ignored |

Example header: `06 8D 00 00 46 2B 00 00`.

- No SET feature 5 is needed before the frame.
- The first valid frame turns direct mode on, and each later frame keeps it on.
- Windows `HidD_SetFeature` always sends the full 1032 bytes. With Linux hidraw, pass a 1032-byte buffer.
- v2 only takes a transfer over as a frame if all of these hold:
  - wLength is 1032;
  - byte 1 is `8D`;
  - bytes 4-5 are `46 2B`;
  - flags bits 1-7 are zero.
- Any other transfer, including a malformed `8D` one, goes to the stock code unchanged, which handles it like
  any unknown report-6 command: it is ACKed and ignored. Even so, never send these, for the reasons below.
  - Stock firmware pauses the LED refresh for about 125 ms after any report-6 transfer, and uses the
    0x06DD buffer that settings saves also use.
  - Stock firmware hangs in the USB interrupt if a feature-6 transfer is 8 bytes long or its length isn't a
    multiple of 8. This was read from the code and isn't changed by v2.

### Leave direct mode now: SET feature report 5

```
05 8D 00 00 00 00
```

- The keyboard goes back to the user's effect on its next main-loop pass, within a few milliseconds.
- A frame that has arrived but isn't painted yet is dropped.
- If direct mode is already off, the command does nothing.
- `05 8D xx` with `xx` other than 00 is ACKed and ignored.

### Detection and status

- **Detection:** a normal flash read (`05 84 B0 00 …`, then GET feature 6) shows `46 57 2B 02` ("FW+" 02)
  at 0xB000.
  - v1 had version 01 there.
  - Keywright's `isPlusInstalled` (`src/core/firmwarePlus.ts`) currently checks for exactly 01. Change it to
    accept 01 or higher, and only offer direct mode when the version is 02 or higher.
- **Status** works as in v1: `05 8A 00 00 00 00`, then GET feature 6.
  - Signature, layout version and length are unchanged (`46 2B 01 20`), so the existing parser still works.
  - The two bytes v1 reserved are now defined:

| Offset | Field |
|---|---|
| 0x1E | 0 = direct mode off. Any other value = direct mode on, and the value is the timeout in force (in 128-tick periods). |
| 0x1F | Complete frames received, mod 256. Watch it go up to confirm frames arrive. |

- **v1 commands are unchanged:**
  - `05 8A` is status.
  - `05 8B sub` runs a whitelisted function.
  - Any other report-5 command reaches the stock code as before, including `05 8C`.
  - The new command byte is `8D` rather than `8C` because v1's checks use `05 8C …` as their "unknown command
    passes through" case, and v2 keeps that behaviour.

## Frame layout

The 357 frame bytes have exactly the layout of the firmware's LED frame buffer, XRAM 0x01AE.

```
frame[ch * 21 + row * 3 + c]       ch = 0-16, row = 0-6, c = 0 red, 1 green, 2 blue
report byte = 8 + ch * 21 + row * 3 + c
```

- `ch` is the LED channel, which equals the key's matrix column. `row` is its matrix row.
- **Row 6** (offsets 18-20 of every channel) is never written, whatever the host sends. The stock effects never
  write it either, and its select lines may drive something else on this board.
- **Row 0 and channels 15-16** have no LEDs on the Hydra 10. Writing them is harmless.
- **Values are 0-255 per colour.** 0 is off.
- **How the mapping was checked:** in the emulator, the stock firmware's own reactive effect lights exactly
  slot (column, row) when a key is pressed. This held for every key tested, including the Z row and the
  navigation column.

The 68 keys (column, row) -> report byte of their red value; green is +1, blue +2:

| Row | Keys (column) |
|---|---|
| 1 (number row) | Esc 0, 1 1, 2 2, 3 3, 4 4, 5 5, 6 6, 7 7, 8 8, 9 9, 0 10, - 11, = 12, Backspace 13, Home 14 |
| 2 (Q row) | Tab 0, Q 1, W 2, E 3, R 4, T 5, Y 6, U 7, I 8, O 9, P 10, [ 11, ] 12, \ 13, Del 14 |
| 3 (A row) | Caps 0, A 1, S 2, D 3, F 4, G 5, H 6, J 7, K 8, L 9, ; 10, ' 11, Enter 13, PgUp 14 |
| 4 (Z row) | LShift 0, Z 1, X 2, C 3, V 4, B 5, N 6, M 7, , 8, . 9, / 10, RShift 11, Up 13, PgDn 14 |
| 5 (bottom) | LCtrl 0, LWin 1, LAlt 2, Space 5, RAlt 8, Fn 9, RCtrl 10, Left 12, Down 13, Right 14 |

Worked examples:
- Esc red = report byte 8 + 0·21 + 1·3 = 11.
- Space blue = 8 + 5·21 + 5·3 + 2 = 130.

**Unresolved: column 14 or 15?** The firmware's tables put the navigation keys (Home, Del, PgUp, PgDn, Right)
on channel 14. A third-party plugin assumes channel 15. Until this is checked on the keyboard, apps should write
the navigation keys' colour to both channel 14 and channel 15. Channel 15 has no other keys, so this costs nothing.

**Keys that show their indicator instead of your colour,** as they do in the stock effects:

| Key | When |
|---|---|
| Caps | Caps Lock is on, or during the brightness/speed-limit blink |
| LCtrl | Fn lock is on |
| LWin | Win lock is on, or during the limit blink |
| Tab | Wireless mode |
| Q, W, E, R | A wireless channel is not connected |
| P | Pairing |
| Space | Charging (charger input high) or low battery |

v2 uses the firmware's own check for this (0x85F3), so it skips the same LEDs the effects skip.

## Brightness: applied by default

- **The default:** the frame is scaled to the user's brightness, the same way the effects are:
  - `v' = (v·s + 255) >> 8`, with `s` = 17, 68, 119, 178 for levels 0-3, and 255 for level 4.
  - A full 255 becomes 17, 68, 119, 178 or 255. Those are the effects' own `255·k/30` values for k = 2, 8, 14,
    21, 30.
  - Lower values can differ by at most 1.
  - 0 stays 0, and level 4 is an exact identity.
- **Flag bit 0 (raw)** skips the scaling.
- **Why the default scales:**
  - Fn+Up/Down keep working in direct mode. The level is re-read from the saved effect on every main-loop
    pass, so the next frame shows a change.
  - A visualiser can't blast full white at someone who has dimmed the keyboard.
  - It matches what the board looks like in its own effects.
- **When to use raw:** for apps that need exact colours, or that do their own scaling. Status byte 0x0F gives
  the user's level.
- **No extra current either way.** Effect 1 at level 4 in white already drives every LED at 255.

## How the engine is held and released

**Hold.** A 3-byte hook at the engine's entry 0x0441 jumps to `fp_eng`. The engine has two callers: the main
loop (0x76E6) and the key-event path (0x6EEF), so one hook covers both.

- When direct mode is on and the lights are on, `fp_eng` returns at once. No effect step, effect init or key
  reaction paints the frame buffer.
- The user's mode value is never changed. Fn keys keep changing the saved effect, brightness, speed and
  colour normally, and those changes show once direct mode ends.
- **The indicators keep painting.** They are drawn by 0x6514, which runs from 0x0181 every 19 ticks,
  outside the engine.
- **"Lights off" is respected.** The engine runs normally if the backlight is off (bit 20.0, Fn+X or wireless
  mode) or latched off (bit 27.3). Those paths blank everything except the indicators, as on stock.
  - Frames still arrive and keep direct mode alive, but they aren't painted.
  - When the backlight comes back on, the next frame is painted.
- **Why not a "quiet" mode value instead?** The off mode (0) and the custom modes 0x20-0x24 both repaint
  every 100 ticks. Any other value would have the brightness keys edit `0x03AC + 2·mode`, a saved settings
  byte that belongs to something else.

**Paint.** The main-loop hook (v1's `fp_main`, after its own work) takes a complete frame from the receive
buffer and copies it into 0x01AE:

- one LED at a time;
- LEDs owned by an indicator (0x85F3) and row 6 are skipped;
- brightness is applied as above.

This happens once per frame, before the engine call in the same pass. Painting takes about 1.5 ms in the
emulator (see Timing).

**Release.** Direct mode ends in one of two ways:

- **Timeout:** the timeout's worth of 128-tick periods have passed since the last frame.
- **Leave command:** after `05 8D 00`.

Either way, `fp_main` clears direct mode and writes 0xFF to 0x05A8, the mode the engine last set up.

On the very next engine call the engine sees a mode change and does what Fn+\ does:
- blanks the board except the indicators (0xADE1);
- clears the per-key hold bits;
- runs the user's effect from its init.

The emulator confirms that from that moment the firmware runs in lockstep with stock started from the same
state.

**Timer.** Time is measured with 0x05A9, an 8-bit counter that the tick ISR increments and nothing else
writes. Every 128 ticks bit 7 flips, and each flip seen counts one period. The release comes between (t-1)·128
and t·128 ticks after the last frame. If a main-loop pass ever took longer than 128 ticks, a flip could be
missed, which only lengthens the timeout.

## USB transport

- **Stock behaviour:** the stock firmware receives a whole 1 KB report 6 inside one USB interrupt, polling
  for each of its 129 packets (0xACE2). All interrupts share one priority (0xAD33 sets every priority
  register to 0), so the tick interrupt that drives the LED refresh and the key scan waits for the whole
  transfer. Stock gets away with this because it only does it for rare flash writes, and pauses the LED
  refresh for 125 ms afterwards anyway (bit 20.6).
- **What v2 does instead:** a hook at 0x02F1 takes over transfers whose first packet is a frame header.
  - It hands the buffer back and returns.
  - Each following packet arrives as its own interrupt through the stock dispatcher (0x927A: 0x93.4, then
    0x0200), and is copied into a private buffer.
  - It uses the same buffer hand-back writes the stock code uses: `ANL 0x9E,#F0 / ORL 0x97,#04`, then the
    dispatcher's `ANL 0x92,#BF / ORL 0x97,#01`.
  - It ends with the stock status-stage exit (0x043A).
- **Untouched:**
  - Nothing goes to 0x06DD (the settings-save buffer), IRAM 0x08-0x0F (the pending read command) or flash.
  - The stock flash-write preparation never runs: no LED-refresh pause, port changes or 0x9694 erase.
- **Mid-transfer packets:** the first data packet of every stock SET_REPORT already arrives this way, through
  0x93.4 and 0x0200. The stock code fetches the later packets by polling the same flag instead. v2 assumes the
  hardware also raises the interrupt for them. This is inferred, and it's the main thing to confirm on the
  keyboard (see Risks).

## Timing

| What | Value | Basis |
|---|---|---|
| Tick | about 0.495 ms | Inferred: the clock registers match the 24 MHz SMK set-up. At 12 MHz every time here doubles. |
| Timeout unit | 128 ticks, about 63 ms | Inferred from the tick |
| Default timeout | 32 periods = 4096 ticks, about 2.0 s | Release point verified in the emulator, in ticks |
| USB interrupt per frame packet | at most 593 cycles, about 25 µs; 2.3 ms of CPU for the whole frame (129 interrupts) | Emulator cycle model, ±30 %. The same transfer on stock: one interrupt of 50,943 emulated instructions, plus however long the host takes to send the packets, with the tick ISR waiting. |
| Painting a frame | about 1.5 ms (37,000 cycles), once per frame; a held pass without a frame is 0.02 ms | Emulator |
| CPU load | 3.9 ms per frame: about 12 % at 30 frames/s, 23 % at 60 | Emulator. Stock effects 6 and 15 take 5-10 ms per step, and the engine is idle in direct mode. |
| Frame rate on USB | about 60 frames/s possible, 30+ comfortable | Inferred. Reading all 64 KB with the same 1032-byte transfers, each with a SET feature 5 first, took about 1 s on the keyboard (verified): about 15 ms per pair. A frame needs no SET feature 5. |
| Latency | frame to LEDs within one main-loop pass plus one LED refresh (about 11 ms) | Inferred |

## Space used

| Range | Used | Contents |
|---|---|---|
| 0xB000-0xB1FF (sector 0x58) | 501 of 512 bytes | Tag, v1 code (status, run-function, main-loop hook), engine hold, frame painter, tables |
| 0xAEC0-0xAFFA, in the free tail 0xAEBF-0xAFFF of sector 0x57 (321 bytes) | 315 bytes, 5 spare after it | v1 IN-copy hook, frame receive (ISR), direct-mode step, timeout |
| Hooks | 6 × 3 bytes | 0x02BD, 0x02F1, 0x0441, 0x2739, 0x76E3, 0x99BA |

That's 816 bytes of add-on code and data, against v1's 449.

**Why the fallback range is needed.** v1 alone is 449 bytes. v2 adds about 370:
- frame receive, about 150;
- direct-mode step and timeout, about 100;
- painter, about 90;
- engine hold and the `8D` leave command, about 30.

A first straightforward version came to about 940 bytes. After compaction it is 816, which still doesn't fit
in 512.

**Why 0xAEBF-0xAFFF is safe:**
- It is blank in both backups.
- A byte-pattern scan finds no reference to it.
- It lies after the last stock instruction (RET at 0xAEBE).
- Like sector 0x58, it is outside the erase range of the vendor write commands (0xB200-0xEFFF), so the host
  can't wipe it at runtime.
- The update-mode boot loader erases and rewrites the whole application area anyway, so sharing sector 0x57
  with live code adds no risk when installing.

**The cost:** the add-on can no longer be removed by erasing one sector on its own. That doesn't matter for
the sinowisp procedure.

**What v1 code changed to make room.** Two v1 routines were rewritten to give the same result in fewer bytes:
- the status flag byte is built with `RRC` instead of bit-by-bit moves;
- the tail that zeroed status bytes 0x1E-0x1F is gone, because those bytes are now live fields.

**XRAM:**

| Range | Use |
|---|---|
| 0x0E00-0x0E27 | As v1 |
| 0x0E1E-0x0E1F | Live status fields |
| 0x0E28-0x0E2E | v2 variables |
| 0x0E40-0x0FA7 | 360-byte receive buffer |

The C51 start-up clears 0x0000-0x0FFF. No stock instruction references 0x0C4F-0x10FF (byte-pattern scan of
the whole application area). The emulator shows the stock firmware never writes there across boot, all 20
effects and the USB paths.

## Files

| File | Purpose |
|---|---|
| `addon-v2.asm` | Source: v1 code plus v2, in two ORG sections |
| `fpasm2.py` | The v1 assembler (`../fpasm.py`) extended with several sections and MUL/XCH/DEC Rn/ANL-ORL direct,#imm. Every instruction is still re-decoded and checked. |
| `build_addon_v2.py` | Assembles and writes `addon-v2.lst` and `patch-v2.json`. Checks both ranges are blank and every hooked byte is as expected. |
| `patch-v2.json` | Every changed address with its original and new bytes |
| `make_patched_v2.py` | Applies the patch to a copy of a backup. Accepts stock, or v1-installed images: v1 is recognised byte for byte and taken out first. Refuses anything else. |
| `verify_emu_v2.py` | Emulator verification. `verify_emu_v2.log` holds the last run. |

Images (`*.bin`) are git-ignored. `stock-copy-*.bin` are copies of the backups, and
`hydra10-firmware-plus-v2-*.bin` are the patched outputs.

```
python -I build_addon_v2.py <stock image>
python -I make_patched_v2.py <fresh-read-isp-61440.bin> hydra10-plus-v2.bin
python -I verify_emu_v2.py <stock-real-65536.bin> <patched-real-65536.bin>
python -I ../simulate_sinowisp.py hydra10-plus-v2.bin <stock-real-65536.bin>
```

## Emulator results

`verify_emu_v2.py` makes 123 checks, and all pass. The full log is in `verify_emu_v2.log`. The model runs the
firmware's own code. The USB host side and the tick interrupt are hand-written.

**The v1 checks (52), run against the v2 image.**
- **Boot:** booting from 0x0000 through the boot loader runs in lockstep with stock.
  - 1.5 M instructions, with the engine hook hit 1,403 times.
  - Same final RAM, SFRs and SP.
  - XRAM 0x0E00-0x0FFF stays untouched while idle.
- **Reads and status:**
  - Flash reads are byte-identical to stock.
  - The 0x8A status block matches.
  - The `FW+` tag now reads version 02, an intended change.
- **SET feature 5:**
  - Every other report-5 command is stored exactly as stock does, including `05 8C 09`.
  - `8B` queue and reject behave as before.
- **System functions:** all 18 whitelisted functions, wired and wireless, match the Fn-key path. Injected bad
  queue bytes are dropped.

**New checks (71):**

| Area | Result |
|---|---|
| E. Frame reception | A frame arrives through the real ISR entry (0x3B, 0xA72C, 0x927A): SETUP plus 129 OUT packets, one interrupt each.<br>Every packet is handed back, the status stage is armed and EP0 is idle afterwards.<br>Buffer contents are exact.<br>IRAM 0x08-0x0F and XRAM 0x06DD-0x0ADC are untouched. No flash-write preparation runs: bit 20.6, ports and LED registers are unchanged.<br>Nothing outside USB bookkeeping changes. |
| F. Painting and holding | The frame equals the payload on every LED no indicator owns. Row 6 is never written.<br>Effects 3, 11, 15, 1, 6 and 10 are held for 200 passes (800 ticks); stock repaints from the same state in 191-200 of those passes.<br>Key-reactive effects 12, 7 and 9 ignore key events through 0x0441; stock repaints. |
| G. Timeout | Releases after 4096, 3970, 448 and 130 ticks, all within the (t-1)·128 to t·128 bound.<br>The engine re-initialises the user's effect.<br>Then 300 passes run in lockstep with stock from the same state. |
| H. Leave | `05 8D 00` releases on the next pass.<br>A frame that is waiting is dropped.<br>The command does nothing when direct mode is off. |
| I. Garbage | Nine malformed transfers end in exactly the stock state: bad magic, bad flags, wLength 1024 or 1040, other commands, random data, report-5 ID.<br>60 fuzzed transfers do too, apart from the 5 well-formed frames among them, which are shown.<br>Aborted frames are never shown, and the next SETUP restarts cleanly.<br>`05 8D xx` changes nothing for xx = 01, 8D and FF.<br>A 365-byte transfer hangs stock and v2 identically (stock behaviour). |
| J. Stack | USB ISR: v2 uses 21 bytes, stock 23 (polling SET feature 6) and 21 (SET feature 5).<br>Main loop: SP peaks at 0x30 while painting; the stock engine reaches 0x34 over all 20 effects.<br>Worst case main loop plus ISR: 0x45, against stock's 0x4B. |
| K. Timing | Under 100 µs per packet; see Timing. |
| L. Concurrency | 5 frames, 650 interrupts at random instructions across 1,013 main-loop passes: all received, the last one shown. |
| M. Brightness | Levels 0-4, scaled and raw, match the formula exactly. |
| N. Lights off | With the backlight off, frames keep direct mode alive but aren't painted, and the engine's off path blanks the board. With it on again, frames paint. |
| O. Indicators | Caps Lock, Fn lock and Win lock stay white under a host frame. The skipped set is exactly what 0x85F3 reports. |
| P. Idle equivalence | 14 more effects, 80 passes each with no frames: every byte of RAM and SFRs is identical to stock. |

**Other checks:**
- `simulate_sinowisp.py` gives PASS for the ISP image, and the expected boot-loop FAIL for the 65,536-byte one.
- `make_patched_v2.py` gives the same image (MD5 `edba8e2a2c5133b85c1f2dbf4bc52b79`) from the stock backup
  and from the v1 image.
- It refuses to patch an image that already has v2.
- The backups' MD5s are unchanged.

## Installing

This is the same procedure as v1. Use the 61,440-byte "ISP" image, never the 65,536-byte one: the update tool
relocates the reset vector, and the full-size image fails verification and leaves the keyboard in a boot loop.
`simulate_sinowisp.py` shows PASS for the ISP image and the boot-loop failure for the 65,536-byte one.

1. **Fresh read.** Wired mode, battery switch on:
   `sinowisp read -d portronics-hydra10 --format bin fresh.bin`. Keep this file.
2. **Patch:** `python -I make_patched_v2.py fresh.bin hydra10-plus-v2.bin`.
   - This works on a stock read or on a read of a keyboard that has v1.
   - It refuses if any byte it would change isn't what it expects.
3. **Simulate:** `python -I ../simulate_sinowisp.py hydra10-plus-v2.bin <your 65,536-byte read>` must say PASS.
4. **Write:** `sinowisp write -d portronics-hydra10 --format bin hydra10-plus-v2.bin`.
5. **Power-cycle** with the battery switch if the keyboard doesn't come back on its own.

**First tests on the keyboard,** in this order:
1. A normal flash read of 0xB000 shows `FW+` 02.
2. Status (`8A`) still works.
3. Send a single frame with a long timeout (`tmo` = 255), lighting one key.
   - Check 0x1F counts up and the key lights.
   - If the transfer stalls, see Risks: the host times out after about 5 s and the keyboard otherwise keeps
     working.
4. Step one lit key across the board to confirm the layout, including the Z row and column 14 vs 15.
5. Stream at 30 frames/s while typing.
6. Stop the app and watch the effect come back after about 2 s.

## Recovery

This is the same as v1.

- **The keyboard still appears as `258A:0049`:** write the stock backup back with the same sinowisp command,
  or your fresh read.
- **It appears as `0603:1020`** (stuck in update mode): run the same write command again. Don't power-cycle
  after a failed verify; write again with the right file.
- **Nothing appears:** the application crashed before USB started. This needs a Sinowealth ICP programmer, or
  the timing-critical two-pin handshake.
  - The emulated boot of the v2 image matches stock instruction for instruction. The only add-on code that
    runs during boot is the engine hook, which falls straight through.
  - So this case is unlikely, but it can't be ruled out until the image has run on hardware.
- **A misbehaving direct mode is not a brick.**
  - Stop the app. The effect comes back after the timeout.
  - Fn+X switches the LEDs off whatever the app does.
  - The key matrix and USB keyboard reports never pass through v2 code.

## Verified vs inferred

**Verified on the keyboard** (from the earlier sessions, not v2):
- the settings/flash read channel and its speed (64 KB in about 1 s);
- live settings apply;
- the 1032-byte report-6 format.

**Verified in the emulator** (`verify_emu_v2.log`). This means the firmware's own code was run, with a
hand-written model of the USB host and the tick interrupt:
- boot equivalence;
- all 52 v1 checks, with the tag check now expecting version 02;
- frame reception through the real ISR entry and dispatcher;
- painting, holding against animated and key-reactive effects;
- timeout bounds and the release lockstep with stock;
- the leave command;
- stock-identical handling of every malformed or fuzzed transfer;
- interrupts landing at random points of the main loop;
- brightness, lights-off and indicators;
- stack depth.

**Inferred from code:**
- that the USB hardware raises an interrupt for every OUT data packet;
- the meaning of 0x97/0x9E/0x9B, taken from how the stock code uses them;
- the 24 MHz clock, and so every time in seconds;
- that R, G and B in the frame buffer are red, green and blue on the board;
- that XRAM up to 0x0FFF exists, from the start-up clear (v1 relies on this too);
- that the navigation column is channel 14.

## Risks

1. **The per-packet USB interrupt is the main untested assumption.** If the hardware only flags later OUT
   packets without raising an interrupt, a frame transfer stalls after its first packet.
   - The host times out after about 5 s, and the next SETUP resets everything.
   - Keys and lighting keep working, because the stalled transfer holds no interrupt.
   - The frame is simply never shown.
   - Malformed transfers go through the stock path regardless.
2. **This is a new firmware image.** A mistake that only shows on real silicon could crash the application.
   Recovery would then need an ICP programmer. The emulator model isn't cycle-exact, has no real USB engine
   or LED driver, and its tick ISR is modelled, not run.
3. **Timing is approximate.**
   - If the clock is 12 MHz, the default timeout is about 4 s and the CPU share doubles. That is still well
     within what the stock effects use.
   - A main-loop pass longer than 128 ticks (a settings save to flash, or a factory reset) can lengthen a
     timeout. It can never shorten one.
4. **Tearing.** A frame arriving while the previous one is still being painted (a window of about 1.5 ms) can
   mix pixels of two frames for one refresh. This is cosmetic, and the next frame corrects it.
5. **The navigation column (14 vs 15) and the Z row** are mapped as the firmware's own effects map them, not
   yet seen on the board.
6. **`05 8D xx` behaves differently from stock.** Stock would have stored it as a pending read command; v2
   consumes it. No known software sends it.
7. **Leave versus a frame in flight.** A leave command that arrives while the main loop is painting a frame
   lets that frame finish painting, then releases on the next pass. A leave command and a frame can't arrive
   at the same moment, because the host serialises them on EP0.
8. **Keywright needs an update.** It must accept tag version 02 and must never send `8D` frames to stock or v1
   firmware.
   - Stock would treat a frame as an unknown write command.
   - The LED refresh would pause for 125 ms per frame.
   - The settings-save buffer would be overwritten.
   - Nothing would be flashed.
