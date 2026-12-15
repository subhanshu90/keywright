import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BOARDS, findBoard, boardFor, autoLayout } from './index';
import { analyseFirmware, speaksByk916 } from '../core/identify';
import type { HidLike } from '../core/transport';

const FIXTURE = fileURLToPath(new URL('../../firmware-backup/hydra10-full-via-settings-channel.bin', import.meta.url));
const have = existsSync(FIXTURE);
const image = have ? new Uint8Array(readFileSync(FIXTURE)) : new Uint8Array(0x10000);

describe('board registry', () => {
  it('finds the Hydra 10 by its USB id', () => {
    expect(findBoard(0x258a, 0x0049)?.id).toBe('portronics-hydra-10');
  });
  it('falls back to a read-only generic profile', () => {
    const b = boardFor(0x258a, 0x1234, 'Mystery KB');
    expect(b.verified).toBe(false);
    expect(b.name).toBe('Mystery KB');
  });
  it('every profile is internally consistent', () => {
    for (const b of BOARDS) {
      const ids = new Set(b.layout.keys.map((k) => k.index));
      expect(ids.size).toBe(b.layout.keys.length); // no matrix position used twice
      const rowWidths = [...new Set(b.layout.keys.map((k) => k.y))].map((y) => b.layout.keys.filter((k) => k.y === y).reduce((n, k) => Math.max(n, k.x + k.w), 0));
      for (const w of rowWidths) expect(w).toBeCloseTo(b.layout.width, 5); // rows are flush on the right
      expect(b.model.colourways.length).toBeGreaterThan(0);
      for (const a of [b.flash.settings, b.flash.factory, ...b.flash.profiles]) expect(a % 0x400).toBe(0);
    }
  });
});

describe.skipIf(!have)('identification on the real backup', () => {
  const facts = analyseFirmware(image);
  it('finds the USB ids and strings compiled into the firmware', () => {
    expect(facts.usbDescriptors.map((d) => `${d.vendorId}:${d.productId}`)).toContain('0x258A:0x0049');
    expect(facts.usbDescriptors.map((d) => `${d.vendorId}:${d.productId}`)).toContain('0x0603:0x1020'); // update mode
    expect(facts.strings.map((s) => s.text)).toEqual(expect.arrayContaining(['BY Tech', 'Hydra 10']));
  });
  it('finds the key maps, settings and boot loader', () => {
    expect(facts.keymaps).toEqual(expect.arrayContaining(['0xC800', '0xD400', '0xD800']));
    expect(facts.settings?.valid).toBe(true);
    expect(facts.bootloader.present).toBe(true);
  });
  it('builds a usable layout from the factory key map', () => {
    const l = autoLayout(image.slice(0xc800, 0xcc00));
    expect(l && l.keys.length).toBeGreaterThan(60);
  });
});

describe('protocol detection', () => {
  const dev = (features: number[]) => ({ collections: [{ featureReports: features.map((reportId) => ({ reportId })) }] }) as unknown as HidLike;
  it('needs both vendor feature reports', () => {
    expect(speaksByk916([dev([5, 6])])).toBe(true);
    expect(speaksByk916([dev([5]), dev([6])])).toBe(true);
    expect(speaksByk916([dev([1, 2])])).toBe(false);
  });
});
