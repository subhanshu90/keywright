import { describe, expect, it } from 'vitest';
import { LightEngine, HUE192, TICK_SECONDS, gridOf, type Rgb } from './effects';

const on = (effect: number, colour: number, speed = 4, brightness = 4) => ({ effect, colour, speed, brightness, on: true });
const lit = (e: LightEngine, x: number, y: number) => { const o: Rgb = [0, 0, 0]; e.read(x, y, o); return o[0] + o[1] + o[2] > 0.01; };
/** advance by n step periods of `period` ticks, a little past the last one */
const steps = (e: LightEngine, n: number, period: number) => e.advance((n * period + 1) * TICK_SECONDS);

describe('lighting engine (firmware rules)', () => {
  it('maps the Z row one column right, like the firmware grid', () => {
    expect(gridOf({ col: 1, row: 4 })).toEqual({ x: 2, y: 4 }); // Z
    expect(gridOf({ col: 11, row: 4 })).toEqual({ x: 12, y: 4 }); // right Shift
    expect(gridOf({ col: 13, row: 4 })).toEqual({ x: 13, y: 4 }); // Up
    expect(gridOf({ col: 5, row: 2 })).toEqual({ x: 5, y: 2 }); // T
  });

  it('effect 1 rainbow: rings around U, red in the middle', () => {
    const e = new LightEngine();
    e.setLight(on(1, 7));
    steps(e, 9, 46);
    const o: Rgb = [0, 0, 0];
    e.read(7, 2, o);
    expect(o[0]).toBeCloseTo(HUE192[0][0] / 255, 3);
    e.read(0, 1, o); // ring 8
    expect(o[2]).toBeCloseTo(HUE192[104][2] / 255, 3);
  });

  it('effect 7 sends a diamond ripple, effect 20 a cross', () => {
    const ripple = new LightEngine();
    ripple.setLight(on(7, 0));
    ripple.input(7, 3, true);
    steps(ripple, 3, 37);
    expect(lit(ripple, 9, 3)).toBe(true); // distance 2 along the row
    expect(lit(ripple, 8, 2)).toBe(true); // distance 2 diagonally
    expect(lit(ripple, 10, 3)).toBe(false); // distance 3 not reached yet

    const cross = new LightEngine();
    cross.setLight(on(20, 0));
    cross.input(7, 3, true);
    steps(cross, 3, 37);
    expect(lit(cross, 9, 3)).toBe(true);
    expect(lit(cross, 8, 2)).toBe(false); // no diagonal fill
  });

  it('effect 3 paints the whole board one colour', () => {
    const e = new LightEngine();
    e.setLight(on(3, 0));
    steps(e, 5, 35);
    const a: Rgb = [0, 0, 0], b: Rgb = [0, 0, 0];
    e.read(1, 1, a);
    e.read(13, 5, b);
    expect(a).toEqual(b);
  });

  it('brightness 0 is dim, not off', () => {
    const e = new LightEngine();
    e.setLight(on(1, 6, 0, 0));
    steps(e, 9, 46);
    const o: Rgb = [0, 0, 0];
    e.read(7, 2, o);
    expect(o[0]).toBeCloseTo(2 / 30, 3);
  });
});
