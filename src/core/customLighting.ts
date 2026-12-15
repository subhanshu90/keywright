// Custom lighting on the stock firmware: per-key colour layouts, effect palettes and the direction flag.
// From the lighting engine (custom modes 0x20-0x24 at 2A14, palettes read with MOVC) and checked in an
// emulator; see docs/research/custom-lighting.md.
//
// Per-key layout n (0-4) is 378 bytes at 0xBC00 + 0x17A·n: three planes of 21 × 6, blue first, then green,
// then red; byte = plane·126 + 21·Y + X, where X/Y is the firmware's grid position of the key (the Z row
// sits one column right). Values 0-255, scaled by the layout's brightness. Repainted from flash every
// ~50 ms, so a write shows without a reload.
//
// Palettes: 0xB800 + 0x1F8·profile + 21·effect + 3·colour, bytes R, G, B; colour 0-6 of each effect.

export const PERKEY_BASE = 0xbc00;
export const PERKEY_SLOTS = 5;
export const PERKEY_SIZE = 0x17a;
export const PERKEY_BLOCKS = [0xbc00, 0xc000];
export const PALETTE_BLOCK = 0xb800;
const W = 21;
const PLANE = 126;

export type Rgb8 = [number, number, number];

/** The 378 bytes of layout n, gathered from the two 1 KB blocks that hold the layouts. */
export function readLayout(blocks: Uint8Array[], n: number): Uint8Array {
  const out = new Uint8Array(PERKEY_SIZE);
  const start = PERKEY_BASE + PERKEY_SIZE * n;
  for (let i = 0; i < PERKEY_SIZE; i++) {
    const a = start + i;
    const b = Math.floor((a - PERKEY_BASE) / 0x400);
    out[i] = blocks[b]?.[(a - PERKEY_BASE) % 0x400] ?? 0;
  }
  return out;
}

/** Copies of the blocks with layout n replaced (layout 2 straddles both blocks). */
export function writeLayout(blocks: Uint8Array[], n: number, layout: Uint8Array): Uint8Array[] {
  const out = blocks.map((b) => new Uint8Array(b));
  const start = PERKEY_BASE + PERKEY_SIZE * n;
  for (let i = 0; i < PERKEY_SIZE; i++) {
    const a = start + i;
    out[Math.floor((a - PERKEY_BASE) / 0x400)][(a - PERKEY_BASE) % 0x400] = layout[i];
  }
  return out;
}

export function layoutColour(layout: Uint8Array, x: number, y: number): Rgb8 {
  const i = W * y + x;
  return [layout[2 * PLANE + i], layout[PLANE + i], layout[i]];
}

export function setLayoutColour(layout: Uint8Array, x: number, y: number, [r, g, b]: Rgb8): Uint8Array {
  const out = new Uint8Array(layout);
  const i = W * y + x;
  out[i] = b; out[PLANE + i] = g; out[2 * PLANE + i] = r;
  return out;
}

export function fillLayout(cells: { x: number; y: number }[], [r, g, b]: Rgb8): Uint8Array {
  const out = new Uint8Array(PERKEY_SIZE);
  for (const { x, y } of cells) { const i = W * y + x; out[i] = b; out[PLANE + i] = g; out[2 * PLANE + i] = r; }
  return out;
}

const paletteOffset = (profile: number, effect: number, colour: number) => 0x1f8 * profile + 21 * effect + 3 * colour;

/** The 7 colours of an effect on a profile (from the 0xB800 block). */
export function readPalette(block: Uint8Array, profile: number, effect: number): Rgb8[] {
  return Array.from({ length: 7 }, (_, c) => {
    const o = paletteOffset(profile, effect, c);
    return [block[o], block[o + 1], block[o + 2]] as Rgb8;
  });
}

export function setPaletteColour(block: Uint8Array, profile: number, effect: number, colour: number, rgb: Rgb8): Uint8Array {
  if (colour < 0 || colour > 6 || effect < 1 || effect > 20) throw new Error('Palette entry out of range');
  const out = new Uint8Array(block);
  out.set(rgb, paletteOffset(profile, effect, colour));
  return out;
}

/** What the direction flag (colour byte bit 7) does for each effect, from emulation. */
export const DIRECTION: Record<number, 'reverses' | 'breaks' | 'none'> = {
  1: 'none', 2: 'none', 3: 'reverses', 4: 'breaks', 5: 'none', 6: 'reverses', 7: 'breaks', 8: 'none', 9: 'none', 10: 'none',
  11: 'reverses', 12: 'none', 13: 'breaks', 14: 'reverses', 15: 'reverses', 16: 'reverses', 17: 'none', 18: 'breaks', 19: 'none', 20: 'breaks',
};

// Picked colours are sRGB (what screens show); the LEDs take linear PWM duty. Sent unconverted, dim
// channels come out several times too bright: purple turns pink and red turns salmon.
const toLinear = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const toScreen = (d: number) => { const l = d / 255; return l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055; };
/** Screen colour -> LED duty, as stored on the keyboard. */
export const toDuty = ([r, g, b]: Rgb8): Rgb8 => [toLinear(r), toLinear(g), toLinear(b)].map((v) => Math.round(v * 255)) as Rgb8;
/** LED duty -> the screen colour that looks like it. */
export const fromDuty = ([r, g, b]: Rgb8): Rgb8 => [toScreen(r), toScreen(g), toScreen(b)].map((v) => Math.round(v * 255)) as Rgb8;

export const hex = ([r, g, b]: Rgb8) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
export const fromHex = (h: string): Rgb8 => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
