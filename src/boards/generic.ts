// Fallback profile for keyboards nobody has added yet. They speak the same protocol, so the app can read
// them, but it doesn't know their flash map for sure: generic boards are always read-only.
import { gridLayout, buildLayout, type KeySpec, type Layout } from '../core/layouts';
import { decodeProfile, looksLikeKeymap } from '../core/keymap';
import { codeForUsage } from '../core/hidcodes';
import type { BoardProfile } from './types';

export const GENERIC_ID = 'generic-byk916';

export function genericBoard(vendorId: number, productId: number, productName?: string): BoardProfile {
  return {
    id: GENERIC_ID,
    name: productName?.trim() || 'Unknown keyboard',
    maker: 'Unknown',
    usb: [{ vendorId, productId }],
    chip: { vendor: vendorId === 0x258a ? 'Sinowealth' : 'Unknown', family: 'BYK916-compatible', core: '8051', flashKB: 64 },
    verified: false,
    layout: gridLayout(),
    flash: { settings: 0xb400, profiles: [0xd400, 0xd800], factory: 0xc800 },
    model: {
      bezel: { top: 5, right: 5, bottom: 5, left: 5 },
      height: 18,
      radius: 5,
      capHeight: 9.5,
      capLift: 2,
      colourways: ['black', 'white'],
    },
    notes: ['Not in the app yet. Everything is read-only; save an identification report to add it.'],
  };
}

/**
 * A best-guess layout from a factory key map: every matrix position that has a key becomes a 1u key at its
 * matrix column, on its matrix row. Good enough to remap and test keys on a board nobody has drawn yet.
 */
export function autoLayout(factory: Uint8Array): Layout | null {
  if (!looksLikeKeymap(factory)) return null;
  const keys = decodeProfile(factory).filter((k) => k.normal.kind !== 'none');
  if (keys.length < 10) return null;
  const rows = [...new Set(keys.map((k) => k.index % 6))].sort((a, b) => a - b);
  return buildLayout('auto', `Detected matrix (${keys.length} keys)`, rows.map((row) => {
    const inRow = keys.filter((k) => k.index % 6 === row).sort((a, b) => a.index - b.index);
    let x = 0;
    const specs: KeySpec[] = inRow.map((k) => {
      const col = Math.floor(k.index / 6);
      const gap = col - x;
      x = col + 1;
      const a = k.normal;
      const code = a.kind === 'key' || a.kind === 'mod' ? codeForUsage(a.usage) : null;
      return [col, 1, code, gap];
    });
    return { row, keys: specs };
  }));
}
