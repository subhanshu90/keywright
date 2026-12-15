// The keyboard lives on one full-screen stage. Each page marks out the area it wants the keyboard in
// (the "frame"); the camera glides to fit the board inside it and the studio light follows.
import { PRESETS, type LightState } from '../three/effects';

export const stage = {
  frame: null as HTMLElement | null,
  backdrop: null as HTMLElement | null,
};

export const setFrame = (el: HTMLElement | null) => { if (el) stage.frame = el; };
export const setBackdrop = (el: HTMLElement | null) => { stage.backdrop = el; };

const RAINBOW = 'conic-gradient(from 210deg, #ff5a5a, #ffd45a, #5aff9a, #5ad4ff, #7a6bff, #ff5ad4, #ff5a5a)';

/** The room tint for a lighting state: the colour the keyboard is glowing. */
export function ambientOf(light: LightState): { rgb: string; fill: string; glow: string } {
  if (light.colour === 7) return { rgb: '170 150 255', fill: RAINBOW, glow: '190 176 255' };
  const [r, g, b] = PRESETS[light.colour]?.rgb ?? [1, 1, 1];
  // lift pure primaries a little so they read as light, not paint
  const lift = (v: number) => Math.round(70 + v * 185);
  const glow = `${lift(r)} ${lift(g)} ${lift(b)}`;
  // white light has no hue, so the accent falls back to the theme's ink colour
  const rgb = light.colour === 6 ? 'var(--fg-rgb)' : glow;
  return { rgb, fill: `rgb(${rgb})`, glow };
}

export const swatchFill = (colour: number) => colour === 7 ? RAINBOW : `rgb(${(PRESETS[colour]?.rgb ?? [1, 1, 1]).map((v) => Math.round(v * 255)).join(' ')})`;

/** Per-step colour for five-step dials: a hue sweep for rainbow, otherwise the ambient colour. */
export const stepTint = (colour: number) => colour === 7 ? (i: number) => `hsl(${(i * 62 + 340) % 360} 90% 66%)` : undefined;
