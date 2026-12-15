// BYK916 key-map codec. One 1 KB profile block (0xD400 profile 1, 0xD800 profile 2, 0xC800 factory):
//   +0x000  matrix: 132 entries (22 columns x 6 rows, column-major), 4 bytes each  [type, b1, b2, b3]
//   +0x210  dual-key slots, layer 0 (normal): 48 x 4 bytes
//   +0x2D0  dual-key slots, layer 1 (Fn):     48 x 4 bytes
// A matrix entry of type 0x02 with b3 = k sends layer-0 slot k normally and layer-1 slot k while Fn is held.
import { isMac } from './platform';
import { usageInfo } from './hidcodes';
import { MATRIX_COLS, MATRIX_ROWS } from './layouts';

export const BLOCK_SIZE = 0x400;
export const MATRIX_ENTRIES = MATRIX_COLS * MATRIX_ROWS; // 132
export const DUAL_BASE = 0x210;
export const LAYER_STRIDE = 0xc0;
export const DUAL_SLOTS = LAYER_STRIDE / 4; // 48

export type Confidence = 'certain' | 'high' | 'medium' | 'low';

// Entry types decoded from the dispatcher jump table at 0x38DB (see ghidra-out/media-keys.md):
//   00 key (b2 = modifier mask, b3 = usage)   04 consumer/media (b2:b3 = 16-bit usage, big-endian)
//   06 modifier   07 mouse (b2 = op, b3 = code)   0E system function   0F system control (b3 = bits)
//   0B/0C/0D/12 lighting   20 Fn   02 dual (Fn-layer slot)   01 profile switch   10/11 macro   03 vendor report
export type Action =
  | { kind: 'none' }
  | { kind: 'key'; usage: number; mods?: number }
  | { kind: 'mod'; usage: number }
  | { kind: 'fn' }
  | { kind: 'system'; sub: number }
  | { kind: 'light'; type: 0x0b | 0x0c | 0x0d | 0x12; sub: number }
  | { kind: 'media'; usage: number }
  | { kind: 'power'; bits: number }
  | { kind: 'mouse'; op: number; code: number }
  | { kind: 'macro'; slot: number; mode: number }
  | { kind: 'profile'; op: 'p1' | 'p2' | 'toggle' }
  | { kind: 'raw'; bytes: [number, number, number, number] };

export interface ActionInfo {
  label: string;
  long: string;
  group: 'key' | 'modifier' | 'fn' | 'connection' | 'system' | 'lighting' | 'media' | 'mouse' | 'power' | 'shortcut' | 'macro' | 'other' | 'empty';
  confidence: Confidence;
  hold?: boolean;
  /** the firmware only sends this over USB, never over 2.4 GHz or Bluetooth */
  wiredOnly?: boolean;
}

/** Consumer-page usages (type 0x04). The firmware accepts any usage up to 0x02FF; one can be held at a time. */
export const MEDIA_USAGES: Record<number, ActionInfo> = {
  0x0e9: { label: 'Vol +', long: 'Volume up', group: 'media', confidence: 'certain' },
  0x0ea: { label: 'Vol −', long: 'Volume down', group: 'media', confidence: 'certain' },
  0x0e2: { label: 'Mute', long: 'Mute', group: 'media', confidence: 'certain' },
  0x0cd: { label: 'Play', long: 'Play / pause', group: 'media', confidence: 'certain' },
  0x0b5: { label: 'Next', long: 'Next track', group: 'media', confidence: 'certain' },
  0x0b6: { label: 'Prev', long: 'Previous track', group: 'media', confidence: 'certain' },
  0x0b7: { label: 'Stop', long: 'Stop', group: 'media', confidence: 'certain' },
  0x06f: { label: 'Scr +', long: 'Screen brightness up', group: 'media', confidence: 'high' },
  0x070: { label: 'Scr −', long: 'Screen brightness down', group: 'media', confidence: 'high' },
  0x183: { label: 'Player', long: 'Open the media player', group: 'media', confidence: 'high' },
  0x18a: { label: 'Mail', long: 'Open mail', group: 'media', confidence: 'high' },
  0x192: { label: 'Calc', long: 'Open the calculator', group: 'media', confidence: 'high' },
  0x194: { label: 'Files', long: 'Open File Explorer', group: 'media', confidence: 'high' },
  0x221: { label: 'Search', long: 'Search', group: 'media', confidence: 'high' },
  0x223: { label: 'Home', long: 'Browser home', group: 'media', confidence: 'high' },
  0x224: { label: 'Back', long: 'Browser back', group: 'media', confidence: 'high' },
  0x225: { label: 'Fwd', long: 'Browser forward', group: 'media', confidence: 'high' },
  0x227: { label: 'Reload', long: 'Browser refresh', group: 'media', confidence: 'high' },
  0x22a: { label: 'Favs', long: 'Browser favourites', group: 'media', confidence: 'high' },
};

/** System control (type 0x0F), b3 is a bit mask. USB only. */
export const POWER_FUNCTIONS: Record<number, ActionInfo> = {
  0x01: { label: 'Power', long: 'Power down (asks the computer to shut down)', group: 'power', confidence: 'high', wiredOnly: true },
  0x02: { label: 'Sleep', long: 'Put the computer to sleep', group: 'power', confidence: 'high', wiredOnly: true },
  0x04: { label: 'Wake', long: 'Wake the computer', group: 'power', confidence: 'high', wiredOnly: true },
};

/** Mouse (type 0x07): b2 = 0 buttons (b3 = F0 + n), 1/2 pan, 3/4 wheel, one notch per press. USB only. */
export const MOUSE_FUNCTIONS: { op: number; code: number; info: ActionInfo }[] = [
  { op: 0, code: 0xf0, info: { label: 'Left', long: 'Left mouse button', group: 'mouse', confidence: 'certain', wiredOnly: true } },
  { op: 0, code: 0xf1, info: { label: 'Right', long: 'Right mouse button', group: 'mouse', confidence: 'certain', wiredOnly: true } },
  { op: 0, code: 0xf2, info: { label: 'Middle', long: 'Middle mouse button', group: 'mouse', confidence: 'certain', wiredOnly: true } },
  { op: 0, code: 0xf3, info: { label: 'Back', long: 'Mouse back button', group: 'mouse', confidence: 'certain', wiredOnly: true } },
  { op: 0, code: 0xf4, info: { label: 'Fwd', long: 'Mouse forward button', group: 'mouse', confidence: 'certain', wiredOnly: true } },
  { op: 3, code: 0xf7, info: { label: 'Wheel ↑', long: 'Scroll up one notch', group: 'mouse', confidence: 'high', wiredOnly: true } },
  { op: 4, code: 0xf8, info: { label: 'Wheel ↓', long: 'Scroll down one notch', group: 'mouse', confidence: 'high', wiredOnly: true } },
  { op: 2, code: 0xf6, info: { label: 'Pan ←', long: 'Scroll left one notch', group: 'mouse', confidence: 'high', wiredOnly: true } },
  { op: 1, code: 0xf5, info: { label: 'Pan →', long: 'Scroll right one notch', group: 'mouse', confidence: 'high', wiredOnly: true } },
];

const MOD_NAMES = isMac()
  ? ['Ctrl', 'Shift', 'Option', 'Cmd', 'RCtrl', 'RShift', 'ROption', 'RCmd']
  : ['Ctrl', 'Shift', 'Alt', 'Win', 'RCtrl', 'RShift', 'RAlt', 'RWin'];
/** "Ctrl+Shift" for a HID modifier mask. */
export const modsLabel = (mask: number) => MOD_NAMES.filter((_, i) => mask & (1 << i)).join('+');

// System functions (entry type 0x0E, sub-code in b3), decoded from fn_system_function at 0x34F8.
export const SYSTEM_FUNCTIONS: Record<number, ActionInfo> = {
  0x01: { label: 'Win lock', long: 'Blocks the Windows and Menu keys. Saved.', group: 'system', confidence: 'certain' },
  0x02: { label: 'Key lock', long: 'Locks every key until pressed again', group: 'system', confidence: 'high' },
  0x05: { label: 'Reset', long: 'Hold 3 s: factory reset, all LEDs flash white 3 times', group: 'system', confidence: 'high', hold: true },
  0x07: { label: 'Light reset', long: 'Back to lighting effect 1', group: 'lighting', confidence: 'high' },
  0x09: { label: 'Light', long: 'Backlight on/off', group: 'lighting', confidence: 'high' },
  0x0c: { label: 'BT 1', long: 'Bluetooth slot 1 (wireless mode)', group: 'connection', confidence: 'certain' },
  0x0d: { label: 'BT 2', long: 'Bluetooth slot 2 (wireless mode)', group: 'connection', confidence: 'certain' },
  0x0e: { label: 'BT 3', long: 'Bluetooth slot 3 (wireless mode)', group: 'connection', confidence: 'certain' },
  0x0f: { label: '2.4G', long: '2.4 GHz receiver (wireless mode)', group: 'connection', confidence: 'certain' },
  0x10: { label: 'Pair', long: 'Pair the current wireless channel', group: 'connection', confidence: 'certain' },
  0x11: { label: 'Off', long: 'Hold 3 s: wireless off, LEDs blank until reset (likely soft power-off)', group: 'connection', confidence: 'low', hold: true },
  0x12: { label: 'Fn lock', long: 'Swaps number row and F-keys (and Esc/`, Home/Ins, U/I/O)', group: 'system', confidence: 'certain' },
  0x13: { label: 'Wired/RF', long: 'Toggle wired and wireless', group: 'connection', confidence: 'certain' },
};

export const LIGHT_FUNCTIONS: Record<number, Record<number, ActionInfo>> = {
  0x0b: {
    0x01: { label: 'Effect +', long: 'Next lighting effect', group: 'lighting', confidence: 'high' },
    0x02: { label: 'Effect −', long: 'Previous lighting effect', group: 'lighting', confidence: 'high' },
    0x03: { label: 'Effect', long: 'Cycle lighting effects', group: 'lighting', confidence: 'high' },
  },
  0x0c: {
    0x01: { label: 'Bright +', long: 'Brightness up', group: 'lighting', confidence: 'high' },
    0x02: { label: 'Bright −', long: 'Brightness down', group: 'lighting', confidence: 'high' },
  },
  0x0d: {
    0x01: { label: 'Speed +', long: 'Effect speed up', group: 'lighting', confidence: 'high' },
    0x02: { label: 'Speed −', long: 'Effect speed down', group: 'lighting', confidence: 'high' },
  },
  0x12: { 0x03: { label: 'Colour', long: 'Cycle the effect colour', group: 'lighting', confidence: 'high' } },
};

const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');

export function readEntry(block: Uint8Array, offset: number): [number, number, number, number] {
  return [block[offset], block[offset + 1], block[offset + 2], block[offset + 3]];
}

/**
 * "Nothing" for a key the user empties. The factory map marks positions without a key as 00 00 00 00, but on a
 * real key the firmware's release path (0x63E6) doesn't check for code 0: it clears a bit past the key table and
 * the next scan sees a brief Up press. Types 0x13 and up, other than Fn, are dropped on press and release alike.
 */
const TYPE_IGNORED = 0x13;

export function decodeAction(e: [number, number, number, number]): Action {
  const [type, b1, b2, b3] = e;
  if (type === 0x00 && b1 === 0 && b2 === 0) return b3 === 0 ? { kind: 'none' } : { kind: 'key', usage: b3 };
  if (type === 0x00 && b1 === 0 && b3 !== 0) return { kind: 'key', usage: b3, mods: b2 };
  if (type === 0x04 && b1 === 0 && (b2 << 8 | b3) <= 0x2ff) return { kind: 'media', usage: (b2 << 8) | b3 };
  if (type === 0x0f && b1 === 0 && b2 === 0) return { kind: 'power', bits: b3 };
  if (type === 0x07 && b1 === 0) return { kind: 'mouse', op: b2, code: b3 };
  if ((type === 0x10 || type === 0x11) && b1 === 0 && b2 <= 4 && b3 < 32) return { kind: 'macro', slot: b3, mode: b2 };
  if (type === 0x01 && b1 === 0) {
    if (b2 === 0 && b3 === 0) return { kind: 'profile', op: 'p1' };
    if (b2 === 0 && b3 === 1) return { kind: 'profile', op: 'p2' };
    if (b2 === 3 && b3 === 0) return { kind: 'profile', op: 'toggle' };
  }
  if (type === 0x06 && b1 === 0 && b2 === 0 && b3 >= 0xe0 && b3 <= 0xe7) return { kind: 'mod', usage: b3 };
  if (type === 0x20) return { kind: 'fn' };
  if (type === TYPE_IGNORED && b1 === 0 && b2 === 0 && b3 === 0) return { kind: 'none' };
  if (type === 0x0e && b1 === 0 && b2 === 0) return { kind: 'system', sub: b3 };
  if ((type === 0x0b || type === 0x0c || type === 0x0d || type === 0x12) && b1 === 0 && b3 === 0) {
    return { kind: 'light', type, sub: b2 };
  }
  return { kind: 'raw', bytes: [type, b1, b2, b3] };
}

export function encodeAction(a: Action): [number, number, number, number] {
  switch (a.kind) {
    case 'none': return [TYPE_IGNORED, 0, 0, 0];
    case 'key': return [0x00, 0, (a.mods ?? 0) & 0xff, a.usage & 0xff];
    case 'media': return [0x04, 0, (a.usage >> 8) & 0xff, a.usage & 0xff];
    case 'power': return [0x0f, 0, 0, a.bits & 0xff];
    case 'mouse': return [0x07, 0, a.op & 0xff, a.code & 0xff];
    case 'macro': return [0x10, 0, a.mode & 0xff, a.slot & 0x1f];
    case 'profile': return a.op === 'p1' ? [0x01, 0, 0, 0] : a.op === 'p2' ? [0x01, 0, 0, 1] : [0x01, 0, 3, 0];
    case 'mod': return [0x06, 0, 0, a.usage & 0xff];
    case 'fn': return [0x20, 0, 0, 0];
    case 'system': return [0x0e, 0, 0, a.sub & 0xff];
    case 'light': return [a.type, 0, a.sub & 0xff, 0];
    case 'raw': return [...a.bytes];
  }
}

export function describe(a: Action): ActionInfo {
  switch (a.kind) {
    case 'none': return { label: '', long: 'Nothing assigned', group: 'empty', confidence: 'certain' };
    case 'key': {
      const u = usageInfo(a.usage);
      if (a.mods) {
        const m = modsLabel(a.mods);
        return { label: `${m}+${u.short}`, long: `${m.replaceAll('+', ' + ')} + ${u.long}`, group: 'shortcut', confidence: 'certain' };
      }
      return { label: u.short, long: u.long, group: 'key', confidence: 'certain' };
    }
    case 'media':
      return MEDIA_USAGES[a.usage] ?? { label: `Media ${a.usage.toString(16).toUpperCase()}`, long: `Consumer usage 0x${a.usage.toString(16).toUpperCase().padStart(3, '0')}`, group: 'media', confidence: 'medium' };
    case 'power':
      return POWER_FUNCTIONS[a.bits] ?? { label: 'Power', long: `System control bits ${hex2(a.bits)}`, group: 'power', confidence: 'medium', wiredOnly: true };
    case 'macro':
      return { label: `M${a.slot + 1}`, long: `Macro ${a.slot + 1}`, group: 'macro', confidence: 'certain' };
    case 'profile':
      return a.op === 'toggle'
        ? { label: 'Profile ⇄', long: 'Switch between profile 1 and 2 (saved)', group: 'system', confidence: 'certain' }
        : { label: `Profile ${a.op === 'p1' ? 1 : 2}`, long: `Switch to profile ${a.op === 'p1' ? 1 : 2} (saved)`, group: 'system', confidence: 'certain' };
    case 'mouse':
      return MOUSE_FUNCTIONS.find((m) => m.op === a.op && m.code === a.code)?.info ?? { label: 'Mouse', long: `Mouse action ${hex2(a.op)} ${hex2(a.code)}`, group: 'mouse', confidence: 'medium', wiredOnly: true };
    case 'mod': {
      const u = usageInfo(a.usage);
      return { label: u.short, long: u.long, group: 'modifier', confidence: 'certain' };
    }
    case 'fn': return { label: 'Fn', long: 'Fn key', group: 'fn', confidence: 'certain' };
    case 'system':
      return SYSTEM_FUNCTIONS[a.sub] ?? { label: `Sys ${hex2(a.sub)}`, long: `System function 0x${hex2(a.sub)}`, group: 'system', confidence: 'low' };
    case 'light':
      return LIGHT_FUNCTIONS[a.type]?.[a.sub] ?? { label: 'Light', long: `Lighting function ${hex2(a.type)}/${hex2(a.sub)}`, group: 'lighting', confidence: 'low' };
    case 'raw': {
      const [t] = a.bytes;
      const name = t === 0x01 ? 'Profile switch' : t === 0x10 || t === 0x11 ? 'On-board macro' : t === 0x03 ? 'App trigger (vendor report)' : t >= 0x05 && t <= 0x0a ? 'Setting adjust' : 'Special entry';
      const label = t === 0x01 ? 'Profile' : t === 0x10 || t === 0x11 ? 'Macro' : t === 0x03 ? 'App' : '•';
      return { label, long: `${name} (${a.bytes.map(hex2).join(' ')})`, group: 'other', confidence: 'medium' };
    }
  }
}

export const sameAction = (a: Action, b: Action) => encodeAction(a).join() === encodeAction(b).join();

export interface KeyAssignment {
  index: number;
  raw: [number, number, number, number];
  dualSlot: number | null;
  normal: Action;
  fn: Action | null;
}

const slotOffset = (layer: 0 | 1, k: number) => DUAL_BASE + layer * LAYER_STRIDE + k * 4;

export function decodeProfile(block: Uint8Array): KeyAssignment[] {
  const out: KeyAssignment[] = [];
  for (let i = 0; i < MATRIX_ENTRIES; i++) {
    const raw = readEntry(block, i * 4);
    if (raw[0] === 0x02 && raw[3] < DUAL_SLOTS) {
      const k = raw[3];
      out.push({ index: i, raw, dualSlot: k, normal: decodeAction(readEntry(block, slotOffset(0, k))), fn: decodeAction(readEntry(block, slotOffset(1, k))) });
    } else {
      out.push({ index: i, raw, dualSlot: null, normal: decodeAction(raw), fn: null });
    }
  }
  return out;
}

export function looksLikeKeymap(block: Uint8Array): boolean {
  if (block.length !== BLOCK_SIZE) return false;
  let letters = 0;
  let duals = 0;
  for (let i = 0; i < MATRIX_ENTRIES; i++) {
    const [t, , , b3] = readEntry(block, i * 4);
    if (t === 0x00 && b3 >= 0x04 && b3 <= 0x1d) letters++;
    if (t === 0x02) {
      if (b3 >= DUAL_SLOTS) return false;
      duals++;
    }
  }
  return letters >= 10 || letters + duals >= 20;
}

function write(block: Uint8Array, offset: number, a: Action) {
  block.set(encodeAction(a), offset);
}

function usedSlots(block: Uint8Array): Set<number> {
  const used = new Set<number>();
  for (let i = 0; i < MATRIX_ENTRIES; i++) {
    const [t, , , b3] = readEntry(block, i * 4);
    if (t === 0x02) used.add(b3);
  }
  return used;
}

function freeSlot(block: Uint8Array): number | null {
  const used = usedSlots(block);
  for (let k = 0; k < DUAL_SLOTS; k++) {
    if (used.has(k)) continue;
    const empty = [0, 1].every((layer) => readEntry(block, slotOffset(layer as 0 | 1, k)).every((b) => b === 0));
    if (empty) return k;
  }
  return null;
}

/** Returns a copy with the key's normal action replaced. */
export function setNormal(block: Uint8Array, index: number, action: Action): Uint8Array {
  const out = new Uint8Array(block);
  const raw = readEntry(out, index * 4);
  if (raw[0] === 0x02 && raw[3] < DUAL_SLOTS) write(out, slotOffset(0, raw[3]), action);
  else write(out, index * 4, action);
  return out;
}

/** Returns a copy with the key's Fn-layer action replaced (allocating a dual slot if needed). */
export function setFn(block: Uint8Array, index: number, action: Action): Uint8Array {
  const out = new Uint8Array(block);
  const raw = readEntry(out, index * 4);
  if (raw[0] === 0x02 && raw[3] < DUAL_SLOTS) {
    write(out, slotOffset(1, raw[3]), action);
    return out;
  }
  if (action.kind === 'none') return out;
  const k = freeSlot(out);
  if (k === null) throw new Error('No free Fn-layer slot left on this profile (48 maximum)');
  out.set(raw, slotOffset(0, k));
  write(out, slotOffset(1, k), action);
  out.set([0x02, 0, 0, k], index * 4);
  return out;
}

/** Bytes that differ between two blocks, as [offset, before, after]. */
export function diffBlocks(a: Uint8Array, b: Uint8Array): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) out.push([i, a[i], b[i]]);
  return out;
}
