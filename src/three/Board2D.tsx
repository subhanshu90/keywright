// Flat keyboard: per-key lighting on a canvas, with optional clickable legends on top.
// Used for the effect gallery thumbnails and as the fallback when WebGL is unavailable.
import { useEffect, useMemo, useRef } from 'react';
import clsx from 'clsx';
import type { Layout, PhysicalKey } from '../core/layouts';
import { canvasFilter } from './softShape';
import { LightEngine, gridOf, type LightState, type Rgb } from './effects';
import type { Finish, Legend } from './Keyboard3D';

// one animation loop shared by every flat board on screen
const subscribers = new Set<(t: number) => void>();
let raf = 0;
function tick(now: number) {
  subscribers.forEach((fn) => fn(now / 1000));
  raf = subscribers.size ? requestAnimationFrame(tick) : 0;
}
function subscribe(fn: (t: number) => void) {
  subscribers.add(fn);
  if (!raf) raf = requestAnimationFrame(tick);
  return () => { subscribers.delete(fn); };
}

interface Props {
  layout: Layout;
  light: LightState;
  legend?: (k: PhysicalKey) => Legend;
  selected?: number | null;
  changed?: Set<number>;
  pressed?: Set<string>;
  onSelect?: (index: number) => void;
  /** pressed on a key, or dragged across it with the button held (per-key painting) */
  onStroke?: (index: number) => void;
  className?: string;
  paused?: boolean;
  finish?: Finish;
}

export default function Board2D({ layout, light, legend, selected, changed, pressed, onSelect, onStroke, className, paused, finish = 'white' }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useMemo(() => new LightEngine(), []);
  const grid = useMemo(() => layout.keys.map((k) => gridOf(k)), [layout]);
  useEffect(() => { engine.setCells(grid.filter((_, i) => layout.keys[i].code)); }, [engine, grid, layout]);
  useEffect(() => { engine.setLight(light); }, [engine, light]);

  useEffect(() => {
    const c = canvas.current!;
    const g = c.getContext('2d')!;
    // the glow: each key's colour drawn sharp into a small buffer, then blurred onto the board in one pass
    // (a shadow blur per key cost ~70 blurs per board per frame, and the effect gallery shows 20 boards)
    const glow = document.createElement('canvas');
    const gg2 = glow.getContext('2d')!;
    const soft = document.createElement('canvas');
    const sg = soft.getContext('2d')!;
    const out: Rgb = [0, 0, 0];
    const enc = (v: number) => Math.round(Math.pow(Math.min(1, v), 1 / 2.2) * 255);
    // thumbnails (no legends) run at about 30 fps and stop while scrolled out of view
    const thumb = !legend;
    const io = thumb && 'IntersectionObserver' in window ? new IntersectionObserver(([e]) => { visible = e.isIntersecting; }) : null;
    // thumbnails wait for the observer's first answer, so a gallery mounting 20 of them draws only the visible ones
    let visible = !io;
    io?.observe(c);
    let last = -1;
    const draw = (t: number) => {
      if (paused || !visible) { last = -1; return; }
      if (thumb && last >= 0 && t - last < 0.03) return;
      engine.advance(last < 0 ? 0 : t - last);
      last = t;
      const dpr = Math.min(devicePixelRatio, 2);
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (!w || !h) return;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      const u = Math.min(w / layout.width, h / layout.height);
      const ox = (w - u * layout.width) / 2;
      const oy = (h - u * layout.height) / 2;
      // glow buffer at quarter resolution: it is blurred anyway
      const gs = 0.25 * dpr;
      if (glow.width !== Math.ceil(w * gs) || glow.height !== Math.ceil(h * gs)) { glow.width = Math.ceil(w * gs); glow.height = Math.ceil(h * gs); }
      gg2.setTransform(gs, 0, 0, gs, 0, 0);
      gg2.clearRect(0, 0, w, h);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const fills: string[] = [];
      layout.keys.forEach((k, i) => {
        engine.read(grid[i].x, grid[i].y, out);
        // the engine gives linear light; the canvas wants sRGB
        const r = enc(out[0]), gg = enc(out[1]), b = enc(out[2]);
        const x = ox + k.x * u + u * 0.06, y = oy + k.y * u + u * 0.06, kw = k.w * u - u * 0.12, kh = u * 0.88;
        gg2.fillStyle = `rgb(${r} ${gg} ${b})`;
        gg2.fillRect(x, y, kw, kh);
        if (finish === 'white') {
          // white caps take on the LED colour instead of glowing out of black
          const t = Math.min(0.78, (Math.max(r, gg, b) / 255) * 0.85);
          fills.push(`rgb(${236 * (1 - t) + r * t} ${235 * (1 - t) + gg * t} ${231 * (1 - t) + b * t})`);
        } else {
          fills.push(`rgb(${22 + r * 0.5} ${22 + gg * 0.5} ${25 + b * 0.5})`);
        }
      });
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      // same softness as the old per-key shadow (shadowBlur u·0.45 is a Gaussian of σ = u·0.225)
      if (canvasFilter) {
        g.filter = `blur(${Math.max(1, u * 0.225 * dpr).toFixed(1)}px)`;
        g.drawImage(glow, 0, 0, c.width, c.height);
      } else {
        // Safari: shrink to about half a key per pixel and stretch back; the scaling does the softening
        const sw = Math.max(2, Math.ceil(w / (u * 0.56))), sh = Math.max(2, Math.ceil(h / (u * 0.56)));
        if (soft.width !== sw || soft.height !== sh) { soft.width = sw; soft.height = sh; }
        sg.clearRect(0, 0, sw, sh);
        sg.imageSmoothingQuality = g.imageSmoothingQuality = 'high';
        sg.drawImage(glow, 0, 0, sw, sh);
        g.drawImage(soft, 0, 0, c.width, c.height);
      }
      g.restore();
      layout.keys.forEach((k, i) => {
        const x = ox + k.x * u + u * 0.06, y = oy + k.y * u + u * 0.06, kw = k.w * u - u * 0.12, kh = u * 0.88;
        g.fillStyle = fills[i];
        g.beginPath();
        g.roundRect(x, y, kw, kh, u * 0.14);
        g.fill();
      });
    };
    const off = subscribe(draw);
    return () => { off(); io?.disconnect(); };
  }, [layout, paused, finish, engine, grid, legend]);

  return (
    <div className={clsx(!/\b(absolute|fixed)\b/.test(className ?? '') && 'relative', className)}>
      <canvas ref={canvas} className="absolute inset-0 size-full" aria-hidden />
      {legend && (
        <div className="absolute inset-0" style={{ containerType: 'size' }}>
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: `min(100cqw, calc(100cqh * ${layout.width / layout.height}))`, aspectRatio: `${layout.width} / ${layout.height}` }}>
            {layout.keys.map((k) => {
              const lg = legend(k);
              return (
                <button
                  key={k.id}
                  onClick={() => onSelect?.(k.index)}
                  onPointerDown={onStroke && ((e) => {
                    // let a drag reach the next keys (touch captures the pointer to the first one)
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
                    e.preventDefault();
                    onStroke(k.index);
                  })}
                  onPointerEnter={onStroke && ((e) => { if (e.buttons & 1) onStroke(k.index); })}
                  aria-label={lg.main || 'Key'}
                  aria-pressed={selected === k.index}
                  className={clsx(
                    'absolute flex flex-col items-center justify-center rounded-[14%] border text-[clamp(8px,1.1cqw,13px)] font-semibold transition-[border-color,transform] duration-150 hover:-translate-y-0.5',
                    onStroke && 'cursor-crosshair touch-none',
                    selected === k.index ? 'border-fg shadow-[0_0_0_2px_rgb(var(--ink-rgb)/0.35)]' : changed?.has(k.index) ? 'border-amber/70' : 'border-ink/10',
                    k.code && pressed?.has(k.code) && 'translate-y-0.5 border-mint',
                  )}
                  style={{ left: `${(k.x / layout.width) * 100}%`, top: `${(k.y / layout.height) * 100}%`, width: `${(k.w / layout.width) * 100}%`, height: `${100 / layout.height}%`, transform: 'scale(0.9)' }}
                >
                  {lg.sub && <span className="text-[0.75em] text-fg-3">{lg.sub}</span>}
                  <span className={clsx(lg.tone === 'changed' && 'text-amber', lg.tone === 'muted' && 'text-fg-4')}>{lg.main}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
