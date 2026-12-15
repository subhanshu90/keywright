// Ready-made Fn-layer keys the Keys page offers. Each one only adds to the draft; nothing is written until
// the user applies it. Shortcuts differ between macOS and everything else.
import type { Action } from './keymap';
import { isMac } from './platform';

export interface Suggestion {
  id: string;
  title: string;
  why: string;
  /** KeyboardEvent.code of the key that gets it, on the Fn layer */
  code: string;
  action: Action;
}

// modifier mask bits: Ctrl 1, Shift 2, Alt/Option 4, Win/Command 8
const combo = (mods: number, usage: number): Action => ({ kind: 'key', usage, mods });
const media = (usage: number): Action => ({ kind: 'media', usage });

const WINDOWS: Suggestion[] = [
  { id: 'screenshot', title: 'Screenshot', why: 'Snip any part of the screen (Win + Shift + S)', code: 'KeyS', action: combo(8 | 2, 0x16) },
  { id: 'lock', title: 'Lock the PC', why: 'Win + L, in one press when you step away', code: 'KeyL', action: combo(8, 0x0f) },
  { id: 'desktop', title: 'Show desktop', why: 'Win + D hides every window; press again to bring them back', code: 'KeyD', action: combo(8, 0x07) },
  { id: 'clipboard', title: 'Clipboard history', why: 'Win + V pastes anything you copied recently', code: 'KeyV', action: combo(8, 0x19) },
  { id: 'emoji', title: 'Emoji and symbols', why: 'Win + . opens the picker in any text box', code: 'Semicolon', action: combo(8, 0x37) },
  { id: 'tasks', title: 'Task Manager', why: 'Ctrl + Shift + Esc, for when something hangs', code: 'KeyT', action: combo(1 | 2, 0x29) },
];

const MAC: Suggestion[] = [
  { id: 'screenshot', title: 'Screenshot', why: 'Pick part of the screen (Command + Shift + 4)', code: 'KeyS', action: combo(8 | 2, 0x21) },
  { id: 'lock', title: 'Lock the Mac', why: 'Control + Command + Q when you step away', code: 'KeyL', action: combo(1 | 8, 0x14) },
  { id: 'spotlight', title: 'Spotlight', why: 'Command + Space, in one press', code: 'KeyD', action: combo(8, 0x2c) },
  { id: 'mission', title: 'Mission Control', why: 'Control + Up shows every window', code: 'KeyV', action: combo(1, 0x52) },
  { id: 'emoji', title: 'Emoji and symbols', why: 'Control + Command + Space opens the picker', code: 'Semicolon', action: combo(1 | 8, 0x2c) },
  { id: 'forcequit', title: 'Force Quit', why: 'Option + Command + Esc, for when something hangs', code: 'KeyT', action: combo(4 | 8, 0x29) },
];

const ANY: Suggestion[] = [
  { id: 'play', title: 'Play or pause', why: 'Works with most music and video apps', code: 'KeyK', action: media(0xcd) },
  { id: 'next', title: 'Next track', why: 'Skip ahead; pair it with the previous-track key', code: 'Period', action: media(0xb5) },
  { id: 'prev', title: 'Previous track', why: 'Back to the start, then the last track', code: 'Comma', action: media(0xb6) },
  { id: 'volup', title: 'Volume up', why: 'Next to volume down, easy to find by feel', code: 'BracketRight', action: media(0xe9) },
  { id: 'voldown', title: 'Volume down', why: 'Next to volume up', code: 'BracketLeft', action: media(0xea) },
  { id: 'mute', title: 'Mute', why: 'Silence everything at once', code: 'KeyM', action: media(0xe2) },
  { id: 'wired', title: 'Second wired/wireless switch', why: 'Fn + Tab is the only stock way back from wireless, where no app can reach the keyboard. This is a spare in case Tab ever stops working.', code: 'Backspace', action: { kind: 'system', sub: 0x13 } },
];

export const suggestions = (mac = isMac()): Suggestion[] => [...(mac ? MAC : WINDOWS), ...ANY];
