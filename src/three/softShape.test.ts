import { describe, expect, it } from 'vitest';
import { softRoundRect } from './softShape';

describe('soft shadow', () => {
  const W = 512, H = 256;
  for (const sigma of [9, 34]) it(`fades out before the edge of the picture (blur ${sigma})`, () => {
    const inset = Math.round(sigma * 2.5);
    const a = softRoundRect(W, H, inset, 36, sigma);
    const at = (x: number, y: number) => a[y * W + x];
    expect(at(W / 2, H / 2)).toBeGreaterThan(sigma === 9 ? 250 : 200); // solid in the middle
    expect(at(inset, H / 2)).toBeGreaterThan(110); // half way at the edge of the shape
    expect(at(inset, H / 2)).toBeLessThan(145);
    for (const [x, y] of [[0, 0], [0, H / 2], [W / 2, 0], [W - 1, H - 1]]) expect(at(x, y)).toBeLessThan(6); // no visible border
    // no hard step anywhere along the middle
    for (let x = 1; x < W; x++) expect(Math.abs(at(x, H / 2) - at(x - 1, H / 2))).toBeLessThan(20);
  });
});
