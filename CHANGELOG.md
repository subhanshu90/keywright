# Changelog

## Unreleased

- When the computer refuses to open the keyboard, the app now says so and shows how to allow it on Linux, macOS or
  Windows, instead of only "Failed to open the device".
- Keyboards whose firmware answers reads with a different header now open read-only. When the answer isn't
  recognised at all, the app shows a report to send instead of an error code.
- Unusual values in the keyboard's settings no longer turn the page blank, and if the app does crash it now says so
  and offers to reload.
- Connecting no longer fails when only the keyboard's typing interface is refused; settings don't need it.
- The keyboard's shadow is soft in Safari too, including on iPhones, where it showed as a grey slab.
- The start screen fits phones, and browsers without USB access get a button to send or copy the link instead of
  buttons that can't work there.

## 0.1.0

First public release. Supports the Portronics Hydra 10.

- Key mapping for the base and Fn layers of both on-board profiles: keys, shortcuts, media, mouse, power,
  macros, and the keyboard's own lighting, connection and profile functions. One-click suggestions such as a
  screenshot key.
- Lighting: 20 effects with colour, speed, brightness and direction, editable effect colours, and five per-key
  layouts painted on the 3D keyboard.
- Macro recorder for the keyboard's 32 on-board slots.
- Key tester with press counts, switch chatter, a heat map and rollover.
- Full firmware backups, taken automatically before the first change, with compare and restore.
- Profiles can be copied, exported and imported.
- Read-only identification of other keyboards with the same chip.
- Firmware+ (experimental): an optional firmware add-on for live battery, charging, Fn lock and backlight
  control, with a guide for installing and removing it.
