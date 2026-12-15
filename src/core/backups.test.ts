import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compareImages } from './backups';
import { setNormal } from './keymap';
import { parseSettings, patchSettings } from './settings';
import { HYDRA_10 } from '../boards/hydra10';

const FIXTURE = fileURLToPath(new URL('../../firmware-backup/hydra10-full-via-settings-channel.bin', import.meta.url));
const have = existsSync(FIXTURE);
const image = have ? new Uint8Array(readFileSync(FIXTURE)) : new Uint8Array(0x10000);

describe.skipIf(!have)('comparing flash images', () => {
  it('finds a changed key and nothing else', () => {
    const now = new Uint8Array(image);
    now.set(setNormal(image.slice(0xd400, 0xd800), 9, { kind: 'key', usage: 0x05 }), 0xd400);
    const c = compareImages(image, now, HYDRA_10);
    expect(c.sameFirmware).toBe(true);
    expect(c.regions.find((r) => r.name === 'Key map, profile 1')!.bytes).toBeGreaterThan(0);
    expect(c.regions.filter((r) => r.bytes > 0)).toHaveLength(1);
    expect(c.keys).toEqual([expect.objectContaining({ index: 9, profile: 0, layer: 'base', after: 'B' })]);
  });

  it('flags a different firmware build', () => {
    const other = new Uint8Array(image);
    other[0x1234] ^= 0xff;
    expect(compareImages(image, other, HYDRA_10).sameFirmware).toBe(false);
  });

  it('writes several effects in one settings patch', () => {
    const page = image.slice(0xb400, 0xb800);
    const next = patchSettings(page, { effects: [{ effect: 2, colour: 4, speed: 1, brightness: 3 }, { effect: 5, reverse: true }] });
    const s = parseSettings(next)!;
    expect(s.effects[1]).toMatchObject({ colour: 4, speed: 1, brightness: 3 });
    expect(s.effects[4].reverse).toBe(true);
    for (let i = 0; i < 0x200; i++) expect(next[i]).toBe(page[i]); // master half untouched
  });
});
