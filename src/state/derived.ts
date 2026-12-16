import { useMemo } from 'react';
import { useStore } from './store';
import type { Layout, PhysicalKey } from '../core/layouts';
import { DEFAULT_BOARD, GENERIC_ID, autoLayout, type BoardProfile } from '../boards';
import { decodeProfile, describe, sameAction, type Action, type KeyAssignment } from '../core/keymap';
import type { LightState, Rgb } from '../three/effects';
import { EFFECT_COUNT, activeParams } from '../core/settings';
import { readLayout, readPalette } from '../core/customLighting';
import { useLightingUi } from './ui';
import type { Legend, LegendIcon } from '../three/Keyboard3D';

/** The connected keyboard's profile, or the default board before anything is connected. */
export function useBoard(): BoardProfile {
  return useStore((s) => s.link?.board) ?? DEFAULT_BOARD;
}

/** The physical layout to draw. Boards without a drawn layout get one detected from their factory key map. */
export function useLayout(): Layout {
  const board = useBoard();
  const factory = useStore((s) => s.factory);
  return useMemo(() => (board.id === GENERIC_ID && factory ? autoLayout(factory) : null) ?? board.layout, [board, factory]);
}

/** Showcase lighting used before a keyboard is connected. */
export const DEMO_LIGHT: LightState = { effect: 11, colour: 7, speed: 2, brightness: 4, on: true };

/** Effect palettes and per-key layouts as edited (drafts), for previews. */
export function useCustomLighting() {
  const blocks = useStore((s) => s.lightBlocks);
  const flash = useBoard().flash;
  const profile = useStore((s) => s.settings?.profile ?? 0);
  return useMemo(() => {
    const pal = flash.palettes !== undefined ? blocks.find((b) => b.addr === flash.palettes) : undefined;
    const keyBlocks = (flash.perKey ?? []).map((a) => blocks.find((b) => b.addr === a)?.draft).filter((b): b is Uint8Array => !!b);
    return {
      /** the 7 colours of an effect on the current profile, or undefined when the board has no palette memory */
      palette: (effect: number): Rgb[] | undefined => (pal && effect >= 1 && effect <= EFFECT_COUNT ? readPalette(pal.draft, profile, effect) : undefined),
      /** per-key layout n (378 bytes), or null */
      layout: (n: number) => (keyBlocks.length === (flash.perKey ?? []).length && keyBlocks.length ? readLayout(keyBlocks, n) : null),
      available: !!pal && keyBlocks.length > 0,
    };
  }, [blocks, flash, profile]);
}

export function useLight(): LightState {
  const settings = useStore((s) => s.settings);
  const preview = useStore((s) => s.preview);
  const onLighting = useStore((s) => s.page === 'lighting');
  const ui = useLightingUi();
  const custom = useCustomLighting();
  return useMemo(() => {
    // painting a per-key layout: show it at full brightness (or the level being previewed)
    if (onLighting && ui.tab === 'perkey' && custom.available) {
      return { effect: 1, colour: 0, speed: 0, brightness: ui.level ?? 4, on: true, custom: custom.layout(ui.slot) };
    }
    let base: LightState;
    if (preview) base = { ...preview, on: true };
    else if (!settings) return DEMO_LIGHT;
    else if (settings.custom && custom.available) {
      return { effect: 1, colour: 0, speed: 0, brightness: settings.custom.brightness, on: true, custom: custom.layout(settings.custom.slot) };
    } else {
      const e = activeParams(settings);
      base = { effect: settings.effect, colour: e.colour, speed: e.speed, brightness: e.brightness, on: true };
    }
    const reverse = base.reverse ?? settings?.effects[base.effect - 1]?.reverse ?? false;
    return { ...base, reverse, palette: custom.palette(base.effect) };
  }, [settings, preview, onLighting, ui.tab, ui.slot, ui.level, custom]);
}

export interface KeyData {
  draft: KeyAssignment[];
  saved: KeyAssignment[];
  factory: KeyAssignment[] | null;
  changed: Set<number>;
}

export function useKeyData(): KeyData | null {
  const profiles = useStore((s) => s.profiles);
  const editProfile = useStore((s) => s.editProfile);
  const factory = useStore((s) => s.factory);
  return useMemo(() => {
    const p = profiles[editProfile];
    if (!p) return null;
    const draft = decodeProfile(p.draft);
    const saved = decodeProfile(p.saved);
    const changed = new Set<number>();
    draft.forEach((k, i) => {
      const s = saved[i];
      if (!sameAction(k.normal, s.normal) || (k.fn ?? { kind: 'none' }).kind !== (s.fn ?? { kind: 'none' }).kind || (k.fn && s.fn && !sameAction(k.fn, s.fn))) changed.add(i);
    });
    return { draft, saved, factory: factory ? decodeProfile(factory) : null, changed };
  }, [profiles, editProfile, factory]);
}

const CAP_NAMES: Record<string, string> = {
  Escape: 'Esc', Backspace: '⌫', Tab: 'Tab', CapsLock: 'Caps', Enter: 'Enter', ShiftLeft: 'Shift', ShiftRight: 'Shift',
  ControlLeft: 'Ctrl', ControlRight: 'Ctrl', MetaLeft: 'Win', AltLeft: 'Alt', AltRight: 'Alt', Space: '',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Home: 'Home', Delete: 'Del', PageUp: 'PgUp', PageDown: 'PgDn',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
};

/** Printed keycap legend for a physical key (no keyboard data needed). */
export function capLegend(k: PhysicalKey): string {
  if (!k.code) return 'Fn';
  if (k.code in CAP_NAMES) return CAP_NAMES[k.code];
  if (k.code.startsWith('Key')) return k.code.slice(3);
  if (k.code.startsWith('Digit')) return k.code.slice(5);
  return k.code;
}

const ARROWS: Record<string, string> = { Up: '↑', Down: '↓', Left: '←', Right: '→', Bksp: '⌫' };
export const prettyLabel = (label: string) => ARROWS[label] ?? label;

/** Shifted symbol printed beside the main legend, as on the real caps. */
const SHIFT_CHAR: Record<string, string> = {
  '1': '!', '2': '@', '3': '#', '4': '$', '5': '%', '6': '^', '7': '&', '8': '*', '9': '(', '0': ')',
  '-': '_', '=': '+', '[': '{', ']': '}', '\\': '|', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?', '`': '~',
};

/** How the Fn-layer action is printed on the cap: a short text, an icon, or both. */
export function printFor(a: Action | null | undefined): { sub?: string; icon?: LegendIcon } | null {
  if (!a || a.kind === 'none') return null;
  switch (a.kind) {
    case 'key': return { sub: prettyLabel(describe(a).label) };
    case 'mod': return { sub: describe(a).label };
    case 'fn': return { sub: 'Fn' };
    case 'system':
      switch (a.sub) {
        case 0x0c: return { icon: 'radio', sub: '1' };
        case 0x0d: return { icon: 'radio', sub: '2' };
        case 0x0e: return { icon: 'radio', sub: '3' };
        case 0x0f: return { sub: 'RF' };
        case 0x10: return { icon: 'radio' };
        case 0x01: return { icon: 'lock' };
        case 0x02: return { sub: 'Lock' };
        case 0x12: return { icon: 'lock', sub: 'Fn' };
        case 0x09: return { icon: 'sun' };
        case 0x05: return { icon: 'reset' };
        case 0x07: return { sub: 'FX1' };
        case 0x13: return { sub: 'USB·RF' };
        default: return null; // unconfirmed functions aren't printed
      }
    case 'light':
      if (a.type === 0x0c) return { icon: a.sub === 1 ? 'sunUp' : 'sunDown' };
      if (a.type === 0x0d) return { icon: a.sub === 1 ? 'faster' : 'slower' };
      if (a.type === 0x12) return { icon: 'colour' };
      return a.sub === 1 ? { icon: 'fx', sub: '+' } : a.sub === 2 ? { icon: 'fx', sub: '−' } : { icon: 'fx' };
    case 'media':
    case 'power':
    case 'mouse':
    case 'macro':
    case 'profile':
      return { sub: describe(a).label };
    case 'raw': return { sub: '•' };
  }
}

export function legendFor(key: PhysicalKey, data: KeyData | null, layer: 'base' | 'fn', opts: { print?: boolean; stockFn?: BoardProfile['stockFn'] } = {}): Legend {
  const a = data?.draft[key.index];
  if (!a) {
    const main = capLegend(key);
    const pr = opts.print && key.code ? printFor(opts.stockFn?.[key.code]) : null;
    return { main, shift: SHIFT_CHAR[main], ...pr };
  }
  const changed = data!.changed.has(key.index);
  if (layer === 'fn') {
    if (!a.fn || a.fn.kind === 'none') return { main: prettyLabel(describe(a.normal).label), tone: 'muted' };
    return { main: prettyLabel(describe(a.fn).label), tone: changed ? 'changed' : 'accent' };
  }
  const main = a.normal.kind === 'none' || (a.normal.kind === 'key' && a.normal.usage === 0x2c) ? '' : prettyLabel(describe(a.normal).label);
  const pr = opts.print ? printFor(a.fn) : null;
  return { main, shift: a.normal.kind === 'key' ? SHIFT_CHAR[main] : undefined, ...pr, tone: changed ? 'changed' : 'normal' };
}
