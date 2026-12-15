# Firmware+ build tools

Source and tools for the Firmware+ add-on described in [../docs/FIRMWARE-PLUS.md](../docs/FIRMWARE-PLUS.md).
Everything here works on files only and never talks to a keyboard. Firmware images are not in the
repository; bring your own backup.

| File | Purpose |
|---|---|
| `addon.asm` | The add-on in 8051 assembly |
| `fpasm.py` | Small assembler for the instructions the add-on uses; every instruction is decoded again to check it |
| `build_addon.py` | Assembles `addon.asm` into `addon.bin`, `addon.lst` and `patch.json` |
| `patch.json` | Every changed address with its original and new bytes |
| `make_patched.py` | Applies `patch.json` to a backup, refusing if any original byte differs |
| `dis8051.py`, `emu8051.py` | 8051 disassembler and emulator |
| `verify_emu.py` | Emulates stock and patched firmware side by side (boot, reads, every command) |
| `simulate_sinowisp.py` | Simulates what the update tool writes, to check the image form |
| `stack_depth.py`, `diff_report.py`, `disboot.py` | Further checks and listings |

## Use

```
python build_addon.py <stock-image.bin>                    # rebuild addon.bin and patch.json
python make_patched.py <stock-isp-61440.bin> <out.bin>     # patch a backup read by sinowisp
python verify_emu.py <stock-real-65536.bin> <patched-real-65536.bin>
```

`make_patched.py` accepts both image forms: the 61,440-byte read from sinowisp and the 65,536-byte read over
the settings channel. Only the 61,440-byte form may be written back with sinowisp.
