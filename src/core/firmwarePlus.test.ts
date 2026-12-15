import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { KeyboardLink } from './transport';
import { createSimulatedKeyboard } from './simulator';
import { parsePlusStatus, encodePlusStatus } from './firmwarePlus';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const PLUS = path('../../firmware-plus/hydra10-firmware-plus-real-65536.bin');
const STOCK = path('../../firmware-backup/hydra10-full-via-settings-channel.bin');

describe('Firmware+ status block', () => {
  it('round-trips through encode and parse', () => {
    const st = parsePlusStatus(encodePlusStatus({ battery: 9, charger: true, fnLock: true, channel: 2, winLock: true }))!;
    expect(st.battery).toBe(9);
    expect(st.charger).toBe(true);
    expect(st.fnLock).toBe(true);
    expect(st.channel).toBe(2);
    expect(st.winLock).toBe(true);
  });
  it('rejects blocks without the signature', () => {
    expect(parsePlusStatus(new Uint8Array(32))).toBeNull();
  });
});

describe.skipIf(!existsSync(PLUS) || !existsSync(STOCK))('Firmware+ against the simulator', () => {
  it('is detected only on the patched image', async () => {
    const plus = await KeyboardLink.open([createSimulatedKeyboard(new Uint8Array(readFileSync(PLUS)))]);
    const stock = await KeyboardLink.open([createSimulatedKeyboard(new Uint8Array(readFileSync(STOCK)))]);
    expect(await plus.hasPlus()).toBe(true);
    expect(await stock.hasPlus()).toBe(false);
  });

  it('reads status and runs whitelisted functions only', async () => {
    const sim = createSimulatedKeyboard(new Uint8Array(readFileSync(PLUS)));
    const link = await KeyboardLink.open([sim]);
    const before = await link.plusStatus();
    expect(before.battery).toBe(11);
    await link.plusRun(0x12);
    expect((await link.plusStatus()).fnLock).toBe(!before.fnLock);
    await expect(link.plusRun(0x75)).rejects.toThrow(); // update mode is never sent
    await expect(link.plusRun(0x05)).rejects.toThrow(); // factory reset isn't on the list
    // a normal flash read still works after Firmware+ commands
    const block = await link.readBlock(0xd400);
    expect(block.length).toBe(1024);
  });
});

describe('status from a real Hydra 10 with Firmware+ (wired, charging)', () => {
  const raw = Uint8Array.from('46 2B 01 20 00 00 00 00 05 00 00 00 0C 0C 07 04 04 80 00 12 04 04 01 BF 03 04 00 40 00 10 00 00'.split(' ').map((h) => parseInt(h, 16)));
  it('parses it', () => {
    const s = parsePlusStatus(raw)!;
    expect(s).toMatchObject({ wireless: false, batteryKnown: false, effect: 12, colour: 7, brightness: 4, speed: 4, charger: true, fnLock: false, backlightOff: false });
    expect(s.counters).toEqual({ last: 0x12, executed: 4, accepted: 4, rejected: 1 });
  });
});

describe('Firmware+ v2 frames', () => {
  it('detects the version from the tag', async () => {
    const { plusVersion, isPlusInstalled } = await import('./firmwarePlus');
    expect(plusVersion(new Uint8Array([0x46, 0x57, 0x2b, 0x02]))).toBe(2);
    expect(isPlusInstalled(new Uint8Array([0x46, 0x57, 0x2b, 0x02]))).toBe(true);
    expect(plusVersion(new Uint8Array([0, 0, 0, 0]))).toBe(0);
  });

  it('lays out a frame like the firmware, with the navigation column on 14 and 15', async () => {
    const { buildFrame, encodeFrameReport } = await import('./firmwarePlus');
    const f = buildFrame([{ col: 0, row: 1, rgb: [1, 2, 3] }, { col: 5, row: 5, rgb: [0, 0, 9] }, { col: 14, row: 2, rgb: [7, 7, 7] }]);
    const body = encodeFrameReport(f, { timeout: 4 });
    // report byte = 8 + offset; the body starts at report byte 1
    expect([...body.slice(0, 7)]).toEqual([0x8d, 0, 4, 0x46, 0x2b, 0, 0]);
    expect(body.length).toBe(1031);
    expect(body[11 - 1]).toBe(1);   // Esc red at report byte 11
    expect(body[130 - 1]).toBe(9);  // Space blue at report byte 130
    expect(f[14 * 21 + 6]).toBe(7);
    expect(f[15 * 21 + 6]).toBe(7);
  });

  it('refuses frames on firmware older than v2', async () => {
    const link = await KeyboardLink.open([createSimulatedKeyboard(new Uint8Array(0x10000))]);
    await expect(link.plusFrame(new Uint8Array(357))).rejects.toThrow(/v2/);
  });
});
