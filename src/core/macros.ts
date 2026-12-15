// On-board macros (BYK916 stock firmware). Decoded from the macro player (0x9F39 / 0xAC24) and checked by
// running it in an emulator; see docs/research/macros.md.
//
// 32 slots of 128 bytes at 0xDC00 + 0x80·n, read straight from flash when a macro starts, shared by both profiles.
//   +0x00  repeat count, big-endian (0 = 65,536)
//   +0x02  up to 62 two-byte items, then 00 00 (unless all 62 are used)
//   item [A, C]: A bit 7 = release, bits 0-6 = delay after the event in counts (1 count = 3 ticks ≈ 1.5 ms)
//                C = 0x04-0x70 key, 0xE0-0xE7 modifier, 0xF0-0xF8 mouse (buttons, pan, wheel)
//   [d, 00]          wait d counts, no key (d = 1-127)
//   [00, u, hi, lo]  long wait: (hi:lo) × {1: 10, 2: 50, 3: 100, 4: 100} counts (takes two item positions)
// A key-map entry [0x10, 0, mode, slot] plays slot `slot`; see PLAY_MODES.

export const MACRO_BASE = 0xdc00;
export const MACRO_SLOTS = 32;
export const SLOT_SIZE = 0x80;
export const MAX_ITEMS = 62;
/** milliseconds per delay count */
export const MS_PER_COUNT = 1.485;

export type MacroStep =
  | { type: 'down' | 'up'; code: number; delay: number } // delay in counts after the event
  | { type: 'wait'; delay: number };

export interface Macro { repeat: number; steps: MacroStep[] }

export const PLAY_MODES: { mode: number; label: string; long: string }[] = [
  { mode: 1, label: 'Play', long: 'Plays the set number of times. Other keys keep working; pressing it again starts over.' },
  { mode: 0, label: 'Play, any key stops', long: 'Plays the set number of times. Any key press stops it (that press is swallowed).' },
  { mode: 4, label: 'Repeat while held', long: 'Repeats while the key is held and stops when you let go.' },
  { mode: 2, label: 'Repeat until a key', long: 'Repeats until any key is pressed (that press is swallowed).' },
  { mode: 3, label: 'Repeat until another macro', long: 'Repeats until another macro starts or Fn is released. Pressing it again starts over.' },
];

export const isMacroCode = (c: number) => (c >= 0x04 && c <= 0x70) || (c >= 0xe0 && c <= 0xe7) || (c >= 0xf0 && c <= 0xf8);
const needsGap = (c: number) => c >= 0xe0; // modifier and mouse reports aren't waited for: leave a gap

export const slotAddress = (n: number) => MACRO_BASE + n * SLOT_SIZE;
/** the 1 KB block holding slot n, and the slot's offset inside it */
export const slotBlock = (n: number) => ({ addr: MACRO_BASE + Math.floor(n / 8) * 0x400, offset: (n % 8) * SLOT_SIZE });

const LONG_UNIT: Record<number, number> = { 1: 10, 2: 50, 3: 100, 4: 100 };

export function decodeMacro(slot: Uint8Array): Macro | null {
  const repeat = (slot[0] << 8) | slot[1];
  const steps: MacroStep[] = [];
  let pos = 0;
  while (pos < MAX_ITEMS) {
    const i = 2 + pos * 2;
    const a = slot[i], c = slot[i + 1];
    if (a === 0 && c === 0) break;
    if (a === 0) {
      // long wait: [00, unit, hi, lo]
      const unit = LONG_UNIT[c];
      if (!unit || pos + 1 >= MAX_ITEMS) return null;
      steps.push({ type: 'wait', delay: ((slot[i + 2] << 8) | slot[i + 3]) * unit });
      pos += 2;
      continue;
    }
    if (c === 0) {
      if (a & 0x80) return null; // a release of nothing is invalid
      steps.push({ type: 'wait', delay: a });
    } else {
      if (!isMacroCode(c)) return null;
      steps.push({ type: a & 0x80 ? 'up' : 'down', code: c, delay: a & 0x7f });
    }
    pos++;
  }
  return { repeat, steps };
}

/** Item positions a macro needs (a long wait takes two). */
export function macroSize(m: Macro): number {
  return encodeItems(m).length / 2;
}

function encodeItems(m: Macro): number[] {
  const out: number[] = [];
  const longWait = (counts: number) => {
    // as many whole tens as fit the 16-bit field, in unit 1 (10 counts)
    let rest = counts;
    while (rest >= 10) {
      const n = Math.min(0xffff, Math.floor(rest / 10));
      out.push(0x00, 0x01, n >> 8, n & 0xff);
      rest -= n * 10;
    }
    return rest;
  };
  for (const s of m.steps) {
    let d = Math.max(0, Math.round(s.delay));
    if (s.type === 'wait') {
      if (d <= 0) continue;
      if (d > 127) d = longWait(d);
      if (d > 0) out.push(d, 0x00);
      continue;
    }
    if (!isMacroCode(s.code)) throw new Error(`0x${s.code.toString(16)} can't be used in a macro`);
    if (needsGap(s.code)) d = Math.max(d, 2);
    if (s.type === 'down' && d === 0) d = 1; // a press with no delay would read as the long-wait escape
    if (d <= 127) { out.push((s.type === 'up' ? 0x80 : 0) | d, s.code); continue; }
    let own = d % 10;
    if (s.type === 'down' && own === 0) own = 10;
    out.push((s.type === 'up' ? 0x80 : 0) | own, s.code);
    const rest = longWait(d - own);
    if (rest > 0) out.push(rest, 0x00);
  }
  return out;
}

/** 128 bytes for one slot. Throws if the macro doesn't fit or uses something a macro can't send. */
export function encodeMacro(m: Macro): Uint8Array {
  const items = encodeItems(m);
  if (items.length / 2 > MAX_ITEMS) throw new Error(`Too long: ${items.length / 2} of ${MAX_ITEMS} steps`);
  const out = new Uint8Array(SLOT_SIZE);
  const repeat = Math.max(0, Math.min(0xffff, Math.round(m.repeat)));
  out[0] = repeat >> 8; out[1] = repeat & 0xff;
  out.set(items, 2);
  return out;
}

export const countsToMs = (c: number) => Math.round(c * MS_PER_COUNT);
export const msToCounts = (ms: number) => Math.max(0, Math.round(ms / MS_PER_COUNT));

/** Short human summary, e.g. "Ctrl+C, 2 steps". */
export function summarise(m: Macro | null, label: (code: number) => string): string {
  if (!m) return 'Not a valid macro';
  const downs = m.steps.filter((s) => s.type === 'down') as { code: number }[];
  if (!downs.length) return 'Empty';
  const names = downs.slice(0, 4).map((s) => label(s.code));
  return `${names.join(' ')}${downs.length > 4 ? ' …' : ''}`;
}
