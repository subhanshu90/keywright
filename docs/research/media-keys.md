# Hydra 10 stock firmware: media, system-control and mouse keys

> Research notes from static analysis of the Hydra 10 firmware, kept for contributors. File names such as
> `emu8051.py` or `listing2.txt` refer to the analysis workspace; the emulator and disassembler are in
> `firmware-plus/`, and listings of the maker's code are deliberately not published.

Static analysis only. Sources: `hydra10-full-via-settings-channel.bin` (read only) and `hydra10-analysis.bin`, which
differs from it only at 0x0001-0x0002 (the reset vector). Disassembly is from `listing2.txt` and spot checks with `find.py`.

**Short answer:** media (Consumer Control) keys work with the stock firmware. Use key-map type **0x04**.
System Control (power down, sleep, wake) uses type **0x0F**. Mouse buttons, wheel and pan use type **0x07**.
Type 0x03 is not a media key: it sends a vendor-defined report that only host software can read.
Over wireless, only the consumer (0x04) path exists. System-control and mouse keys work wired only.

## 0. How an entry reaches the dispatcher

`0x6DF3-0x6EDE` reads the 4-byte entry straight from flash. It uses MOVC via `?C?LLDCODE` at 0x7056 (big-endian long),
then shifts with 0x702F:

| Flash byte | XRAM | Name used below |
|---|---|---|
| entry+0 | 0x0AFF | type |
| entry+1 | 0x0AFE | b1 (no handler below reads it) |
| entry+2 | 0x0AFD | b2 |
| entry+3 | 0x0AFC | b3 |

- Key index = column*6 + row (0x042D = column 0..21, 0x0BCA = row 0..5). Base address is 0xD400 when XRAM 0x0B19 = 0
  and 0xD800 when it is 1. There is no RAM copy, so every key event reads flash directly. A rewritten key-map page
  therefore takes effect on the next key event, with no reload needed (high confidence).
- bit 24.2 = **1 on release, 0 on press**. It is set from the debounced state at 0x6DC1. Every handler below uses
  it that way, for example 0x6319 and 0xAB6C.

## 1. Full jump table of key_action_dispatch (0x38AE)

The prologue at 0x38B3 runs first. If a key is pressed while a "loop until key" macro is running (bits 25.4 and 25.2),
the macro stops (0x3BC6) and the key is swallowed. At 0x38C3: type 0x20 goes to 0x3C49. Types 0x00-0x12 use the
LJMP table at 0x38DB. Anything else hits the RET at 0x3C4F and is ignored.

"Ignored if" below: bit 25.5 = keyboard lock (system sub-code 02, saved at XRAM 0x03A1). bit 26.5 = special mode set
by system sub-code 04. bit 24.6 = macro-record mode.

| Type | Table slot | Stub | Ignored if | Handler | What it does | Conf. |
|---|---|---|---|---|---|---|
| 0x00 | 38DB | 3914 | 26.5 | 6300 | Plain key. b3 = keyboard usage; **b2 = modifier mask** OR-ed into 0x05AF on press (0x64F0) and cleared on release (0x6412) | certain |
| 0x01 | 38DE | 391D | 26.5 | 86AF(ptr 0x0B19, max 1) + AB29 | **Profile switch** (0x0B19 selects D400 or D800), not a macro. With the driver session open (bit 29.5) it only sends vendor report `[03,01,b2,01]` (0x3934 then AA4C) | high |
| 0x02 | 38E1 | 393C | — | 6B29, then re-dispatch at 38BF | Dual key: b3 = index k. Normal entry at D610+4k, Fn entry at D6D0+4k (DA10/DAD0 for profile 1). Fn lock (bit 27.5) swaps layers for k < 0x11 | certain |
| **0x03** | 38E4 | 3942 | 26.5 | **AA4C** | **Vendor input report ID 3** `[03, 03, b2, b3]` on press, `[03, 03, 00, 00]` on release. Wired only | certain |
| **0x04** | 38E7 | 394B | 25.5, 26.5 | **AA75** | **Consumer Control** (report ID 2 on USB, RF cmd 05 over wireless) | certain |
| 0x05 | 38EA | 395A | 25.5, 26.5 | 86AF(ptr 0x039A, max 3) | Adjusts settings byte 0x039A (macro delay mode, used at 0x5FCE). b2 = op | high |
| 0x06 | 38ED | 396E | 26.5 | A016 | Modifier: b3 & 0x0F = bit in 0x05AF (E0-E7). Win lock masks 0x88 | certain |
| **0x07** | 38F0 | 3977 | 26.5 (24.6 sends it to the recorder) | **95EE** | **Mouse** report ID 7. Wired only | certain |
| 0x08 | 38F3 | 3980 | 25.5, 26.5 | 86AF(ptr 0x0399, max 3) | Adjusts settings byte 0x0399 (record offset 10). No other code reads it | medium |
| 0x09 | 38F6 | 3994 | 25.5, 26.5 | 86AF(ptr 0x0398, max 3) | Adjusts settings byte 0x0398 (offset 9) | medium |
| 0x0A | 38F9 | 39A8 | 25.5, 26.5 | 86AF(ptr 0x0397, max 3) | Adjusts settings byte 0x0397 (offset 8) | medium |
| 0x0B | 38FC | 39BF | 25.5, 26.5 | 8D95 | Lighting effect | known |
| 0x0C | 38FF | 39D3 | 25.5, 26.5 | 39DF (inline) | Brightness | known |
| 0x0D | 3902 | 3AA4 | 25.5, 26.5 | 3AB0 (inline) | Speed | known |
| 0x0E | 3905 | 3B72 | per sub-code | 34F8 | System function (sub-code in b3) | known |
| **0x0F** | 3908 | 3B75 | 25.5, 26.5 | **AB63** | **System Control** report ID 1. Wired only | certain |
| 0x10 | 390B | 3B84 | 25.5, 24.6 | 3B90 → 9F39 | Play macro b3 with mode b2. Pressing the same key while it loops (mode 2) stops it. Clears bit 22.2 | medium |
| 0x11 | 390E | 3BA8 | 25.5, 24.6 | 3BB4 → 9F39 | Same as 0x10 but leaves bit 22.2 alone (delay scaling, 0x608C) | low-medium |
| 0x12 | 3911 | 3BD2 | 25.5, 26.5, release | 3BDB (inline) | Effect colour | known |
| 0x20 | (0x38C3) | 3C49 | — | A7B2 + AB29 | Fn key. Also sends vendor report `[03,20,00,01]` on press and `[03,20,00,00]` on release | certain |
| 0x13-0x1F, 0x21-0xFF | — | 3C4F | — | RET | Ignored | certain |

0x86AF (types 01/05/08/09/0A) works on a generic pointer, and b2 picks the operation: 0 = set to b3, 1 = +1,
2 = −1 if non-zero, 3 = +1 wrapping past max, 4 = toggle high nibble (type 05 only), 5 = +1 on the low nibble, wrapping.
It then sends vendor report 3 `[type,b2,b3]` and saves settings (bit 23.7).

## 2. Handlers that send media, system or mouse reports

### Type 0x04: Consumer Control (handler 0xAA75)
- Press: XRAM 0x06DB = **b3**, 0x06DC = **b2**. Release: both = 0. Then it sets bit 26.0. In wireless mode it also sets
  0x05AE = 0x10, which triggers the RF sender.
- USB sender 0x813F (wired only, because 0x039F == 0) has the top priority: it sets 0x06DA = 0x02 (report ID) and sends
  3 bytes from 0x06DA (the length table at CODE 0x5789 has [0] = 3) on interface 1, EP 0x82.
  **Report = `[02, b3, b2]`, a 16-bit little-endian usage = (b2 << 8) | b3.** The entry therefore stores the usage
  big-endian in b2:b3.
- Press sends the usage and release sends 0x0000. There is one slot, so only one consumer usage is held at a time.
- The descriptor accepts usages 0x0000-0x02FF (Logical 0-0x7FFF, 16-bit array). Every common media and AL/AC usage fits.
- b1 is not read.

### Type 0x0F: System Control (handler 0xAB63)
- Press: 0x069E |= b3. Release: 0x069E &= ~b3. Then it sets bit 23.3.
- USB sender 0x8174: 0x069D = 0x01, sends 2 bytes `[01, 0x069E]`.
- Bit 0 = 0x81 System Power Down, bit 1 = 0x82 System Sleep, bit 2 = 0x83 System Wake Up (bits 3-7 are padding).
  So **b3 is a bitmask**: 01 / 02 / 04. b1 and b2 are ignored.

### Type 0x07: Mouse (handler 0x95EE)
- b2 = 0: button. Index = b3 & 0x0F. Mask = ~table[CODE 0xAE6C + index], which gives 01, 02, 04, 08 or 10 for
  index 0-4 (left, right, middle, back, forward). Press ORs the mask into 0x06D2 and release clears it. Both send a report.
  Index 5-7 sets padding bits, which the host ignores. Index 8-15 reads past the table and produces garbage masks:
  don't use those.
- b2 = 1 / 2: AC Pan (0x06D8) = +1 / −1 on press. b2 = 3 / 4: wheel (0x06D7) = +1 / −1 on press. Release zeroes
  the value **without** sending a report, so each press is one notch. The handler has no auto-repeat (the dispatcher
  only runs on state changes).
- No key path ever writes X/Y (0x06D3-0x06D6), so there is no cursor movement.
- USB sender 0x81D4: 0x06D1 = 0x07, sends 8 bytes `[07, buttons, X lo, X hi, Y lo, Y hi, wheel, pan]`.
- Suggested b3 = 0xF0 + n. That is the on-board macro code for mouse items (0x9BCE: F0-F4 buttons, F5/F6 pan +/−,
  F7/F8 wheel +/−), so it also records correctly in macro-record mode. Only the low nibble matters for playback.

### Type 0x03: vendor report (handler 0xAA4C)
- Press: 0x05C0..2 = [type, b2, b3]. Release: [type, 0, 0]. Then it sets bit 23.4.
- USB sender 0x8192: 0x05BF = 0x03, sends 4 bytes on report ID 3 (vendor page 0xFF00, usage 0x2F, 3 bytes).
- The OS does nothing with it. Your own host app *can* read it from the vendor collection on interface 1 and act on it,
  which gives a "host-side action" key. Many other on-board events also send report 3 (Fn press, profile, lighting,
  settings keys), so filter on byte 1 == 0x03. Wired only.

### Send order (0x813F, one report per call)
Consumer (bit 26.0) > System (23.3) > Vendor 3 (23.4) > NKRO keyboard ID 4 (26.6) > Mouse (25.0).
The boot keyboard report on EP 0x81 goes through 0x9C57. The periodic poll at 0xADC9 calls 0x9C57 (USB EP1),
0x813F (USB EP2) and 0x001E (RF).

## 3. USB descriptors (decoded)

Device descriptor (0x5712): VID 0x258A, PID 0x0049, bcdDevice 1.00, EP0 8 bytes, iManufacturer 1, iProduct 2
("Hydra 10", string at 0x5770). Configuration (0x5724): 2 interfaces, bus powered with remote wakeup, 500 mA.
- IF0: HID boot keyboard (class 3/1/1). Report descriptor length 0x43 at **0x55EC**. EP 0x81 interrupt, 8 bytes, 1 ms.
- IF1: HID (3/0/0). Report descriptor length 0xE3 at **0x562F**. EP 0x82 interrupt, 16 bytes, 1 ms.

IF0 (0x55EC-0x562E), no report IDs: Generic Desktop / Keyboard. 8 modifier bits (E0-E7), 1 reserved byte,
6-byte key array (usage 0-0xFF), 5 LED output bits (Num, Caps, Scroll, Compose, Kana) and 3 padding bits.
Input report is 8 bytes.

IF1 (0x562F-0x5711):

| ID | Page / usage | Contents | Bytes incl. ID | Filled by |
|---|---|---|---|---|
| 1 | 0x01 / 0x80 **System Control** | Usage 0x81-0x83, 3 x 1 bit + 5-bit pad, Input (Data, Var, Abs) | 2 | type 0x0F |
| 2 | 0x0C / 0x01 **Consumer Control** | Usage Min 0x0000, Max **0x02FF**, Logical 0..0x7FFF, **1 x 16 bit**, Input (Data, **Array**, Abs) | 3 | type 0x04 |
| 3 | 0xFF00 / 0x01 vendor | Usage 0x2F, 3 x 8 bit Input | 4 | type 0x03 and on-board notifications |
| 4 | 0x01 / 0x06 Keyboard (NKRO) | Usage 0x04-0x70 bitmap, 120 x 1 bit Input | 16 | keys past 6KRO |
| 5 | 0xFF00 / 0x01 vendor | Usage 1-2, 5 x 8 bit **Feature** | 6 | settings channel command |
| 6 | 0xFF00 / 0x01 vendor | Usage 1-2, 0x407 (1031) x 8 bit **Feature** | 1032 | settings channel data |
| 7 | 0x01 / 0x02 **Mouse** (Pointer phys.) | Buttons 1-5 (5 bits + 3 pad); X, Y 16-bit −32768..32767 Rel; Wheel 8-bit −127..127 Rel; Consumer AC Pan (0x0C:0x238) 8-bit Rel | 8 | type 0x07 |

The sender's length table at CODE 0x5789 = `03 02 04 10 08` (consumer, system, vendor 3, NKRO, mouse) matches.

## 4. Wireless

- **Consumer: yes.** In wireless mode (0x039F != 0) the RF path 0x001E → 0x7FF7 → 0x80F4 builds
  `AA 0B 05 00 00 00 00 00 00 <0x06DB=lo> <0x06DC=hi> 00 00` at 0x0C22 and sends it via 0x9330/0x933B. It retries until
  acknowledged (bit 24.3). It is only sent when no keyboard packet is pending (bits 26.4, 23.0 and 26.6 clear).
  That the firmware sends it is certain. Whether the wireless chip turns it into a host media key is medium-high
  confidence: that chip's firmware is not in this dump.
- **System Control, mouse, vendor report 3: no.** Their flags (23.3, 25.0, 23.4) are only consumed by 0x813F, which
  exits when 0x039F != 0. No RF packet builder reads 0x069E, 0x06D2-0x06D8 or 0x05C0. All RF builders were checked:
  cmds 01, 02, 03, 04, 05, 06, 07, 08, 0A and 0C. Confidence high. A pending flag sends a stale report once you go back
  to wired; this is harmless because the buffer holds the released state.

## 5. Entries of these types already in flash

All 4-byte-aligned entries in 0xB000-0xEFFF (macro area excluded) with type 03/04/07/0F and b1 = 0:

| Address | Bytes | Meaning |
|---|---|---|
| 0xC8BC (factory), 0xCCBC (factory copy), 0xD4BC (profile 1), 0xD8BC (profile 2) | `04 00 00 E2` | **Consumer Mute (0x00E2)** at key index 47 = column 7, row 5 (bottom row) |

- NOTES.md lists this position as "LAlt*". That is a misreading: 0xE2 was taken as the keyboard usage for Left Alt,
  but the type is 0x04, so it sends Mute. NOTES.md counts column 7 of the bottom row as a position the 68-key board
  doesn't have. So this is probably a shared-codebase leftover, but it is direct proof of how the factory encodes a
  media key.
- No type 03/07/0F entries exist anywhere. No dual (Fn-layer) entries are media: the Fn layer only holds types
  0B/0C/0D/0E/12 and plain keys. 0xB484/0xB4DC/0xB684/0xB6DC match the pattern but are settings bytes, not key entries.

## 6. Macros (types 0x10/0x11; 0xDC00-0xEBFF) — brief

- 32 slots x 128 bytes: slot n = b3 of the entry, at 0xDC00 + 0x80*n. The player is 0x5EB4, called from 0xAC3A while
  bit 25.4 is set.
- Bytes 0-1: big-endian repeat count (0x036C:0x036D, used by mode 1). From byte 2 on, the slot holds 2-byte events
  `[A, C]`:
  - A bit 7: 0 = press, 1 = release. A bits 0-6 = delay after the event (when the high nibble of 0x039A is 0;
    otherwise a fixed delay from CODE 0x0006 = 1/10/50/100).
  - `A = 00`: long delay. C = unit index into 0x0006 and the next 2 bytes are a big-endian count.
  - C: keyboard usage → 0x9108; E0-E7 = modifier → 0xA6E7; F0-F8 = mouse → 0x9BCE.
  - `00 00` = end of macro.
- **Macros cannot send consumer or system usages**: no path from the player to 0x06DB or 0x069E.
- Play modes (b2 of the entry): 1 = repeat count times, 2 = loop until a key is pressed, 4 = loop while held
  (release stops), 3 = loop (stop condition unclear). Medium confidence.
- The current flash holds 32 test macros (digits, F1, keypad, one with a left click). No key entry references them.

## Encoding table for the remapping app

| Entry bytes [type, b1, b2, b3] | Sends | Wired | Wireless | Confidence | Evidence |
|---|---|---|---|---|---|
| `04 00 00 E9` | Consumer Volume Up | yes | yes* | certain | AA75, 813F/8152, desc 0x564D, factory C8BC |
| `04 00 00 EA` | Consumer Volume Down | yes | yes* | certain | same |
| `04 00 00 E2` | Consumer Mute | yes | yes* | certain | same, and factory entry 0xC8BC |
| `04 00 00 CD` | Play/Pause | yes | yes* | certain | same |
| `04 00 00 B5` / `B6` / `B7` | Next / Previous / Stop | yes | yes* | certain | same |
| `04 00 01 92` | AL Calculator (0x0192) | yes | yes* | high (byte order proven; host support is an OS matter) | AA83/AA8B → 8112/811A |
| `04 00 01 94` / `01 8A` / `01 83` | AL My Computer / Mail / Media Select | yes | yes* | high | same |
| `04 00 02 23` / `02 24` / `02 25` / `02 21` | AC Home / Back / Forward / Search | yes | yes* | high | same |
| `04 00 00 6F` / `00 70` | Display Brightness Up / Down | yes | yes* | high | same |
| `04 00 hi lo` | Any consumer usage 0x0001-0x02FF | yes | yes* | certain | desc 0x5655-0x5663 |
| `0F 00 00 01` | System Power Down (0x81) | yes | **no** | certain (report); high (OS action) | AB63, 8174, desc 0x562F |
| `0F 00 00 02` | System Sleep (0x82) | yes | **no** | certain / high | same |
| `0F 00 00 04` | System Wake Up (0x83) | yes | **no** | certain / high | same |
| `07 00 00 F0`..`F4` | Mouse button 1-5 (L, R, M, Back, Fwd) | yes | **no** | certain | 95EE-961F, 9647-9663, AE6C, 81D4 |
| `07 00 03 F7` / `07 00 04 F8` | Wheel up / down, 1 notch per press | yes | **no** | high | 9665-9691 |
| `07 00 01 F5` / `07 00 02 F6` | AC Pan right / left, 1 notch per press | yes | **no** | high (sign convention) | same |
| `03 00 xx yy` | Vendor report `[03,03,xx,yy]` (only your host app sees it) | yes | **no** | certain | AA4C, 8192 |
| `00 00 mm kk` | Keyboard usage kk with modifier mask mm (e.g. `00 00 01 06` = Ctrl+C) | yes | yes | certain | 6300, 6412, 64F0 |

\* Wireless consumer: the firmware sends RF cmd 05 with the usage (certain). That the receiver or BT chip passes it
to the host is medium-high confidence, because the wireless chip's firmware isn't in the dump.

Not possible with stock firmware: mouse cursor movement (X/Y), System Control or mouse over wireless, consumer usages
above 0x02FF, more than one consumer usage held at once, and consumer or system usages inside on-board macros.
Types 0x04, 0x05, 0x08-0x0D, 0x0F and 0x10-0x12 are ignored while keyboard lock (sub-code 02, bit 25.5) is on.
Types 0x03 and 0x07 are not checked against that bit.
