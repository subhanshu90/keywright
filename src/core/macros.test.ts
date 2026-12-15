import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeMacro, encodeMacro, macroSize, slotAddress, slotBlock, type Macro } from './macros';
import { decodeAction, encodeAction } from './keymap';
import { KeyboardLink } from './transport';
import { createSimulatedKeyboard } from './simulator';

const FIXTURE = fileURLToPath(new URL('../../firmware-backup/hydra10-full-via-settings-channel.bin', import.meta.url));
const have = existsSync(FIXTURE);
const image = have ? new Uint8Array(readFileSync(FIXTURE)) : new Uint8Array(0x10000);

describe('macro format', () => {
  it('round-trips a shortcut with short delays', () => {
    const m: Macro = { repeat: 1, steps: [
      { type: 'down', code: 0xe0, delay: 2 }, { type: 'down', code: 0x06, delay: 5 },
      { type: 'up', code: 0x06, delay: 2 }, { type: 'up', code: 0xe0, delay: 0 },
    ] };
    const bytes = encodeMacro(m);
    expect([...bytes.slice(0, 12)]).toEqual([0, 1, 0x02, 0xe0, 0x05, 0x06, 0x82, 0x06, 0x82, 0xe0, 0, 0]);
    expect(decodeMacro(bytes)).toEqual({ ...m, steps: m.steps.map((s) => (s.type === 'up' && s.code === 0xe0 ? { ...s, delay: 2 } : s)) });
  });

  it('never writes a press with no delay (that byte means "long wait")', () => {
    const bytes = encodeMacro({ repeat: 1, steps: [{ type: 'down', code: 0x04, delay: 0 }] });
    expect(bytes[2]).toBe(1);
  });

  it('splits long delays into the long-wait item', () => {
    const bytes = encodeMacro({ repeat: 2, steps: [{ type: 'down', code: 0x04, delay: 1000 }, { type: 'wait', delay: 333 }] });
    // press with 10 counts, then 99 × 10 counts, then a 33 × 10 wait and 3 more counts
    expect([...bytes.slice(0, 18)]).toEqual([0, 2, 10, 0x04, 0, 1, 0, 99, 0, 1, 0, 33, 3, 0, 0, 0, 0, 0]);
    const back = decodeMacro(bytes)!;
    expect(back.steps.reduce((n, s) => n + s.delay, 0)).toBe(1333);
  });

  it('refuses macros that don’t fit or can’t be sent', () => {
    const long: Macro = { repeat: 1, steps: Array.from({ length: 63 }, () => ({ type: 'down' as const, code: 0x04, delay: 1 })) };
    expect(macroSize(long)).toBe(63);
    expect(() => encodeMacro(long)).toThrow();
    expect(() => encodeMacro({ repeat: 1, steps: [{ type: 'down', code: 0xe9, delay: 1 }] })).toThrow(); // a media usage
  });

  it('maps slots to 1 KB blocks', () => {
    expect(slotAddress(31)).toBe(0xdc00 + 31 * 0x80);
    expect(slotBlock(9)).toEqual({ addr: 0xe000, offset: 0x80 });
  });

  it('encodes macro and profile-switch keys', () => {
    expect(encodeAction({ kind: 'macro', slot: 5, mode: 4 })).toEqual([0x10, 0, 4, 5]);
    expect(decodeAction([0x11, 0, 2, 7])).toEqual({ kind: 'macro', slot: 7, mode: 2 });
    expect(encodeAction({ kind: 'profile', op: 'toggle' })).toEqual([0x01, 0, 3, 0]);
    expect(decodeAction([0x01, 0, 0, 1])).toEqual({ kind: 'profile', op: 'p2' });
  });
});

describe.skipIf(!have)('macros on the real backup', () => {
  it('decodes the test macros that ship in flash', () => {
    const slot = (n: number) => image.slice(slotAddress(n), slotAddress(n) + 0x80);
    expect(decodeMacro(slot(0))!.steps.filter((s) => s.type === 'down').map((s) => 'code' in s && s.code)).toEqual([0x3a]); // F1
    expect(decodeMacro(slot(1))!.steps.filter((s) => s.type === 'down').map((s) => 'code' in s && s.code)).toEqual([0xe0, 0x1e]); // Ctrl+1
    for (let n = 0; n < 32; n++) expect(decodeMacro(slot(n))).not.toBeNull();
  });

  it('writes a macro block, verifies it, and refuses anything at 0xEC00', async () => {
    const sim = createSimulatedKeyboard(image);
    const link = await KeyboardLink.open([sim]);
    const block = await link.readBlock(0xe000);
    block.set(encodeMacro({ repeat: 1, steps: [{ type: 'down', code: 0x04, delay: 1 }, { type: 'up', code: 0x04, delay: 0 }] }), 0);
    const written = await link.writeMacros(0xe000, block);
    expect(decodeMacro(written.slice(0, 0x80))!.steps).toHaveLength(2);
    await expect(link.writeMacros(0xec00, block)).rejects.toThrow();
    await expect(link.writeMacros(0xd400, block)).rejects.toThrow(); // a key-map block isn't a macro block
  });
});
