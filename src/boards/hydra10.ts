// Portronics Hydra 10: 68-key (65 %) wireless mechanical keyboard, Sinowealth BYK916.
// Everything here was checked on a real unit (USB 258A:0049): flash map, key matrix, Fn layer, lighting.
import { buildLayout } from '../core/layouts';
import type { Action } from '../core/keymap';
import type { BoardProfile } from './types';

const key = (usage: number): Action => ({ kind: 'key', usage });
const sys = (sub: number): Action => ({ kind: 'system', sub });
const light = (type: 0x0b | 0x0c | 0x0d | 0x12, sub: number): Action => ({ kind: 'light', type, sub });

export const HYDRA_10: BoardProfile = {
  id: 'portronics-hydra-10',
  name: 'Hydra 10',
  maker: 'Portronics',
  models: ['POR 1607', 'POR 1880'],
  usb: [{ vendorId: 0x258a, productId: 0x0049 }],
  // the 2.4 GHz dongle ("Compx", product string "Hydra 10"): keyboard, mouse and consumer reports plus two
  // 7-byte vendor reports of its own; no feature reports 5/6, so no settings channel
  receivers: [{ vendorId: 0x25a7, productId: 0xfa70, name: '2.4 GHz receiver' }],
  chip: { vendor: 'Sinowealth', family: 'BYK916', part: 'SH68F90A', core: '8051', flashKB: 64 },
  verified: true,
  firmwarePlus: { sinowisp: 'portronics-hydra10' },

  // Each row lists [matrix column, width in key units, KeyboardEvent.code]; matrix row 0 is unused on this board.
  layout: buildLayout('hydra10', '68-key (65%)', [
    { row: 1, keys: [[0, 1, 'Escape'], [1, 1, 'Digit1'], [2, 1, 'Digit2'], [3, 1, 'Digit3'], [4, 1, 'Digit4'], [5, 1, 'Digit5'],
      [6, 1, 'Digit6'], [7, 1, 'Digit7'], [8, 1, 'Digit8'], [9, 1, 'Digit9'], [10, 1, 'Digit0'], [11, 1, 'Minus'],
      [12, 1, 'Equal'], [13, 2, 'Backspace'], [14, 1, 'Home']] },
    { row: 2, keys: [[0, 1.5, 'Tab'], [1, 1, 'KeyQ'], [2, 1, 'KeyW'], [3, 1, 'KeyE'], [4, 1, 'KeyR'], [5, 1, 'KeyT'],
      [6, 1, 'KeyY'], [7, 1, 'KeyU'], [8, 1, 'KeyI'], [9, 1, 'KeyO'], [10, 1, 'KeyP'], [11, 1, 'BracketLeft'],
      [12, 1, 'BracketRight'], [13, 1.5, 'Backslash'], [14, 1, 'Delete']] },
    { row: 3, keys: [[0, 1.75, 'CapsLock'], [1, 1, 'KeyA'], [2, 1, 'KeyS'], [3, 1, 'KeyD'], [4, 1, 'KeyF'], [5, 1, 'KeyG'],
      [6, 1, 'KeyH'], [7, 1, 'KeyJ'], [8, 1, 'KeyK'], [9, 1, 'KeyL'], [10, 1, 'Semicolon'], [11, 1, 'Quote'],
      [13, 2.25, 'Enter'], [14, 1, 'PageUp']] },
    { row: 4, keys: [[0, 2.25, 'ShiftLeft'], [1, 1, 'KeyZ'], [2, 1, 'KeyX'], [3, 1, 'KeyC'], [4, 1, 'KeyV'], [5, 1, 'KeyB'],
      [6, 1, 'KeyN'], [7, 1, 'KeyM'], [8, 1, 'Comma'], [9, 1, 'Period'], [10, 1, 'Slash'], [11, 1.75, 'ShiftRight'],
      [13, 1, 'ArrowUp'], [14, 1, 'PageDown']] },
    { row: 5, keys: [[0, 1.25, 'ControlLeft'], [1, 1.25, 'MetaLeft'], [2, 1.25, 'AltLeft'], [5, 6.25, 'Space'],
      [8, 1, 'AltRight'], [9, 1, null], [10, 1, 'ControlRight'], [12, 1, 'ArrowLeft'], [13, 1, 'ArrowDown'],
      [14, 1, 'ArrowRight']] },
  ]),

  flash: { settings: 0xb400, profiles: [0xd400, 0xd800], factory: 0xc800, macros: [0xdc00, 0xe000, 0xe400, 0xe800], palettes: 0xb800, perKey: [0xbc00, 0xc000] },

  // printed on the stock keycaps
  stockFn: {
    Escape: key(0x35), Digit1: key(0x3a), Digit2: key(0x3b), Digit3: key(0x3c), Digit4: key(0x3d), Digit5: key(0x3e),
    Digit6: key(0x3f), Digit7: key(0x40), Digit8: key(0x41), Digit9: key(0x42), Digit0: key(0x43), Minus: key(0x44),
    Equal: key(0x45), KeyQ: sys(0x0c), KeyW: sys(0x0d), KeyE: sys(0x0e), KeyR: sys(0x0f), KeyP: sys(0x10),
    KeyU: key(0x46), KeyI: key(0x47), KeyO: key(0x48), Home: key(0x49), Delete: key(0x4d),
    MetaLeft: sys(0x01), ControlLeft: sys(0x12), KeyX: sys(0x09), Space: sys(0x05), Tab: sys(0x13),
    ArrowUp: light(0x0c, 1), ArrowDown: light(0x0c, 2), ArrowRight: light(0x0d, 1), ArrowLeft: light(0x0d, 2),
    Backslash: light(0x0b, 3), Enter: light(0x12, 3),
  },

  // Retail listings give about 300 x 100 x 30 mm. Standard 19.05 mm key spacing makes the key field alone
  // 305 x 95 mm, so the listing is rounded; the case below follows product photos: thin 4.5 mm borders,
  // a tall 19 mm tray with the floating keycaps standing about 11.5 mm above its rim (30 mm overall).
  model: {
    bezel: { top: 4.5, right: 4.5, bottom: 4.5, left: 4.5 },
    height: 19,
    radius: 5,
    capHeight: 9.5,
    capLift: 2,
    colourways: ['white', 'black'],
    badge: { fromRight: 24, width: 16, height: 5, colour: '#c4122f' },
  },

  notes: [
    'Wired mode only: settings travel over USB. Fn + Tab switches between wired and wireless.',
    'The 2.4 GHz receiver is a separate USB device (3554:FA09) and is not supported.',
  ],
};
