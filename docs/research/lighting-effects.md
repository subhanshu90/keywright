# Portronics Hydra 10 (SH68F90A / BYK916): the 20 hardware lighting effects

> Research notes from static analysis of the Hydra 10 firmware, kept for contributors. File names such as
> `emu8051.py` or `listing2.txt` refer to the analysis workspace; the emulator and disassembler are in
> `firmware-plus/`, and listings of the maker's code are deliberately not published.

Static analysis of `hydra10-analysis.bin` (= the 64 KB settings-channel dump with the reset vector restored).
No device was touched. Every behaviour below was read from the disassembly (`../listing2.txt`, produced by
`../dis2.py`, which understands the Keil `?C?CCASE` tables Ghidra could not decode). Each effect was then run
for real: `../emu8051.py` + `../fxsim.py` execute the firmware's own lighting engine (CODE 0x0441) in an 8051
emulator, with the tick ISR simulated, and dump the LED frame buffer. The ASCII renders in `../simout/` and the
timings in `../timing/` come from that. Raw tables are in `lighting-tables.txt` (same folder).

Confidence words: **certain** = read directly from code and confirmed in emulation; **high** = read from code,
small interpretation step; **medium** = depends on an estimate (mostly CPU timing); **low** = guess.

---------------------------------------------------------------------------------------------------------------

## 0. Things every effect shares

### 0.1 Tick rate (time base)
* Timer 2 ISR (vector 0x0003 → 0x204A). Clock set-up (CLKCON 0xB2 = 0x0C, PLLCON 0xBC = 0x03, T2MOD = 0) is
  identical to the open-source SMK firmware for this chip, which runs SYSCLK = 24 MHz, Timer 2 = SYSCLK/12 = 2 MHz.
* LED slot reload 0xFC17 = 1001 counts = **500.5 µs** (0xADED); scan slot reload 0xFF37 = 201 counts (0xADFE), but
  the matrix scan itself runs longer. One LED refresh = 21 LED slots + 1 scan slot ≈ 10.9 ms (≈ 92 Hz).
* Every ISR (both kinds) increments the effect frame timer 0x0391:92, the fade timer 0x069C and the free-running
  "random" counter 0x05A9 (code 0x24D8-0x24FD). So **1 tick ≈ 0.495 ms (≈ 2020 ticks/s)**. Confidence: high for
  the 500 µs slot, medium for the exact average (depends on scan-slot length).
* Consequence: the "3000" hold timer for Fn+Space factory reset is ≈ 1.5 s, not 3 s (the 3 s in NOTES.md assumed
  1 ms ticks).
* The lighting engine runs in the main loop, not in the ISR. A step runs when `0x0391:92 ≥ interval`, and for most
  effects the timer is cleared **after** the step (0x0D9B), so the step's own CPU time adds to the period. The
  emulator measured this (section 3); treat those figures as ±30 % estimates (the cycle model is approximate).

### 0.2 Dispatch
* Engine `0x0441`, called every main-loop pass (0x76E6) and after every key event (matrix_event_dispatch 0x6D1F
  sets bit 26.1 then calls it).
* Order: bit 27.3 (latched "off" after Fn+G hold) → bit 27.2 (dead) → **bit 20.0 = backlight off** → clamp
  speed/brightness to 4 (tables 0x8F99/0x8FCB) → if bit 26.1 or mode/colour/brightness/speed changed: **init/event
  switch** (CCASE at 0x054A) → if bit 20.2: **step switch** (CCASE at 0x0A13).
* Live mode 0x0191 = effect number 1-20 (copied from settings 0x039C by 0x8DF4). Colour 0x0192 = low nibble of
  XRAM 0x03AB+2e (flash H+0x1C+2e); **bit 7 of that byte → bit 20.3 "direction"** (0x769C); speed 0x0B18 =
  (byte 0x03AC+2e >> 4) & 7; brightness 0x0B00 = byte 0x03AC+2e & 0x0F.
* A colour change or effect change re-runs the effect init and blanks all LEDs (0x04FC-0x050F). A speed or
  brightness change re-runs the init only for effects 1, 8, 9 (0x0525-0x053A); all others continue and just pick up
  the new interval/brightness on the next step.

| Effect | init case (0x054A) | init routine | step case (0x0A13) | step routine(s) | interval table (speed 0..4, ticks) |
|---|---|---|---|---|---|
| 1 | 0x05B1 | AE7C | 0x0A80 | 5A4A(rings=0x05C3) every 40 ticks | none (fixed 40) |
| 2 | 0x05C1 | AE57 | 0x0AAC | 60E1 | 0x18D4: 85 70 55 40 25 |
| 3 | 0x05CA | AE57 | 0x0ACA | 89C0 | 0x18B6: 115 100 85 60 30 |
| 4 | 0x05DA | A5D1 + key handler 0x05E2 | 0x0AE8 | 2E3F (every ≥16 t) + 5362 | 0x18CA: 110 95 80 50 20 |
| 5 | 0x063F | AE3D | 0x0B14 | 2E3F (every ≥11 t) + 91C1 | 0x18B1: 100 95 80 50 35 |
| 6 | 0x0653 | ADDB + A263 | 0x0B40 | 4C88 | 0x18C0: 30 24 18 12 6 |
| 7 | 0x0666 | A5D1 + key handler 0x066C | 0x0B5E | 2E3F (≥16 t) + 5362 | 0x18CA: 110 95 80 50 20 |
| 8 | 0x06E7 | 90B8 | 0x0B8A | A541 → 0E17 (≥16 t) + 497F | 2×0x18BB: 170 140 110 80 50 |
| 9 | 0x06F9 | 692D + key handler 0x0703 | 0x0B8D | 6723 | 0x18B6: 115 100 85 60 30 |
| 10 | 0x07B2 | AD47 | 0x0BAB | 2E3F (≥16 t) + 8CA4 | 0x18D4: 85 70 55 40 25 |
| 11 | 0x07C2 | AE57 | 0x0BD7 | 3FB2 | 0x18C0: 30 24 18 12 6 |
| 12 | 0x07D2 | ADDB + key handler 0x07D8 | 0x0BF5 | 2E3F only | 0x18AC: 85 70 55 40 15 |
| 13 | 0x086F | A2BC | 0x0C13 | 2E3F (≥16 t) + 5362 | 0x18C5: 105 90 75 60 45 |
| 14 | 0x08EF | AD47 | 0x0CAA | 2E3F (≥16 t) + 3C50 | 0x18CF: 85 70 60 50 40 |
| 15 | 0x08FF | A7F4 | 0x0CD6 | 7454 | 0x18E3: 85 70 55 40 25 |
| 16 | 0x0915 | AEB9 | 0x0CF4 | 8377 | 0x18DE: 60 45 30 21 12 |
| 17 | 0x092B | AE7C | 0x0D13 | 5A4A(9) | 0x18DE: 60 45 30 21 12 |
| 18 | 0x0941 | AE84 | 0x0D34 | 8ABE (+2E3F, +5362) | 0x18D4: 85 70 55 40 25 (animation every 3rd) |
| 19 | 0x0957 | AE8C | 0x0D53 | 7108 (+2E3F) | 0x18D4: 85 70 55 40 25 (animation every 3rd) |
| 20 | 0x096D | A5D1 + key handler 0x0979 | 0x0D72 | 2E3F (≥16 t) + 78E7 | 0x18CA: 110 95 80 50 20 |

Other modes in the same switch: 0 = off, 0x20-0x24 = custom per-key slots (flash 0xBC00+n·0x17A, redrawn every
100 ticks), 0x26 = power-on animation (one pass of the effect-10 snake, colour 7, brightness 4, then restores the
saved effect), 0x2D = special edit mode.

### 0.3 LED geometry (important for the app)
* Frame buffer XRAM 0x01AE[ch·21 + row·3 + c], c = 0/1/2 = R/G/B (palette byte order), ch = PWM channel 0-16
  (= matrix column according to the firmware's own key→LED tables),
  row = 0-5 (row 6 = slots 18-20, never written by effects). Working copy 0x042E[ch·18 + row·3 + c], per-LED level
  /phase 0x0017[ch·18 + row·3].
* Effects that need geometry work in a **physical grid (X 0-20, Y 0-5)** and convert with CODE 0x17B0 (X→channel)
  / 0x182E (→row). The only difference from the matrix is the Z row (Y = 4): physical X = matrix col + 1 for cols
  1-11, and matrix col 12 (ISO-\\, absent) is X = 1. So **Z = X2, X = X3 … / = X11, RShift = X12, Up = X13,
  PgDn = X14**; every other key has X = matrix column, Y = matrix row.
* Key → grid for key-reactive effects: CODE 0xB4FE[col·6+row] = packed (X<<3 | Y); 0xFF = no LED (matrix cols 15,
  16 and (3,5),(4,5),(6,5),(7,5)). LED presence in grid space: CODE 0xB57C (X 0-14 all rows, except row 5 at X 3, 4,
  6, 7). Both tables live in the master settings half (0xB400) and are layout data written by the vendor tool.
* Rows: Y0 is the F-row of bigger boards; this 68-key board has **no LEDs in Y0** but every effect still animates
  it (sweeps and snakes spend time there invisibly). Columns X15-X20 are likewise off-board.
* Discrepancy to check on hardware: the firmware's tables put the navigation column (Home/Del/PgUp/PgDn/Right) at
  X = channel 14. The third-party plugin's indices 91-95 imply channel 15. If the plugin is right, sweeps reach the
  nav column one step later than drawn here and key-reactive effects ignore nav keys (0xB4FE has FF for col 15).

### 0.4 Colour sources
* **Palette** (colour 0-6): CODE `0xB800 + profile·0x1F8 + effect·21 + colour·3`, R,G,B. Read with MOVC every
  frame, so a host write to that flash area changes colours live. All slots in this dump hold: 0 red FF0000,
  1 yellow FFFF00, 2 green 00FF00, 3 cyan 00FFFF, 4 blue 0000FF, 5 magenta FF00FF, 6 white FFFFFF.
* **Colour 7 = "rainbow/multicolour"** (certain). What it means differs per effect (see each section). Values ≥ 8
  only come from the host and skip the colour load.
* **HUE192**, CODE 0x13F0, 192 RGB entries: red (0) → yellow (31) → green (63) → cyan (95) → blue (127) →
  magenta (159) → red (191). Each 32-entry segment ramps one channel with the curve
  `01 03 05 07 0A 0E 12 16 1A 20 26 2C 32 39 41 49 51 59 63 6D 77 81 8C 98 A4 B0 BC C8 D5 E3 F1 FF`
  (rising) or its mirror `F8 EA DC CE C2 B6 AA 9E 92 86 7C 72 68 5E 55 4D 45 3D 35 2F 29 23 1D 18 14 10 0C 08 06 04 02 00`
  (falling). Full table in lighting-tables.txt.
* **HUE128**, CODE 0x1630, 128 RGB entries, used only by effect 15: blue 0005FF (0) → cyan (21) → green (43) →
  yellow (70) → red (86) → magenta (107) → blue (127).
* **"Random hue"**: many effects take `hue = (0x05A9 mod 192)` at the moment a LED is painted, where 0x05A9 is the
  8-bit tick counter (so effectively `(ticks & 0xFF) % 192`). LEDs painted in the same step get nearly the same
  hue; successive steps jump by (step period mod 256), which looks random.
* **Breathing curves**: BREATH128 (0x1274) 0,1,2,…,255,…,1,0 (128 entries, symmetric); BREATH96 (0x1214)
  22 → 255 → 22 (96 entries, never fully dark).

### 0.5 Brightness
* `k = {2, 8, 14, 21, 30}[brightness]`, out = colour·k/30 (routines 9CEE/497F/5108/7A59) or (colour/30)·k (5C90,
  so FF → 16/64/112/168/240). Brightness 0 is dim, not off. Applied to every effect; no gamma table.
* Speed and brightness are clamped to 0-4. Fn+Up/Down at a limit (or reaching 0/4) and Fn+Left/Right at a limit
  blink the Caps and LWin LEDs white 3 times (bit 22.6, 0x0390 = 6 half-periods).

### 0.6 Fn+Enter (colour key, key type 0x12 sub 3, handler 0x3BD2)
* Ignored for effects **3, 15, 16, 17** (0x3BE0-0x3BF1).
* Otherwise colour = colour + 1, wrapping after the per-effect maximum CODE 0x8F43[effect] = 7 → **8 options:
  0 red, 1 yellow, 2 green, 3 cyan, 4 blue, 5 magenta, 6 white, 7 rainbow**, then back to 0. Writing the new value
  also clears the direction bit 7.

### 0.7 Shared animation mechanisms
**Trail fade 2E3F** (used by 4, 5, 7, 10, 12, 13, 14, 18, 19, 20). Each call handles half the rows (Y0-2, then Y3-5
on the next call). For every LED whose hold bit (0x0AE7[ch] bit row) is clear:
`v = v·L >> 5` for each of R,G,B (v = current frame value, L = level 0x0017), then `L = max(L-1, 0)`.
A freshly painted LED has L = 32 and full colour, so per own update it goes
240 → 240, 232, 217, 196, 171, 144, 117, 91, 68, 48, 33, 21, 13, 7, 3, 1, 0 (≈ 12 updates to look dark).
Each LED is updated every second call. Call rate: whenever fade timer 0x069C ≥ 16 (≥ 11 for effect 5), i.e.
every ~16-26 ticks depending on CPU load; for effect 12 every step interval; for 18/19 every interval.

**Star fade 0E17** (effect 8 only). Same half-row alternation, but linear and non-compounding:
`frame = colour·L / 32`; if the LED's trigger bit is set `L += 1` until 32 then the trigger clears, else
`L = max(L-1, 0)`. So a star ramps 0 → 32 → 0 in 64 own updates.

**Wave bitmaps 5362/78E7** (effects 4, 7, 13, 18 ripple, 20). Four per-column byte arrays (bit = row):
A = 0x0196 (moves left), B = 0x0001 (moves right), C = 0x05C5 (moves up), D = 0x0376 (moves down). Each step:
1. paint every set bit of A|B|C|D at (X, Y) with full colour (5C8C → palette or random hue, L = 32); if the
   direction bit 20.3 is set it instead blanks the LED and restarts it fading in (inverse mode, host-only);
2. shift: C >>= 1, D <<= 1, A[X] = A[X+1], B[X] = B[X-1];
3. 5362 only: A |= C|D and B |= C|D (vertical movers seed horizontal movers) → an expanding **diamond**
   (Manhattan-distance ring). 78E7 skips step 3 → a **plus/cross**.
A key press seeds the pressed key's (X, Y) into the arrays the effect uses.

---------------------------------------------------------------------------------------------------------------

## 1. Effect by effect

Times: T = 1 tick ≈ 0.495 ms. "Measured" = emulated period including firmware CPU time (section 3).

### Effect 1 – "Static" (radial rainbow when colour 7) — confidence: certain
* Path: init 0x05B1 → AE7C (ring counter 0x05C3 = 0). Step 0x0A80: every 40 ticks (constant; speed is ignored)
  `0x05C3 = min(0x05C3+1, 9)`, then 5A4A paints rings 0 … 0x05C3-1.
* Scope: all keys, as 9 concentric rings around **U (X7, Y2)**; ring lists at CODE 0x1127 (13 packed entries
  each). Ring index per key (X0-14 left→right; '.' = never painted):
  ```
  Y0  8 8 7 6 5 4 3 2 2 3 4 5 6 6 7   (no LEDs on this board)
  Y1  8 7 6 5 4 3 2 1 1 2 3 4 5 6 7   Esc 1 2 … = Bksp Home
  Y2  7 6 5 4 3 2 1 0 1 2 3 4 5 6 8   Tab Q … ] \ Del
  Y3  7 6 5 4 3 2 1 1 2 3 4 5 5 6 7   Caps A … ' (X12 n/a) Enter PgUp
  Y4  8 7 6 5 4 3 2 2 2 3 4 5 6 7 8   LShift (X1 n/a) Z … / RShift Up PgDn
  Y5  8 7 6 . . 3 . . 4 5 6 . 7 8 8   LCtrl LWin LAlt Space RAlt Fn RCtrl (X11) Left Down Right
  ```
* Colour: 0-6 → every ring the palette colour (plain static colour). 7 → ring i = HUE192[13·i]
  (red centre, orange, amber, yellow-green, green, green, spring green, cyan-ish, azure at the edge). Static.
* Time: intro only — ring n appears at ≈ n·46 T (≈ 23 ms per ring, ≈ 0.2 s to complete); afterwards it redraws the
  same picture every ~46 T. Speed has no effect. Selecting the effect or changing its colour blanks the board and
  replays the intro; changing speed or brightness restarts the ring counter without blanking, so the new
  brightness spreads outward ring by ring.
* Keys: none. Brightness: k/30 on every ring.
* Note: X11,Y5 (Menu position) is in no ring and stays dark.

### Effect 2 – "Breathing" — confidence: certain
* Path: 0x05C1 → AE57 (phase 0x05C3 = 0); step 0x0AAC → 60E1.
* Scope: all keys (all columns X0-20, rows with a key).
* Time: each step `phase = (phase − 1) mod 128`, brightness factor BREATH128[phase]/255 (0 → 255 → 0). One breath =
  128 steps. Interval 0x18D4 {85,70,55,40,25} T; measured {94, ~79, ~64, ~49, 34} T/step → breath period
  ≈ **6.0 s / 5.0 / 4.0 / 3.1 / 2.15 s** for speed 0…4. Starts from dark.
* Colour 0-6: palette colour. Colour 7: a **static horizontal gradient** — column X gets HUE192[6·X] read in
  reversed byte order (B,G,R): X0 0001FF blue, X2 0032FF, X4 00A4FF azure, X5 00F1FF cyan, X6 00FFC2, X7 00FF7C,
  X8 00FF45, X10 00FF06 green, X12 1AFF00, X14 77FF00 chartreuse (displayed RGB = HUE192 entry with bytes
  swapped). The gradient does not move; the whole board breathes.
* Keys: none. Brightness: × k/30 after the breathing factor.

### Effect 3 – "Spectrum cycle" (colour shift) — confidence: certain
* Path: 0x05CA → AE57; step 0x0ACA → 89C0.
* Scope: all keys, one common colour.
* Colour: always HUE192[phase] (colour setting ignored; Fn+Enter disabled). `phase = (phase − 1) mod 192` per step
  → red → magenta → blue → cyan → green → yellow → red.
* Time: interval 0x18B6 {115,100,85,60,30}; measured {120, ~105, ~90, ~65, 35} T/step → full cycle
  ≈ **11.4 / 10.0 / 8.6 / 6.2 / 3.3 s**.
* Keys: none. Brightness: k/30.

### Effect 4 – "Reactive line / horizontal ripple" — confidence: certain
* Path: 0x05DA → A5D1 (clears the 4 bitmaps); key handler 0x05E2 on every press (not release); step 0x0AE8 →
  2E3F + 5362.
* Press: seeds only A and B at the key's (X, Y) → two light points run **left and right along the pressed key's
  row**, one column per step, until they leave the grid (X < 0 or > 20). No vertical spread.
* Colour: palette colour at full level, each painted LED then fades with 2E3F (trail). Colour 7: random hue per
  step (0x05A9).
* Time: interval 0x18CA {110,95,80,50,20}; measured ≈ {117, …, 37-39} T per column → **≈ 58 ms → 19 ms per
  column**. Trail: fade call every ~16-26 T, LED dark after ~12 own updates (≈ 0.2-0.3 s).
* Background: dark. Brightness: k/30 at paint time.

### Effect 5 – "Raindrops / Rain" — confidence: certain
* Path: 0x063F → AE3D (drop table 0x0B23[21] = FF, all off); step 0x0B14 → 2E3F (every ≥ 11 T) + 91C1.
* Each step: column c = (0x05A9 mod 21); if that column has no drop, start one at row 0. Every active drop
  paints its current cell (full colour, L = 32) and moves down one row; after row 5 it ends. So at most one new
  drop per step, ~6 alive at once; drops on columns 15-20 and in row 0 are invisible on this board (≈ 70 % of
  drops show, starting at the number row).
* Colour: palette, or random hue per painted cell (colour 7).
* Time: interval 0x18B1 {100,95,80,50,35}; measured ≈ {106, …, 42} T per row → **≈ 52 → 21 ms per row**.
  Trails fade with 2E3F (called every ~11-20 T).
* Keys: none.

### Effect 6 – "Wave breathing / swirl" — confidence: certain (pattern), medium (speed)
* Path: 0x0653 → ADDB (blank) + A263 (seed per-LED phase); step 0x0B40 → 4C88.
* Each step updates **half the rows** (Y0-2, then Y3-5), so each LED changes every 2 steps.
* Colour 0-6: per LED `phase = (phase − 1) mod 96`, brightness = palette × BREATH96[phase]/255 (min ≈ 9 %).
  Initial phase (CODE 0x1372): rows Y0-2 = 7·X (0,7,…,91,95 at X14); rows Y3-5 = 84,77,…,7 for X0-11, then 95, 91,
  84 at X12-14 (full table in lighting-tables.txt). Result: brightness waves move **right along the top three
  rows and left along the bottom three** (a rotating swirl).
* Colour 7: per LED `phase = (phase − 1) mod 192`, colour HUE192[phase] at full brightness. Initial phase
  (0x12F4): Y0-2 = 1,6,11,…,71 (5·X+1); Y3-5 = 191,190,188,185,180,175,…,125 (≈ 190 − 5·X). → a rainbow that
  flows right on the top half and left on the bottom half.
* Time: interval 0x18C0 {30,24,18,12,6}; this effect is CPU-heavy (≈ 5.5 ms per half step), measured
  {40.5, …, 16.5} T per half step → one phase step per LED every ≈ 81 → 33 T. Breath cycle (96) ≈
  **3.9 s → 1.6 s**, rainbow cycle (192) ≈ 7.7 s → 3.1 s (medium confidence).
* Keys: none. Brightness: k/30.

### Effect 7 – "Ripple" (diamond ripple from the pressed key) — confidence: certain
* Path: 0x0666 → A5D1; key handler 0x066C seeds A, B, C and D at the key's (X, Y) on press; step 0x0B5E →
  2E3F + 5362.
* Press: an expanding **diamond ring** (all cells at Manhattan distance n after n steps) centred on the key, with a
  fading trail inside it; continues until it has left the 21×6 grid. Several presses overlap freely.
* Colour/time/brightness: as effect 4 (≈ 58 → 19 ms per ring step; colour 7 = random hue per step, so each ring
  is one colour and successive rings differ).

### Effect 8 – "Starlight / twinkle" — confidence: certain (pattern), medium (density)
* Path: 0x06E7 → 90B8 (all off); step 0x0B8A → A541: every ≥ 16 T run 0E17 (star fades); every
  `2·0x18BB[speed]` = {170,140,110,80,50} T run 497F (spawn). The init-time interval 0x18D9 is overwritten.
* Spawn: 5 attempts per call at grid index `(0x05A9 + counter) mod 132` → (Y = idx/21, X = idx%21); an attempt
  succeeds only if that LED is idle. Because the tick counter barely moves inside one call, emulation shows
  ≈ 1 new star per call (0-2, rarely 4). About half the grid is off-board (Y0, X15-20), so ≈ 0.5 visible new
  stars per call: measured spawn period ≈ 176 T (87 ms) at speed 0 and ≈ 65 T (32 ms) at speed 4.
* Star: brightness ramps linearly 0 → 100 % → 0 (0E17), ≈ 0.5 s up and ≈ 0.5 s down (independent of speed).
* Colour: palette (scaled by brightness), or random hue per star (colour 7). Background dark. Keys: none.

### Effect 9 – "Reactive off / fade-in on release" — confidence: certain
* Path: 0x06F9 → 692D (fill), key handler 0x0703 (press and release), step 0x0B8D → 6723.
* Init: every LED lit (all channels/rows) at palette colour·k/30, level 32. Colour 7: multicolour fill, hue starts
  at the random counter and advances +50 (of 192) per LED in column-major order (7A59) — a static confetti look.
* Press: the key's LED goes **off** and stays off while held (hold bit set, 580C/A1AB).
* Release: hold bit cleared, LED gets a fresh colour (palette, or a new random hue if colour 7) and **fades in
  linearly** over 32 steps (5108 sets L = 0; 6723 adds 1 per step, frame = colour·L/32).
* Time: interval 0x18B6 {115,100,85,60,30}; measured {131, …, 46} T per level → fade-in ≈ **2.1 s → 0.73 s**.
* Brightness or speed change re-runs the init (refill).

### Effect 10 – "Snake / marquee (boustrophedon)" — confidence: certain
* Path: 0x07B2 → AD47 (row 0, col 0, moving right, moving down); step 0x0BAB → 2E3F (≥ 16 T) + 8CA4.
* One head cell moves one column per step along a row, X 0 → 20, then drops a row and comes back 20 → 0 (zig-zag),
  rows 0 → 5, then 4 → 0 (bounces at top and bottom: row 6 → 4, row −1 → 1). Head painted at full colour; the
  body is the 2E3F fading trail (≈ 6-8 cells long at speed 4). The head is invisible while in Y0 or X15-20.
* Colour: palette or random hue per step (colour 7).
* Time: interval 0x18D4 {85,70,55,40,25}; measured ≈ {88, …, 35} T per cell → **≈ 43 → 17 ms per cell**
  (one 21-cell row ≈ 0.9 s → 0.37 s).
* Keys: none. The same routine is the power-on animation (mode 0x26, one top-to-bottom pass).

### Effect 11 – "Rainbow wave (horizontal)" — confidence: certain
* Path: 0x07C2 → AE57; step 0x0BD7 → 3FB2.
* Colour 7: `phase = (phase − 1) mod 192`; column X = HUE192[(phase + 5·X) mod 192] (5 hue units per column, a
  15-column board shows ~140° of the wheel); all rows of a column equal. Pattern moves **left → right**, 5 steps
  per column.
* Colour 0-6: `phase = (phase − 1) mod 96`; column X brightness = palette × BREATH96[(phase + 10·X) mod 96]/255 →
  a single-colour brightness wave (wavelength 9.6 columns) moving left → right, 10 steps per column.
* Time: interval 0x18C0 {30,24,18,12,6}; measured {38, …, 14} T per step → rainbow cycle ≈ **3.6 s → 1.33 s**;
  palette wave cycle ≈ 1.8 s → 0.67 s.
* Keys: none. Brightness k/30.

### Effect 12 – "Reactive (single key)" — confidence: certain
* Path: 0x07D2 → ADDB (blank); key handler 0x07D8; step 0x0BF5 → 2E3F every interval.
* Press: the key lights at full colour (palette, or random hue if 7) and stays lit while held (hold bit).
  Release: hold bit cleared → it fades out with 2E3F.
* Time: fade calls every interval 0x18AC {85,70,55,40,15} T (measured {94, …, 24.5}); dark after ~12 own updates
  = ~24 calls → fade-out ≈ **1.1 s → 0.3 s**.
* Background dark.

### Effect 13 – "Auto ripple" — confidence: certain
* Path: 0x086F → A2BC (clear bitmaps, seed a ripple at X6 row 0); step 0x0C13 → 2E3F (≥ 16 T) + 5362.
* Every 6 steps (counter 0x05BE) a new diamond ripple is seeded at X6, alternating row 5 and row 0 (first auto seed
  row 5, init seed row 0). Row 0 has no LEDs here, so the top ripples appear to start from the 6 key (X6,Y1)
  one step later; bottom ripples start at X6,Y5 (just right of Space).
* Colour: palette or random hue per step. Keys: **no** key reaction.
* Time: interval 0x18C5 {105,90,75,60,45}; measured {113, …, 57} T per ring step → new ripple every
  ≈ 0.34 s → 0.17 s.

### Effect 14 – "Scanner / column sweep (Knight Rider)" — confidence: certain
* Path: 0x08EF → AD47 (unused vars); step 0x0CAA → 2E3F (≥ 16 T) + 3C50.
* A full-height column bar at X = 0x06D9 (not reset on entry) moves +1 per step to X20, then back to X0
  (bit 27.0), pausing one extra step at X0. X15-20 are off-board, so the bar disappears for ~12 steps at the right.
  Trail fades behind it (2E3F).
* Colour 0-6: palette. Colour 7: bar colour = HUE192[phase], phase −1 per step (slowly drifting colour; the trail
  keeps older colours).
* Time: interval 0x18CF {85,70,60,50,40}; measured {89, …, 45} T per column → **44 → 22 ms per column**;
  one round trip (42 steps) ≈ 1.8 s → 0.93 s.
* Keys: none.

### Effect 15 – "Rainbow pinwheel (rotating)" — confidence: certain
* Path: 0x08FF → A7F4 copies the per-LED start phase from XRAM 0x0B3D (initialised at boot from CODE 0x97F8);
  step 0x0CD6 → 7454.
* The start phases are an angle (0-127) around a centre near X8, Y2.5; angle grows clockwise (top row left→right).
  Each step every LED: `phase = (phase − 1) mod 128`, colour HUE128[phase]. Result: a rainbow pinwheel that
  rotates **clockwise**.
* Colour setting ignored, Fn+Enter disabled. Brightness k/30.
* Time: interval 0x18E3 {85,70,55,40,25}; heavy (~10.7 ms per step), measured {106, …, 46} T → one revolution
  ≈ **6.7 s → 2.9 s**.

### Effect 16 – "Rainbow rows (vertical wave)" — confidence: certain
* Path: 0x0915 → AEB9; step 0x0CF4 → timer reset, then 8377.
* Each step `phase = (phase − 1) mod 192`; row Y gets HUE192[(phase + 25·Y) mod 192] on every key of that row.
  Bands move **top → bottom**, 25 steps per row.
* Colour setting ignored, Fn+Enter disabled.
* Time: interval 0x18DE {60,45,30,21,12} T, exact (timer is reset before the work) → full cycle
  ≈ **5.7 / 4.3 / 2.9 / 2.0 / 1.14 s**.

### Effect 17 – "Rainbow rings (outward)" — confidence: certain
* Path: 0x092B → AE7C; step 0x0D13 → timer reset, then 5A4A with 9 rings (same rings as effect 1).
* Each step `phase = (phase − 1) mod 192` (5A4A forces the direction bit clear, so always this way); ring i =
  HUE192[(phase + 13·i) mod 192] → colours flow **outward from U**, 13 steps per ring.
* Fn+Enter disabled; the stored colour (7) is always rainbow. (If a host wrote 0-6, every ring would be that
  static colour.)
* Time: interval 0x18DE {60,45,30,21,12} T exact → full colour cycle ≈ 5.7 s → 1.14 s.

### Effect 18 – "Converge & explode" — confidence: certain
* Path: 0x0941 → AE84 (step 0, converge phase); step 0x0D34 → timer reset, 8ABE, then 2E3F every interval.
* Animation steps happen when 0x069C > 2·interval, i.e. every 3rd interval: {255,210,165,120,75} T.
* Converge phase (20 steps, table CODE 0x119C, 6 cells per step): two diagonal fronts start at the corners
  (0,0)+(14,5), run towards the centre, flicker around (6-8, 2-4), end at (7,3) = J.
* Explode phase: a diamond ripple (5362 rules) from **J (X7, Y3)** until nothing is left in rows 0-5, then the
  converge phase restarts. Whole cycle ≈ 37 animation steps ≈ **4.6 s (speed 0) → 1.4 s (speed 4)**.
* Colour: palette or random hue per animation step. Keys: none. Trails 2E3F.

### Effect 19 – "Curtain / converging bars" — confidence: certain
* Path: 0x0957 → AE8C; step 0x0D53 → timer reset, 7108, then 2E3F.
* Animation step every 3rd interval as in 18. Column c runs 0 → 6 (phase A) then 7 → 0 (phase B), repeat. Each
  step lights full column X = c and the point-mirrored column X = 15 − c (cells (15−c, 5−Y)), only where 0xB57C
  has an LED. So two vertical bars come in from the left edge (X0) and right edge (X15, off-board here; X14 one
  step later), meet at X7/X8, and go back out. Trail fades.
* Colour: palette or random hue per LED. Keys: none.
* Time: 15 animation steps per in-out cycle → ≈ **1.9 s → 0.56 s**.

### Effect 20 – "Cross / plus reactive" — confidence: certain
* Path: 0x096D → A5D1 (+ an unused counter 0x0B3B); key handler 0x0979 seeds A, B, C, D on press; step 0x0D72 →
  2E3F (≥ 16 T) + 78E7.
* Press: four points shoot **up, down, left and right** from the key (no diagonal fill), one cell per step, with
  fading trails → a growing "+".
* Colour/time/brightness: as effect 4 (≈ 58 → 19 ms per step; random hue per step for colour 7).

---------------------------------------------------------------------------------------------------------------

## 2. Overrides, backlight off, reset

* **Backlight off (Fn+X, sys 0x09)** toggles bit 20.0. While set the engine runs no effect and every 100 ticks
  blanks all LEDs except reserved indicator LEDs (ADE1 = fill 0 + levels 0). Turning it on sets bit 26.1/20.1 →
  the current effect restarts from its init. Fn+\\, Fn+Up/Down and Fn+Left/Right also turn the backlight on
  (0x39D0, 0x39DF, 0x3AC5); **Fn+Enter does not**. Switching to wireless (Fn+Tab) turns it off (0x3877), back to
  wired turns it on (0x3848), factory reset turns it on (0x98F3). The on/off state is not saved.
* **Lighting reset (sys 0x07, 0x3619)** sets effect 1 and that effect's colour to 6 = **static white**. No key
  on this board's keymap sends sub-code 07 (only reachable through a host-written keymap). It does not touch
  bit 20.0: with the backlight off nothing is shown until the backlight is turned on again.
* **Factory reset (Fn+Space hold, 3000 ticks ≈ 1.5 s)**: all LEDs white/off 3 times (delay_ms(150) steps,
  0x98A1-0x98EC), defaults reloaded, backlight on, effect re-initialised.
* **Indicators** (painted by 6514 every 19 ticks; effects skip LEDs reported by 85F3/93E5, so these win):

| LED (matrix col,row) | Shown when | Colour / pattern |
|---|---|---|
| Tab (0,2) | wireless mode | solid white |
| Caps (0,3) | Caps Lock on (host LED report; local toggle in wireless) | solid white |
| LCtrl (0,5) | Fn lock on (bit 27.5) | solid white |
| LWin (1,5) | Win lock on (bit 25.6) | solid white |
| Caps + LWin | brightness/speed limit reached (bit 22.6), or entering custom modes 0x20-0x26 (bit 20.5) | blink white, toggles every 15 calls (~0.14 s) |
| Q / W / E (1-3,2) | wireless, channel BT1/BT2/BT3 not connected | blue, toggles every 25 calls (~0.24 s) |
| R (4,2) | wireless, 2.4 GHz not connected | green, same blink |
| P (10,2) | pairing (link state 1) | white, toggles every 11 calls (~0.1 s) |
| Space (5,5) | charge input F8.5 high | solid green (F8.7 = 1) or blue (F8.7 = 0) |
| Space (5,5) | wireless, battery level 0x0372 < 3 | red blink (~0.5 s toggle) |

  Indicators keep working while the backlight is off. No dedicated side-light LEDs are driven: frame row 6
  (slots 18-20, select lines P1.0-2) is never written by any effect; sys 0x08/0x0A (0x03A5/0x03A6, possibly
  side-light mode/colour on other models) are not used by the engine and not mapped to keys here.

---------------------------------------------------------------------------------------------------------------

## 3. Measured step periods (emulated)

Emulator: 24 MHz 1T core, cycles ≈ bytes+1 per instruction (+2 taken jump, MUL 4, DIV 8, calls/returns 6), tick
ISR modelled as 0.495 ms and 10 % CPU. Values in ticks (×0.495 = ms). Only speeds 0 and 4 were run; for 1-3 use
`table value + overhead` with the overhead between the two columns.

| Effect | table (speed 0..4) | measured speed 0 | measured speed 4 | overhead added by CPU time |
|---|---|---|---|---|
| 1 | 40 (fixed) | 45.9 | 45.9 | +6 |
| 2 | 85 70 55 40 25 | 93.9 | 33.9 | +9 |
| 3 | 115 100 85 60 30 | 119.9 | 34.9 | +5 |
| 4 / 7 / 20 | 110 95 80 50 20 | 117 | 37 (38-39 with a ripple running) | +7 … +18 |
| 5 | 100 95 80 50 35 | 105.8 | 42.3 | +6 … +7 |
| 6 | 30 24 18 12 6 (half board per step) | 40.5 | 16.5 | +10.5 |
| 8 (spawn) | 170 140 110 80 50 | 176 | 64.7 | +6 … +15 |
| 9 | 115 100 85 60 30 | 131 | 46 | +16 |
| 10 | 85 70 55 40 25 | 87.5 | 35.1 | +3 … +10 |
| 11 | 30 24 18 12 6 | 38 | 14 | +8 |
| 12 (fade call) | 85 70 55 40 15 | 94.3 | 24.5 | +9.5 |
| 13 | 105 90 75 60 45 | 113 | 57 | +8 … +12 |
| 14 | 85 70 60 50 40 | 88.6 | 44.8 | +4 … +5 |
| 15 | 85 70 55 40 25 | 106 | 46 | +21 |
| 16 / 17 | 60 45 30 21 12 | 60 | 12 | 0 (timer reset before the work) |
| 18 / 19 | 85 70 55 40 25, animation ×3 | 85 (anim 255) | 25 (anim 75) | 0 |

Fade cadence (emulated): 2E3F is called every 17.6-18.9 T in effects 4, 10, 13, 14 (threshold 16, the CPU
load adds the rest) and every 15.5 T in effect 5 (threshold 11); 0E17 in effect 8 every 16.1 T. Each LED is
touched every second call, so a 2E3F trail LED looks dark after ≈ 12 × 36 T ≈ 0.21 s and reaches 0 after ≈ 0.29 s;
an effect-8 star takes ≈ 32 × 32 T ≈ 0.51 s to rise and the same to fall.

Effects 18/19 edge case: the 3-interval gate compares the 8-bit counter 0x069C with 2·interval. At speed 0 three
intervals are exactly 255 ticks; if the main loop is ever one tick late the counter wraps and that animation step
is delayed to the 5th interval. The emulator (no extra main-loop load) always saw 255.

---------------------------------------------------------------------------------------------------------------

## 4. Corrections to the app's current guesses

| # | app today | firmware |
|---|---|---|
| 1 | Halo rings from presses | static (single colour, or radial rainbow around U); no key reaction |
| 2 | Breathing | breathing ✓ (rainbow = static horizontal gradient that breathes) |
| 3 | unknown (wave) | spectrum cycle, whole board one colour |
| 4 | Ripple | horizontal line both ways along the pressed row |
| 5 | unknown (static) | raindrops falling down random columns |
| 6 | Key breathing | swirl: breathing/rainbow wave right on top 3 rows, left on bottom 3 |
| 7 | Ripple burst | diamond ripple from the pressed key |
| 8 | unknown (starlight) | starlight ✓ (random fade-in/out stars, no keys) |
| 9 | Fade in | all on, pressed key off, fades back in on release ✓ |
| 10 | unknown | zig-zag snake with trail |
| 11 | Rainbow columns | rainbow wave left→right (single-colour brightness wave for 0-6) |
| 12 | Reactive | reactive ✓ (lit while held, fades after release) |
| 13 | Wide ripple | automatic diamond ripples from top/bottom centre, no keys |
| 14 | Column sweep | ping-pong column bar with trail ✓ |
| 15 | Rainbow keys | rotating rainbow pinwheel (clockwise) |
| 16 | unknown | rainbow bands moving down the rows |
| 17 | Rings | rainbow rings flowing outward from U (no keys) |
| 18 | unknown | corners converge to J, then diamond explosion |
| 19 | Edge sweep | two bars from the edges meet in the middle and return |
| 20 | unknown | "+" cross shooting out from the pressed key |

## 5. Open points
1. Absolute timing rests on SYSCLK = 24 MHz / Timer2 = SYSCLK/12 (same register values as SMK). If the board
   runs at 12 MHz every time doubles. The CPU-time overheads are emulator estimates (±30 %).
2. Navigation column channel (14 per firmware tables vs 15 per plugin), see 0.3.
3. Charge-indicator colours depend on how F8.5/F8.7 are wired (green vs blue meaning not proven).
4. Effect 14's start column and effect 8's exact star density depend on leftover RAM / tick phase.
