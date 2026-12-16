import { describe, expect, it } from 'vitest';
import { KeyboardLink, UnknownReplyError, parseReply } from './transport';
import { createSimulatedKeyboard } from './simulator';
import { buildReport } from './identify';

/** Just enough flash to be recognised: the live settings signature and a marker in the key map. */
function flash(signed = true) {
  const f = new Uint8Array(0x10000);
  if (signed) f.set([0x5a, 0xa5], 0xb606);
  f.set([1, 2, 3, 4], 0xd400);
  return f;
}
const open = (reply: 'stock' | 'echo' | 'unknown', signed = true) => {
  const sim = createSimulatedKeyboard(flash(signed), { reply });
  return KeyboardLink.open([sim]).then((link) => ({ sim, link }));
};

describe('keyboards that answer in another form', () => {
  it('reads the header seen on a second Hydra 10', () => {
    const reply = new Uint8Array(1032);
    reply.set([0x05, 0x84, 0xb4, 0x00, 0x00, 0x00, 0x06, 0x00, 0xaa]);
    expect(parseReply(reply, 0x84, 0xb400)[0]).toBe(0xaa);
    expect(() => parseReply(reply, 0x84, 0xd400)).toThrow(/header/);
    expect(() => parseReply(reply.subarray(0, 8), 0x84, 0xb400)).toThrow(/too short/);
  });

  it('leaves a keyboard with the usual form as it was', async () => {
    const { link } = await open('stock');
    await link.check();
    expect(link.echoes).toBe(false);
    expect(link.info.verified).toBe(true);
    expect(link.board.firmwarePlus).toBeTruthy();
  });

  it('opens the echo form read-only, with no Firmware+', async () => {
    const { sim, link } = await open('echo');
    await link.check();
    expect(link.info.verified).toBe(false);
    expect(link.board.firmwarePlus).toBeUndefined();
    const map = await link.readBlock(0xd400);
    expect([...map.subarray(0, 4)]).toEqual([1, 2, 3, 4]);
    await expect(link.writeKeymap(0xd400, map)).rejects.toThrow(/verified/);
    await expect(link.applySettings(await link.readBlock(0xb400))).rejects.toThrow(/verified/);
    expect(sim.writes).toEqual([]);
  });

  it('refuses the echo form when the data behind it is not recognisable', async () => {
    const { link } = await open('echo', false);
    await expect(link.check()).rejects.toBeInstanceOf(UnknownReplyError);
  });

  it('turns an unknown form into a report, without writing', async () => {
    const { sim, link } = await open('unknown');
    const err = await link.check().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnknownReplyError);
    const { samples } = err as UnknownReplyError;
    expect(samples.map((s) => `${s.address}+${s.waitMs}`)).toEqual(['0xB400+0', '0xB400+60', '0xD400+0', '0xD400+60']);
    expect(samples[0].replies[0]).toMatch(/^1032 bytes: 05 00 00/);
    const report = buildReport([sim], { replies: samples });
    expect(report.replies).toBe(samples);
    expect(report.notes.join(' ')).toMatch(/unknown form/);
    expect(sim.writes).toEqual([]);
  });
});
