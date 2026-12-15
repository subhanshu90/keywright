# Portronics Hydra 10 (SH68F90A / BYK916): custom per-key modes, palettes, direction bit, edit mode

> Research notes from static analysis of the Hydra 10 firmware, kept for contributors. Script names refer to
> the analysis workspace; listings of the maker's code are deliberately not published.

Static analysis of the 64 KB settings-channel dump (`firmware-backup/hydra10-full-via-settings-channel.bin`,
read only) and of `hydra10-analysis.bin` (same image with the reset vector restored, the only 2 bytes that differ).
No device was touched. Code was read in `../listing2.txt` (plus a few hand disassemblies of regions the flow
disassembler did not reach). Behaviour was then run in `../emu8051.py` through the `../fxsim.py` engine harness,
extended in `../custom/simx.py` (patchable copy of the flash image, optional emulation of the main-loop settings
snippet 0x7685-0x76E2, direct calls of key handlers). All test scripts and their outputs are in `../custom/`.

Confidence: **certain** = read in code and reproduced in the emulator; **high** = read in code, small
interpretation; **medium** = depends on an estimate or on hardware facts not visible in code; **low** = guess.

Address conventions used below:
* `page+X` = byte X of the 1 KB settings page read/written at 0xB400 (live half starts at page+0x200).
* `rec+X` = byte X of a profile record; record p starts at page+0x206+0x7B*p (bytes `5A A5`).
  RAM copy: rec+X <-> XRAM 0x0395+X (profile loaded by 0x8FFD from 0xB608+0x7B*p into XRAM 0x0397..0x0411).
  Equivalently live-half offset H <-> XRAM 0x038F+H for profile 0.

---------------------------------------------------------------------------------------------------------------

## 1. How a custom mode 0x20-0x24 is selected and saved

### 1.1 The two settings bytes (certain)
| Field | rec offset | live page offset (p0 / p1) | XRAM | Meaning |
|---|---|---|---|---|
| custom flag | rec+0x06 | page+0x20C / page+0x287 | 0x039B | 0 = normal effect, nonzero = use rec+0x08 |
| effect | rec+0x07 | page+0x20D / page+0x288 | 0x039C | normal effect 1-20 |
| custom mode | rec+0x08 | page+0x20E / page+0x289 | 0x039D | mode number used when the flag is set (0x20-0x24) |

* settings_load_from_flash 0x8FFD, tail 0x909D-0x90B2: `0x0191 = (0x039B != 0) ? 0x039D : 0x039C`.
  Emulated with every combination (`custom/t_custom4.py`): flag 1 or 2 with rec+8 = 0x20..0x24 shows slot n for
  both profiles; flag 0 shows the normal effect. rec+8 is not validated: 0x25 (or 0x00) gives mode 0x25 / 0 = all
  LEDs off; a normal effect number (e.g. 5) in rec+8 with the flag set runs that effect.
* Factory defaults: profile 1 rec+6 = 00, rec+8 = 0x20; **profile 2 rec+6 = 00, rec+8 = 0x00** (B687/B689). So a
  host must always write both bytes.
* Host procedure (same as any live settings change, PROTOCOL.md): read 0xB400, change only the live half, write
  with cmd 0x09 at 0xB400, then send the same page with cmd 0x03 (0x03 -> bit 28.2 -> main loop 0x765B ->
  0xA315 + 0x8FFD reload -> bit 26.1 -> the engine re-inits mode 0x20+n -> 0x2A14 paints the slot at once).

### 1.2 Brightness of a custom mode: the bytes that really count (certain, includes a firmware bug)
Every main-loop pass (0x7685-0x76E2) derives the live values from the record **by mode number m = 0x0191**:
`bit20.3 = bit7(0x03AB+2m)`, `0x0192 colour = (0x03AB+2m) & 0x0F`, `0x0B00 brightness = (0x03AC+2m) & 0x0F`,
`0x0B18 speed = ((0x03AC+2m) >> 4) & 7`. For m = 0x20+n this is the normal "colour / speed+brightness" pair
extended past effect 20:

| custom mode | colour byte (unused by 2A14) | brightness byte (low nibble used) | factory value |
|---|---|---|---|
| 0x20 (n=0) | rec+0x56 (page+0x25C / +0x2D7) | rec+0x57 (page+0x25D / +0x2D8) | 04 / 04 |
| 0x21 (n=1) | rec+0x58 | rec+0x59 | 04 / 04 |
| 0x22 (n=2) | rec+0x5A | rec+0x5B | 04 / 04 |
| 0x23 (n=3) | rec+0x5C | rec+0x5D | **00 / 00** |
| 0x24 (n=4) | rec+0x5E | rec+0x5F | **00 / 00** |

General: colour byte rec+0x16+2m, brightness byte rec+0x17+2m (m = mode number).

* With factory settings, custom modes 0x23 and 0x24 run at **brightness 0** (k = 2/30, FF -> 0x11): emulated,
  `t_custom4.py` shows (17,0,0) for slots 3 and 4 and (255,0,0) for slots 0-2. A host must write rec+0x57+2n.
* Brightness keys are broken in custom mode: handler 0x39DF (and the write-back at 0x3A59) use
  `0x03C8 + m` (rec+0x33+m) when 0x039B != 0, but the main loop reads 0x03AC+2m. Emulated (`t_keys.py`): Fn+Down
  in mode 0x20/21/22 changes rec+0x53/54/55 (unused), in 0x23/0x24 it changes rec+0x56/0x57 (the colour and
  brightness of mode 0x20!) and the visible brightness never changes (0x0B00 is reloaded on the next pass).
* Speed keys are ignored in custom mode (0x3ABC: `if 0x039B != 0 return`). Speed is meaningless anyway.
* Brightness clamp tables 0x8FCB / 0x8F99 hold 4 for every index 1-47, so the nibble is clamped to 0-4.

### 1.3 Keys and custom modes (certain)
* Effect key handler 0x8D95/0x8DA6 (key type 0x0B, b2 = sub 0x0AFD, b3 = 0x0AFC):
  * b3 < 0x20: works on 0x039C (b2: 0 = set to b3, 1 = up clamp 20, 2 = down min 1, 3 = cycle 1..20) and
    **sets 0x039B = 0** (leaves custom mode).
  * b3 >= 0x20: works on 0x039D (b2: 0 = set to b3 unchecked, 1 = up clamp 0x24, 2 = down (no lower clamp: 0x20
    goes to 0x1F = off), 3 = cycle 0x20..0x24) and **sets 0x039B = 1**.
  * Both set 0x069F = 0x51 (deferred save: on key release AB29 sets bit 28.0, the main loop 0x7610 -> 0x7765
    copies the whole RAM record to B600) and bit 23.7 (report flush / notification). So a mode chosen by key is
    saved (high).
* Stock key maps (0xC800/0xCC00/0xD400/0xD800) contain only one effect key: Fn layer dual slot 18 = `0B 00 03 00`
  (Fn+\ = cycle effects 1-20). **No stock key reaches custom modes.** From custom mode Fn+\ goes to the next
  normal effect after the stored rec+7 (emulated: custom 0x22 with rec+7 = 5 -> effect 6).
* To give the keyboard its own custom-mode key, a host can program a key-map entry `0B 00 03 20` (cycle the five
  custom modes) or `0B 00 00 2n` (select custom n directly). Emulated: 0x24 -> 0x20 wrap, direct select works.
* Fn+Enter (0x3BD2) in custom mode only changes the unused colour byte (and forces a blank + redraw). Lighting
  reset (sys 07, 0x3619) sets effect 1 / colour 6 / flag 0.

---------------------------------------------------------------------------------------------------------------

## 2. Slot layout (certain)

### 2.1 Addresses
Slot n (mode 0x20+n) = flash `0xBC00 + n*0x17A`, 0x17A = 378 = 3 planes x 126 bytes, plane = 6 rows x 21 columns.

| slot | mode | range | B plane | G plane | R plane | 1 KB host blocks |
|---|---|---|---|---|---|---|
| 0 | 0x20 | BC00-BD79 | BC00 | BC7E | BCFC | BC00 |
| 1 | 0x21 | BD7A-BEF3 | BD7A | BDF8 | BE76 | BC00 |
| 2 | 0x22 | BEF4-C06D | BEF4 | BF72 | BFF0 | **BC00 + C000** (R plane straddles: index 0-15 at BFF0-BFFF, 16-125 at C000-C06D) |
| 3 | 0x23 | C06E-C1E7 | C06E | C0EC | C16A | C000 |
| 4 | 0x24 | C1E8-C361 | C1E8 | C266 | C2E4 | C000 |

Evidence: routine 0x2A14 (called by init cases 0x0885-0x08C9 and step cases 0x0DA3-0x0E13) loads, per (row
0x0BD7 = 0..5, col 0x0BD8 = 0..20), three bytes with MOVC from the addresses above (slot 0: 0x2A41-0x2A9D; slot 1:
0x2AAF-0x2B0B; slot 2: 0x2B21-...; slot 3: 0x2BA1-...), stores them in 0x0BDB (plane +252), 0x0BDD (plane +126),
0x0BDF (plane +0), scales each and writes frame bytes `0x01AE + ch*21 + row*3 + {0,1,2}` from 0x0BDB, 0x0BDD,
0x0BDF respectively (0x2D44-0x2DB4), plus the working copy 0x042E (0x2DB5-0x2E25).

### 2.2 Index formula and colour order
`byte(slot n, plane, X, Y) = 0xBC00 + n*0x17A + plane*126 + Y*21 + X`, plane 0 = **Blue**, 1 = **Green**,
2 = **Red**. (Frame byte 0 is red: the palette, which the effects copy straight into the frame in R,G,B order,
starts FF0000 = red, and the factory slots are all "plane 2 = FF" red-key presets.)

* Y = row 0-5 (Y0 = F-row position, no LEDs on this 68-key board; number row = Y1 ... bottom row = Y5).
* X = **physical grid column** 0-20, not the matrix column. The LED channel is `CODE 0x17B0[Y*21+X]` (identity
  except row Y4: X1 -> ch12 (ISO key, absent), X2..X12 -> ch1..ch11), the LED row is `CODE 0x182E[Y*21+X]` (= Y).
  So on the Z row: Z = X2, X = X3, ..., / = X11, RShift = X12; everywhere else X = matrix column. Columns with
  channel >= 21 are skipped (0x2D15); X15-X20 exist in the table but have no LEDs here (the nav column is X14).
* Key -> grid for any key: `CODE 0xB4FE[col*6+row]` = `X<<3 | Y` (0xFF = no LED); the slot index is `Y*21+X`.
* Emulated with a unique pattern in every byte of slots 0, 2 and 4 (`t_custom2.py`): all 102 LEDs on channels
  0-16 match `frame(R,G,B) = (plane2, plane1, plane0)[Y*21+X] * k / 30` exactly; slot 2 (straddling C000) is fine.

Slot indices of the 68 keys (index i; R byte = slot+252+i, G = slot+126+i, B = slot+i):

```
Y1: Esc 21  1 22  2 23  3 24  4 25  5 26  6 27  7 28  8 29  9 30  0 31  - 32  = 33  Bksp 34  Home 35
Y2: Tab 42  Q 43  W 44  E 45  R 46  T 47  Y 48  U 49  I 50  O 51  P 52  [ 53  ] 54  \ 55  Del 56
Y3: Caps 63  A 64  S 65  D 66  F 67  G 68  H 69  J 70  K 71  L 72  ; 73  ' 74  Enter 76  PgUp 77
Y4: LShift 84  Z 86  X 87  C 88  V 89  B 90  N 91  M 92  , 93  . 94  / 95  RShift 96  Up 97  PgDn 98
Y5: LCtrl 105  LWin 106  LAlt 107  Space 110  RAlt 113  Fn 114  RCtrl 115  (X11 116)  Left 117  Down 118  Right 119
```
(X11,Y5 = Menu in the generic key map; may not exist on the board.)
(From 0xB4FE + the profile-1 key map; index 75 = matrix (12,3) is an ISO key position, index 85 = ISO-\ absent.
The nav-column caveat from lighting-effects.md 0.3 applies: firmware tables say channel 14.)

### 2.3 Values, brightness, timing (certain)
* Each byte 0-255, linear (no gamma). Output = `v * k / 30` (16-bit multiply 0x6F8B, divide 0x6F9D, truncated),
  `k = CODE 0x1108[brightness] = {2, 8, 14, 21, 30}` -> brightness 4 gives the exact value, 0 gives ~7 %.
* Redraw: step cases 0x0DA3...: when the effect timer 0x0391:92 >= 100 ticks it is cleared and 2A14 repaints the
  whole slot from flash. Emulated period 100 ticks (~50 ms); one 2A14 pass costs ~9 ms of CPU (emulator estimate).
* LEDs reserved by indicators (0x85F3: Caps lock, Fn lock, Win lock, wireless Tab, pairing, battery Space, ...)
  are skipped while their indicator is active (0x2D3E).
* Speed is not used. Colour byte and direction bit are not used. Key presses do nothing in custom mode.
* Backlight off (Fn+X) blanks custom modes like any effect.

### 2.4 Writing slots through the 1 KB host blocks (certain)
* Host write routine 0x9694 (cmd 0x04-0x09) erases and programs two 512-byte pages from a 1 KB buffer. Only for
  the address C000 it first copies flash C362-C3FF over buffer bytes 0x362-0x3FF (Ghidra
  `settings_write_block_cmd04_09`). That tail starts **after** slot 4 (which ends at C361), so every slot byte is
  writable; the host just can't change C362-C3FF (all 00 in this dump, purpose unknown).
* Factory reset (0x825C, from the Fn+Space hold path 0x989E) rewrites BC00-BFFF from CODE 0x18E8 and C000-C361
  from CODE 0x1CE8 (keeping C362-C3FF), the key maps D400/D800 from C800/CC00, and the palettes B800-BBFF from
  CODE 0x3108. The dump's slots and palettes are byte-identical to those defaults. **Custom slots and palettes
  are lost on factory reset.**
* Use the 1 KB-aligned blocks 0xBC00 and 0xC000 with read-modify-write (0x9694 erases pages hi>>1 and hi>>1 + 1,
  so the address must be 512-aligned with lo = 00). Slot 2 needs both blocks.

### 2.5 Factory default contents (certain, all from CODE 0x18E8; B and G planes are all 00)
Only red (R plane = FF) keys; the presets were drawn for a bigger board (arrow keys at X15-X17), so on this
68-key board they show:
* slot 0 (0x20): W A S D red (+ Y0 X0, Y4 X16, Y5 X15-17: no LED here).
* slot 1 (0x21): 1-5, Tab Q W E R, A S D G, LShift, B (Y4 X6), LCtrl, LAlt, Space (+ Y0 X2-4, X15-17: no LED).
* slot 2 (0x22): 1-7, Q-T, A-G, LShift, C V (Y4 X4,X5), LCtrl.
* slot 3 (0x23): 1-7, Q-R, A-F. (Runs at brightness 0 with factory settings, see 1.2.)
* slot 4 (0x24): W, R, A S D, LShift, LCtrl, LAlt (+ Y4 X16, Y5 X15-17: no LED). (Brightness 0 too.)
Emulated renders: `custom/t_custom1.py` output.

---------------------------------------------------------------------------------------------------------------

## 3. Live update of a slot (certain)

* 2A14 reads flash with MOVC on every redraw, so a host write to the active slot shows without any reload.
* Emulated (`t_custom3.py`), changing one key's three bytes while mode 0x20 runs:
  * write without refresh bits (cmds 0x04-0x08): visible after 47-100 ticks (next 100-tick redraw).
  * cmd 0x09 (USB command jump table 0x03F0-0x0402: 0x0413 does SETB 20.1, SETB 26.1, 0x05A8 = 0 before
    LCALL 0x9694; cmds 0x04-0x08 go straight to 0x041C): the engine sees a "mode change", blanks (ACCC + ADE1) and
    repaints at once: visible after ~30 ticks (blank + 9 ms repaint).
* Each write runs inside the USB ISR with interrupts off (part1-summary.md), which stalls the LED scan for the
  duration of the erase/program; expect a short blink on every write, and avoid streaming (flash wear).

---------------------------------------------------------------------------------------------------------------

## 4. Effect palettes at 0xB800 (certain)

* Address: `0xB800 + profile*0x1F8 + effect*21 + colour*3`, bytes R, G, B. Every palette read in the engine
  (0x3DCC, 0x412F, 0x499B, 0x4D3B, 0x5131, 0x5846, 0x5AD2, 0x5CBA, 0x610A, 0x697E) computes
  `0xB800 + p*0xF8 + (p<<8)` (= p*0x1F8) + `0x05A8*21` + `0x0192*3` + k with p = 0x0B19 (active profile).
* 0x1F8 = 504 = 24 records x 21 bytes, so each profile holds effect records 0-23 x 7 colours: profile 1 B800-B9F7,
  profile 2 B9F8-BBEF. Records 0 and 21-23 are never used (the mode is 1-20 when these routines run).
  BBF0-BBFF is junk copied from code (CODE 0x34F8). Factory: every record = FF0000 FFFF00 00FF00 00FFFF 0000FF
  FF00FF FFFFFF (red, yellow, green, cyan, blue, magenta, white).
* Colour index 0-6 = palette entry 0-6 of the current effect (`5CA6`: `colour - 7` -> < 7 palette, = 7 rainbow
  path 0x5D11, > 7 skip the load = stale colour). Emulated (`t_pal.py`): a patched entry for effect 1 (colours
  0/3/6) appears exactly at brightness 4 for both profiles (profile 2 reads B9F8+...); effects 12 and 20 show the
  patched colour (sampled while fading); colour 8 shows a stale colour.
* Live: a patched palette byte showed on effect 1 within 36 ticks (next redraw); effects that repaint every step
  pick it up on the next step. Effects 3, 15, 16 ignore the colour; 17 uses the palette only if a host writes
  colour 0-6 (Fn+Enter is disabled there); colour 7 never uses it.
* Not used by custom modes 0x20-0x24 (2A14 has no palette read), not by the indicators (fixed colours in 0x6514),
  not by the edit mode (own table 0x1112).

---------------------------------------------------------------------------------------------------------------

## 5. The direction bit (bit 7 of the colour byte -> bit 20.3)

### 5.1 Where it lives and who touches it (certain)
* Stored as bit 7 of the per-effect colour byte rec+0x16+2e (XRAM 0x03AB+2e). Copied to bit 20.3 by the main
  loop every pass (0x7685-0x769C); the colour itself is `& 0x0F`. Per effect, saved with the record by the normal
  settings save (0x7833-0x78BF copies the whole RAM record), loaded by 0x8FFD, writable by the host.
* Set: **sys sub-code 0x0B** (jump table 0x3511, handler 0x36B9): `if 0x039B == 0: colour byte of current effect
  |= 0x80` (one-way set, no toggle, no save flag, no re-init). No stock key sends sub-code 0x0B.
* Cleared persistently: **Fn+Enter** (0x3BD2-0x3C47): the full byte is clamped to the effect maximum (7) and then
  cycled, so a byte with bit 7 set becomes colour **0 (red)** with bit 7 clear (emulated: 80/83/86/87 -> 00).
  Lighting reset (sys 07) rewrites effect 1's byte with 06.
* Cleared only transiently (bit 20.3, re-set from the byte on the next main-loop pass): 0xAE7C (init of effects
  1, 17) and 0x5A4A (step of effects 1, 17). The effect key (0x8D95) does not touch colour bytes, so each effect
  keeps its own bit.

### 5.2 Readers
* 0xA617 phase step (callers 0x3C5D eff 14, 0x3FC4/0x411D eff 11, 0x5A60 eff 1/17, 0x60E8 eff 2, 0x837E eff 16,
  0x89C2 eff 3): bit clear -> phase - 1, bit set -> phase + 1 (its special case for mode 10 is never reached).
* 0xAC71 per-LED phase step (callers 0x4CF0/0x4E25 eff 6, 0x7488 eff 15): same, per LED.
* 0x540E in wave painter 0x5362 (effects 4, 7, 13, 18) and 0x7988 in 0x78E7 (effect 20): bit set -> instead of
  painting the wave cell it blanks it (0x5C90 with R3 = 0 -> 0x5E37), clears its hold bit and arms a fade-in
  (0x5108) that these effects never run.

### 5.3 Per-effect result (emulated with the bit set via the colour byte and the main-loop snippet running)
Outputs: `custom/out_hue.txt`, `out_bright.txt`, `out_wave.txt`, and the frame-diff runs for the remaining effects `out_dir3_*.txt` (`t_dir3.py`).

| Effect | Reader | With bit 7 set | Use in app |
|---|---|---|---|
| 1 Static / radial rainbow | 5A4A clears 20.3 (and skips A617 for effect 1) | nothing | hide |
| 2 Breathing | A617 (phase mod 128) | phase runs the other way through the symmetric BREATH128 curve: looks identical (emulated values equal within timing jitter) | hide |
| 3 Spectrum cycle | A617 | colour order reversed: red -> yellow -> green -> cyan -> blue -> magenta (normal: red -> magenta -> blue -> ...); emulated hue at one key 20 -> 123 deg instead of 341 -> 238 deg | "reverse" |
| 4 Reactive line | 5362 inverse | **nothing visible**: the two running points are painted black on a black board | never set |
| 5 Rain | none | nothing | hide |
| 6 Swirl | AC71 per LED | swirl reversed: top three rows flow **left**, bottom three rows flow **right** (colour 0-6 brightness wave and colour 7 rainbow both; emulated) | "reverse" |
| 7 Ripple | 5362 inverse | **nothing visible** (ripple invisible) | never set |
| 8 Starlight | none | nothing | hide |
| 9 Reactive fade-in | none | nothing | hide |
| 10 Snake | none (A617's mode-10 case is dead) | nothing | hide |
| 11 Rainbow / brightness wave | A617 | wave moves **right -> left** (normal left -> right), both colour 7 and 0-6 (emulated) | "reverse" |
| 12 Reactive | none | nothing | hide |
| 13 Auto ripple | 5362 inverse | **nothing visible** (board stays dark) | never set |
| 14 Scanner | A617, colour 7 only | bar movement unchanged; with colour 7 the bar's hue drifts red -> yellow -> green instead of red -> magenta -> blue (subtle). Colour 0-6: nothing | optional, colour 7 only |
| 15 Pinwheel | AC71 per LED | rotates **counter-clockwise** (emulated hue drift reversed at all four probe keys) | "reverse" |
| 16 Rainbow rows | A617 | bands move **bottom -> top** (normal top -> bottom; emulated) | "reverse" |
| 17 Rainbow rings | 5A4A clears 20.3 | nothing (always outward) | hide |
| 18 Converge & explode | 5362 inverse (explosion only) | converge phase unchanged, **explosion diamond invisible** | never set |
| 19 Curtain | none | nothing | hide |
| 20 Cross | 78E7 inverse | **nothing visible** | never set |

Effects 1, 5, 8, 9, 10, 12, 17, 19 with colour 0 and colour 7: every LED frame-identical with and without the
bit at 250/500/800 ms (`out_dir3_*.txt`).

So the bit is a usable "reverse direction" for effects 3, 6, 11, 15, 16 (and 14 colour 7). For 4, 7, 13, 18, 20
it is an "inverse" mode that needs a lit background these effects never draw, i.e. it breaks them. Fn+Enter on
an effect with the bit set resets that effect to colour 0 with the bit clear; Fn+Enter is ignored on effects 3,
15, 16, 17 (0x3BE0), so there the bit can only be cleared by the host.

---------------------------------------------------------------------------------------------------------------

## 6. Mode 0x2D: on-board per-key colour editor (certain: unfinished, not persistent)

* Enter/leave: sys sub-code 0x04 (handler 0x35A3). Enter only from modes 0x20-0x26: saves the mode in 0x0B21,
  sets bit 26.5 (edit active: blocks almost every other Fn function), bit 20.5 (Caps + LWin blink white) and
  switches 0x0191 to 0x2D. Init 0x8492 copies the slot's 1 KB flash block into the RAM buffer 0x06DD and
  **zeroes the slot part**; the mode change blanks the board.
* Each key press (0x949A -> 0x7BC7) cycles that key's LED through CODE 0x1112: red, green, blue, yellow, magenta,
  cyan, white, then a junk entry (3A,FF,FF) read past the table, then red again (emulated, `t_edit.py`), and stores
  the colour in the RAM buffer - with R in the B plane (R/B swapped relative to 2A14).
* Leaving (sys 04 again) sets bit 28.7 and clears 26.5/20.5 but leaves 0x0191 = 0x2D (keys keep cycling colours
  until an effect key is pressed). The routine that would write the buffer back to 0xBC00/0xBE00/0xC000 and
  restore the mode (0x42FE / 0x450D, tests bit 28.7, profile 1 only) is **never called** (no reference anywhere in
  the image). Emulated: flash unchanged after exit.
* No stock key sends sub-code 0x04. Not useful for the app; ignore.

---------------------------------------------------------------------------------------------------------------

## 7. Scripts
`custom/simx.py` (SimX: patchable flash copy, main-loop snippet, handler calls), `t_custom1.py` (factory slots),
`t_custom2.py` (layout/plane/brightness check), `t_custom3.py` / `t_custom3b.py` (live-update latency, redraw
cost), `t_custom4.py` (settings flag/mode reload), `t_keys.py` (brightness/speed/colour/effect keys),
`t_pal.py` (palettes), `t_dir2.py` / `t_dir3.py` (direction bit, outputs `out_*.txt`; `t_dir.py` is a slower all-effects version that was not run to completion), `t_edit.py` (mode 0x2D),
`keytable.py`, `dump*.py` (tables and flash dumps).

---------------------------------------------------------------------------------------------------------------

## 8. Implementer's spec

All writes: read the 1 KB block first (SET 5 `[05 84 hi lo 00 00]`, GET 6), modify, write with SET 5
`[05 09 hi lo 00 00]` + SET 6 `[06 09 hi lo 00 00 00 00]` + 1024 bytes, read back. Blocks used: 0xB400
(settings), 0xB800 (palettes), 0xBC00 and 0xC000 (custom slots). Address must be 512-aligned with lo = 00.

### 8.1 Select custom mode n (0-4) on profile p (0/1)  [certain]
```
R = 0x206 + 0x7B*p                      ; record in the settings page, page[R..R+1] must be 5A A5
page[R+0x06] = 0x01                     ; custom flag   (p0: page+0x20C, p1: page+0x287)
page[R+0x08] = 0x20 + n                 ; custom mode   (p0: page+0x20E, p1: page+0x289)
page[R+0x57+2n] = (old & 0xF0) | b      ; brightness b = 0..4 (p0: page+0x25D+2n, p1: page+0x2D8+2n). REQUIRED:
                                        ; factory value is 0 for n = 3, 4
(page[R+0x56+2n] = 0x00                 ; optional: colour byte of the mode, unused, keep bit 7 clear)
write 0x09 at B400, then the same page with 0x03 at B400  -> reload, slot shows at once
```
Back to a normal effect e: `page[R+0x06] = 0`, `page[R+0x07] = e`. Change only the live half (offsets >= 0x200);
0x03 rewrites the master half from bytes 0-0x1FF of the page you send, so send them unchanged.

### 8.2 Slot layout  [certain]
```
slot_base(n) = 0xBC00 + 0x17A*n                       ; n = 0..4 -> modes 0x20..0x24
addr(n, X, Y, R) = slot_base(n) + 252 + 21*Y + X
addr(n, X, Y, G) = slot_base(n) + 126 + 21*Y + X
addr(n, X, Y, B) = slot_base(n) +   0 + 21*Y + X
(X, Y) = physical grid: X = CODE 0xB4FE[col*6+row] >> 3, Y = & 7  (Z row shifted +1: Z = X2 ... RShift = X12)
value 0-255 linear; shown = value * {2,8,14,21,30}[brightness] / 30; redrawn from flash every 100 ticks (~50 ms)
block 0xBC00: slot 0 @+0x000, slot 1 @+0x17A, slot 2 @+0x2F4 (first 268 bytes)
block 0xC000: slot 2 rest @+0x000 (110 bytes), slot 3 @+0x06E, slot 4 @+0x1E8; +0x362..+0x3FF is kept by
              the firmware whatever you send (send the bytes you read)
```
Live: a slot write is visible without reload (<= 100 ticks, or ~30 ticks with cmd 0x09's refresh bits) when
that mode is active.  [certain]

### 8.3 Palettes  [certain]
```
addr(p, e, c) = 0xB800 + 0x1F8*p + 21*e + 3*c   -> R, G, B      ; p = 0/1, e = 1..20, c = 0..6
block 0xB800 holds both profiles (B800-B9F7 p0, B9F8-BBEF p1; BBF0-BBFF junk, keep)
colour byte (rec+0x16+2e) & 0x0F: 0-6 = palette entry, 7 = effect's rainbow mode, 8-15 = invalid (stale colour)
```
Live (next frame / step); not used by custom modes, indicators, effects 3, 15, 16, or colour 7 (effect 17 only
with a host-written colour 0-6).

### 8.4 Direction (bit 7 of rec+0x16+2e)  [certain from emulation]
| Effect | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| bit 7 | - | - | rev | X | - | rev | X | - | - | - | rev | - | X | (rev c7) | rev | rev | - | X | - | X |

rev = reverses motion (3: hue order; 6: swirl; 11: wave right->left; 15: counter-clockwise; 16: bottom->top;
14: only the colour-7 hue drift). X = breaks the effect (ripple/line/cross invisible; 18 loses the explosion).
- = no effect. Saved with the settings; cleared by Fn+Enter (which also resets that effect's colour to 0),
except on 3, 15, 16, 17 where Fn+Enter does nothing (only the host can clear it there).

### 8.5 Caveats
* Factory reset (Fn+Space hold) restores slots BC00-C361 and palettes B800-BBFF from code: keep a copy in the
  app and offer to re-upload.  [certain]
* Custom brightness: the keyboard's Fn+Up/Down do not work in custom mode and, in modes 0x23/0x24, overwrite
  rec+0x56/0x57 (mode 0x20's bytes). Speed keys are ignored. Set brightness from the app.  [certain]
* No stock key enters custom modes; Fn+\ leaves them (next normal effect). Optional: program a key as
  `0B 00 03 20` (cycle 0x20-0x24) or `0B 00 00 2n` (select n). Avoid `0B 00 02 20` (0x20 -> 0x1F = off).  [certain]
* Profile 2's factory rec+8 is 0x00: always write the mode byte with the flag.  [certain]
* Indicator LEDs (Caps lock, Fn lock, Win lock, wireless Tab, pairing P, BT/2.4G Q/W/E/R, battery Space) override
  slot colours while active.  [certain, from 0x85F3]
* Every flash write stalls the LED scan (USB ISR, EA = 0): expect a blink per write; debounce edits (e.g. write on
  release / at most every ~0.5 s) to limit flash wear (erase endurance of this part not known).  [medium]
* Grid Y0 and X15-X20 have no LEDs on this board; the nav column is X14 per firmware tables (plugin data
  suggests channel 15; unverified on hardware).  [medium]
* Mode 0x2D (on-board editor) never saves and swaps R/B; do not use it.  [certain]
* If the user changed lighting with Fn keys just before, a deferred save (0x069F, written on key release) can
  run in the same main-loop pass as the host reload and put the old RAM record back (part3-summary.md 302).
  Read back the settings page after a host write.  [medium]
* Frame byte 0 = red is inferred from the palette/factory data (FF0000 listed first = red); the LED driver
  wiring itself was not traced.  [high]
