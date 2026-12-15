# Lighting

The 20 hardware effects were decoded from the firmware's lighting engine and checked by running that engine
in an 8051 emulator. `src/three/effects.ts` re-implements them, using the firmware's own tables, for the
previews. The full analysis, with code addresses, is in [research/lighting-effects.md](research/lighting-effects.md).

## Basics

- **Time:** the engine counts ticks of about 0.495 ms. Step times below assume the chip runs at 24 MHz.
- **Grid:** effects work on a grid of 21 columns by 6 rows. A key's column is its matrix column, except on the
  Z row, which is shifted one column right. The Hydra 10 has no LEDs in row 0 or past column 14, but effects
  still animate there.
- **Colour:** 0-6 are red, yellow, green, cyan, blue, magenta and white from the palette at 0xB800. 7 is
  rainbow, which means something different for each effect.
- **Brightness:** PWM duty 2, 8, 14, 21 or 30 out of 30. Level 0 is dim, not off.
- **Speed:** 0 is slowest, 4 fastest.
- **Indicator LEDs** take priority over the effect: Tab (wireless), Caps Lock, left Ctrl (Fn lock), left Win
  (Windows-key lock), Q/W/E/R (channel not connected), P (pairing) and Space (charging, low battery).

## Effects

| # | Name | What it does |
|---|---|---|
| 1 | Static | One colour. Rainbow paints rings around the U key, red in the middle. Speed has no effect. |
| 2 | Breathing | The whole board fades in and out. Rainbow is a fixed blue-to-green gradient. |
| 3 | Spectrum cycle | Every key the same colour, cycling through the rainbow. Ignores the colour setting. |
| 4 | Reactive line | A press sends two dots left and right along its row. |
| 5 | Raindrops | Drops fall down random columns. |
| 6 | Swirl | Light flows right across the top three rows and left across the bottom three. |
| 7 | Ripple | A diamond-shaped ripple spreads from the pressed key. |
| 8 | Starlight | Random keys glow up and fade, about half a second each way. |
| 9 | Reactive fade-in | All keys lit; a pressed key goes dark and fades back in after release. |
| 10 | Snake | A light zig-zags across the board row by row with a fading tail. |
| 11 | Rainbow wave | A wave rolls left to right: a moving spectrum in rainbow, a brightness wave otherwise. |
| 12 | Reactive | Keys light while held and fade after release. |
| 13 | Auto ripple | Ripples start by themselves from the top and bottom middle of the board. |
| 14 | Scanner | A full-height bar sweeps back and forth with a trail. |
| 15 | Pinwheel | A rainbow pinwheel turns clockwise. Ignores the colour setting. |
| 16 | Rainbow rows | Rainbow bands move down the rows. Ignores the colour setting. |
| 17 | Rainbow rings | Rings flow outwards from the U key. Ignores the colour setting. |
| 18 | Converge and burst | Light runs in from two corners to J, then bursts outwards. |
| 19 | Curtain | Two bars slide in from the sides, meet and slide back. |
| 20 | Cross | A "+" shoots out from the pressed key. |

Fn + Enter cycles the colour through all eight options, except on effects 3, 15, 16 and 17.

## Open questions

- Whether the navigation column (Home, Del, PgUp, PgDn, →) is LED column 14, as the firmware's tables say,
  or 15, as a third-party plugin assumes. A Scanner sweep on the keyboard would show it.
- Absolute speed depends on the clock; at 12 MHz every effect would run at half the speed shown.
