// The keyboard's 20 hardware lighting effects, re-implemented from the firmware (BYK916, lighting engine at
// CODE 0x0441). Every rule, table and timing below was read from the disassembly and checked by running the
// firmware's own engine in an 8051 emulator; see re/ghidra-out/lighting-effects.md for the evidence.
//
// The firmware works on a grid of X 0-20 by Y 0-5 (Y = matrix row). Time runs in ticks of about 0.495 ms.
// Colours are LED PWM duties (0-255 per channel), scaled by brightness k/30 with k = {2, 8, 14, 21, 30}.
// LightEngine.read() returns linear light, which three.js gamma-encodes for the screen.
import type { PhysicalKey } from '../core/layouts';

export type Rgb = [number, number, number];

export const PRESETS: { name: string; rgb: Rgb }[] = [
  { name: 'Red', rgb: [1, 0, 0] },
  { name: 'Yellow', rgb: [1, 1, 0] },
  { name: 'Green', rgb: [0, 1, 0] },
  { name: 'Cyan', rgb: [0, 1, 1] },
  { name: 'Blue', rgb: [0, 0, 1] },
  { name: 'Magenta', rgb: [1, 0, 1] },
  { name: 'White', rgb: [1, 1, 1] },
  { name: 'Rainbow', rgb: [1, 1, 1] },
];

/** PWM duty per brightness level (CODE 0x1108): {2, 8, 14, 21, 30} / 30. Level 0 is dim, not off. */
export const DUTY = [2, 8, 14, 21, 30].map((k) => k / 30);

export interface EffectInfo {
  id: number;
  name: string;
  blurb: string;
  /** reacts to key presses */
  reactive: boolean;
  /** picks its own colours; the colour setting (and Fn + Enter) does nothing */
  ownColours: boolean;
  /** speed setting has no effect */
  speedless: boolean;
  known: true;
}

const E = (id: number, name: string, blurb: string, o: Partial<Pick<EffectInfo, 'reactive' | 'ownColours' | 'speedless'>> = {}): EffectInfo => ({
  id, name, blurb, reactive: !!o.reactive, ownColours: !!o.ownColours, speedless: !!o.speedless, known: true,
});

export const EFFECTS: EffectInfo[] = [
  E(1, 'Static', 'One steady colour. Rainbow paints rings around the U key, red in the middle to blue at the edges.', { speedless: true }),
  E(2, 'Breathing', 'The whole board fades in and out. Rainbow is a fixed blue-to-green gradient that breathes.'),
  E(3, 'Spectrum cycle', 'Every key shows the same colour, cycling slowly through the rainbow.', { ownColours: true }),
  E(4, 'Reactive line', 'A press sends two dots of light along its row, left and right, with fading tails.', { reactive: true }),
  E(5, 'Raindrops', 'Drops of light fall down random columns.'),
  E(6, 'Swirl', 'Light flows right across the top rows and left across the bottom rows.'),
  E(7, 'Ripple', 'A press sends a diamond-shaped ripple outwards from the key.', { reactive: true }),
  E(8, 'Starlight', 'Random keys slowly glow up and fade away, like twinkling stars.'),
  E(9, 'Reactive fade-in', 'Every key is lit. A pressed key goes dark and fades back in when you let go.', { reactive: true }),
  E(10, 'Snake', 'A light zig-zags across the board row by row, trailing a fading tail.'),
  E(11, 'Rainbow wave', 'A wave rolls from left to right: a moving spectrum in rainbow, a brightness wave in other colours.'),
  E(12, 'Reactive', 'Keys light up while held and fade out after you let go.', { reactive: true }),
  E(13, 'Auto ripple', 'Diamond ripples spread on their own from the top and bottom middle of the board.'),
  E(14, 'Scanner', 'A full-height bar sweeps left and right, leaving a trail.'),
  E(15, 'Pinwheel', 'A rainbow pinwheel turns clockwise around the middle of the board.', { ownColours: true }),
  E(16, 'Rainbow rows', 'Rainbow bands move down the board, one row at a time.', { ownColours: true }),
  E(17, 'Rainbow rings', 'Rainbow rings flow outwards from the U key.', { ownColours: true }),
  E(18, 'Converge and burst', 'Light runs in from two corners to the J key, then bursts outwards.'),
  E(19, 'Curtain', 'Two bars slide in from the sides, meet in the middle and slide back out.'),
  E(20, 'Cross', 'A press shoots light up, down, left and right from the key.', { reactive: true }),
];

/** An effect by number. Other firmware may run one this app doesn't know; that gets a plain name and no controls to trust. */
export const effectInfo = (id: number): EffectInfo => EFFECTS[id - 1] ?? E(id, `Effect ${id}`, 'Keywright doesn’t know this effect. Pick another one to change it.', { ownColours: true, speedless: true });

export interface LightState {
  effect: number; colour: number; speed: number; brightness: number; on: boolean;
  /** direction flag (colour byte bit 7): reverses 3, 6, 11, 14 (rainbow), 15 and 16; hides 4, 7, 13 and 20 */
  reverse?: boolean;
  /** the effect's 7 colours as stored on the keyboard (0-255), when they differ from the presets */
  palette?: Rgb[];
  /** a per-key colour layout (378 bytes: blue, green, red planes of 21 × 6) shown instead of an effect */
  custom?: Uint8Array | null;
}

// ---------------------------------------------------------------- firmware tables

const RISE = [0x01, 0x03, 0x05, 0x07, 0x0a, 0x0e, 0x12, 0x16, 0x1a, 0x20, 0x26, 0x2c, 0x32, 0x39, 0x41, 0x49, 0x51, 0x59, 0x63, 0x6d, 0x77, 0x81, 0x8c, 0x98, 0xa4, 0xb0, 0xbc, 0xc8, 0xd5, 0xe3, 0xf1, 0xff];
const FALL = [0xf8, 0xea, 0xdc, 0xce, 0xc2, 0xb6, 0xaa, 0x9e, 0x92, 0x86, 0x7c, 0x72, 0x68, 0x5e, 0x55, 0x4d, 0x45, 0x3d, 0x35, 0x2f, 0x29, 0x23, 0x1d, 0x18, 0x14, 0x10, 0x0c, 0x08, 0x06, 0x04, 0x02, 0x00];

/** HUE192 (CODE 0x13F0): red 0, yellow 31, green 63, cyan 95, blue 127, magenta 159, red 191. */
export const HUE192: Rgb[] = [];
for (let i = 0; i < 32; i++) HUE192.push([0xff, RISE[i], 0]);
for (let i = 0; i < 32; i++) HUE192.push([FALL[i], 0xff, 0]);
for (let i = 0; i < 32; i++) HUE192.push([0, 0xff, RISE[i]]);
for (let i = 0; i < 32; i++) HUE192.push([0, FALL[i], 0xff]);
for (let i = 0; i < 32; i++) HUE192.push([RISE[i], 0, 0xff]);
for (let i = 0; i < 32; i++) HUE192.push([0xff, 0, FALL[i]]);

/** HUE128 (CODE 0x1630), used only by the pinwheel: blue 0, cyan 21, green 43, yellow 70, red 86, magenta 107. */
const HUE128: Rgb[] = (
  '0005FF 0011FF 001DFF 0030FF 0041FF 0055FF 0069FF 007FFF 0089FF 0094FF 00A1FF 00ABFF 00B6FF 00C0FF 00CAFF 00D3FF ' +
  '00DCFF 00E5FF 00EDFF 00F3FF 00FAFF 00FFFF 00FFFA 00FFF6 00FFEE 00FFE7 00FFDF 00FFD6 00FFCD 00FFC3 00FFBA 00FFAF ' +
  '00FFA5 00FF99 00FF8F 00FF82 00FF72 00FF5D 00FF49 00FF36 00FF25 00FF15 00FF08 00FF00 0BFF00 16FF00 24FF00 34FF00 ' +
  '46FF00 57FF00 6AFF00 7EFF00 88FF00 90FF00 98FF00 9FFF00 A8FF00 B0FF00 B7FF00 C0FF00 C6FF00 CEFF00 D4FF00 DCFF00 ' +
  'E1FF00 E7FF00 EDFF00 F3FF00 F7FF00 FBFF00 FFFF00 FFF900 FFF200 FFEC00 FFE100 FFD700 FFCE00 FFC300 FFB700 FFAA00 ' +
  'FF9F00 FF9100 FF8400 FF6900 FF4400 FF2200 FF0A00 FF0005 FF0011 FF001E FF0032 FF0045 FF005B FF0071 FF0083 FF008E ' +
  'FF009B FF00A5 FF00B1 FF00BD FF00C7 FF00D1 FF00DB FF00E5 FF00EC FF00F3 FF00FA FF00FF FA00FF F300FF ED00FF E400FF ' +
  'DC00FF D100FF C800FF BD00FF B200FF A800FF 9E00FF 8F00FF 8300FF 6F00FF 5A00FF 4500FF 3200FF 1F00FF 1000FF 0500FF'
).split(' ').map((h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)] as Rgb);

/** Breathing curves: BREATH128 (0x1274) 0 → 255 → 0, BREATH96 (0x1214) 22 → 255 → 22. */
const RAMP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20, 22, 24, 27, 30, 33, 36, 39, 42, 45, 49, 53, 57, 61, 65, 69, 73, 77, 81, 85, 89, 94, 99, 104, 109, 114, 119, 124, 129, 134, 140, 146, 152, 158, 164, 170, 176, 182, 188, 194, 200, 206, 213, 220, 227, 234, 241, 248, 255];
export const BREATH128 = [...RAMP, ...[...RAMP].reverse()];
export const BREATH96 = [...RAMP.slice(16), ...RAMP.slice(16).reverse()];

/** Rings around U (X7, Y2) used by effects 1 and 17 (CODE 0x1127); later rings overwrite earlier ones. */
const RINGS: [number, number][][] = [
  [[7, 2]],
  [[7, 1], [8, 1], [6, 2], [8, 2], [6, 3], [7, 3]],
  [[7, 0], [8, 0], [6, 1], [5, 2], [5, 3], [6, 4], [7, 4], [8, 4], [8, 3], [9, 2], [9, 1]],
  [[6, 0], [5, 1], [4, 2], [4, 3], [5, 4], [5, 5], [9, 0], [10, 1], [10, 2], [9, 3], [9, 4]],
  [[5, 0], [4, 1], [3, 2], [3, 3], [4, 4], [10, 0], [11, 1], [11, 2], [10, 3], [10, 4], [8, 5]],
  [[4, 0], [3, 1], [2, 2], [2, 3], [3, 4], [11, 0], [12, 1], [12, 2], [11, 3], [11, 4], [9, 5], [12, 3]],
  [[3, 0], [2, 1], [1, 2], [1, 3], [2, 4], [2, 5], [12, 0], [13, 0], [13, 1], [13, 2], [13, 3], [12, 4], [10, 5]],
  [[2, 0], [1, 1], [0, 2], [0, 3], [1, 4], [1, 5], [14, 0], [14, 2], [14, 1], [14, 3], [13, 4], [12, 5], [13, 4]],
  [[1, 0], [0, 0], [0, 1], [0, 5], [0, 4], [14, 4], [14, 5], [13, 5], [14, 2]],
];

/** Effect 6 start phases (CODE 0x1372 for colours 0-6, 0x12F4 for rainbow): top 3 rows, then bottom 3 rows. */
const E6_TOP = [0, 7, 14, 21, 28, 35, 42, 49, 56, 63, 70, 77, 84, 91, 95, 0, 7, 14, 21, 28, 35];
const E6_BOTTOM = [84, 77, 70, 63, 56, 49, 42, 35, 28, 21, 14, 7, 95, 91, 84, 77, 70, 63, 56, 49, 42];
const E6R_TOP = [1, 6, 11, 16, 21, 26, 31, 36, 41, 46, 51, 56, 61, 66, 71, 76, 81, 86, 90, 95, 99];
const E6R_BOTTOM = [191, 190, 188, 185, 180, 175, 170, 165, 160, 155, 150, 145, 140, 135, 130, 125, 120, 116, 112, 108, 103];

/** Effect 15 start phases (CODE 0x97F8): an angle around (X8, Y2.5), rows Y0-Y5. */
const E15 = [
  [82, 83, 84, 85, 87, 89, 92, 98, 105, 115, 120, 124, 127, 1, 3, 5, 6, 7, 81, 81, 8],
  [80, 80, 81, 82, 83, 85, 86, 95, 108, 120, 127, 1, 3, 6, 7, 8, 9, 9, 79, 79, 10],
  [77, 78, 78, 79, 79, 80, 82, 90, 125, 6, 8, 9, 9, 10, 11, 11, 11, 12, 77, 77, 12],
  [72, 71, 70, 69, 68, 67, 66, 52, 23, 17, 16, 15, 15, 15, 14, 14, 14, 13, 74, 73, 13],
  [69, 68, 67, 66, 64, 61, 52, 39, 27, 24, 22, 19, 19, 18, 18, 18, 17, 16, 71, 70, 15],
  [68, 66, 64, 62, 54, 48, 41, 31, 25, 23, 22, 21, 20, 20, 19, 18, 17, 17, 70, 69, 16],
];

/** Effect 18 converge path (CODE 0x119C): two fronts from opposite corners meeting at J (X7, Y3). */
const E18_PATH: [number, number][][] = [
  [[0, 0], [14, 5]], [[0, 1], [1, 0], [13, 5], [14, 4], [13, 4]], [[2, 0], [1, 1], [0, 2], [12, 5], [13, 4], [14, 3]],
  [[3, 0], [2, 1], [1, 2], [10, 5], [12, 4], [13, 3]], [[4, 0], [3, 1], [2, 2], [9, 5], [11, 4], [11, 3]],
  [[5, 0], [4, 1], [3, 2], [8, 5], [10, 4], [10, 3]], [[6, 0], [5, 1], [4, 2], [9, 3], [9, 4], [12, 3]],
  [[7, 0], [6, 1], [5, 2], [8, 4], [8, 3]], [[7, 1], [6, 2], [7, 4], [6, 3]], [[8, 1], [8, 2], [8, 4], [8, 3]],
  [[6, 3], [7, 2], [8, 4], [7, 4]], [[7, 2], [8, 2], [7, 4], [6, 3]], [[8, 2], [8, 3], [6, 3], [7, 2]],
  [[8, 3], [8, 4]], [[7, 4], [8, 2]], [[6, 3], [8, 3]], [[7, 2], [8, 4]], [[8, 2], [7, 4]], [[7, 3]], [[7, 3]],
];

// Step period in ticks for speed 0..4: the firmware interval plus the CPU time the step itself takes
// (measured in emulation, ±30 %). Effects 18 and 19 animate every third interval.
const PERIOD: Record<number, number[]> = {
  1: [46, 46, 46, 46, 46],
  2: [94, 79, 64, 49, 34],
  3: [120, 105, 90, 65, 35],
  4: [117, 104, 92, 64, 37],
  5: [106, 101, 86, 56, 42],
  6: [40.5, 34.5, 28.5, 22.5, 16.5],
  7: [117, 104, 92, 64, 37],
  8: [176, 148, 120, 92, 65],
  9: [131, 116, 101, 76, 46],
  10: [88, 75, 62, 49, 35],
  11: [38, 32, 26, 20, 14],
  12: [94.5, 79.5, 64.5, 49.5, 24.5],
  13: [113, 99, 85, 71, 57],
  14: [89, 74, 64, 54, 45],
  15: [106, 91, 76, 61, 46],
  16: [60, 45, 30, 21, 12],
  17: [60, 45, 30, 21, 12],
  18: [85, 70, 55, 40, 25],
  19: [85, 70, 55, 40, 25],
  20: [117, 104, 92, 64, 37],
};
/** How often the trail fade (2E3F) or star fade (0E17) runs, in ticks. */
const FADE: Record<number, number> = { 4: 18.2, 5: 15.5, 7: 18.2, 8: 16.1, 10: 18.2, 13: 18.2, 14: 18.2, 20: 18.2 };

export const TICK_SECONDS = 0.000495;
const W = 21;
const H = 6;

/** Grid position the firmware uses for a key: the matrix column, except the Z row which is shifted one right. */
export function gridOf(k: Pick<PhysicalKey, 'col' | 'row'>): { x: number; y: number } {
  return { x: k.row === 4 && k.col >= 1 && k.col <= 11 ? k.col + 1 : k.col, y: k.row };
}

const BLACK: Rgb = [0, 0, 0];

/** A stateful replica of one keyboard's lighting engine. */
export class LightEngine {
  private frame = new Float32Array(W * H * 3);
  private base = new Float32Array(W * H * 3);
  private level = new Uint8Array(W * H);
  private hold = new Uint8Array(W * H);
  private trig = new Uint8Array(W * H);
  private ph = new Int16Array(W * H);
  private A = new Uint8Array(W);
  private B = new Uint8Array(W);
  private C = new Uint8Array(W);
  private D = new Uint8Array(W);
  private st: LightState | null = null;
  private ticks = 0;
  private stepT = 0;
  private fadeT = 0;
  private half = 0;
  private phase = 0;
  private count = 0;
  private x = 0;
  private y = 0;
  private dx = 1;
  private dy = 1;
  private drops = new Int8Array(W).fill(-1);
  private exploding = false;
  private cells: { x: number; y: number }[] = [];
  private lastInput = -1e9;
  private demoRelease: { x: number; y: number; at: number } | null = null;
  private nextDemo = 0.6;

  /** Keys that exist on this board, for automatic demo presses on reactive effects. */
  setCells(cells: { x: number; y: number }[]) { this.cells = cells; }

  setLight(s: LightState) {
    const prev = this.st;
    this.st = { ...s };
    if (!prev || prev.effect !== s.effect || prev.colour !== s.colour) this.init();
    else if (prev.speed !== s.speed || prev.brightness !== s.brightness) {
      if (s.effect === 1) this.count = 0;
      if (s.effect === 8 || s.effect === 9) this.init();
    }
  }

  private get seconds() { return this.ticks * TICK_SECONDS; }
  private rnd() { return Math.floor(this.ticks) & 0xff; }
  private hue(i: number): Rgb { return HUE192[((i % 192) + 192) % 192]; }
  private palette(): Rgb {
    const n = Math.min(this.st!.colour, 6);
    const own = this.st!.palette?.[n];
    if (own) return own;
    const c = PRESETS[n].rgb;
    return [c[0] * 255, c[1] * 255, c[2] * 255];
  }
  /** One step of a phase counter: backwards normally, forwards with the direction flag. */
  private turn(v: number, n: number) { return this.st!.reverse ? (v + 1) % n : (v + n - 1) % n; }
  /** The colour a step paints with: the palette colour, or a "random" hue from the tick counter for rainbow. */
  private paintColour(): Rgb { return this.st!.colour === 7 ? this.hue(this.rnd() % 192) : this.palette(); }

  private set(x: number, y: number, c: Rgb, scale = 1) {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const i = (y * W + x) * 3;
    this.frame[i] = c[0] * scale; this.frame[i + 1] = c[1] * scale; this.frame[i + 2] = c[2] * scale;
  }
  private paint(x: number, y: number, c: Rgb) {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    this.set(x, y, c);
    this.level[y * W + x] = 32;
  }

  private init() {
    const s = this.st!;
    this.frame.fill(0); this.base.fill(0); this.level.fill(0); this.hold.fill(0); this.trig.fill(0);
    this.A.fill(0); this.B.fill(0); this.C.fill(0); this.D.fill(0); this.drops.fill(-1);
    this.stepT = 0; this.fadeT = 0; this.half = 0; this.phase = 0; this.count = 0;
    this.x = 0; this.y = 0; this.dx = 1; this.dy = 1; this.exploding = false;
    if (s.effect === 6) {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        this.ph[y * W + x] = s.colour === 7 ? (y < 3 ? E6R_TOP : E6R_BOTTOM)[x] : (y < 3 ? E6_TOP : E6_BOTTOM)[x];
      }
    }
    if (s.effect === 15) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) this.ph[y * W + x] = E15[y][x];
    if (s.effect === 9) {
      let n = 0;
      const start = this.rnd();
      for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
        const c = s.colour === 7 ? this.hue(start + 50 * n++) : this.palette();
        const i = (y * W + x) * 3;
        this.base[i] = c[0]; this.base[i + 1] = c[1]; this.base[i + 2] = c[2];
        this.set(x, y, c);
        this.level[y * W + x] = 32;
      }
    }
    if (s.effect === 13) this.seed(6, 0, true);
  }

  private seed(x: number, y: number, vertical: boolean) {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const bit = 1 << y;
    this.A[x] |= bit; this.B[x] |= bit;
    if (vertical) { this.C[x] |= bit; this.D[x] |= bit; }
  }

  /** Wave bitmaps (5362 diamond / 78E7 cross): paint, then move left / right / up / down. */
  private wave(diamond: boolean) {
    const c = this.paintColour();
    for (let x = 0; x < W; x++) {
      const bits = this.A[x] | this.B[x] | this.C[x] | this.D[x];
      if (bits) for (let y = 0; y < H; y++) if (bits & (1 << y)) this.paint(x, y, c);
    }
    for (let x = 0; x < W; x++) { this.C[x] >>= 1; this.D[x] = (this.D[x] << 1) & 0x3f; }
    for (let x = 0; x < W - 1; x++) this.A[x] = this.A[x + 1];
    this.A[W - 1] = 0;
    for (let x = W - 1; x > 0; x--) this.B[x] = this.B[x - 1];
    this.B[0] = 0;
    if (diamond) for (let x = 0; x < W; x++) { const v = this.C[x] | this.D[x]; this.A[x] |= v; this.B[x] |= v; }
  }

  /** Trail fade (2E3F): half the rows per call; v = v·L/32, then L − 1. Held LEDs are skipped. */
  private fadeTrail() {
    const y0 = this.half ? 3 : 0;
    this.half ^= 1;
    for (let y = y0; y < y0 + 3; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (this.hold[i]) continue;
      const L = this.level[i];
      const f = i * 3;
      this.frame[f] = Math.floor(this.frame[f] * L / 32);
      this.frame[f + 1] = Math.floor(this.frame[f + 1] * L / 32);
      this.frame[f + 2] = Math.floor(this.frame[f + 2] * L / 32);
      this.level[i] = L > 0 ? L - 1 : 0;
    }
  }

  /** Star fade (0E17): linear rise to full while triggered, then linear fall. */
  private fadeStars() {
    const y0 = this.half ? 3 : 0;
    this.half ^= 1;
    for (let y = y0; y < y0 + 3; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const f = i * 3;
      const L = this.level[i];
      this.frame[f] = this.base[f] * L / 32; this.frame[f + 1] = this.base[f + 1] * L / 32; this.frame[f + 2] = this.base[f + 2] * L / 32;
      if (this.trig[i]) { if (L >= 31) { this.level[i] = 32; this.trig[i] = 0; } else this.level[i] = L + 1; }
      else this.level[i] = L > 0 ? L - 1 : 0;
    }
  }

  private step() {
    const s = this.st!;
    const pal = s.colour === 7 ? null : this.palette();
    switch (s.effect) {
      case 1: {
        this.count = Math.min(this.count + 1, 9);
        for (let r = 0; r < this.count; r++) for (const [x, y] of RINGS[r]) this.set(x, y, pal ?? this.hue(13 * r));
        break;
      }
      case 2: {
        this.phase = (this.phase + 127) % 128;
        const k = BREATH128[this.phase] / 255;
        for (let x = 0; x < W; x++) {
          const h = this.hue(6 * x);
          const c: Rgb = pal ?? [h[2], h[1], h[0]];
          for (let y = 0; y < H; y++) this.set(x, y, c, k);
        }
        break;
      }
      case 3: {
        this.phase = this.turn(this.phase, 192);
        const c = this.hue(this.phase);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) this.set(x, y, c);
        break;
      }
      case 4: case 7: if (!s.reverse) this.wave(true); break;
      case 13:
        if (s.reverse) break;
        this.wave(true);
        // a new ripple every 6 steps from X6, alternating the bottom and the top row
        if (++this.count % 6 === 0) this.seed(6, (this.count / 6) % 2 ? 5 : 0, true);
        break;
      case 20: if (!s.reverse) this.wave(false); break;
      case 5: {
        const c0 = this.rnd() % W;
        if (this.drops[c0] < 0) this.drops[c0] = 0;
        const c = this.paintColour();
        for (let x = 0; x < W; x++) {
          if (this.drops[x] < 0) continue;
          this.paint(x, this.drops[x], c);
          this.drops[x] = this.drops[x] + 1 > 5 ? -1 : this.drops[x] + 1;
        }
        break;
      }
      case 6: {
        const y0 = this.half ? 3 : 0;
        this.half ^= 1;
        for (let y = y0; y < y0 + 3; y++) for (let x = 0; x < W; x++) {
          const i = y * W + x;
          if (pal) { this.ph[i] = this.turn(this.ph[i], 96); this.set(x, y, pal, BREATH96[this.ph[i]] / 255); }
          else { this.ph[i] = this.turn(this.ph[i], 192); this.set(x, y, this.hue(this.ph[i])); }
        }
        break;
      }
      case 8: {
        // spawn: about one new star per call, at a pseudo-random grid cell
        const i = Math.floor(Math.random() * W * H);
        if (!this.trig[i] && this.level[i] === 0) {
          const c = this.paintColour();
          this.base[i * 3] = c[0]; this.base[i * 3 + 1] = c[1]; this.base[i * 3 + 2] = c[2];
          this.trig[i] = 1;
        }
        break;
      }
      case 9: {
        for (let i = 0; i < W * H; i++) {
          if (this.hold[i] || this.level[i] >= 32) continue;
          this.level[i]++;
          const f = i * 3, L = this.level[i] / 32;
          this.frame[f] = this.base[f] * L; this.frame[f + 1] = this.base[f + 1] * L; this.frame[f + 2] = this.base[f + 2] * L;
        }
        break;
      }
      case 10: {
        this.paint(this.x, this.y, this.paintColour());
        this.x += this.dx;
        if (this.x > W - 1 || this.x < 0) {
          this.x = this.x < 0 ? 0 : W - 1;
          this.dx = -this.dx;
          this.y += this.dy;
          if (this.y > H - 1) { this.y = H - 2; this.dy = -1; }
          if (this.y < 0) { this.y = 1; this.dy = 1; }
        }
        break;
      }
      case 11: {
        if (pal) {
          this.phase = this.turn(this.phase, 96);
          for (let x = 0; x < W; x++) { const k = BREATH96[(this.phase + 10 * x) % 96] / 255; for (let y = 0; y < H; y++) this.set(x, y, pal, k); }
        } else {
          this.phase = this.turn(this.phase, 192);
          for (let x = 0; x < W; x++) { const c = this.hue(this.phase + 5 * x); for (let y = 0; y < H; y++) this.set(x, y, c); }
        }
        break;
      }
      case 12: this.fadeTrail(); break;
      case 14: {
        this.phase = this.turn(this.phase, 192);
        const c = pal ?? this.hue(this.phase);
        for (let y = 0; y < H; y++) this.paint(this.x, y, c);
        // 0 … 20 … 0, pausing one extra step at 0 (42 steps per round trip)
        if (this.dx > 0) { if (this.x >= W - 1) { this.dx = -1; this.x--; } else this.x++; }
        else if (this.x <= 0) { if (this.count++ > 0) { this.count = 0; this.dx = 1; this.x++; } }
        else this.x--;
        break;
      }
      case 15: {
        for (let i = 0; i < W * H; i++) { this.ph[i] = this.turn(this.ph[i], 128); this.set(i % W, Math.floor(i / W), HUE128[this.ph[i]]); }
        break;
      }
      case 16: {
        this.phase = this.turn(this.phase, 192);
        for (let y = 0; y < H; y++) { const c = this.hue(this.phase + 25 * y); for (let x = 0; x < W; x++) this.set(x, y, c); }
        break;
      }
      case 17: {
        this.phase = (this.phase + 191) % 192;
        for (let r = 0; r < RINGS.length; r++) for (const [x, y] of RINGS[r]) this.set(x, y, pal ?? this.hue(this.phase + 13 * r));
        break;
      }
      case 18: case 19: {
        this.fadeTrail();
        if (++this.count % 3) break;
        const c = this.paintColour();
        if (s.effect === 19) {
          // c = 0 … 7 … 0: two bars from the edges meet in the middle and go back (15 steps)
          const seq = this.phase % 15;
          const col = seq <= 7 ? seq : 14 - seq;
          for (let y = 0; y < H; y++) { this.paint(col, y, c); this.paint(15 - col, 5 - y, c); }
          this.phase++;
        } else if (!this.exploding) {
          for (const [x, y] of E18_PATH[this.phase]) this.paint(x, y, c);
          if (++this.phase >= E18_PATH.length) { this.exploding = true; this.phase = 0; this.seed(7, 3, true); }
        } else {
          this.wave(true);
          let alive = 0;
          for (let x = 0; x < W; x++) alive |= this.A[x] | this.B[x] | this.C[x] | this.D[x];
          if (!alive) this.exploding = false;
        }
        break;
      }
    }
  }

  private fade() {
    if (this.st!.effect === 8) this.fadeStars();
    else this.fadeTrail();
  }

  /** A key went down or up at grid (x, y). */
  input(x: number, y: number, down: boolean, user = true) {
    if (!this.st) return;
    if (user) this.lastInput = this.seconds;
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const i = y * W + x;
    switch (this.st.effect) {
      case 4: if (down) this.seed(x, y, false); break;
      case 7: case 20: if (down) this.seed(x, y, true); break;
      case 12:
        if (down) { this.paint(x, y, this.paintColour()); this.hold[i] = 1; } else this.hold[i] = 0;
        break;
      case 9:
        if (down) { this.hold[i] = 1; this.set(x, y, BLACK); this.level[i] = 0; }
        else {
          this.hold[i] = 0;
          const c = this.paintColour();
          this.base[i * 3] = c[0]; this.base[i * 3 + 1] = c[1]; this.base[i * 3 + 2] = c[2];
          this.level[i] = 0;
        }
        break;
    }
  }

  /** Run the engine forward by `dt` seconds. */
  advance(dt: number) {
    const s = this.st;
    if (!s || !s.on) return;
    const p = (PERIOD[s.effect] ?? PERIOD[1])[Math.max(0, Math.min(4, s.speed))];
    const f = FADE[s.effect] ?? Infinity;
    let budget = Math.min(dt, 0.25) / TICK_SECONDS;
    while (budget > 0) {
      const n = Math.min(p - this.stepT, f - this.fadeT);
      if (n > budget) { this.stepT += budget; this.fadeT += budget; this.ticks += budget; break; }
      this.stepT += n; this.fadeT += n; this.ticks += n; budget -= n;
      if (this.fadeT >= f - 1e-6) { this.fadeT = 0; this.fade(); }
      if (this.stepT >= p - 1e-6) { this.stepT = 0; this.step(); }
    }
    // reactive effects demo themselves when nobody is typing
    const now = this.seconds;
    if (this.demoRelease && now >= this.demoRelease.at) { this.input(this.demoRelease.x, this.demoRelease.y, false, false); this.demoRelease = null; }
    if (EFFECTS[s.effect - 1]?.reactive && this.cells.length && now - this.lastInput > 2 && now >= this.nextDemo && !this.demoRelease) {
      const c = this.cells[Math.floor(Math.random() * this.cells.length)];
      this.input(c.x, c.y, true, false);
      this.demoRelease = { x: c.x, y: c.y, at: now + 0.16 };
      this.nextDemo = now + 0.7 + Math.random() * 0.6;
    }
  }

  /** Linear light (0-1 per channel) at grid (x, y), after brightness. */
  read(x: number, y: number, out: Rgb): Rgb {
    const s = this.st;
    if (!s || !s.on || x < 0 || x >= W || y < 0 || y >= H) { out[0] = out[1] = out[2] = 0; return out; }
    const k = DUTY[Math.max(0, Math.min(4, s.brightness))] / 255;
    if (s.custom) {
      // per-key layout: blue plane, then green, then red, 21 × 6 each
      const j = y * W + x;
      out[0] = s.custom[252 + j] * k; out[1] = s.custom[126 + j] * k; out[2] = s.custom[j] * k;
      return out;
    }
    const i = (y * W + x) * 3;
    out[0] = this.frame[i] * k; out[1] = this.frame[i + 1] * k; out[2] = this.frame[i + 2] * k;
    return out;
  }
}
