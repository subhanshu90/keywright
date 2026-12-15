// Custom lighting: per-key colour layouts (custom modes 0x20-0x24), effect palettes and the direction flag.
// Layouts and palettes are edited as drafts here and written in one go; the keyboard reads both from flash
// as it draws, so a save shows at once without reloading the settings.
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Eraser, PaintBucket, RotateCcw, Undo2 } from 'lucide-react';
import clsx from 'clsx';
import { useStore } from '../state/store';
import { useLayout, useCustomLighting } from '../state/derived';
import { useLightingUi } from '../state/ui';
import { gridOf } from '../three/effects';
import { readLayout, writeLayout, layoutColour, setLayoutColour, fillLayout, hex, fromHex, toDuty, type Rgb8 } from '../core/customLighting';
import { diffBlocks } from '../core/keymap';
import { buildFrame } from '../core/firmwarePlus';
import Board2D from '../three/Board2D';
import { useFinish } from '../ui/theme';
import { Button, Eyebrow, LiveDot, Section, StepDial, Switch, Tag, glide, item } from '../ui/kit';

export const BRUSHES: { name: string; rgb: Rgb8 }[] = [
  { name: 'Red', rgb: [255, 0, 0] }, { name: 'Orange', rgb: [255, 72, 0] }, { name: 'Amber', rgb: [255, 150, 0] }, { name: 'Yellow', rgb: [255, 225, 0] },
  { name: 'Lime', rgb: [130, 255, 0] }, { name: 'Green', rgb: [0, 255, 30] }, { name: 'Mint', rgb: [0, 255, 140] }, { name: 'Cyan', rgb: [0, 220, 255] },
  { name: 'Sky', rgb: [0, 110, 255] }, { name: 'Blue', rgb: [0, 0, 255] }, { name: 'Violet', rgb: [110, 0, 255] }, { name: 'Purple', rgb: [190, 0, 255] },
  { name: 'Magenta', rgb: [255, 0, 200] }, { name: 'Pink', rgb: [255, 50, 110] }, { name: 'White', rgb: [255, 255, 255] }, { name: 'Off', rgb: [0, 0, 0] },
];

const css = ([r, g, b]: Rgb8) => `rgb(${r} ${g} ${b})`;

// ---------------------------------------------------------------- painting (also called from the 3D stage)

let strokeOpen = false;
const history: { addr: number; draft: Uint8Array }[][] = [];
if (typeof window !== 'undefined') window.addEventListener('pointerup', () => { strokeOpen = false; });

function perKeyBlocks() {
  const st = useStore.getState();
  const addrs = st.link?.board.flash.perKey ?? [];
  const blocks = addrs.map((a) => st.lightBlocks.find((b) => b.addr === a));
  return blocks.length && blocks.every(Boolean) ? (blocks as { addr: number; draft: Uint8Array }[]) : null;
}

function commitLayout(next: Uint8Array, newStroke: boolean) {
  const blocks = perKeyBlocks();
  if (!blocks) return;
  if (newStroke) { history.push(blocks.map((b) => ({ addr: b.addr, draft: b.draft }))); if (history.length > 60) history.shift(); }
  const written = writeLayout(blocks.map((b) => b.draft), useLightingUi.getState().slot, next);
  useStore.getState().setLightBlocks(blocks.map((b, i) => ({ addr: b.addr, draft: written[i] })));
}

/** Paint one grid cell of the layout being edited with the brush (drag strokes undo as one step). */
export function paintCell(x: number, y: number) {
  const blocks = perKeyBlocks();
  if (!blocks) return;
  const { slot, brush } = useLightingUi.getState();
  const layout = readLayout(blocks.map((b) => b.draft), slot);
  const cur = layoutColour(layout, x, y);
  const duty = toDuty(brush);
  if (cur.every((v, i) => v === duty[i])) return;
  const fresh = !strokeOpen;
  strokeOpen = true;
  commitLayout(setLayoutColour(layout, x, y, duty), fresh);
}

export function undoPaint() {
  const h = history.pop();
  if (h) useStore.getState().setLightBlocks(h);
}

// ---------------------------------------------------------------- save bar (palettes and layouts)

/** `onSave` replaces the plain save: the per-key painter also shows the layout it just saved. */
export function LightingSaveBar({ onSave, label = 'Save' }: { onSave?: () => Promise<void>; label?: string }) {
  const blocks = useStore((s) => s.lightBlocks);
  const busy = useStore((s) => s.busy);
  const discard = useStore((s) => s.discardLighting);
  const apply = useStore((s) => s.applyLighting);
  const pending = blocks.some((b) => diffBlocks(b.saved, b.draft).length);
  if (!pending) return null;
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={glide}
      className="mx-4 mb-4 flex items-center gap-2 rounded-[16px] bg-ink/[0.05] px-4 py-3 shadow-[inset_0_0_0_1px_rgb(var(--ink-rgb)/0.08)]">
      <span className="size-2 shrink-0 rounded-full bg-amber" />
      <span className="min-w-0 flex-1 text-[12.5px] leading-snug"><span className="font-medium">Colours changed</span><span className="block text-fg-3">Not on the keyboard yet</span></span>
      <Button size="sm" tone="ghost" icon={<Undo2 size={14} />} onClick={() => { discard(); history.length = 0; }}>Discard</Button>
      <Button size="sm" tone="primary" loading={!!busy} onClick={() => void (onSave ? onSave() : apply())}>{label}</Button>
    </motion.div>
  );
}

// ---------------------------------------------------------------- layout strip (bottom panel)

export function PerKeyStrip() {
  const layout = useLayout();
  const finish = useFinish((s) => s.finish);
  const custom = useCustomLighting();
  const ui = useLightingUi();
  const shown = useStore((s) => s.settings?.custom?.slot ?? null);
  return (
    <div className="hscroll-fade no-scrollbar flex min-h-0 flex-1 snap-x gap-3 overflow-x-auto px-6 pb-5 pt-2">
      {[0, 1, 2, 3, 4].map((n) => {
        const active = ui.slot === n;
        return (
          <motion.button key={n} whileHover={{ y: -3 }} whileTap={{ scale: 0.97 }} onClick={() => ui.set({ slot: n })} aria-pressed={active}
            aria-label={`Layout ${n + 1}${shown === n ? ', on the keyboard' : ''}`}
            className={clsx('relative flex w-[176px] shrink-0 snap-start flex-col rounded-[18px] p-2 text-left transition-[background-color,box-shadow] duration-200',
              active ? 'bg-ink/[0.07] shadow-[inset_0_0_0_1px_rgb(var(--ink-rgb)/0.22)]' : 'hover:bg-ink/[0.04]')}>
            <div className="well relative h-[82px] overflow-hidden rounded-[12px]">
              <Board2D layout={layout} finish={finish} light={{ effect: 1, colour: 0, speed: 0, brightness: 4, on: true, custom: custom.layout(n) }} className="absolute inset-x-2 inset-y-1.5" />
            </div>
            <div className="mt-2.5 flex items-center gap-2 px-1">
              <span className="num font-mono text-[10.5px] text-fg-4">{String(n + 1).padStart(2, '0')}</span>
              <span className="truncate text-[13px] font-medium">Layout {n + 1}</span>
              {shown === n && <LiveDot className="ml-auto" />}
            </div>
          </motion.button>
        );
      })}
      <p className="w-[220px] shrink-0 self-center text-[12px] leading-relaxed text-fg-3">
        Click or drag across keys on the keyboard above to paint. Ctrl + Z undoes a stroke.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- Firmware+ v2: paint straight onto the LEDs

/** Streams the layout being edited to the keyboard while on (about 30 frames/s on change, 1 s keep-alive). */
function useLiveFrames(on: boolean) {
  const link = useStore((s) => s.link);
  const layout = useLayout();
  const custom = useCustomLighting();
  const slot = useLightingUi((u) => u.slot);
  const pending = useRef<Uint8Array | null>(null);
  const keys = layout.keys;
  const l = custom.layout(slot);
  // the frame for the current draft
  useEffect(() => {
    if (!on || !l) return;
    pending.current = buildFrame(keys.map((k) => { const { x, y } = gridOf(k); return { col: k.col, row: k.row, rgb: layoutColour(l, x, y) }; }));
  }, [on, l, keys]);
  useEffect(() => {
    if (!on || !link) return;
    let last: Uint8Array | null = null;
    let lastAt = 0;
    let failed = false;
    const tick = window.setInterval(() => {
      const f = pending.current;
      if (!f || failed) return;
      const now = performance.now();
      if (f === last && now - lastAt < 1000) return;
      last = f; lastAt = now;
      link.plusFrame(f).catch((err: Error) => { failed = true; useStore.getState().toast({ tone: 'err', title: 'Live lighting stopped', body: err.message }); });
    }, 33);
    return () => { window.clearInterval(tick); void link.plusLeaveDirect().catch(() => {}); };
  }, [on, link]);
}

function LiveToggle() {
  const [on, setOn] = useState(false);
  useLiveFrames(on);
  return (
    <Section title="Live on the keyboard" right={<Switch label="Live on the keyboard" checked={on} onChange={setOn} />}>
      <p className="text-[12px] leading-relaxed text-fg-3">Firmware+ v2 lets the app paint the LEDs directly, so you see every stroke on the keyboard before saving. The keyboard goes back to its own lighting two seconds after this stops.</p>
    </Section>
  );
}

// ---------------------------------------------------------------- inspector

export function PerKeyInspector() {
  const ui = useLightingUi();
  const settings = useStore((s) => s.settings)!;
  const applySettings = useStore((s) => s.applySettings);
  const applyLighting = useStore((s) => s.applyLighting);
  const blocks = useStore((s) => s.lightBlocks);
  const busy = useStore((s) => s.busy);
  const toast = useStore((s) => s.toast);
  const layout = useLayout();
  const n = ui.slot;
  const shown = settings.custom?.slot === n;
  const level = settings.customBrightness[n] ?? 4;
  const pending = blocks.some((b) => diffBlocks(b.saved, b.draft).length);
  const cells = layout.keys.map((k) => gridOf(k));
  const plusV2 = useStore((s) => (s.plus?.version ?? 0) >= 2);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); undoPaint(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const show = async () => {
    if (pending && !(await applyLighting())) return;
    if (shown) return; // the keyboard reads the layout from flash as it draws, so the new colours are already up
    // the firmware ships layouts 4 and 5 at the lowest level, which looks almost off
    const bump = level === 0;
    const ok = await applySettings({ custom: { slot: n }, ...(bump ? { customBrightness: { slot: n, brightness: 4 } } : {}) }, 'Per-key layout');
    if (ok && bump) toast({ tone: 'info', title: `Layout ${n + 1} set to full brightness`, body: 'It was at the lowest level, which looks almost off.' });
  };

  return (
    <div className="scroll-fade flex min-h-0 flex-1 flex-col overflow-y-auto">
      <motion.div variants={item} className="px-6 pb-6 pt-7">
        <Eyebrow>Per-key layout {n + 1} of 5</Eyebrow>
        <motion.h2 key={n} initial={{ opacity: 0, y: 8, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={glide} className="mt-3 text-[30px] font-semibold leading-tight tracking-[-0.035em]">
          Layout {n + 1}
        </motion.h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-fg-2">Your own colour for every key. The keyboard keeps five of these and shows one instead of an effect.</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {shown && <Tag><LiveDot className="!size-1.5 [&>span]:!size-1.5" /> On the keyboard</Tag>}
          {!shown && !pending && <Button size="sm" tone="primary" loading={!!busy} onClick={() => void show()}>Show on keyboard</Button>}
        </div>
      </motion.div>
      <div className="rule mx-6" />

      <Section title="Brush" right={<span className="num font-mono text-[12px] text-fg-3">{hex(ui.brush)}</span>}>
        <div className="grid grid-cols-8 gap-2" role="radiogroup" aria-label="Brush colour">
          {BRUSHES.map((b) => {
            const on = b.rgb.every((v, i) => v === ui.brush[i]);
            return (
              <motion.button key={b.name} role="radio" aria-checked={on} aria-label={b.name} title={b.name} whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.94 }}
                onClick={() => ui.set({ brush: b.rgb })} className="relative flex aspect-square items-center justify-center rounded-full">
                {on && <motion.span layoutId="brush-ring" transition={glide} className="absolute -inset-[3px] rounded-full shadow-[0_0_0_1.5px_var(--color-fg)]" />}
                <span className="size-full rounded-full ring-1 ring-ink/10 shadow-[inset_0_1px_0_rgb(255_255_255/0.35),inset_0_-2px_4px_rgb(0_0_0/0.25)]"
                  style={{ background: b.name === 'Off' ? 'repeating-linear-gradient(135deg, rgb(var(--ink-rgb)/0.12) 0 3px, transparent 3px 6px)' : css(b.rgb) }} />
              </motion.button>
            );
          })}
        </div>
        <label className="mt-3 flex items-center gap-3 text-[12.5px] text-fg-3">
          <input type="color" value={hex(ui.brush)} onChange={(e) => ui.set({ brush: fromHex(e.target.value) })} className="h-8 w-12 cursor-pointer rounded-[8px] bg-transparent" aria-label="Any colour" />
          Any colour
        </label>
      </Section>

      <Section title="Whole layout">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon={<PaintBucket size={14} />} onClick={() => commitLayout(fillLayout(cells, toDuty(ui.brush)), true)}>Fill every key</Button>
          <Button size="sm" tone="ghost" icon={<Eraser size={14} />} onClick={() => commitLayout(fillLayout([], [0, 0, 0]), true)}>Clear</Button>
          <Button size="sm" tone="ghost" icon={<RotateCcw size={14} />} onClick={undoPaint}>Undo</Button>
        </div>
      </Section>

      {plusV2 && <LiveToggle />}

      <Section title="Brightness">
        <StepDial label="Layout brightness" value={level} onPreview={(v) => ui.set({ level: v })}
          onCommit={(v) => { ui.set({ level: null }); void applySettings({ customBrightness: { slot: n, brightness: v } }, 'Brightness'); }} />
      </Section>

      <motion.p variants={item} className="px-6 pt-2 text-[12px] leading-relaxed text-fg-3">
        The keyboard’s brightness keys don’t change per-key layouts; use this dial. Caps Lock and the connection lights take over their keys while they’re on. A factory reset on the keyboard brings back the stock layouts.
      </motion.p>
      <div className="mt-auto pt-4"><LightingSaveBar onSave={show} label={shown ? 'Save' : 'Save and show'} /></div>
    </div>
  );
}
