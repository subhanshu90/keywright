# Adding a keyboard

Keywright talks to keyboards built on Sinowealth's BYK916-family chips (8051 core, 64 KB flash) that use the
stock vendor protocol: HID feature report 5 for commands and feature report 6 for 1 KB data blocks. Many
budget mechanical keyboards share it, often under different brands.

Each supported keyboard is one **board profile** in `src/boards/`. A keyboard without a profile still opens,
but read-only, with a layout guessed from its factory key map.

## 1. Identify the keyboard

1. Plug the keyboard in by USB cable (wired mode) and open Keywright in Chrome, Edge or Opera.
2. On the connect screen choose **A different keyboard? Identify it** and pick it in the browser's list.
   - If it speaks the protocol, it opens read-only and the Device page appears.
   - If not, you get a report of what the browser can see. The app can't configure that device.
3. On the **Device** page press **Scan this keyboard**. This reads the whole flash (nothing is written) and finds:
   - the manufacturer and product names compiled into the firmware (the Hydra 10 says "BY Tech" / "Hydra 10");
   - the USB ids it presents, including its update-mode id (Sinowealth boot loaders use 0603:1020);
   - where its key maps are, whether its settings page is valid, and its boot loader;
   - a fingerprint of its firmware build.
4. **Save report** and keep the JSON. Also press **Save full backup** and keep that file private: it's the
   only way back if anything goes wrong, and it is the maker's firmware, so don't publish it.

## 2. Write the profile

Copy `src/boards/hydra10.ts` to `src/boards/<your-board>.ts` and fill it in.

| Field | What to put | Where it comes from |
|---|---|---|
| `id` | lower-case, dash-separated, unique | you choose (`brand-model`) |
| `name`, `maker`, `models` | what's printed on the box | the box or the listing |
| `usb` | `[{ vendorId, productId }]` | report → device |
| `chip` | vendor, family, part, core, flash KB | report → firmware → chip guess; the marking on the chip if you open it |
| `flash` | settings, two profile key maps, factory key map | report → key maps and settings. On BYK916 boards these are usually 0xB400, 0xD400 / 0xD800 and 0xC800 |
| `layout` | rows of keys | see below |
| `stockFn` | the Fn legends printed on the keycaps | the keycaps, matched with the Fn layer the app shows |
| `model` | case size in millimetres | a ruler (see below) |
| `verified` | `false` until checked | see step 3 |

### Layout

`buildLayout(id, name, rows)` takes the rows from top to bottom. Each key is
`[matrix column, width in key units, KeyboardEvent.code]`, with an optional fourth number for a gap before the key.

```ts
{ row: 2, keys: [[0, 1.5, 'Tab'], [1, 1, 'KeyQ'], /* … */ [13, 1.5, 'Backslash'], [14, 1, 'Delete']] },
```

- **Matrix column and row:** open the Keys page with your keyboard connected. The detected layout shows every
  key at its matrix position, and clicking a key shows "Matrix column c · row r".
- **`KeyboardEvent.code`:** press the key on the Tester page. Use `null` for Fn and for keys the browser can't see.
- Every row must add up to the same width. The tests check this.

### Wireless receiver

If the board ships with a receiver, list it under `receivers` with its USB ids. The app then recognises it in
the device picker and explains that settings need the cable, instead of treating it as an unknown device.

### Model

Measure in millimetres:
- `bezel`: case edge to the nearest keycap edge, on each side.
- `height`: desk to the top rim of the case.
- `capHeight`: height of a keycap.
- `capLift`: gap between the case rim and the bottom of the keycaps; about 2 for floating keycaps.

One key unit is 19.05 mm, so the key field of a 16-unit-wide board is 304.8 mm.

## 3. Verify before enabling writes

A profile with `verified: false` never writes. Before setting it to `true`:

1. Save a full backup.
2. Check the profile key maps really are at the addresses you listed: they should decode to your keyboard's keys on the Keys page.
3. Check the settings page is valid in the scan report, and that changing lighting with Fn keys on the keyboard updates the app.
4. Remap one key, apply it, type it on the Tester page, then press Factory default and apply again.

## 4. Register it

Add the profile to `BOARDS` in `src/boards/index.ts`, then run:

```
npm test
npm run build
```

`src/boards/boards.test.ts` checks every registered profile: no duplicate matrix positions, rows flush to the same width, and 1 KB-aligned flash addresses.

## Safety rules (built into the app)

- Writes are allow-listed to the settings page and the two profile key maps from the board profile, and every write is read back.
- The settings master half and the factory key map are never written.
- Command 0x75 (update mode) is never sent.
- Firmware+ commands (0x8A, 0x8B) are only sent after the add-on's signature is found at 0xB000.
