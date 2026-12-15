import { describe, expect, it, beforeEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeProfile, decodeAction, encodeAction, readEntry, setNormal, setFn, diffBlocks, looksLikeKeymap, DUAL_BASE, LAYER_STRIDE, MATRIX_ENTRIES } from './keymap';
import { parseSettings, patchSettings, SETTINGS_ADDR } from './settings';
import { KeyboardLink, parseReply } from './transport';
import { createSimulatedKeyboard, type SimulatedKeyboard } from './simulator';
import { matrixIndex } from './layouts';

// Your own backup in firmware-backup/ (git-ignored, never shipped). Without one these tests are skipped.
const FIXTURE = fileURLToPath(new URL('../../firmware-backup/hydra10-full-via-settings-channel.bin', import.meta.url));
const haveFixture = existsSync(FIXTURE);
const image = haveFixture ? new Uint8Array(readFileSync(FIXTURE)) : new Uint8Array(0x10000);
const block = (addr: number) => image.slice(addr, addr + 0x400);

describe('parseReply', () => {
  const reply = new Uint8Array(1032);
  reply.set([6, 0x84, 0xd4, 0x00, 0x84, 0, 0, 0]);
  reply[8] = 0xaa;
  it('accepts replies with the report ID', () => expect(parseReply(reply, 0x84, 0xd400)[0]).toBe(0xaa));
  it('accepts replies without the report ID', () => expect(parseReply(reply.subarray(1), 0x84, 0xd400)[0]).toBe(0xaa));
  it('rejects a mismatched header', () => expect(() => parseReply(reply, 0x84, 0xd800)).toThrow(/header/));
});

describe.skipIf(!haveFixture)('key map on the real backup', () => {
  const p1 = block(0xd400);
  const keys = decodeProfile(p1);

  it('looks like a key map', () => expect(looksLikeKeymap(p1)).toBe(true));

  it('decodes known keys', () => {
    const tab = keys[matrixIndex(0, 2)];
    expect(tab.normal).toEqual({ kind: 'key', usage: 0x2b });
    expect(tab.fn).toEqual({ kind: 'system', sub: 0x13 });
    expect(keys[matrixIndex(1, 2)].fn).toEqual({ kind: 'system', sub: 0x0c });
    expect(keys[matrixIndex(0, 1)].fn).toEqual({ kind: 'key', usage: 0x35 });
    expect(keys[matrixIndex(0, 5)].normal).toEqual({ kind: 'mod', usage: 0xe0 });
    expect(keys[matrixIndex(0, 5)].fn).toEqual({ kind: 'system', sub: 0x12 });
    expect(keys[matrixIndex(9, 5)].normal).toEqual({ kind: 'fn' });
    expect(keys[matrixIndex(1, 3)].normal).toEqual({ kind: 'key', usage: 0x04 });
  });

  it('decodes the factory Mute key (consumer usage 0xE2) at matrix index 47', () => {
    expect(keys[47].normal).toEqual({ kind: 'media', usage: 0xe2 });
  });

  it('round-trips every entry through decode/encode', () => {
    for (let off = 0; off < 0x400; off += 4) {
      const e = readEntry(p1, off);
      // empty positions are never rewritten; a key the user empties gets a safer code (see TYPE_IGNORED)
      if (e.every((b) => b === 0)) continue;
      expect(encodeAction(decodeAction(e))).toEqual(e);
    }
  });

  it('changes a plain key in place and nowhere else', () => {
    const a = matrixIndex(1, 3);
    const next = setNormal(p1, a, { kind: 'key', usage: 0x05 });
    expect(diffBlocks(p1, next)).toEqual([[a * 4 + 3, 0x04, 0x05]]);
  });

  it('changes a dual key through its slot, leaving the matrix alone', () => {
    const tab = matrixIndex(0, 2);
    const k = keys[tab].dualSlot!;
    const next = setNormal(p1, tab, { kind: 'key', usage: 0x29 });
    const d = diffBlocks(p1, next);
    expect(d).toHaveLength(1);
    expect(d[0][0]).toBe(DUAL_BASE + k * 4 + 3);
    expect(decodeProfile(next)[tab].normal).toEqual({ kind: 'key', usage: 0x29 });
  });

  it('gives a plain key an Fn action by allocating a free slot', () => {
    const h = matrixIndex(6, 3);
    expect(keys[h].dualSlot).toBeNull();
    const next = setFn(p1, h, { kind: 'key', usage: 0x50 });
    const after = decodeProfile(next)[h];
    expect(after.dualSlot).not.toBeNull();
    expect(after.normal).toEqual({ kind: 'key', usage: 0x0b });
    expect(after.fn).toEqual({ kind: 'key', usage: 0x50 });
    const used = decodeProfile(p1).map((x) => x.dualSlot).filter((x) => x !== null);
    expect(used).not.toContain(after.dualSlot);
    expect(looksLikeKeymap(next)).toBe(true);
    // every other key decodes the same
    for (let i = 0; i < MATRIX_ENTRIES; i++) if (i !== h) expect(decodeProfile(next)[i]).toEqual(decodeProfile(p1)[i]);
    expect(next.slice(DUAL_BASE + LAYER_STRIDE * 2)).toEqual(p1.slice(DUAL_BASE + LAYER_STRIDE * 2));
  });
});

describe.skipIf(!haveFixture)('settings on the real backup', () => {
  const page = block(SETTINGS_ADDR);
  it('parses the live record', () => {
    const s = parseSettings(page)!;
    expect(s).not.toBeNull();
    expect(s.effect).toBeGreaterThanOrEqual(1);
    expect(s.effects).toHaveLength(20);
    expect(s.savedWireless).toBe(false);
  });
  it('patches brightness without touching the master half', () => {
    const s = parseSettings(page)!;
    const next = patchSettings(page, { brightness: 2 });
    expect(parseSettings(next)!.effects[s.effect - 1].brightness).toBe(2);
    expect(next.slice(0, 0x200)).toEqual(page.slice(0, 0x200));
  });
  it('rejects out-of-range values', () => {
    expect(() => patchSettings(page, { brightness: 9 })).toThrow();
    expect(() => patchSettings(page, { effect: 21 })).toThrow();
    expect(() => patchSettings(page, { colour: 8 })).toThrow();
  });
});

describe.skipIf(!haveFixture)('KeyboardLink against the simulator', () => {
  let sim: SimulatedKeyboard;
  let link: KeyboardLink;
  beforeEach(async () => {
    sim = createSimulatedKeyboard(image);
    link = await KeyboardLink.open([sim]);
  });

  it('reads flash exactly', async () => {
    expect(await link.readBlock(0xd400)).toEqual(block(0xd400));
  });

  it('applies settings with store + reload and leaves the master half alone', async () => {
    const page = await link.readBlock(SETTINGS_ADDR);
    const next = patchSettings(page, { brightness: 1, winLock: true });
    await link.applySettings(next);
    expect(sim.writes.map((w) => w.cmd)).toEqual([0x09, 0x03]);
    expect(sim.reloads).toBe(1);
    expect(sim.flash.slice(SETTINGS_ADDR, SETTINGS_ADDR + 0x400)).toEqual(next);
  });

  it('refuses to change the master half', async () => {
    const page = await link.readBlock(SETTINGS_ADDR);
    const bad = new Uint8Array(page);
    bad[0x10] ^= 1;
    await expect(link.applySettings(bad)).rejects.toThrow(/master/);
    expect(sim.writes).toHaveLength(0);
  });

  it('refuses a settings page without its signature', async () => {
    const bad = new Uint8Array(await link.readBlock(SETTINGS_ADDR));
    bad[0x206] = 0;
    await expect(link.applySettings(bad)).rejects.toThrow(/signature/);
  });

  it('writes a key map and verifies it', async () => {
    const p1 = await link.readBlock(0xd400);
    const next = setNormal(p1, matrixIndex(1, 3), { kind: 'key', usage: 0x05 });
    await link.writeKeymap(0xd400, next);
    expect(sim.flash.slice(0xd400, 0xd800)).toEqual(next);
  });

  it('refuses key-map writes outside the allow-list or with junk', async () => {
    const p1 = await link.readBlock(0xd400);
    await expect(link.writeKeymap(0xc800, p1)).rejects.toThrow(/not a writable/);
    await expect(link.writeKeymap(0xb400, p1)).rejects.toThrow(/not a writable/);
    await expect(link.writeKeymap(0xd400, new Uint8Array(0x400))).rejects.toThrow(/valid key map/);
    expect(sim.writes).toHaveLength(0);
  });

  it('delivers onboard change notifications', async () => {
    const got: number[][] = [];
    link.onNotify((n) => got.push([n.type, n.sub, n.code]));
    sim.emitNotification(0x0c, 0x01, 0);
    expect(got).toEqual([[0x0c, 0x01, 0]]);
  });

  it('keeps unknown boards read-only', async () => {
    const other = await KeyboardLink.open([createSimulatedKeyboard(image, { productId: 0x1234 })]);
    const page = await other.readBlock(SETTINGS_ADDR);
    await expect(other.applySettings(page)).rejects.toThrow(/verified/);
  });
});

describe('action encodings from the dispatcher table', () => {
  const cases: [Parameters<typeof encodeAction>[0], number[]][] = [
    [{ kind: 'media', usage: 0xe9 }, [0x04, 0, 0x00, 0xe9]],
    [{ kind: 'media', usage: 0x192 }, [0x04, 0, 0x01, 0x92]],
    [{ kind: 'power', bits: 0x02 }, [0x0f, 0, 0, 0x02]],
    [{ kind: 'mouse', op: 0, code: 0xf1 }, [0x07, 0, 0, 0xf1]],
    [{ kind: 'mouse', op: 3, code: 0xf7 }, [0x07, 0, 0x03, 0xf7]],
    [{ kind: 'key', usage: 0x06, mods: 0x01 }, [0x00, 0, 0x01, 0x06]],
  ];
  it.each(cases)('%o encodes as expected and decodes back', (action, bytes) => {
    expect(encodeAction(action)).toEqual(bytes);
    expect(decodeAction(bytes as [number, number, number, number])).toEqual(action);
  });
  it('keeps plain keys without a modifier field', () => {
    expect(decodeAction([0, 0, 0, 0x04])).toEqual({ kind: 'key', usage: 0x04 });
  });
});

describe('a key set to nothing', () => {
  it('is written as a type the firmware drops, never as code 0', () => {
    const block = new Uint8Array(0x400);
    block.set([0x00, 0, 0, 0x04], 9 * 4);
    const plain = setNormal(block, 9, { kind: 'none' });
    expect([...plain.slice(36, 40)]).toEqual([0x13, 0, 0, 0]);
    expect(decodeProfile(plain)[9].normal).toEqual({ kind: 'none' });
    // the factory's own empty positions still read as empty
    expect(decodeProfile(block)[10].normal).toEqual({ kind: 'none' });
    // clearing an Fn action goes into the key's Fn slot the same way
    const dual = setFn(setFn(block, 9, { kind: 'key', usage: 0x05 }), 9, { kind: 'none' });
    expect(decodeProfile(dual)[9].fn).toEqual({ kind: 'none' });
    expect([...dual.slice(0x2d0, 0x2d4)]).toEqual([0x13, 0, 0, 0]);
  });
});
