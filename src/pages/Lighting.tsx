import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import clsx from 'clsx';
import { useStore } from '../state/store';
import { useLayout, useCustomLighting } from '../state/derived';
import { useLightingUi } from '../state/ui';
import { DIRECTION, hex, fromHex, fromDuty, toDuty, setPaletteColour, type Rgb8 } from '../core/customLighting';
import { PerKeyInspector, PerKeyStrip, LightingSaveBar } from './LightingCustom';
import { EFFECTS, PRESETS, effectInfo } from '../three/effects';
import { activeParams } from '../core/settings';
import Board2D from '../three/Board2D';
import { stepTint, swatchFill } from '../ui/frame';
import { useFinish } from '../ui/theme';
import { Button, Eyebrow, IconButton, LiveDot, Section, Segmented, StepDial, Tag, glide, item } from '../ui/kit';


// ---------------------------------------------------------------- effect strip

export function LightingOverlay() {
  const settings = useStore((s) => s.settings)!;
  const applySettings = useStore((s) => s.applySettings);
  const setPreview = useStore((s) => s.setPreview);
  const layout = useLayout();
  const finish = useFinish((s) => s.finish);
  const strip = useRef<HTMLDivElement>(null);
  const custom = useCustomLighting();
  const tab = useLightingUi((u) => u.tab);
  const setUi = useLightingUi((u) => u.set);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const el = strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
      el?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(id);
  }, []);

  const scrollBy = (dir: number) => strip.current?.scrollBy({ left: dir * 540, behavior: 'smooth' });

  return (
    <motion.section
      initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ ...glide, delay: 0.06 }}
      aria-label="Effects"
      className="material pointer-events-auto absolute bottom-4 left-4 right-[var(--beside-strip)] flex h-[208px] flex-col rounded-[var(--radius-panel)]"
    >
      <div className="flex items-center justify-between gap-4 px-6 pb-1 pt-4">
        <div className="flex items-center gap-4">
          {custom.available && (
            <Segmented size="sm" label="Lighting type" value={tab} onChange={(v) => setUi({ tab: v })}
              items={[{ value: 'effects', label: 'Effects' }, { value: 'perkey', label: 'Per-key' }]} />
          )}
          <Eyebrow>{tab === 'perkey' && custom.available ? 'Five layouts, stored on the keyboard' : 'Hover to preview, click to apply'}</Eyebrow>
        </div>
        <div className={clsx('flex gap-1', tab === 'perkey' && custom.available && 'invisible')}>
          <IconButton label="Scroll left" onClick={() => scrollBy(-1)}><ChevronLeft size={16} /></IconButton>
          <IconButton label="Scroll right" onClick={() => scrollBy(1)}><ChevronRight size={16} /></IconButton>
        </div>
      </div>
      {tab === 'perkey' && custom.available ? <PerKeyStrip /> : <div
        ref={strip}
        onWheel={(e) => { if (strip.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) strip.current.scrollLeft += e.deltaY; }}
        className="hscroll-fade no-scrollbar flex min-h-0 flex-1 snap-x gap-3 overflow-x-auto px-6 pb-5 pt-2"
      >
        {EFFECTS.map((e, i) => {
          const p = settings.effects[e.id - 1];
          const active = !settings.custom && settings.effect === e.id;
          const preview = () => setPreview({ effect: e.id, colour: p.colour, speed: p.speed, brightness: Math.max(p.brightness, 3) });
          return (
            <motion.button
              key={e.id}
              initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...glide, delay: 0.08 + i * 0.025 }}
              whileHover={{ y: -3 }} whileTap={{ scale: 0.97 }}
              onHoverStart={preview} onHoverEnd={() => setPreview(null)}
              onFocus={preview} onBlur={() => setPreview(null)}
              onClick={() => { if (!active) void applySettings({ effect: e.id }, 'Effect'); }}
              aria-pressed={active}
              aria-label={`${e.name}${active ? ', active' : ''}`}
              className={clsx(
                'group relative flex w-[176px] shrink-0 snap-start flex-col rounded-[18px] p-2 text-left transition-[background-color,box-shadow] duration-200',
                active ? 'bg-ink/[0.07] shadow-[inset_0_0_0_1px_rgb(var(--ink-rgb)/0.22)]' : 'hover:bg-ink/[0.04]',
              )}
            >
              <div className="well relative h-[82px] overflow-hidden rounded-[12px]">
                <Board2D layout={layout} finish={finish} light={{ effect: e.id, colour: p.colour, speed: p.speed, brightness: 4, on: true, reverse: p.reverse, palette: custom.palette(e.id) }} className="absolute inset-x-2 inset-y-1.5" />
              </div>
              <div className="mt-2.5 flex items-center gap-2 px-1">
                <span className="num font-mono text-[10.5px] text-fg-4">{String(e.id).padStart(2, '0')}</span>
                <span className={clsx('truncate text-[13px] font-medium', 'text-fg')}>{e.name}</span>
                {active && <LiveDot className="ml-auto" />}
              </div>
            </motion.button>
          );
        })}
      </div>}
    </motion.section>
  );
}

// ---------------------------------------------------------------- inspector

export function LightingInspector() {
  const tab = useLightingUi((u) => u.tab);
  const custom = useCustomLighting();
  if (tab === 'perkey' && custom.available) return <PerKeyInspector />;
  return <EffectInspector />;
}

const DIRECTION_TEXT: Record<number, string> = {
  3: 'Runs through the colours the other way.',
  6: 'Top rows flow left and bottom rows flow right.',
  11: 'The wave rolls from right to left.',
  14: 'In rainbow, the bar’s colour drifts the other way. The sweep itself doesn’t change.',
  15: 'Turns anticlockwise.',
  16: 'Bands move up the board.',
};

function EffectInspector() {
  const settings = useStore((s) => s.settings)!;
  const applySettings = useStore((s) => s.applySettings);
  const setPreview = useStore((s) => s.setPreview);
  const fx = effectInfo(settings.effect);
  const p = activeParams(settings);
  const [hoverColour, setHoverColour] = useState<number | null>(null);
  const custom = useCustomLighting();
  const pal = custom.palette(settings.effect);
  const blocks = useStore((s) => s.lightBlocks);
  const setLightBlocks = useStore((s) => s.setLightBlocks);
  const palAddr = useStore((s) => s.link?.board.flash.palettes);
  const shade = (i: number) => fromDuty(pal![i] as Rgb8); // as it looks on a screen
  const fill = (i: number) => (pal && i < 7 ? `rgb(${shade(i).join(' ')})` : swatchFill(i));
  const nameOf = (i: number) => {
    if (i === 7 || !pal) return PRESETS[i].name;
    const std = PRESETS[i].rgb.map((v) => v * 255);
    return pal[i].every((v, k) => v === std[k]) ? PRESETS[i].name : hex(shade(i)).toUpperCase();
  };
  const editShade = (i: number, rgb: [number, number, number]) => {
    const b = blocks.find((x) => x.addr === palAddr);
    if (!b) return;
    setLightBlocks([{ addr: b.addr, draft: setPaletteColour(b.draft, settings.profile, settings.effect, i, toDuty(rgb)) }]);
  };
  const dir = DIRECTION[settings.effect];

  const preview = (patch: { colour?: number; speed?: number; brightness?: number } | null) =>
    setPreview(patch ? { effect: settings.effect, colour: p.colour, speed: p.speed, brightness: p.brightness, ...patch } : null);

  const commit = async (patch: { speed?: number; brightness?: number; colour?: number; reverse?: boolean }, label: string) => {
    await applySettings({ ...patch, forEffect: settings.effect }, label);
    setPreview(null);
  };

  return (
    <div className="scroll-fade flex min-h-0 flex-1 flex-col overflow-y-auto">
      <motion.div variants={item} className="px-6 pb-6 pt-7">
        <Eyebrow>Effect {String(fx.id).padStart(2, '0')} of 20</Eyebrow>
        <motion.h2 key={fx.id} initial={{ opacity: 0, y: 8, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={glide} className="mt-3 text-[30px] font-semibold leading-tight tracking-[-0.035em]">
          {fx.name}
        </motion.h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-fg-2">{fx.blurb}</p>
        <div className="mt-3.5 flex gap-1.5">
          {fx.reactive && <Tag>Reacts to typing</Tag>}
          {fx.ownColours && <Tag>Own colours</Tag>}
          <Tag><LiveDot className="!size-1.5 [&>span]:!size-1.5" /> Live</Tag>
        </div>
      </motion.div>
      <div className="rule mx-6" />

      <Section title="Colour" right={<span className="text-[12.5px] text-fg-2">{fx.ownColours ? 'Set by the effect' : nameOf(hoverColour ?? p.colour)}</span>}>
        <div className={clsx('grid grid-cols-8 gap-2 transition-opacity', fx.ownColours && 'pointer-events-none opacity-30')} aria-disabled={fx.ownColours} role="radiogroup" aria-label="Colour" onMouseLeave={() => { setHoverColour(null); preview(null); }}>
          {PRESETS.map((c, i) => {
            const on = p.colour === i;
            return (
              <motion.button
                key={c.name}
                role="radio" aria-checked={on} aria-label={c.name}
                whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.94 }}
                onMouseEnter={() => { setHoverColour(i); preview({ colour: i, brightness: Math.max(p.brightness, 2) }); }}
                onClick={() => { if (!on) void commit({ colour: i }, 'Colour'); }}
                className="relative flex aspect-square items-center justify-center rounded-full"
              >
                {on && <motion.span layoutId="colour-ring" transition={glide} className="absolute -inset-[3px] rounded-full shadow-[0_0_0_1.5px_var(--color-fg)]" />}
                <span
                  className="size-full rounded-full ring-1 ring-ink/10 shadow-[inset_0_1px_0_rgb(255_255_255/0.35),inset_0_-2px_4px_rgb(0_0_0/0.25)]"
                  style={{ background: fill(i), boxShadow: on ? `0 0 18px -2px ${i === 7 ? 'rgb(190 176 255)' : fill(i)}` : undefined }}
                />
              </motion.button>
            );
          })}
        </div>
        {pal && !fx.ownColours && p.colour < 7 && (
          <div className="mt-4 flex items-center gap-3 text-[12.5px] text-fg-3">
            <input type="color" value={hex(shade(p.colour))} onChange={(e) => editShade(p.colour, fromHex(e.target.value))}
              className="h-8 w-12 cursor-pointer rounded-[8px] bg-transparent" aria-label={`Change the shade of ${nameOf(p.colour)}`} />
            <span className="flex-1">Change this shade</span>
            {nameOf(p.colour) !== PRESETS[p.colour].name && (
              <Button size="sm" tone="ghost" onClick={() => editShade(p.colour, PRESETS[p.colour].rgb.map((v) => v * 255) as [number, number, number])}>Reset</Button>
            )}
          </div>
        )}
      </Section>

      <Section title="Brightness">
        <StepDial label="Brightness" value={p.brightness} tint={stepTint(p.colour)} onPreview={(v) => preview(v === null ? null : { brightness: v })} onCommit={(v) => void commit({ brightness: v }, 'Brightness')} />
      </Section>

      <Section title="Speed" right={fx.speedless ? <span className="text-[12.5px] text-fg-3">No effect on {fx.name}</span> : undefined}>
        <StepDial label="Speed" shape="blocks" value={p.speed} tint={stepTint(p.colour)} onPreview={(v) => preview(v === null ? null : { speed: v })} onCommit={(v) => void commit({ speed: v }, 'Speed')} />
      </Section>

      {dir === 'reverses' && (settings.effect !== 14 || p.colour === 7) && (
        <Section title="Direction" right={<span className="text-[12.5px] text-fg-3">{p.reverse ? 'Reversed' : 'Normal'}</span>}>
          <Segmented size="sm" label="Direction" value={p.reverse ? 'rev' : 'fwd'} onChange={(v) => void commit({ reverse: v === 'rev' }, 'Direction')}
            items={[{ value: 'fwd', label: 'Normal' }, { value: 'rev', label: 'Reversed' }]} />
          <p className="mt-2.5 text-[12px] leading-relaxed text-fg-3">{DIRECTION_TEXT[settings.effect]}</p>
        </Section>
      )}
      {dir === 'breaks' && p.reverse && (
        <Section title="Direction">
          <p className="text-[12.5px] leading-relaxed text-amber">This effect has its direction flag set, which makes it invisible on the keyboard.</p>
          <Button size="sm" className="mt-3" onClick={() => void commit({ reverse: false }, 'Direction')}>Fix it</Button>
        </Section>
      )}

      <motion.p variants={item} className="mt-auto px-6 pb-4 pt-4 text-[12px] leading-relaxed text-fg-3">
        Every effect remembers its own colour, speed and brightness. Each change is written to the keyboard, read back to check it, then shown live.
      </motion.p>
      <LightingSaveBar />
    </div>
  );
}
