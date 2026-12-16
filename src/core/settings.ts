// Saved-settings page at flash 0xB400 (1 KB).
//   0x000-0x1FF  master half: factory copy + per-key LED maps (0xFE-0x1F9). Never edited by this app.
//   0x200-0x3FF  live half: byte 0x200 = active profile; profile records at 0x206 and 0x206 + 0x7B,
//                each starting with 5A A5. Record byte R+2.. mirrors XRAM 0x0397.. (settings_ram).
export const SETTINGS_ADDR = 0xb400;
export const LIVE_HALF = 0x200;
export const RECORD_STRIDE = 0x7b;
export const EFFECT_COUNT = 20;

// Offsets from the record start (the 5A A5 signature).
const F = {
  customMode: 0x06,  // XRAM 0x039B: non-zero while a custom per-key layout is shown
  effect: 0x07,      // XRAM 0x039C
  customShown: 0x08, // XRAM 0x039D
  channel: 0x09,     // XRAM 0x039E: 0 = 2.4 GHz, 1-3 = Bluetooth slots
  wireless: 0x0a,    // XRAM 0x039F: 0 = wired, 1 = wireless
  winLock: 0x0b,     // XRAM 0x03A0
  keyLock: 0x0c,     // XRAM 0x03A1
  params: 0x16,      // XRAM 0x03AB + 2e: [colour, speed<<4 | brightness] for effect e
} as const;

export type Channel = '2.4G' | 'BT1' | 'BT2' | 'BT3';
export const CHANNELS: Channel[] = ['2.4G', 'BT1', 'BT2', 'BT3'];

export interface EffectParams { effect: number; colour: number; speed: number; brightness: number; /** colour byte bit 7 */ reverse?: boolean }

export interface Settings {
  profile: 0 | 1;
  recordOffset: number;
  effect: number;
  customMode: number;
  savedWireless: boolean;
  savedChannel: Channel;
  winLock: boolean;
  keyLock: boolean;
  effects: EffectParams[];
  /** per-key layout being shown (custom modes 0x20-0x24), or null when a normal effect runs */
  custom: { slot: number; brightness: number } | null;
  /** brightness 0-4 of each per-key layout */
  customBrightness: number[];
}

const recordStart = (page: Uint8Array, profile?: number) => {
  const p = profile ?? Math.min(page[LIVE_HALF], 1);
  return { profile: (p === 1 ? 1 : 0) as 0 | 1, at: LIVE_HALF + 0x06 + RECORD_STRIDE * (p === 1 ? 1 : 0) };
};

export const hasSignature = (page: Uint8Array, at: number) => page[at] === 0x5a && page[at + 1] === 0xa5;

export function parseSettings(page: Uint8Array): Settings | null {
  if (page.length < 0x400) return null;
  const { profile, at } = recordStart(page);
  if (!hasSignature(page, at)) return null;
  const effects: EffectParams[] = [];
  for (let e = 1; e <= EFFECT_COUNT; e++) {
    const sb = page[at + F.params + 2 * e + 1];
    const cb = page[at + F.params + 2 * e];
    // another firmware version may keep something else here, so values stay in the range the app can show
    effects.push({ effect: e, colour: Math.min(cb & 0x7f, 7), speed: Math.min(sb >> 4, 4), brightness: Math.min(sb & 0x0f, 4), reverse: !!(cb & 0x80) });
  }
  const mode = page[at + F.customShown];
  const customBrightness = Array.from({ length: 5 }, (_, n) => Math.min(page[at + F.params + 2 * (0x20 + n) + 1] & 0x0f, 4));
  const custom = page[at + F.customMode] !== 0 && mode >= 0x20 && mode <= 0x24 ? { slot: mode - 0x20, brightness: customBrightness[mode - 0x20] } : null;
  return {
    profile,
    custom,
    customBrightness,
    recordOffset: at,
    effect: page[at + F.effect],
    customMode: page[at + F.customMode],
    savedWireless: page[at + F.wireless] === 1,
    savedChannel: CHANNELS[page[at + F.channel]] ?? '2.4G',
    winLock: page[at + F.winLock] === 1,
    keyLock: page[at + F.keyLock] === 1,
    effects,
  };
}

/** The running effect's values; a neutral set when the keyboard runs an effect this app doesn't know. */
export const activeParams = (s: Settings): EffectParams => s.effects[s.effect - 1] ?? { effect: s.effect, colour: 7, speed: 0, brightness: 0 };

export interface SettingsPatch {
  profile?: 0 | 1;
  effect?: number;
  winLock?: boolean;
  colour?: number;
  speed?: number;
  brightness?: number;
  /** colour byte bit 7 (the firmware's direction flag) */
  reverse?: boolean;
  /** effect whose colour/speed/brightness to change (defaults to `effect` or the active effect) */
  forEffect?: number;
  /** several effects at once (used when importing a setup), written in one go */
  effects?: Partial<EffectParams>[];
  /** show per-key layout `slot` (0-4); choosing a normal `effect` leaves per-key mode */
  custom?: { slot: number };
  /** brightness 0-4 of a per-key layout (the firmware's default is 0 for layouts 4 and 5) */
  customBrightness?: { slot: number; brightness: number };
}

const inRange = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;

/** Returns a modified copy of the page. Only the live half changes; every value is range-checked. */
export function patchSettings(page: Uint8Array, patch: SettingsPatch): Uint8Array {
  const out = new Uint8Array(page);
  if (patch.profile !== undefined) {
    if (patch.profile !== 0 && patch.profile !== 1) throw new Error('Profile must be 1 or 2');
    out[LIVE_HALF] = patch.profile;
  }
  const { at } = recordStart(out);
  if (!hasSignature(out, at)) throw new Error('Settings record signature missing');
  if (patch.effect !== undefined) {
    if (!inRange(patch.effect, 1, EFFECT_COUNT)) throw new Error(`Effect must be 1-${EFFECT_COUNT}`);
    out[at + F.effect] = patch.effect;
    out[at + F.customMode] = 0;
  }
  const customParams = (slot: number) => at + F.params + 2 * (0x20 + slot) + 1;
  if (patch.custom) {
    if (!inRange(patch.custom.slot, 0, 4)) throw new Error('Per-key layout must be 1-5');
    // flag and mode byte always go together (profile 2 ships with the mode byte at 0)
    out[at + F.customMode] = 1;
    out[at + F.customShown] = 0x20 + patch.custom.slot;
  }
  if (patch.customBrightness) {
    const { slot, brightness } = patch.customBrightness;
    if (!inRange(slot, 0, 4) || !inRange(brightness, 0, 4)) throw new Error('Layout brightness must be 0-4');
    out[customParams(slot)] = (out[customParams(slot)] & 0xf0) | brightness;
  }
  if (patch.winLock !== undefined) out[at + F.winLock] = patch.winLock ? 1 : 0;
  const e = patch.forEffect ?? patch.effect ?? out[at + F.effect];
  const setParams = (eff: number, q: Partial<EffectParams>) => {
    if (!inRange(eff, 1, EFFECT_COUNT)) throw new Error('Unknown effect');
    const p = at + F.params + 2 * eff;
    if (q.colour !== undefined) {
      if (!inRange(q.colour, 0, 7)) throw new Error('Colour must be 0-7');
      out[p] = (out[p] & 0x80) | q.colour;
    }
    if (q.reverse !== undefined) out[p] = (out[p] & 0x7f) | (q.reverse ? 0x80 : 0);
    const s = q.speed ?? out[p + 1] >> 4;
    const b = q.brightness ?? out[p + 1] & 0x0f;
    if (!inRange(s, 0, 4) || !inRange(b, 0, 4)) throw new Error('Speed and brightness must be 0-4');
    out[p + 1] = (s << 4) | b;
  };
  if (patch.colour !== undefined || patch.speed !== undefined || patch.brightness !== undefined || patch.reverse !== undefined) {
    setParams(e, { colour: patch.colour, speed: patch.speed, brightness: patch.brightness, reverse: patch.reverse });
  }
  for (const q of patch.effects ?? []) if (q.effect !== undefined) setParams(q.effect, q);
  return out;
}
