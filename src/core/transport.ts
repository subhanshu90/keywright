// Talks to BYK916 keyboards through the stock firmware's vendor feature reports.
//   report 5 (6 bytes):    [cmd, hi, lo, 0, 0]
//   report 6 (1032 bytes): read reply  [06, cmd, hi, lo, cmd, 0, 0, 0] + 1024 bytes of flash
//                          (one firmware version starts it with the 8-byte command it was sent instead)
//                          write body  [06, cmd, hi, lo, 0, 0, 0, 0]  + 1024 bytes
// Reads: 0x83-0x89 (any address). Writes: 0x09 programs the full 1 KB (no reload); 0x03 programs only
// the first 512 bytes and makes the firmware reload settings. The firmware itself only lets the host
// program 0xB400-0xEFFF; this layer narrows that to an allow-list. 0x75 (update mode) is never sent.
import { BLOCK_SIZE, looksLikeKeymap } from './keymap';
import { LIVE_HALF, hasSignature } from './settings';
import { boardFor, type BoardProfile } from '../boards';
import { PLUS_ADDR, PLUS_DIRECT, PLUS_RUN, PLUS_STATUS, PLUS_SUBS, encodeFrameReport, isPlusInstalled, parsePlusStatus, plusVersion, type PlusStatus } from './firmwarePlus';

export const READ_CMDS = [0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89] as const;
const READ = 0x84;
const STORE = 0x09;
const RELOAD = 0x03;
const REPORT_CMD = 5;
const REPORT_DATA = 6;
const REPORT_NOTIFY = 3;
const HEADER = 8;

export interface HidLike {
  vendorId: number;
  productId: number;
  productName: string;
  opened: boolean;
  collections: HIDCollectionInfo[];
  open(): Promise<void>;
  close(): Promise<void>;
  sendFeatureReport(reportId: number, data: BufferSource): Promise<void>;
  receiveFeatureReport(reportId: number): Promise<DataView>;
  addEventListener(type: 'inputreport', listener: (e: HIDInputReportEvent) => void): void;
  removeEventListener(type: 'inputreport', listener: (e: HIDInputReportEvent) => void): void;
}

export type WritableRegion = 'settings' | 'keymap' | 'macros' | 'lighting';

export interface TraceEntry {
  at: number;
  dir: 'read' | 'write';
  cmd: number;
  addr: number;
  ok: boolean;
  note: string;
}

export interface Notification { type: number; sub: number; code: number }

/** The user picked the keyboard, but the computer refused to let the browser open it. */
export class BlockedError extends Error {
  readonly device: { vendorId: number; productId: number };
  constructor(d: { vendorId: number; productId: number }, cause: unknown) {
    super('The computer did not let the browser open the keyboard', { cause });
    this.name = 'BlockedError';
    this.device = { vendorId: d.vendorId, productId: d.productId };
  }
}

/** The keyboard answered, but not in a form this app knows. */
export class BadReplyError extends Error {}

/** What the keyboard sent back for a few harmless reads: enough to add support, without copying its contents. */
export interface ReplySample { address: string; waitMs: number; replies: string[] }

/** Thrown when a keyboard can't be read at all, with samples of its answers for a report. */
export class UnknownReplyError extends Error {
  readonly samples: ReplySample[];
  constructor(samples: ReplySample[]) {
    super('The keyboard answers in a form this app doesn’t know yet');
    this.name = 'UnknownReplyError';
    this.samples = samples;
  }
}

const hex = (n: number, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');

const isEcho = (reply: Uint8Array) => reply[0] === REPORT_CMD;

export function parseReply(bytes: Uint8Array, cmd: number, addr: number): Uint8Array {
  const hi = addr >> 8;
  const lo = addr & 0xff;
  let start: number;
  if (bytes[0] === REPORT_DATA && bytes[1] === cmd && bytes[2] === hi && bytes[3] === lo) start = HEADER;
  else if (bytes[0] === cmd && bytes[1] === hi && bytes[2] === lo) start = HEADER - 1;
  // another firmware version sends the command back as the header; see KeyboardLink.check
  else if (isEcho(bytes) && bytes[1] === cmd && bytes[2] === hi && bytes[3] === lo) start = HEADER;
  else throw new BadReplyError(`Unexpected reply header ${[...bytes.slice(0, 8)].map((b) => hex(b)).join(' ')}`);
  if (bytes.length < start + BLOCK_SIZE) throw new BadReplyError(`Reply too short (${bytes.length} bytes)`);
  return bytes.slice(start, start + BLOCK_SIZE);
}

const hasFeature = (d: HidLike, id: number) =>
  d.collections.some((c) => (c.featureReports ?? []).some((r) => r.reportId === id));
const hasInput = (d: HidLike, id: number) =>
  d.collections.some((c) => (c.inputReports ?? []).some((r) => r.reportId === id));

export class KeyboardLink {
  /** everything known about this keyboard model (src/boards) */
  board: BoardProfile;
  /** it answers with the command as the header: a firmware version nobody has checked writing on */
  echoes = false;
  readonly id: string;
  /** blocks this layer will ever write, taken from the board's flash map */
  private readonly writable: Record<number, WritableRegion>;
  trace: (e: TraceEntry) => void = () => {};
  private tail: Promise<unknown> = Promise.resolve();
  private notifyListeners = new Set<(n: Notification) => void>();
  private readonly cmdDev: HidLike;
  private readonly dataDev: HidLike;
  private readonly allDevs: HidLike[];

  private constructor(cmdDev: HidLike, dataDev: HidLike, all: HidLike[]) {
    this.cmdDev = cmdDev;
    this.dataDev = dataDev;
    this.allDevs = all;
    this.id = `${hex(cmdDev.vendorId, 4)}:${hex(cmdDev.productId, 4)}`.toLowerCase();
    this.board = boardFor(cmdDev.vendorId, cmdDev.productId, cmdDev.productName);
    const f = this.board.flash;
    this.writable = { [f.settings]: 'settings', [f.profiles[0]]: 'keymap', [f.profiles[1]]: 'keymap' };
    // writing at 0xEC00 or above would erase the start-up stub at 0xEFFB, whatever a profile says
    for (const a of f.macros ?? []) if (a >= 0xdc00 && a < 0xec00) this.writable[a] = 'macros';
    for (const a of [f.palettes, ...(f.perKey ?? [])]) if (a !== undefined && a >= 0xb800 && a < 0xc400) this.writable[a] = 'lighting';
    for (const d of all) if (hasInput(d, REPORT_NOTIFY)) d.addEventListener('inputreport', this.onInput);
  }

  static async open(devices: HidLike[]): Promise<KeyboardLink> {
    const both = devices.find((d) => hasFeature(d, REPORT_CMD) && hasFeature(d, REPORT_DATA));
    const cmd = both ?? devices.find((d) => hasFeature(d, REPORT_CMD));
    const data = both ?? devices.find((d) => hasFeature(d, REPORT_DATA));
    if (!cmd || !data) throw new Error('This keyboard does not expose the BYK916 settings reports');
    const needed = new Set([cmd, data]);
    try {
      for (const d of needed) if (!d.opened) await d.open();
    } catch (err) {
      throw (err as Error).name === 'NotAllowedError' ? new BlockedError(cmd, err) : err;
    }
    // the typing interface isn't needed for settings, and some systems guard it more strictly
    for (const d of new Set(devices)) if (!needed.has(d) && !d.opened) await d.open().catch(() => {});
    return new KeyboardLink(cmd, data, devices);
  }

  /**
   * The first read. Keyboards that answer in the other known form are opened read-only, and only when the data
   * behind that header is recognisable. Anything else throws UnknownReplyError.
   */
  async check(): Promise<void> {
    let page: Uint8Array;
    try {
      page = await this.readBlock(this.board.flash.settings);
    } catch (err) {
      throw err instanceof BadReplyError ? new UnknownReplyError(await this.sampleReplies()) : err;
    }
    if (!this.echoes) return;
    if (!hasSignature(page, LIVE_HALF + 0x06)) throw new UnknownReplyError(await this.sampleReplies());
    this.board = { ...this.board, verified: false, firmwarePlus: undefined };
  }

  /** Reads the settings page and the first key map twice each and keeps only the length and first bytes. */
  sampleReplies(): Promise<ReplySample[]> {
    return this.serial(async () => {
      const out: ReplySample[] = [];
      for (const addr of [this.board.flash.settings, this.board.flash.profiles[0]]) for (const waitMs of [0, 60]) {
        const replies: string[] = [];
        try {
          await this.cmdDev.sendFeatureReport(REPORT_CMD, new Uint8Array([READ, addr >> 8, addr & 0xff, 0, 0]));
          await new Promise((r) => setTimeout(r, waitMs));
          for (let i = 0; i < 2; i++) {
            const v = await this.dataDev.receiveFeatureReport(REPORT_DATA);
            const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
            replies.push(`${b.length} bytes: ${[...b.subarray(0, 40)].map((x) => hex(x)).join(' ')}`);
          }
        } catch (err) {
          replies.push(String(err));
        }
        out.push({ address: `0x${hex(addr, 4)}`, waitMs, replies });
      }
      return out;
    });
  }

  get name() { return this.board.name; }
  /** short form of the board's flash map and trust level */
  get info() {
    return { name: this.board.name, verified: this.board.verified, profiles: this.board.flash.profiles, factory: this.board.flash.factory, settings: this.board.flash.settings };
  }
  get hid() { return this.cmdDev; }
  /** every HID interface of this keyboard that the browser opened */
  get devices(): readonly HidLike[] { return this.allDevs; }
  owns(d: HidLike) { return this.allDevs.includes(d); }

  async close() {
    for (const d of this.allDevs) d.removeEventListener('inputreport', this.onInput);
    for (const d of new Set(this.allDevs)) if (d.opened) await d.close().catch(() => {});
  }

  /** Onboard setting changes (Fn shortcuts) arrive as vendor input report 3. */
  onNotify(fn: (n: Notification) => void) {
    this.notifyListeners.add(fn);
    return () => this.notifyListeners.delete(fn);
  }

  private onInput = (e: HIDInputReportEvent) => {
    if (e.reportId !== REPORT_NOTIFY) return;
    const d = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    const n = { type: d[0], sub: d[1], code: d[2] };
    this.notifyListeners.forEach((fn) => fn(n));
  };

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.catch(() => {});
    return run;
  }

  readBlock(addr: number, cmd: number = READ): Promise<Uint8Array> {
    if (!(READ_CMDS as readonly number[]).includes(cmd)) return Promise.reject(new Error(`0x${hex(cmd)} is not a read command`));
    if (addr < 0 || addr > 0xfc00 || addr % 1 !== 0) return Promise.reject(new Error('Address out of range'));
    return this.serial(async () => {
      let lastErr: unknown;
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          await this.cmdDev.sendFeatureReport(REPORT_CMD, new Uint8Array([cmd, addr >> 8, addr & 0xff, 0, 0]));
          const view = await this.dataDev.receiveFeatureReport(REPORT_DATA);
          const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
          const data = parseReply(bytes, cmd, addr);
          if (isEcho(bytes)) this.echoes = true;
          this.trace({ at: Date.now(), dir: 'read', cmd, addr, ok: true, note: attempt > 1 ? `retry ${attempt}` : 'ok' });
          return data;
        } catch (err) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 20 * attempt));
        }
      }
      this.trace({ at: Date.now(), dir: 'read', cmd, addr, ok: false, note: String(lastErr) });
      throw lastErr;
    });
  }

  async readRange(from: number, to: number, onProgress?: (f: number) => void): Promise<Uint8Array> {
    const out = new Uint8Array(to - from);
    for (let a = from; a < to; a += BLOCK_SIZE) {
      const b = await this.readBlock(a);
      out.set(b.subarray(0, Math.min(BLOCK_SIZE, to - a)), a - from);
      onProgress?.((a + BLOCK_SIZE - from) / (to - from));
    }
    return out;
  }

  // ---------------------------------------------------------------- Firmware+

  /** True when the Firmware+ add-on is in flash (a plain read of 0xB000; safe on stock firmware). */
  async hasPlus(): Promise<boolean> {
    return isPlusInstalled(await this.readBlock(PLUS_ADDR));
  }

  /** Firmware+ version in flash, 0 when not installed. */
  async plusVersion(): Promise<number> {
    return plusVersion(await this.readBlock(PLUS_ADDR));
  }

  /**
   * Firmware+ v2: show a frame on the LEDs. The keyboard goes back to its own effect when frames stop for the
   * timeout (about 2 s by default), so keep sending. Never call on stock firmware or v1: there this report is an
   * unknown write that pauses the LEDs and clobbers the settings-save buffer.
   */
  plusFrame(frame: Uint8Array, opts: { raw?: boolean; timeout?: number } = {}): Promise<void> {
    if (this.plusVer < 2) return Promise.reject(new Error('Live lighting needs Firmware+ v2'));
    const body = encodeFrameReport(frame, opts);
    return this.serial(async () => { await this.dataDev.sendFeatureReport(REPORT_DATA, body); });
  }

  /** Firmware+ v2: hand the LEDs back to the keyboard's own effect now. */
  plusLeaveDirect(): Promise<void> {
    if (this.plusVer < 2) return Promise.resolve();
    return this.serial(async () => { await this.cmdDev.sendFeatureReport(REPORT_CMD, new Uint8Array([PLUS_DIRECT, 0, 0, 0, 0])); });
  }

  /** Set once by the app after reading the tag, so frames can never go to firmware that doesn't expect them. */
  plusVer = 0;

  /** Live status from Firmware+. Only call after hasPlus(): stock firmware doesn't answer 0x8A properly. */
  plusStatus(): Promise<PlusStatus> {
    return this.serial(async () => {
      await this.cmdDev.sendFeatureReport(REPORT_CMD, new Uint8Array([PLUS_STATUS, 0, 0, 0, 0]));
      const view = await this.dataDev.receiveFeatureReport(REPORT_DATA);
      const data = parseReply(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), PLUS_STATUS, 0);
      const st = parsePlusStatus(data);
      if (!st) throw new Error('Firmware+ status block not recognised');
      return st;
    });
  }

  /** Ask Firmware+ to run a system function (as if its Fn shortcut was pressed). */
  plusRun(sub: number): Promise<void> {
    if (!(PLUS_SUBS as readonly number[]).includes(sub)) return Promise.reject(new Error(`0x${hex(sub)} is not a function Firmware+ accepts`));
    return this.serial(async () => {
      await this.cmdDev.sendFeatureReport(REPORT_CMD, new Uint8Array([PLUS_RUN, sub, 0, 0, 0]));
      this.trace({ at: Date.now(), dir: 'write', cmd: PLUS_RUN, addr: sub, ok: true, note: 'run system function' });
    });
  }

  private sendWrite(cmd: number, addr: number, data: Uint8Array) {
    return this.serial(async () => {
      await this.cmdDev.sendFeatureReport(REPORT_CMD, new Uint8Array([cmd, addr >> 8, addr & 0xff, 0, 0]));
      const body = new Uint8Array(HEADER - 1 + BLOCK_SIZE);
      body.set([cmd, addr >> 8, addr & 0xff, 0, 0, 0, 0]);
      body.set(data, HEADER - 1);
      await this.dataDev.sendFeatureReport(REPORT_DATA, body);
      this.trace({ at: Date.now(), dir: 'write', cmd, addr, ok: true, note: cmd === RELOAD ? 'reload' : 'store' });
    });
  }

  private async verify(addr: number, expected: Uint8Array, what: string) {
    const got = await this.readBlock(addr);
    for (let i = 0; i < BLOCK_SIZE; i++) {
      if (got[i] !== expected[i]) throw new Error(`${what}: flash differs at 0x${hex(addr + i, 4)} after writing`);
    }
    return got;
  }

  private guard(addr: number, data: Uint8Array, region: WritableRegion) {
    if (!this.info.verified) throw new Error('Writing is only enabled on verified keyboards');
    if (this.writable[addr] !== region) throw new Error(`0x${hex(addr, 4)} is not a writable ${region} block`);
    if (data.length !== BLOCK_SIZE) throw new Error('Blocks are exactly 1024 bytes');
  }

  /** Write the settings page and apply it live (store with 0x09, then reload with 0x03). */
  async applySettings(next: Uint8Array): Promise<Uint8Array> {
    const SETTINGS_ADDR = this.board.flash.settings;
    this.guard(SETTINGS_ADDR, next, 'settings');
    const current = await this.readBlock(SETTINGS_ADDR);
    const at = LIVE_HALF + 0x06;
    if (!hasSignature(current, at) || !hasSignature(next, at)) throw new Error('Settings signature missing; refusing to write');
    for (let i = 0; i < LIVE_HALF; i++) {
      if (current[i] !== next[i]) throw new Error(`Refusing to change the factory master copy (offset 0x${hex(i, 3)})`);
    }
    await this.sendWrite(STORE, SETTINGS_ADDR, next);
    await new Promise((r) => setTimeout(r, 150));
    const stored = await this.verify(SETTINGS_ADDR, next, 'Store');
    await this.sendWrite(RELOAD, SETTINGS_ADDR, stored);
    await new Promise((r) => setTimeout(r, 300));
    return this.verify(SETTINGS_ADDR, next, 'Reload');
  }

  /** Write a block of on-board macros (8 slots). The firmware reads macros from flash when one starts. */
  async writeMacros(addr: number, next: Uint8Array): Promise<Uint8Array> {
    this.guard(addr, next, 'macros');
    await this.sendWrite(STORE, addr, next);
    await new Promise((r) => setTimeout(r, 150));
    return this.verify(addr, next, 'Macros');
  }

  /** Write an effect-palette or per-key colour block. The firmware reads both from flash as it draws. */
  async writeLighting(addr: number, next: Uint8Array): Promise<Uint8Array> {
    this.guard(addr, next, 'lighting');
    await this.sendWrite(STORE, addr, next);
    await new Promise((r) => setTimeout(r, 150));
    return this.verify(addr, next, 'Lighting');
  }

  /** Write a key-map profile block. The firmware reads key maps straight from flash, so it applies at once. */
  async writeKeymap(addr: number, next: Uint8Array): Promise<Uint8Array> {
    this.guard(addr, next, 'keymap');
    if (!looksLikeKeymap(next)) throw new Error('That block does not look like a valid key map; refusing to write');
    await this.sendWrite(STORE, addr, next);
    await new Promise((r) => setTimeout(r, 150));
    return this.verify(addr, next, 'Key map');
  }
}
