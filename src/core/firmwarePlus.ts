// Firmware+ : a small opt-in add-on (449 bytes at 0xB000) that adds two vendor commands to the stock firmware.
//   GET status:  SET feature 5 [8A 00 00 00 00], then GET feature 6 (1032 bytes)
//                reply [06 8A hi lo 8A 00 00 00] + a 32-byte status block (layout below) + zeros
//   run:         SET feature 5 [8B sub 00 00 00]: queues a system function the main loop runs exactly as the Fn key does
// Detection: flash 0xB000 starts with "FW+" 01 (read with the normal 0x84 read). Stock firmware never sees 8A/8B.
// Design, hooks and emulator checks: firmware-plus/ (addon.asm, diff-report.txt, verify_emu.log).

export const PLUS_ADDR = 0xb000;
export const PLUS_STATUS = 0x8a;
export const PLUS_RUN = 0x8b;
/** system functions the add-on accepts (anything else is counted as rejected and ignored) */
export const PLUS_SUBS = [0x01, 0x09, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x12, 0x13] as const;

/** Firmware+ version from the tag at 0xB000 ("FW+" then the version), or 0 when it isn't installed. */
export const plusVersion = (block: Uint8Array) => (block[0] === 0x46 && block[1] === 0x57 && block[2] === 0x2b ? block[3] : 0);
export const isPlusInstalled = (block: Uint8Array) => plusVersion(block) >= 1;

// ---------------------------------------------------------------- v2: the PC paints the LEDs directly

/** v2 command: SET feature 6 carrying a frame, or SET feature 5 to leave direct mode. */
export const PLUS_DIRECT = 0x8d;
/** One frame: 17 LED channels (= matrix columns) × 7 rows × R, G, B, the firmware's own frame buffer layout. */
export const FRAME_SIZE = 357;
export const frameOffset = (col: number, row: number) => col * 21 + row * 3;

/** A frame from per-key colours. The navigation column goes to channel 14 and 15 until the board shows which is right. */
export function buildFrame(keys: { col: number; row: number; rgb: [number, number, number] }[]): Uint8Array {
  const f = new Uint8Array(FRAME_SIZE);
  for (const { col, row, rgb } of keys) {
    if (row < 0 || row > 5 || col < 0 || col > 16) continue;
    f.set(rgb, frameOffset(col, row));
    if (col === 14) f.set(rgb, frameOffset(15, row));
  }
  return f;
}

/**
 * The body of the 1032-byte feature report 6 (report id excluded): 8D, flags, timeout, "F+", 0, 0, frame, zeros.
 * flags bit 0 = raw (skip the user's brightness). timeout counts 128-tick periods (about 63 ms); 0 = about 2 s.
 */
export function encodeFrameReport(frame: Uint8Array, opts: { raw?: boolean; timeout?: number } = {}): Uint8Array<ArrayBuffer> {
  if (frame.length !== FRAME_SIZE) throw new Error(`A frame is ${FRAME_SIZE} bytes`);
  const t = opts.timeout ?? 0;
  if (!Number.isInteger(t) || t < 0 || t > 255) throw new Error('Timeout must be 0-255');
  const body = new Uint8Array(new ArrayBuffer(1031));
  body.set([PLUS_DIRECT, opts.raw ? 1 : 0, t, 0x46, 0x2b, 0, 0]);
  body.set(frame, 7);
  return body;
}

export type LinkState = 'idle' | 'pairing' | 'searching' | 'connected';

export interface PlusStatus {
  /** false while wired: the level is only reported in wireless mode */
  batteryKnown: boolean;
  /** v2: non-zero while the PC drives the LEDs */
  direct: number;
  /** v2: complete frames received, mod 256 */
  frames: number;
  /** 0-15 as reported by the wireless chip (scale inferred) */
  battery: number;
  linkState: LinkState;
  /** saved wireless channel: 0 = 2.4 GHz, 1-3 = Bluetooth */
  channel: number;
  wireless: boolean;
  capsLock: boolean;
  winLock: boolean;
  keyLock: boolean;
  fnLock: boolean;
  backlightOff: boolean;
  /** charger input present (inferred from SFR F8.5) */
  charger: boolean;
  /** second charge line (F8.7): green vs blue on the space-bar LED; meaning not proven */
  chargeLine: boolean;
  pairing: boolean;
  profile: number;
  effect: number;
  colour: number;
  brightness: number;
  speed: number;
  counters: { executed: number; accepted: number; rejected: number; last: number };
  raw: Uint8Array;
}

const LINK: LinkState[] = ['idle', 'pairing', 'searching', 'connected'];

/** Parses the 32-byte status block (the first bytes of the 0x8A reply's data). */
export function parsePlusStatus(b: Uint8Array): PlusStatus | null {
  if (b[0] !== 0x46 || b[1] !== 0x2b || b[2] !== 0x01 || b[3] !== 0x20) return null;
  const f = b[0x18];
  return {
    battery: b[0x04] & 0x0f,
    // seen on a Hydra 10: the wireless chip leaves the level at 0 while the keyboard is wired
    batteryKnown: !!(b[0x04] & 0x0f) || !!b[0x07],
    linkState: LINK[b[0x05] & 3],
    channel: b[0x06] & 3,
    wireless: !!b[0x07],
    capsLock: !!(b[0x08] & 0x02),
    winLock: !!b[0x09],
    keyLock: !!b[0x0a],
    profile: b[0x0b],
    effect: b[0x0c],
    colour: b[0x0e],
    brightness: b[0x0f],
    speed: b[0x10],
    charger: !!(f & 0x01),
    chargeLine: !!(f & 0x02),
    backlightOff: !!(f & 0x04),
    fnLock: !!(f & 0x08),
    pairing: !!(f & 0x80),
    counters: { last: b[0x13], executed: b[0x14], accepted: b[0x15], rejected: b[0x16] },
    // v2 only (always 0 on v1): direct mode timeout in force, frames received
    direct: b[0x1e],
    frames: b[0x1f],
    raw: b.slice(0, 32),
  };
}

/** Builds a status block (used by the simulator). */
export function encodePlusStatus(s: Partial<PlusStatus> & { battery: number }): Uint8Array {
  const b = new Uint8Array(32);
  b.set([0x46, 0x2b, 0x01, 0x20]);
  b[0x04] = s.battery & 0x0f;
  b[0x05] = LINK.indexOf(s.linkState ?? 'idle') | ((s.channel ?? 0) << 2);
  b[0x06] = s.channel ?? 0;
  b[0x07] = s.wireless ? 1 : 0;
  b[0x08] = s.capsLock ? 2 : 0;
  b[0x09] = s.winLock ? 1 : 0;
  b[0x0a] = s.keyLock ? 1 : 0;
  b[0x0b] = s.profile ?? 0;
  b[0x0c] = s.effect ?? 1;
  b[0x0e] = s.colour ?? 0;
  b[0x0f] = s.brightness ?? 4;
  b[0x10] = s.speed ?? 2;
  b[0x13] = s.counters?.last ?? 0;
  b[0x14] = s.counters?.executed ?? 0;
  b[0x15] = s.counters?.accepted ?? 0;
  b[0x16] = s.counters?.rejected ?? 0;
  b[0x18] = (s.charger ? 1 : 0) | (s.chargeLine ? 2 : 0) | (s.backlightOff ? 4 : 0) | (s.fnLock ? 8 : 0) | (s.winLock ? 0x10 : 0) | (s.pairing ? 0x80 : 0);
  return b;
}
