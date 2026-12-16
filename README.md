# Keywright

Keywright configures keyboards built on Sinowealth BYK916-family chips: remap keys, set the lighting, back
up the firmware. It runs in the browser over WebHID, so there are no drivers and nothing to install.

The first supported keyboard is the **Portronics Hydra 10** (USB `258A:0049`). Many budget mechanical
keyboards use the same chip and protocol; adding one takes a single profile file
([docs/BOARDS.md](docs/BOARDS.md)).

Keywright is an independent project, not affiliated with Portronics, BY Tech or Sinowealth.

## Features

- **Key mapping:** the base and Fn layers of both on-board profiles. Assign keys, shortcuts (one key sends
  Ctrl+C), media keys, mouse buttons and scrolling, sleep and power, and the keyboard's own lighting and
  connection functions. Edits can be undone, and every write is read back from the keyboard.
- **Lighting:** all 20 hardware effects with their colour, speed, brightness and, where the firmware
  supports it, direction. Each effect's seven colours can be changed. Five per-key layouts can be painted
  straight onto the 3D keyboard. Previews run a re-implementation of the keyboard's own lighting engine,
  decoded from its firmware.
- **Macros:** the keyboard's 32 on-board macro slots, recorded from your typing or built step by step, with
  five ways for a key to play them. They run on the keyboard, so they work with the app closed.
- **Profiles:** switch, copy, export and import profiles, and put a profile switch on any key.
- **Key tester:** the board lights each key green once the browser has seen it. It also counts presses,
  flags switch chatter, shows a heat map and the most keys held at once.
- **Backup:** the whole 64 KB of flash, boot loader included, in about a second. Backups are kept in the
  browser and taken automatically before the first write; any two can be compared and parts restored.
- **Identify:** a read-only scan of any compatible keyboard. It reports the names and USB ids built into its
  firmware, its chip, key maps and HID interfaces, as JSON you can attach when adding a board.
- A 3D model of the keyboard, light and dark themes, a command menu (Ctrl K).
- **Firmware+** (experimental, opt-in): a 449-byte firmware add-on that reports battery level and charging,
  and lets the app toggle Fn lock, the backlight and wireless mode. The app builds it from your own keyboard
  and guides you through installing and removing it. Tested on one Hydra 10. See
  [docs/FIRMWARE-PLUS.md](docs/FIRMWARE-PLUS.md).
- **Wireless receiver:** the Hydra 10's 2.4 GHz receiver is recognised. It carries typing but not settings,
  so the app explains that changes need the cable.

## Requirements

- Chrome, Edge or Opera on a desktop computer (WebHID).
- The keyboard connected by USB cable in wired mode. On the Hydra 10, Fn + Tab switches modes.
- **Linux:** keyboards are closed to browsers until you allow yours. Run this once, then unplug the keyboard and
  plug it back in (the IDs are the Hydra 10's):

  ```
  echo 'KERNEL=="hidraw*", ATTRS{idVendor}=="258a", ATTRS{idProduct}=="0049", MODE="0660", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/60-keywright.rules && sudo udevadm control --reload-rules
  ```

  Programs you run can then talk to this keyboard directly, including reading what you type on it. Delete the file
  to undo it. Browsers installed as a Snap may still be blocked.
- **macOS:** turn on your browser under System Settings → Privacy & Security → Input Monitoring, then quit and
  reopen it.

## Running it

Open the hosted app from the link on this repository's page, or run it yourself:

```
npm install
npm run dev        # http://127.0.0.1:5174
npm test
npm run build      # static site in dist/; serve it over HTTPS
```

The included workflows run the checks, publish the site to GitHub Pages (enable it under **Settings → Pages →
Source: GitHub Actions**) and attach a build to each `v*` tag.

Without a keyboard, **Open a backup** on the start screen runs a simulated keyboard from a 64 KB backup file.

## How it talks to the keyboard

The stock firmware has a vendor settings channel on HID interface 1: feature report 5 carries a command and
feature report 6 carries a 1 KB block of flash. Keywright reads with the firmware's own read command and
writes with its own store and reload commands. The details are in [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Safety

- **Limited writes:** only the blocks named in the board profile are written: the settings page, the two
  key-map profiles, the macro slots, the effect palettes and the per-key layouts. Nothing at or above 0xEC00,
  where a write would erase the start-up code. Each write is read back and compared. The settings master copy and the factory key map are never
  written.
- **No update mode:** the command that puts the keyboard into firmware-update mode (0x75) is never sent.
- **Unknown keyboards are read-only.**
- **Back up first.** Writing flash always carries some risk; the backup is what makes recovery possible.

## Project layout

| Path | Contents |
|---|---|
| `src/core/` | Protocol, key-map and settings codecs, identification, Firmware+ commands, a simulated keyboard |
| `src/boards/` | One profile per keyboard (USB ids, chip, layout, flash map, case size) |
| `src/three/` | 3D keyboard and the lighting engine |
| `src/pages/`, `src/ui/` | The interface |
| `docs/` | Protocol, lighting, Firmware+ and how to add a keyboard; `docs/research/` holds the detailed analysis notes |
| `firmware-plus/` | Source and build tools for the Firmware+ add-on |

## Status

Verified on a real Hydra 10:
- reading flash and full backups;
- live lighting changes and per-key layouts;
- key-map writes, including the Fn layer;
- Firmware+ v1: status, backlight, Fn lock, switching to wireless.

Checked against the simulated keyboard but not yet on hardware:
- media, mouse and shortcut keys;
- macros, effect colours and the direction flag;
- Firmware+ v2 (emulator only).

## License

MIT. Firmware images are not part of this repository and must not be added to it; `.gitignore` keeps them
out.
