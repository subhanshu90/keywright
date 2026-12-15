import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readLayout, writeLayout, layoutColour, setLayoutColour, readPalette, setPaletteColour, toDuty, fromDuty, PERKEY_SIZE } from './customLighting';
import { parseSettings, patchSettings } from './settings';
import { KeyboardLink } from './transport';
import { createSimulatedKeyboard } from './simulator';
import { HYDRA_10 } from '../boards/hydra10';
import { gridOf, LightEngine, PRESETS } from '../three/effects';

const FIXTURE = fileURLToPath(new URL('../../firmware-backup/hydra10-full-via-settings-channel.bin', import.meta.url));
const have = existsSync(FIXTURE);
const image = have ? new Uint8Array(readFileSync(FIXTURE)) : new Uint8Array(0x10000);
const blocks = () => [image.slice(0xbc00, 0xc000), image.slice(0xc000, 0xc400)];

describe('screen colours and LED duty', () => {
  it('converts dim channels down, and keeps pure colours', () => {
    expect(toDuty([255, 0, 0])).toEqual([255, 0, 0]);
    expect(toDuty([190, 0, 255])).toEqual([131, 0, 255]); // half red, not three quarters
    expect(toDuty([255, 32, 48])).toEqual([255, 4, 8]);
  });
  it('comes back as the picked colour', () => {
    for (const c of [[190, 0, 255], [255, 72, 0], [40, 90, 130], [255, 255, 255]] as [number, number, number][]) {
      const back = fromDuty(toDuty(c));
      back.forEach((v, i) => expect(Math.abs(v - c[i])).toBeLessThanOrEqual(4));
    }
  });
});

describe('per-key layouts', () => {
  it('round-trips layout 3, which straddles both 1 KB blocks', () => {
    const b = [new Uint8Array(0x400), new Uint8Array(0x400)];
    const layout = new Uint8Array(PERKEY_SIZE).map((_, i) => (i * 7) & 0xff);
    const out = writeLayout(b, 2, layout);
    expect(readLayout(out, 2)).toEqual(layout);
    expect(out[0][0x2f4]).toBe(layout[0]);              // first byte at 0xBEF4
    expect(out[1][0x06d]).toBe(layout[PERKEY_SIZE - 1]); // last byte at 0xC06D
    expect(readLayout(out, 1).every((v) => v === 0)).toBe(true);
  });

  it('stores blue, green, red planes', () => {
    const l = setLayoutColour(new Uint8Array(PERKEY_SIZE), 2, 2, [10, 20, 30]);
    expect([l[44], l[126 + 44], l[252 + 44]]).toEqual([30, 20, 10]);
    expect(layoutColour(l, 2, 2)).toEqual([10, 20, 30]);
  });

  it('the light engine shows a layout instead of an effect', () => {
    const l = setLayoutColour(new Uint8Array(PERKEY_SIZE), 3, 3, [255, 0, 128]);
    const e = new LightEngine();
    e.setLight({ effect: 11, colour: 7, speed: 2, brightness: 4, on: true, custom: l });
    e.advance(0.1);
    const out: [number, number, number] = [0, 0, 0];
    e.read(3, 3, out);
    expect(out[0]).toBeCloseTo(1);
    expect(out[1]).toBe(0);
    expect(out[2]).toBeCloseTo(128 / 255);
  });
});

describe.skipIf(!have)('custom lighting on the real backup', () => {
  it('finds the factory WASD layout in slot 1', () => {
    const l = readLayout(blocks(), 0);
    const lit = HYDRA_10.layout.keys.filter((k) => { const { x, y } = gridOf(k); return layoutColour(l, x, y)[0] > 0; }).map((k) => k.code);
    expect(lit.sort()).toEqual(['KeyA', 'KeyD', 'KeyS', 'KeyW']);
  });

  it('reads the stock palettes, which match the colour presets', () => {
    for (const p of [0, 1]) for (const e of [1, 5, 20]) {
      expect(readPalette(image.slice(0xb800, 0xbc00), p, e)).toEqual(PRESETS.slice(0, 7).map((c) => c.rgb.map((v) => v * 255)));
    }
    const edited = setPaletteColour(image.slice(0xb800, 0xbc00), 1, 2, 3, [1, 2, 3]);
    expect(edited.slice(0x1f8 + 42 + 9, 0x1f8 + 42 + 12)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('selects a per-key layout with its flag, mode and brightness', () => {
    const page = image.slice(0xb400, 0xb800);
    expect(parseSettings(page)!.customBrightness).toEqual([4, 4, 4, 0, 0]); // the firmware's trap: 4 and 5 ship nearly dark
    const next = patchSettings(page, { custom: { slot: 3 }, customBrightness: { slot: 3, brightness: 4 } });
    expect([next[0x20c], next[0x20e]]).toEqual([1, 0x23]);
    expect(next[0x25d + 6] & 0x0f).toBe(4);
    expect(parseSettings(next)!.custom).toEqual({ slot: 3, brightness: 4 });
    // choosing a normal effect leaves per-key mode
    const back = patchSettings(next, { effect: 5 });
    expect(parseSettings(back)!.custom).toBeNull();
    // only the live half changes
    expect(next.slice(0, 0x200)).toEqual(page.slice(0, 0x200));
  });

  it('writes palettes and layouts, and refuses other addresses', async () => {
    const link = await KeyboardLink.open([createSimulatedKeyboard(image)]);
    const pal = await link.readBlock(0xb800);
    pal[21 + 0] = 0x12;
    expect((await link.writeLighting(0xb800, pal))[21]).toBe(0x12);
    const c000 = await link.readBlock(0xc000);
    await expect(link.writeLighting(0xc000, c000)).resolves.toBeTruthy();
    await expect(link.writeLighting(0xc400, c000)).rejects.toThrow();
    await expect(link.writeLighting(0xb400, c000)).rejects.toThrow();
  });
});
