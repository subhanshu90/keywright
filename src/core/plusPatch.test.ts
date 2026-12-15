import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyPatch, patchState, toIspForm, ISP_SIZE } from './plusPatch';

const file = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const load = (rel: string) => new Uint8Array(readFileSync(file(rel)));
const REAL = '../../firmware-plus/stock-copy-real-65536.bin';
const ISP = '../../firmware-plus/stock-copy-isp-61440.bin';
const PLUS = '../../firmware-plus/hydra10-firmware-plus-isp-61440.bin';
const have = [REAL, ISP, PLUS].every((f) => existsSync(file(f)));

describe('Firmware+ patching', () => {
  it('refuses images that aren’t a full BYK916 read, or run another firmware', () => {
    expect(() => toIspForm(new Uint8Array(0x10000))).toThrow();
    expect(() => toIspForm(new Uint8Array(ISP_SIZE))).toThrow();
    const other = new Uint8Array(ISP_SIZE).fill(0xaa);
    expect(patchState(other)).toBe('unknown');
    expect(() => applyPatch(other, 'patched')).toThrow(/different firmware/);
  });
});

describe.skipIf(!have)('Firmware+ patching on a real backup', () => {
  it('turns a settings-channel read into the form the update tool writes', () => {
    const isp = toIspForm(load(REAL));
    const want = load(ISP);
    const diff = [...isp.keys()].filter((i) => isp[i] !== want[i]);
    // only saved settings differ: the two reads were taken at different times
    expect(diff.every((i) => i >= 0xb400 && i < 0xb800)).toBe(true);
    expect([...isp.slice(0, 3)]).toEqual([0x02, 0x00, 0x66]);
  });

  it('builds exactly the image checked in the emulator and on the keyboard, and takes it out again', () => {
    const stock = load(ISP);
    const plus = applyPatch(stock, 'patched');
    expect(createHash('md5').update(plus).digest('hex')).toBe('86e0c6658c6b5550ab6569c956070639');
    expect(plus).toEqual(load(PLUS));
    expect(patchState(plus)).toBe('patched');
    expect(applyPatch(plus, 'stock')).toEqual(stock);
    expect(applyPatch(plus, 'patched')).toEqual(plus);
  });
});
