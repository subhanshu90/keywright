# BYK916 vendor protocol

What Keywright knows about the stock firmware on Sinowealth BYK916-family keyboards, worked out from a
Portronics Hydra 10 (`258A:0049`, SH68F90A, 8051 core, 64 KB flash). Facts marked *verified* were
confirmed on the keyboard; the rest come from the firmware's code.

## USB interfaces

| Interface | Endpoint | Reports |
|---|---|---|
| 0 | 0x81 | Boot keyboard, 8 bytes |
| 1 | 0x82 (16-byte packets) | 1 System Control (2 B) · 2 Consumer Control (3 B, one 16-bit usage up to 0x02FF) · 3 vendor input (3 B) · 4 NKRO keyboard bitmap (16 B) · 5 vendor feature (6 B) · 6 vendor feature (1032 B) · 7 mouse (8 B) |

Everything below uses interface 1, usage page 0xFF00.

## Commands

A command is a SET feature report 5: `[05, cmd, hi, lo, 00, 00]`, where `hi:lo` is a flash address.

| cmd | Meaning |
|---|---|
| 0x83-0x89 | Read: the next GET feature report 6 returns 1 KB of flash at `hi:lo` *(verified)* |
| 0x04-0x09 | Write: the next SET feature report 6 erases and programs 1 KB at `hi:lo` |
| 0x03 | Write the first 512 bytes and reload the settings *(verified)* |
| 0x75 | Reboot into the update-mode boot loader. **Keywright never sends this.** |
| 0xA5 / 0x5A | Open / close a "session"; only changes how type-0x01 keys behave. Not used. |
| 0x8A / 0x8B | Firmware+ only, see [FIRMWARE-PLUS.md](FIRMWARE-PLUS.md) |

### Reading

```
SET feature 5   [05 84 D4 00 00 00]
GET feature 6   [06 84 D4 00 84 00 00 00] + 1024 bytes of flash from 0xD400
```

One Hydra 10 (same USB id, seen on Linux) starts its reply with the command it was sent instead:
`[05 84 B4 00 00 00 06 00]`. The last two bytes are left over from the USB request (its length, 6), as in the stock
firmware's own copy of the command. That points to another firmware version, so Keywright reads such keyboards but doesn't
write to them, and only opens them when the settings signature is where it expects it.

The whole 64 KB, boot loader included, reads this way in about a second *(verified)*.

### Writing

```
SET feature 5   [05 09 B4 00 00 00]
SET feature 6   [06 09 B4 00 00 00 00 00] + 1024 bytes
```

- **0x04-0x09** erase and program both 512-byte halves of the block. The running firmware keeps its RAM copy
  of the settings, so a settings change doesn't show yet. 0x09 also refreshes the LEDs.
- **0x03** programs only the first 512 bytes. It replaces bytes 0xFE-0x1F9 of the data with the keyboard's
  own layout tables from flash, then makes the firmware reload its settings.
- **Live settings change:** write the page with 0x09, then send the same page with 0x03 *(verified)*.
- **Key maps** are read straight from flash on every key press, so a 0x09 write takes effect immediately.

The firmware's flash routines refuse anything outside erase 0xB200-0xEFFF and program 0xB400-0xEFFF, so this
channel cannot change program code. Keywright narrows that further to the settings page and the two key-map
profiles from the board profile, and reads every block back after writing it.

### Notifications

When settings change on the keyboard (Fn shortcuts), interface 1 sends input report 3: `[03, type, sub, code]`.
Keywright re-reads the settings when one arrives.

## Flash map

| Range | Contents |
|---|---|
| 0x0000-0xAEBE | Program code |
| 0xB000-0xB1FF | Unused; the host can't erase it. Firmware+ lives here. |
| 0xB400-0xB5FF | Settings, master copy. Factory reset doesn't rebuild it, so Keywright never writes it. |
| 0xB600-0xB7FF | Settings, live copy |
| 0xB800 | Effect palettes: 7 colours per effect, `0xB800 + profile·0x1F8 + effect·21 + colour·3` |
| 0xBC00-0xC361 | Per-key colour slots for custom modes 0x20-0x24 (5 × 0x17A) |
| 0xC800, 0xCC00 | Factory key map and a copy (restored by factory reset) |
| 0xD400, 0xD800 | Key maps for profile 1 and profile 2 |
| 0xDC00-0xEBFF | On-board macros, 32 slots of 128 bytes |
| 0xEFFB | Start-up stub: `02` here tells the boot loader to start the application |
| 0xF000-0xFFFF | ISP boot loader; presents USB `0603:1020` in update mode |

Erased flash reads `00` on this chip, not `FF`.

## Settings page (0xB400)

| Offset | Field |
|---|---|
| live + 0x00 | Active profile, 0 or 1 |
| live + 0x06 | Profile 1 record, starts `5A A5` (profile 2 at live + 0x81; records are 0x7B apart) |
| record + 0x07 | Current lighting effect, 1-20 |
| record + 0x09 | Saved wireless channel: 0 = 2.4 GHz, 1-3 = Bluetooth 1-3 |
| record + 0x0B | Windows-key lock |
| record + 0x0C | Key lock |
| record + 0x16 + 2e | Colour of effect e (0-6 palette, 7 rainbow; bit 7 = direction) |
| record + 0x17 + 2e | Speed (high nibble, 0-4) and brightness (low nibble, 0-4) of effect e |

`live` is 0x200 (the second half). Fn lock and the backlight on/off state live in RAM only.

## Key maps

A key-map block is 1 KB:

| Offset | Contents |
|---|---|
| 0x000 | Matrix: 22 columns × 6 rows, column-major (`index = column·6 + row`), 4 bytes per key |
| 0x210 | Dual-key slots, layer 0 (no Fn): 48 × 4 bytes |
| 0x2D0 | Dual-key slots, layer 1 (with Fn): 48 × 4 bytes |

A matrix entry of type 0x02 with `b3 = k` sends slot k of layer 0 normally and slot k of layer 1 while Fn is
held. Every entry is `[type, b1, b2, b3]`:

| Type | Action | Bytes |
|---|---|---|
| 0x00 | Key | `b3` = HID usage, `b2` = modifier mask (`00 00 01 06` is Ctrl+C) |
| 0x01 | Switch profile | |
| 0x02 | Dual key (Fn layer) | `b3` = slot |
| 0x03 | Vendor report `[03 03 b2 b3]`, seen only by host software | |
| 0x04 | Consumer (media) key | `b2:b3` = 16-bit usage, high byte first (`04 00 00 E9` is Volume Up) |
| 0x06 | Modifier | `b3` = 0xE0-0xE7 |
| 0x07 | Mouse | `b2` = 0 button (`b3` = 0xF0 + n), 1/2 pan, 3/4 wheel; USB only |
| 0x0B / 0x0C / 0x0D | Lighting effect / brightness / speed | `b2` = 1 up, 2 down, 3 cycle |
| 0x0E | System function | `b3` = sub-code (below) |
| 0x0F | System Control | `b3` = 1 power down, 2 sleep, 4 wake; USB only |
| 0x10 / 0x11 | Play macro | `b3` = slot |
| 0x12 | Effect colour | `b2` = 3 cycle |
| 0x13 | Ignored | Not used by the factory map. Keywright writes `13 00 00 00` for a key set to nothing, because releasing a real key mapped to `00 00 00 00` makes the stock firmware see a brief Up press in wired mode |
| 0x20 | Fn | |

System sub-codes: 01 Windows-key lock, 02 key lock, 05 factory reset (hold), 07 lighting reset, 09 backlight
on/off, 0C-0E Bluetooth 1-3, 0F 2.4 GHz, 10 pair, 11 wireless off (hold), 12 Fn lock, 13 wired/wireless.

Only one media key can be held at a time, and media keys are the only extra keys sent over wireless.

## Lighting

See [LIGHTING.md](LIGHTING.md).
