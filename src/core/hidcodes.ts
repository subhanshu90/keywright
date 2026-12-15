// HID keyboard-page usages: short keycap label, long name, and the category used by the remap library.

export type KeyCategory = 'letter' | 'number' | 'function' | 'navigation' | 'editing' | 'symbol' | 'modifier' | 'keypad' | 'system';

export interface UsageInfo {
  usage: number;
  short: string;
  long: string;
  category: KeyCategory;
}

const table = new Map<number, UsageInfo>();
const add = (usage: number, short: string, long: string, category: KeyCategory) =>
  table.set(usage, { usage, short, long, category });

'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => add(0x04 + i, c, c, 'letter'));
'1234567890'.split('').forEach((c, i) => add(0x1e + i, c, c, 'number'));
for (let i = 0; i < 12; i++) add(0x3a + i, `F${i + 1}`, `F${i + 1}`, 'function');
for (let i = 0; i < 12; i++) add(0x68 + i, `F${i + 13}`, `F${i + 13}`, 'function');

add(0x28, 'Enter', 'Enter', 'editing');
add(0x29, 'Esc', 'Escape', 'editing');
add(0x2a, 'Bksp', 'Backspace', 'editing');
add(0x2b, 'Tab', 'Tab', 'editing');
add(0x2c, 'Space', 'Space', 'editing');
add(0x2d, '-', 'Minus', 'symbol');
add(0x2e, '=', 'Equals', 'symbol');
add(0x2f, '[', 'Left bracket', 'symbol');
add(0x30, ']', 'Right bracket', 'symbol');
add(0x31, '\\', 'Backslash', 'symbol');
add(0x32, '#', 'Non-US #', 'symbol');
add(0x33, ';', 'Semicolon', 'symbol');
add(0x34, "'", 'Quote', 'symbol');
add(0x35, '`', 'Grave', 'symbol');
add(0x36, ',', 'Comma', 'symbol');
add(0x37, '.', 'Period', 'symbol');
add(0x38, '/', 'Slash', 'symbol');
add(0x39, 'Caps', 'Caps Lock', 'editing');
add(0x46, 'PrtSc', 'Print Screen', 'system');
add(0x47, 'ScrLk', 'Scroll Lock', 'system');
add(0x48, 'Pause', 'Pause', 'system');
add(0x49, 'Ins', 'Insert', 'navigation');
add(0x4a, 'Home', 'Home', 'navigation');
add(0x4b, 'PgUp', 'Page Up', 'navigation');
add(0x4c, 'Del', 'Delete', 'editing');
add(0x4d, 'End', 'End', 'navigation');
add(0x4e, 'PgDn', 'Page Down', 'navigation');
add(0x4f, '→', 'Right arrow', 'navigation');
add(0x50, '←', 'Left arrow', 'navigation');
add(0x51, '↓', 'Down arrow', 'navigation');
add(0x52, '↑', 'Up arrow', 'navigation');
add(0x53, 'Num', 'Num Lock', 'keypad');
add(0x54, 'KP/', 'Keypad /', 'keypad');
add(0x55, 'KP*', 'Keypad *', 'keypad');
add(0x56, 'KP-', 'Keypad -', 'keypad');
add(0x57, 'KP+', 'Keypad +', 'keypad');
add(0x58, 'KPEnt', 'Keypad Enter', 'keypad');
'1234567890'.split('').forEach((c, i) => add(0x59 + i, `KP${c}`, `Keypad ${c}`, 'keypad'));
add(0x63, 'KP.', 'Keypad .', 'keypad');
add(0x64, 'ISO\\', 'ISO backslash', 'symbol');
add(0x65, 'Menu', 'Menu', 'system');
add(0x85, 'KP,', 'Keypad ,', 'keypad');
add(0xe0, 'Ctrl', 'Left Ctrl', 'modifier');
add(0xe1, 'Shift', 'Left Shift', 'modifier');
add(0xe2, 'Alt', 'Left Alt', 'modifier');
add(0xe3, 'Win', 'Left Win', 'modifier');
add(0xe4, 'Ctrl', 'Right Ctrl', 'modifier');
add(0xe5, 'Shift', 'Right Shift', 'modifier');
add(0xe6, 'Alt', 'Right Alt', 'modifier');
add(0xe7, 'Win', 'Right Win', 'modifier');

export function usageInfo(usage: number): UsageInfo {
  return table.get(usage) ?? {
    usage,
    short: `0x${usage.toString(16).padStart(2, '0')}`,
    long: `HID usage 0x${usage.toString(16).padStart(2, '0')}`,
    category: 'system',
  };
}

export const ALL_USAGES: UsageInfo[] = [...table.values()];

export const isModifier = (usage: number) => usage >= 0xe0 && usage <= 0xe7;

/** KeyboardEvent.code → HID keyboard usage (keys a 65% board and common PCs can send). */
export function usageFromCode(code: string): number | null {
  if (/^Key[A-Z]$/.test(code)) return 0x04 + code.charCodeAt(3) - 65;
  if (/^Digit[1-9]$/.test(code)) return 0x1e + Number(code[5]) - 1;
  if (code === 'Digit0') return 0x27;
  const f = /^F(\d{1,2})$/.exec(code);
  if (f) { const n = Number(f[1]); return n <= 12 ? 0x3a + n - 1 : n <= 24 ? 0x68 + n - 13 : null; }
  const np = /^Numpad(\d)$/.exec(code);
  if (np) return np[1] === '0' ? 0x62 : 0x59 + Number(np[1]) - 1;
  const MAP: Record<string, number> = {
    Enter: 0x28, Escape: 0x29, Backspace: 0x2a, Tab: 0x2b, Space: 0x2c, Minus: 0x2d, Equal: 0x2e, BracketLeft: 0x2f,
    BracketRight: 0x30, Backslash: 0x31, Semicolon: 0x33, Quote: 0x34, Backquote: 0x35, Comma: 0x36, Period: 0x37,
    Slash: 0x38, CapsLock: 0x39, PrintScreen: 0x46, ScrollLock: 0x47, Pause: 0x48, Insert: 0x49, Home: 0x4a, PageUp: 0x4b,
    Delete: 0x4c, End: 0x4d, PageDown: 0x4e, ArrowRight: 0x4f, ArrowLeft: 0x50, ArrowDown: 0x51, ArrowUp: 0x52,
    NumLock: 0x53, NumpadDivide: 0x54, NumpadMultiply: 0x55, NumpadSubtract: 0x56, NumpadAdd: 0x57, NumpadEnter: 0x58,
    NumpadDecimal: 0x63, IntlBackslash: 0x64, ContextMenu: 0x65,
  };
  return MAP[code] ?? null;
}

/** HID modifier mask bit for a modifier KeyboardEvent.code (Left Ctrl = bit 0 … Right Win = bit 7). */
export const MOD_BIT: Record<string, number> = {
  ControlLeft: 0x01, ShiftLeft: 0x02, AltLeft: 0x04, MetaLeft: 0x08, ControlRight: 0x10, ShiftRight: 0x20, AltRight: 0x40, MetaRight: 0x80,
};

const MOD_CODES = ['ControlLeft', 'ShiftLeft', 'AltLeft', 'MetaLeft', 'ControlRight', 'ShiftRight', 'AltRight', 'MetaRight'];
let reverse: Map<number, string> | null = null;
/** HID keyboard usage → KeyboardEvent.code (the inverse of usageFromCode). */
export function codeForUsage(usage: number): string | null {
  if (usage >= 0xe0 && usage <= 0xe7) return MOD_CODES[usage - 0xe0];
  if (!reverse) {
    reverse = new Map();
    const names = [
      ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => `Key${c}`), ...'1234567890'.split('').map((d) => `Digit${d}`),
      ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`), ...'0123456789'.split('').map((d) => `Numpad${d}`),
      'Enter', 'Escape', 'Backspace', 'Tab', 'Space', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon',
      'Quote', 'Backquote', 'Comma', 'Period', 'Slash', 'CapsLock', 'PrintScreen', 'ScrollLock', 'Pause', 'Insert', 'Home', 'PageUp',
      'Delete', 'End', 'PageDown', 'ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'NumLock', 'NumpadDivide', 'NumpadMultiply',
      'NumpadSubtract', 'NumpadAdd', 'NumpadEnter', 'NumpadDecimal', 'IntlBackslash', 'ContextMenu',
    ];
    for (const n of names) { const u = usageFromCode(n); if (u !== null) reverse.set(u, n); }
  }
  return reverse.get(usage) ?? null;
}

/** HID usage for a modifier KeyboardEvent.code (Left Ctrl = 0xE0 … Right Win = 0xE7). */
export const MODIFIER_USAGE: Record<string, number> = {
  ControlLeft: 0xe0, ShiftLeft: 0xe1, AltLeft: 0xe2, MetaLeft: 0xe3, ControlRight: 0xe4, ShiftRight: 0xe5, AltRight: 0xe6, MetaRight: 0xe7,
};
