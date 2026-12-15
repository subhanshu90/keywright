// Canvas blur without CanvasRenderingContext2D.filter, which Safari doesn't have (there the shape stays sharp).

/** Opacity 0-255 of a rounded rectangle blurred by a Gaussian of `sigma`, for a W × H picture inset on all sides. */
export function softRoundRect(W: number, H: number, inset: number, radius: number, sigma: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(W * H));
  const hw = W / 2 - inset - radius, hh = H / 2 - inset - radius;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    // signed distance to the edge: negative inside
    const dx = Math.abs(x + 0.5 - W / 2) - hw, dy = Math.abs(y + 0.5 - H / 2) - hh;
    const d = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;
    out[y * W + x] = 255 * (1 - cdf(d / sigma));
  }
  return out;
}

/** Normal distribution function (logistic fit, error under 0.01). */
const cdf = (z: number) => 1 / (1 + Math.exp(-1.702 * z));

/** Whether canvas pictures can be blurred with `filter`. */
export const canvasFilter = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;
