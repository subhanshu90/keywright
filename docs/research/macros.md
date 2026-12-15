# Hydra 10 stock firmware: on-board macros, profile switch and the 0x05/0x08-0x0A settings keys

> Research notes from static analysis of the Hydra 10 firmware, kept for contributors. File names such as
> `macrosim.py` or `listing2.txt` refer to the analysis workspace; listings of the maker's code are deliberately
> not published.

Static analysis of `hydra10-full-via-settings-channel.bin` (read only; `hydra10-analysis.bin` differs only at
0x0001-0x0002). Disassembly from `listing2.txt` plus linear disassembly of code that `dis2.py` did not reach
(`lin2.py`). Behaviour was then confirmed by running the firmware's own routines in `emu8051.py`:
`macrosim.py` (harness) and `macrotests.py` (scenarios), both in `../`. The harness patches test macros into an
in-memory copy of the image only; no file was modified and no device was touched.

Harness model: boot to main (0x75DF), run 0xA315 + 0x8FFD (load settings), then per tick (0.495 ms) run the real
ISR fragment 0x24F2-0x25B3 (counters and macro countdown) and one main-loop pass (0xAC24 player gate, 0xADC9 USB
senders 0x9C57/0x813F). Reports are captured from the USB FIFOs (EP1 at XRAM 0x1120, EP2 at XRAM 0x1180); the
host is modelled as polling every 1 ms. Key events go through the real dispatcher 0x38AE.

Confidence tags: **certain** = read in code and reproduced in the emulator; **high** = read in code, not
emulated or depends on a small assumption; **medium** = depends on hardware/other firmware not in the dump.

---------------------------------------------------------------------------------------------------------------

## 1. How a macro starts (key-map types 0x10 / 0x11)

| Step | Address | What happens |
|---|---|---|
| Dispatcher prologue | 0x38B3-0x38BC | On any **press** while bit 25.4 (macro playing) **and** bit 25.2 (any-key-stop) are set → 0x3BC6 (stop) and the key is swallowed |
| Type 0x10 stub | 0x3B84-0x3BA6 | Ignored if bit 25.5 (keyboard lock) or 24.6 (record mode). If b3 == current slot (0x036A) and 25.2 and press → stop. Else `CLR 22.2` → 0x9F39 |
| Type 0x11 stub | 0x3BA8-0x3BCF | Same, but leaves bit 22.2 alone |
| Start/stop handler | 0x9F39-0x9FA8 | Switch on **b2** (mode), see §4 |
| Start | 0x9F67-0x9FA7 | `SETB 23.7` (release-all, see below), clear delay regs 0x036E-0x0371, `SETB 25.4`, 0x036A = b3 (slot), 0x036B = b2 (mode), 0x0369 = 0 (position), vendor report 3 = `[03, type, b2, b3]` |
| Player gate | 0xAC24 (via 0x0181 from main loop 0x76E9) | Calls the player 0x5EB4 when 25.4 set, 24.6 clear, 23.7 clear (release-all sent), 26.6 clear (NKRO report sent) and the delay counter 0x0370:71 == 0 |
| Player | 0x5EB4-0x60E0 | Reads one event from flash with MOVC, executes it, loads the delay |
| Delay countdown | ISR 0x2533-0x25B3 | Every 3rd tick (0x0395 > 2): 0x036F--, on 0 reload from 0x036E and decrement 0x0370:71 |

- **Bit 23.7 is "release all"**, not "save settings": 0x9C57 (wired, 0x9C62) and 0xA58A (wireless, via 0x7FF7)
  clear the boot report 0x05AF (8 B), NKRO bitmap 0x06A0 (16 B), consumer 0x06DA-DC and system 0x069D-E and
  re-send all of them. So a macro **starts and ends with every key released** to the host (certain, emulated:
  `BOOT 00`, `ID2 02 00 00`, `ID1 01 00`, `NKRO` empty before the first event and after the end).
- **Type 0x10 vs 0x11:** the only code difference is `CLR 22.2` (0x3BA4). Bit 22.2 selects a ×50 delay unit
  (0x608C) but **no instruction anywhere in 0x0000-0xB3FF sets it** (searched for `D2 12`, `92 12`, `B2 12`; no
  byte writes to IRAM 0x22; C51 init leaves IRAM 0x20-0x2F at 0, checked by emulated boot). So both types behave
  identically; the vendor report carries `10` or `11`. **certain**
- b1 is not read. b3 = slot 0-31 (address = 0xDC00 + 0x80·b3 computed with MUL, 0x5EC1). b3 32-39 points at
  0xEC00-0xEFFF (empty → nothing / count only), b3 ≥ 40 reads boot-loader code as events: never use b3 > 31. **certain**
- Ignored while keyboard lock (bit 25.5, system sub-code 02) is on. Record mode (24.6) is never set (§10).

## 2. Slot layout (flash 0xDC00 + 0x80·n, n = 0-31)

| Offset | Size | Meaning | Evidence |
|---|---|---|---|
| 0x00-0x01 | 2 | Repeat count, **big-endian** (0x036C = byte 0, 0x036D = byte 1). Read only when the position is 0 (start), used only by modes 0 and 1 | 0x5EBD-0x5F1E, 0x5F90-0x5FA6 |
| 0x02-0x7D | 2 each | Up to **62 events** `[A, C]` | 0x5F1F-0x5F80 |
| 0x7E-0x7F | 2 | Never executed: after reading an event the player ends when position ≥ 0x80 (`SUBB A,#0x80; JNC`, 0x5F70) | emulated: 63rd event ignored |

- End marker: `A == 00 && C == 00` (0x5F76-0x5F7F). Bytes after it are ignored. If all 62 events are used no
  marker is needed. **certain** (emulated: 62 events played, event at 0x7E skipped).
- A long-delay event (§3) uses 4 bytes = 2 event positions.
- The firmware's own (unreachable) record-save routine 0x42FE-0x45xx treats the area as four 1 KB blocks
  0xDC00 / 0xE000 / 0xE400 / 0xE800 (8 slots each), consistent with this layout.

## 3. Event encoding

`[A, C]`, A at even offset:

| A | C | Meaning | Evidence |
|---|---|---|---|
| `0x01-0x7F` | key code | **Press** C, then wait `A & 0x7F` counts | 0x6076-0x60A7 (bit 2C.6 = A.7) |
| `0x80-0xFF` | key code | **Release** C, then wait `A & 0x7F` counts (0x80 = no wait) | same |
| `0x00` | `0x01-0xFF` | **Long delay**, 4-byte event `[00, u, hi, lo]`: wait `(hi:lo) × unit[u]` counts, no key action | 0x5FDF-0x6056 |
| `0x00` | `0x00` | End of macro | 0x5F76 |

- A press with zero delay **cannot be encoded** (`00 C` is the long-delay escape). Minimum press delay = 1 count.
  A release may have 0 delay (`0x80`). **certain** (emulated)
- Long-delay unit table CODE 0x0006 = `01 0A 32 64 64`: u = 1 → 10 counts, u = 2 → 50, u = 3 → 100, u = 4 → 100.
  u = 0 is impossible (`00 00` = end). u ≥ 5 reads the interrupt-vector bytes at 0x000B+ (02, AE, 9B, …): don't.
  Count 0 = no wait. **certain** (emulated: `[00 01 00 03]` = 90 ticks, `[00 02 00 03]` = 450, `[00 03 00 03]` and
  `[00 04 00 03]` = 900).
- `[d, 00]` with d = 1-127 (press of code 0) is a **no-op wait of d counts** (0x915C-0x9161 returns for C = 0).
  **certain** (emulated: `[7F 00]` = 381 ticks). Do not use a *release* of C = 0: wired it clears bit 4 of XRAM
  0x06C0 (index (0-4)>>3 overflows), see §3.2.

### 3.1 Delay unit

- One count = **3 timer ticks** (ISR divider 0x0395, 0x2533-0x253D; countdown 0x2589-0x25B3).
  With the tick ≈ 0.495 ms (LED slot 500.5 µs, lighting-effects.md §0.1): **1 count ≈ 1.485 ms (≈ 1.5 ms)**.
  The tick average depends on the matrix-scan slot, so the real value is 1.45-1.50 ms. **high** (the 3-tick
  divider is certain; the absolute tick length is the same assumption as the lighting analysis).
- Phase jitter: the countdown runs on every 3rd tick, so a delay of d counts lasts between 3d−2 and 3d ticks.
- Emulated: `[0A 04]` → press-to-release 27 ticks; `[94 04]` → release-to-next-press 61 ticks; `[7F 00]` → 381.
- 7-bit delay range: 0-127 counts = 0-189 ms. Long delay: 14.85 ms / 74.25 ms / 148.5 ms per count (u = 1/2/3),
  max 65535 × 148.5 ms ≈ 2.7 h.
- The delay starts when the event is executed. The player also waits (0xAC2D) until the NKRO report of a keyboard
  event has been handed to USB (bit 26.6), so consecutive keyboard events are always separate reports even with
  0 delay (emulated: 2 ticks = 1 ms apart). Modifier (boot report, bit 23.0) and mouse events (bit 25.0) are **not**
  waited for: two of those with 0 delay between them can merge into one report. Use ≥ 1-2 counts after a modifier
  or mouse event.
- **Fixed-delay override (settings byte 0x039A, type 0x05 keys, §7):** if the high nibble of 0x039A is non-zero,
  every event ignores its own delay and waits 1 × unit[0x039A & 0x0F] counts (1/10/50/100 for 0-3; 0x6057 and
  0x60A9). In that mode a long-delay event becomes a single unit wait and its two count bytes are then executed as an
  ordinary event (firmware bug). If the low nibble is > 3 the firmware writes 0x039A = 0x03 (clears the override).
  Emulated with 0x039A = 0x10/0x11/0x12/0x13: 2 / 30 / 150 / 300 ticks per event. Current image: 0x039A = 0 in
  both profiles (settings page offset 0x0B and 0x86), i.e. per-event delays. **certain**

### 3.2 Key code C

Dispatch on `C & 0xF0` (0x60C9): 0xF0 → mouse 0x9BCE, 0xE0 → modifier 0xA6E7, anything else → keyboard 0x9108.

| C | Action | Report | Wired | Wireless |
|---|---|---|---|---|
| 0x04-0x70 | Keyboard usage (HID page 7) | NKRO bitmap report ID 4 on IF1/EP 0x82 (wired: bit C-4 at 0x06A1+); wireless: bit C at 0x06A0+ in RF cmd 02 | yes | yes* |
| 0x00 | press = no-op wait; release = clears a bit of XRAM 0x06C0 when wired (avoid) | — | — | — |
| 0x01-0x03, 0x71-0xDF, 0xE8-0xEF | **invalid**: 0x01-0x03 and 0x7C+ index outside the 16-byte bitmap (0x9138: writes 0x06B0-0x06C0, e.g. the tick counter 0x06B0); 0x71-0x7B lie past the descriptor's Usage Max 0x70; E8-EF read past the mask table 0xAE6C | — | — | — |
| 0xE0-0xE7 | Modifier bit (C & 7): LCtrl, LShift, LAlt, LGUI, RCtrl, RShift, RAlt, RGUI | boot keyboard report IF0/EP 0x81 byte 0 (0x05AF). Win lock (bit 25.6) masks GUI on press | yes | yes |
| 0xF0-0xF4 | Mouse button 1-5 (left, right, middle, back, forward), press/release | mouse report ID 7 | yes | **no** |
| 0xF5 / 0xF6 | AC Pan +1 (right) / −1 (left), one notch per press event; the release event zeroes it without a report | ID 7 | yes | **no** |
| 0xF7 / 0xF8 | Wheel +1 (up) / −1 (down), one notch per press; release zeroes silently | ID 7 | yes | **no** |
| 0xF9-0xFF | press re-sends the unchanged mouse report, release nothing | — | — | — |

Emulated: F0-F4 → buttons 01/02/04/08/10, F5/F6 → pan +1/−1, F7/F8 → wheel +1/−1; E1 → mods 02, E3 → mods 08;
keyboard usages appear in report ID 4. **certain**.

- Macro keys always go through the NKRO bitmap, never the 6-key boot array, so they are invisible to a BIOS /
  boot-protocol host; modifiers are. Consumer and System Control usages cannot be sent from a macro (no path from
  the player to 0x06DB or 0x069E). **certain**
- *Wireless keyboard events: the firmware builds RF cmd 02 `AA 1D 02 <mods> <5 boot keys> 00 <16-byte bitmap
  0x06A0-0x06AF> …` (0x8006-0x806F) and only clears bit 26.6 after the RF ack (0x807F), so the player waits for
  each packet. This is the same path the keyboard uses for its own 7th+ simultaneous key. Whether the 2.4 GHz
  dongle / BT chip forwards the bitmap part is in the wireless chip's firmware, not in this dump: **medium-high**.
  Modifiers travel in the `<mods>` byte: **high**. Mouse items are consumed only by the USB sender 0x813F, which
  exits in wireless mode: **certain** no mouse over wireless.

## 4. Play modes (b2) — 0x9F39 and end-of-macro switch 0x5F81

| b2 | On press of the macro key | On its release | Any other key press while playing | End of the event list | Same key pressed again while playing |
|---|---|---|---|---|---|
| 0 | start, set 25.2 | ignored | **stops** the macro (release-all) and is **swallowed** | count−1; repeat until 0 | stops it (swallowed) |
| 1 | start | ignored | works normally; macro keeps playing | count−1; repeat until 0, then stop + release-all | **restarts** from the beginning (release-all, count reloaded) |
| 2 | start, set 25.2 | ignored | **stops** + swallowed | loops forever (header ignored) | stops it (swallowed) |
| 3 | start | ignored | works normally; macro keeps playing | loops forever | **restarts** (does not stop) |
| 4 | start | **stops** (release-all) | works normally | loops forever | n/a (key is held) |
| ≥ 5 | nothing at all (no report) | nothing | — | — | — |

Evidence: 0x9F39-0x9F66 (press/release switch), 0x5F81-0x5FBD (end switch: 0,1 → count; 2,3,4 → position = 2;
≥5 → stop), prologue 0x38B3, stubs 0x3B90/0x3BB4. All rows emulated (`macrotests.py t_mode0 … t_mode5`). **certain**

Repeat count (modes 0 and 1): at each end the 16-bit count is decremented (0x5F90) and the macro restarts at
offset 2 while it is non-zero. So **N = 1..0xFFFF plays N times; N = 0 plays 65536 times** (wraps to 0xFFFF;
emulated: still playing, count = 0xFE0D after 3000 ticks). No release-all between repetitions: keys the macro
leaves pressed stay pressed until the final end. The gap between repetitions is the last event's delay. **certain**

Other ways a playing macro stops (any mode):

| Trigger | Address | Release-all? | Notes |
|---|---|---|---|
| Starting another macro | 0x9F67 | yes | only one macro plays at a time (emulated) |
| **Fn key released** | 0xA7C2 (type 0x20 handler) | **no** | emulated: a key the macro was holding stays down (NKRO bitmap keeps it) until the next release-all |
| Settings save (bit 28.0) | 0x7619 (main loop) | **no** | happens on Fn release after an Fn setting change and on profile-key release |
| Natural end (modes 0/1) | 0x5FA7 | yes | |
| Release of any mode-4 macro key | 0x9F5D | yes | stops whatever is playing |

Quirks (emulated):
- A macro placed on the **Fn layer** (dual key) is killed when Fn is released, so with Fn held it only plays while
  Fn is held. Mode 3 (`loop forever`) can therefore be stopped by tapping Fn.
- The Fn-release and save stops do not clear bit 25.2. After a mode 0/2 macro is stopped that way, (a) the next
  press of the same macro key only clears the flag (it takes a second press to start), and (b) a mode 1/3/4 macro
  started next inherits "any key stops" until it ends or is stopped once.
- The key press that stops a mode 0/2 macro is swallowed; that key's release is still dispatched (harmless).
- Bit 25.3 is set on every stop but never read.

Start latency (wired, emulated): first event ≈ 4 ms after the key press (release-all reports and the
`[03 10 b2 b3]` vendor report go out first).

## 5. Wired / wireless, flash reads, host writes

- **Wired: yes** (all item types). **Wireless: keyboard keys and modifiers yes (§3.2 caveat), mouse items no.**
  The player and the countdown run identically in both modes (0x76E9 → 0x0181 → 0xAC24; ISR 0x2533 for both).
- **Read straight from flash at play time:** every event byte is fetched with MOVC from 0xDC00+ (0x5EDB, 0x5F02,
  0x5F3E, 0x5F65, 0x6010, 0x6039). There is no RAM copy. A host write takes effect on the next start (header) or
  even on the next event of a macro that is playing. Don't write a block while one of its slots is playing.
  **certain**
- **Host write (SET report 5 cmd 0x04-0x09 + SET report 6):** handler 0x9694 (called from 0x041C). It erases
  sector `hi>>1` and the next one (0xA9CC) and programs 512 + 512 bytes from the 1 KB buffer 0x06DD (0x9FA9 →
  0xA76F). Guards: erase only sectors 0x59-0x77 (0xA9CC, re-checked at 0x9E61), program only sectors ≥ 0x5A
  (0xA77E) and ≤ 0x77 (0x9E87). So 0xDC00-0xEBFF **is writable**. Emulated 0x9694 with hi:lo = DC00 / E000 /
  E400 / E800: erases both 512-byte sectors and programs all 1024 bytes of the block. 0x9694 special-cases only
  hi:lo = 0xC000. Cmd 0x09 additionally sets the LED refresh bits (0x0413); 0x04-0x08 are identical without that.
  **certain**
- The address must be 512-byte aligned (lo = 00, hi even), otherwise the erase and the program ranges disagree.
  Use exactly 0xDC00 (slots 0-7), 0xE000 (8-15), 0xE400 (16-23), 0xE800 (24-31). Each write replaces all 8
  slots, so read the block first (cmd 0x8x + GET report 6) and write back the whole KB.
- **Hazard:** the firmware also accepts 0xEC00 / 0xEE00, which erases 0xEC00-0xEFFF including the start-up stub at
  0xEFFB (`02 00 66`, the boot loader's "start application" marker). Never write a block above 0xE800.
- Nothing else lives in 0xDC00-0xEBFF: the only code that addresses it is the player (and the dead record-save
  routine). All erase callers: 0x4465/0x45A0 (dead record-save), 0x78D5/0x7E05 (settings 0xB600), 0x96EB/0x970E
  (host write), 0x9F17 (cmd 0x03), 0xA096/0xA0B9 via 0xA07D from the factory-reset copier 0x825C (0xB800, 0xBC00,
  0xC000, 0xD400, 0xD800). Factory reset neither clears nor restores macros. 0xEC00-0xEFFF is all zero except
  0xEFFB-0xEFFD. **certain**

## 6. Type 0x01: profile switch (stub 0x391D → 0x86AF on XRAM 0x0B19, max 1 → 0x3C4C → 0xAB29)

- Ignored while bit 26.5 is set. If the vendor-driver session is open (bit 29.5, report-5 cmd 0xA5) it only sends
  vendor report `[03 01 b2 01]` and does not switch (0x3934). Not blocked by keyboard lock.
- On **press**, b2 selects the operation on 0x0B19 (0 = profile 1 / key map 0xD400, 1 = profile 2 / 0xD800):

| Entry | Effect | Conf. |
|---|---|---|
| `01 00 00 00` | select profile 1 | certain |
| `01 00 00 01` | select profile 2 | certain |
| `01 00 03 00` | toggle (+1, wraps past 1 to 0) | certain |
| `01 00 01 00` | +1 without wrap: 0→1; 1→2 (acts as profile 1 for key lookups, 0x6DF7) and is clamped to 0 when saved (0x7770) → behaves as a toggle, with odd lighting until release | certain |
| `01 00 02 00` | −1 if non-zero (→ profile 1) | certain |
| `01 00 00 b3≥2`, b2 ≥ 6 | b3 ≥ 2 is clamped to profile 1 on save; b2 ≥ 6 changes nothing (still saves) | certain |

  b3 is only used by b2 = 0 (b1 unused). The new key map is used from the next key event while the key is still
  held. Press also sets 0x069F = 0x50, sends vendor report `[03 01 b2 b3]` and sets 23.7 (all keys released).
- On **release**: 0xAB29 sees 0x069F = 0x50 → `SETB 28.1, SETB 28.0`. Main loop 0x760D → 0x7765 builds the
  settings page from flash 0xB600 with the new profile byte at offset 0 (0x7833) and, because of 28.1, without
  copying the RAM settings of the old profile (0x786C); erases 0xB600 and writes it back in 32-byte chunks
  (0x761D-0x7659). Then 0x765B → 0xA315 + 0x8FFD reload the header and the new profile's 0x7B-byte record and set
  bit 26.1 (lighting re-init). **It is saved to flash (live copy 0xB600 only; master 0xB400 is untouched).**
  Emulated: release sets 28.0 + 28.1 and 0x7765 puts the new profile in the buffer. **certain**
- LED feedback: none dedicated. The lighting simply re-initialises with the new profile's effect, colour,
  brightness and speed (in this image profile 1 = effect 20, profile 2 = effect 11). The power-on animation is only
  replayed on a reload while bit 29.3 is set, which is cleared when the boot animation finishes (0x0483/0x0C7E).
  No indicator LED refers to 0x0B19. **high**
- Side effects: stops a playing macro (0x7619, without release-all). Wired: vendor input report 3
  `[03 01 b2 b3]` on press and `[03 00 00 00]` on release (emulated).
- Macros are global; each profile has its own key map (and its own 0x039A, §7), so the same slot can be bound in
  either or both profiles.

## 7. Types 0x05, 0x08, 0x09, 0x0A (0x86AF on 0x039A / 0x0399 / 0x0398 / 0x0397, max 3)

Operation by b2, on press only (0x86CB-0x8780): 0 = set to b3; 1 = +1 (no clamp); 2 = −1 if non-zero; 3 = +1,
wraps to 0 past 3; 4 = toggle high nibble (type 0x05 only; 0x873C); 5 = +1, low nibble wraps to 0 past 3
(0x8763). Then 0x069F = 0x51, vendor report `[03 type b2 b3]`, release-all (23.7). The value is live in RAM at
once but only **saved** on the next Fn release (0xAB29 with 0x069F = 0x51 → 28.0) or profile-key release. The
bytes are per profile: record offset 0x0397 + i ↔ settings page 0x08 + 0x7B·profile + i (0x7876, 0x9064).

| Type | Byte (page offset p1 / p2) | User meaning | Default |
|---|---|---|---|
| 0x05 | 0x039A (0x0B / 0x86) | **Macro timing override.** High nibble ≠ 0 = fixed delay per event; low nibble 0-3 = 1/10/50/100 counts. `05 00 04 00` toggles fixed/recorded timing, `05 00 05 00` cycles the fixed speed, `05 00 00 xx` sets it. No LED feedback. | 0x00 (recorded timing) |
| 0x08 | 0x0399 (0x0A / 0x85) | no function: nothing else in the code reads it | 0x00 |
| 0x09 | 0x0398 (0x09 / 0x84) | no function | 0x03 |
| 0x0A | 0x0397 (0x08 / 0x83) | no function | 0x03 |

Emulated: op 4: 0x039A 00→10; op 5 repeatedly: 11, 12, 13, 10, 11; op 4 again: 11→01; op 3: 01→02;
op 3 on 0x0398 = 3 → 0; op 1 on 0x0397 = 3 → 4 (no clamp).
All four types are ignored while keyboard lock (25.5) or bit 26.5 is on. No factory key map uses types 01, 05,
08, 09, 0A, 10 or 11 (scanned 0xC800, 0xCC00, 0xD400, 0xD800, matrix + both dual tables). **certain** (the
"no function" rows: certain for this image's code; they are probably placeholders used by other products).

## 8. Macro data in the image (factory state)

The area is identical in the earlier 60 KB dump (`hydra10-firmware.bin`), and factory reset does not touch it,
so this is the shipped content. No key entry references any slot.

| Slot | Addr | Count | Events (decoded) |
|---|---|---|---|
| 0 | DC00 | 32 | F1 down 2, F1 up 2 |
| 1 | DC80 | 32 | LCtrl down 2, 1 down 2, 1 up 2, LCtrl up 2 (= Ctrl+1) |
| 2 | DD00 | 32 | 3 down 2, long delay `00 04 00 64` = 10000 counts ≈ 14.9 s, 3 up 2 |
| 3 / 4 | DD80 / DE00 | 32 | 4 tap / 5 tap (delay 2) |
| 5 | DE80 | 32 | 6 down 2, long delay `00 03 00 14` = 2000 counts ≈ 3.0 s, 6 up 2 |
| 6 | DF00 | 32 | 7 down 1, 7 up 1, mouse-left down 5, up 1 |
| 7 | DF80 | 32 | 8 tap (delay 1) |
| 8-15 | E000-E380 | 1 | taps of 9, 0, KP1, KP2, KP3, KP4, KP5, KP6 (delay 1) |
| 16-23 | E400-E780 | 1 | taps of F2, 2, 3, 4, 5, 6, 7, 8 |
| 24-31 | E800-EB80 | 1 | taps of 9, 0, KP1 … KP6 (same as 8-15) |

There is no separate default copy anywhere in flash (pattern search). "Erased" for this chip reads 00, so an empty
slot is 128 × 00 (count 0, immediate end marker: mode 1 would then play an empty list 65536 times; harmless).

## 9. On-board recording

Not available in this firmware. The recorder (0x9DDC, called from 0x6308/0x95FE/0xA026) only runs while bit 24.6
is set, and nothing sets 24.6; the save routine 0x42FE (bit 24.5) has no caller. (It would encode press as
`0x01 | delay`, release as `0x81 | delay` and stop after 62 events, matching the player.) **certain**

## 10. Corrections to earlier notes

- media-keys.md: "86AF … saves settings (bit 23.7)" — 23.7 is release-all; the save is 0x069F → 0xAB29 → 28.0 on
  Fn / profile-key release. "0x11 … delay scaling" — 22.2 is never set, so 0x10 ≡ 0x11. "Mode 3 stop condition
  unclear" — mode 3 loops until Fn is released, a save happens or another macro starts; pressing its key again
  restarts it.
- KNOWN.md "0x01 macro/custom" — type 0x01 is the profile switch.

## 11. Implementer's spec (summary)

Slot n (0-31) at 0xDC00 + 0x80·n, 128 bytes:

```
+0x00  count_hi   repeat count, big-endian (modes 0/1 only; 0 = 65536)
+0x01  count_lo
+0x02  A0 C0      event 0
...               up to 62 two-byte events (long delay = 4 bytes = 2 events)
+0x7C  A61 C61    last usable event; bytes 0x7E-0x7F are never executed
       00 00      end marker (required if < 62 events); pad the rest with 00
```

Event `[A, C]`:
- A bit 7 = 1 release / 0 press; A bits 0-6 = delay after the event in counts, **1 count = 3 ticks ≈ 1.485 ms**
  (use 1.5 ms in the UI; jitter up to one count). Press needs A & 0x7F ≥ 1; release may be 0x80.
- `[00, u, hi, lo]` = wait (hi:lo) × {u=1: 10, u=2: 50, u=3: 100} counts. D ≤ 127 counts: put it in A. Longer
  wait D after a key event: give the key event `r = D mod 10` (use r = 10 if that is 0 and the event is a press)
  and follow it with `[00 01 N_hi N_lo]`, N = (D−r)/10 (≤ 65535, i.e. up to ≈ 16 min; use u = 3 beyond that).
- `[d, 00]`, d = 1-127 = pure wait of d counts (no key).
- C: 0x04-0x70 keyboard usage; 0xE0-0xE7 modifiers; 0xF0-0xF4 mouse buttons 1-5; 0xF5/0xF6 pan right/left;
  0xF7/0xF8 wheel up/down (one notch per press event; pair it with a release). Anything else is invalid.

Key-map entries:

| Entry `[type b1 b2 b3]` | Behaviour | Conf. |
|---|---|---|
| `10 00 01 n` | Play slot n `count` times; other keys work; pressing it again restarts | certain |
| `10 00 00 n` | Play `count` times; any key press stops it (that press is swallowed) | certain |
| `10 00 02 n` | Loop until any key is pressed (that press is swallowed; the macro key itself stops it) | certain |
| `10 00 03 n` | Loop forever; other keys work; pressing it again restarts; stops only on Fn release / settings save / another macro | certain |
| `10 00 04 n` | Loop while held; release stops | certain |
| `11 …` | Identical to `10 …` (vendor report byte differs) | certain |
| `10 00 ≥05 n` | Does nothing | certain |
| `01 00 00 00` / `01 00 00 01` | Switch to profile 1 / 2 (saved to 0xB600 on release; lighting reloads) | certain |
| `01 00 03 00` | Toggle profile | certain |
| `05 00 04 00` / `05 00 05 00` / `05 00 00 xx` | Macro timing: toggle fixed delay / cycle fixed speed / set 0x039A = xx (00 = per-event delays) | certain |
| `08/09/0A …` | No effect on this keyboard (adjust unused bytes 0x0399/0x0398/0x0397) | certain |

Limits and rules:
- 32 slots × 62 events; one macro plays at a time; slots are shared by both profiles.
- Write only whole 1 KB blocks at 0xDC00 / 0xE000 / 0xE400 / 0xE800 (read-modify-write, 8 slots per block).
  **Never** write 0xEC00 or above (erases the 0xEFFB start-up stub). Changes apply immediately (no reload).
- Wired: everything. Wireless: keys and modifiers (keys: medium-high, depends on the dongle/BT chip), no mouse.
- No consumer/system keys in macros; macro keys use the NKRO report (not seen by BIOS).
- Every macro starts and ends with all keys released; Fn release and settings saves stop macros without releasing
  keys (warn about macros on the Fn layer).
- Ensure 0x039A = 0 (settings page offsets 0x0B and 0x86) or the per-event delays are ignored.
- Leave ≥ 1-2 counts after modifier and mouse events (not paced by the player).
