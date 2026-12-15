# Contributing

```
npm install
npm run dev     # http://127.0.0.1:5174
npm test
npm run build
```

WebHID needs Chrome, Edge or Opera. Without a keyboard, **Open a backup** runs a simulated one from a 64 KB
backup file. Put your own backup at `firmware-backup/hydra10-full-via-settings-channel.bin` to run the tests
that check against real data; they are skipped when it isn't there.

- **Adding a keyboard:** [docs/BOARDS.md](docs/BOARDS.md).
- **Never commit firmware images, backups or disassembly listings.** They contain the maker's code. `.gitignore`
  covers the usual names.
- **Writes to a keyboard** go through `src/core/transport.ts`, which only accepts the blocks named in the board
  profile and reads every write back. Keep it that way.
- Describe in the pull request what you tested on a real keyboard and what only in the simulator.
