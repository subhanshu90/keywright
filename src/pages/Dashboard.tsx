import { useMemo, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ArrowUpRight } from 'lucide-react';
import clsx from 'clsx';
import { useStore } from '../state/store';
import { useLayout } from '../state/derived';
import { decodeProfile, sameAction } from '../core/keymap';
import { PRESETS, effectInfo } from '../three/effects';
import { activeParams } from '../core/settings';
import { stepTint, swatchFill } from '../ui/frame';
import { Eyebrow, Kbd, StepDial, Switch, Tag, Tip, glide } from '../ui/kit';

const CHANNEL: Record<string, string> = { '2.4G': '2.4 GHz', BT1: 'Bluetooth 1', BT2: 'Bluetooth 2', BT3: 'Bluetooth 3' };

function ColourDot({ colour, size = 10 }: { colour: number; size?: number }) {
  return <span className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: swatchFill(colour), boxShadow: `0 0 ${size}px -1px ${colour === 7 ? 'rgb(190 176 255)' : swatchFill(colour)}` }} />;
}

const cell = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0, transition: glide },
};

function Cell({ label, children, foot, className }: { label: string; children: ReactNode; foot?: ReactNode; className?: string }) {
  return (
    <motion.div variants={cell} className={clsx('flex min-w-0 flex-col px-6 py-5', className)}>
      <Eyebrow>{label}</Eyebrow>
      <div className="mt-3 flex min-h-[60px] flex-1 flex-col justify-center">{children}</div>
      {foot && <div className="mt-3 min-h-5 text-[12.5px] text-fg-3">{foot}</div>}
    </motion.div>
  );
}

function Go({ to, children }: { to: 'keys' | 'lighting' | 'firmware'; children: ReactNode }) {
  const go = useStore((s) => s.go);
  return (
    <button onClick={() => go(to)} className="group inline-flex items-center gap-1 text-fg-3 transition-colors hover:text-fg">
      {children}
      <ArrowUpRight size={13} className="transition-transform duration-200 group-hover:-translate-y-px group-hover:translate-x-px" />
    </button>
  );
}

export default function Overview() {
  const s = useStore();
  const settings = s.settings!;
  const link = s.link!;
  const layout = useLayout();
  const fx = effectInfo(settings.effect);
  const p = activeParams(settings);

  const remapped = useMemo(() => {
    const prof = s.profiles[settings.profile];
    if (!s.factory || !prof) return null;
    const saved = decodeProfile(prof.saved);
    const factory = decodeProfile(s.factory);
    return saved.filter((k, i) => !sameAction(k.normal, factory[i].normal)).length;
  }, [s.profiles, s.factory, settings.profile]);

  const live = s.plus?.installed ? s.plus.status : null;
  const [confirmWireless, setConfirmWireless] = useState(false);

  const switchProfile = (v: 0 | 1) => {
    if (v === settings.profile) return;
    void s.applySettings({ profile: v }, 'Profile').then((ok) => ok && s.toast({ tone: 'ok', title: `Profile ${v + 1} is active` }));
  };

  return (
    <>
      <motion.header
        initial="initial" animate="animate" variants={{ animate: { transition: { staggerChildren: 0.06 } } }}
        className="absolute left-10 top-[88px]"
      >
        <motion.div variants={cell}><Eyebrow>{s.mode === 'sandbox' ? 'Simulated from a backup' : 'Connected over USB'}</Eyebrow></motion.div>
        <motion.h1 variants={cell} className="display mt-3 text-[56px]">{link.name}</motion.h1>
        <motion.p variants={cell} className="mt-2 text-[13.5px] text-fg-3">{link.board.maker !== 'Unknown' && `${link.board.maker} · `}{link.board.chip.vendor} {link.board.chip.part ?? link.board.chip.family} · {layout.keys.length} keys</motion.p>
      </motion.header>

      <motion.section
        initial="initial" animate="animate" variants={{ animate: { transition: { staggerChildren: 0.05, delayChildren: 0.08 } } }}
        aria-label="Status"
        className="material pointer-events-auto absolute inset-x-6 bottom-6 grid h-[224px] grid-cols-6 rounded-[var(--radius-panel)] [&>*+*]:border-l [&>*+*]:border-ink/[0.07]"
      >
        <Cell label="Connection" foot={live ? (
          <button
            onClick={() => {
              if (!confirmWireless) { setConfirmWireless(true); setTimeout(() => setConfirmWireless(false), 3500); return; }
              void s.switchToWireless();
            }}
            className={clsx('transition-colors', confirmWireless ? 'text-amber' : 'text-fg-3 hover:text-fg')}
          >
            {confirmWireless ? 'Click again: USB disconnects, Fn + Tab brings it back' : 'Switch to wireless'}
          </button>
        ) : <>Switch with <Kbd>Fn</Kbd> <Kbd>Tab</Kbd></>}>
          <div className="text-[34px] font-medium leading-none tracking-[-0.03em]">Wired</div>
          <div className="mt-2.5 text-[12.5px] text-fg-3">Wireless saved: <span className="text-fg-2">{CHANNEL[settings.savedChannel] ?? settings.savedChannel}</span></div>
        </Cell>

        <Cell label="Profile" foot={<Go to="keys">{remapped === null ? 'Edit keys' : `${remapped} key${remapped === 1 ? '' : 's'} remapped`}</Go>}>
          <div className="flex items-baseline gap-3" role="radiogroup" aria-label="Active profile">
            {([0, 1] as const).map((v) => (
              <button
                key={v} role="radio" aria-checked={settings.profile === v} onClick={() => switchProfile(v)}
                className={clsx('num relative text-[40px] font-medium leading-none tracking-[-0.04em] transition-colors duration-200', settings.profile === v ? 'text-fg' : 'text-fg-4 hover:text-fg-3')}
              >
                0{v + 1}
                {settings.profile === v && <motion.span layoutId="profile-dot" transition={glide} className="absolute -bottom-3 left-1/2 size-1 -translate-x-1/2 rounded-full bg-fg" />}
              </button>
            ))}
          </div>
        </Cell>

        <Cell label="Lighting" foot={live ? (
          <span className="flex items-center justify-between gap-2"><Go to="lighting">Open</Go>
            <span className="flex items-center gap-2">Lights <Switch label="Backlight" checked={!live.backlightOff} onChange={() => void s.plusRun(0x09, 'Backlight')} /></span>
          </span>
        ) : <Go to="lighting">Open lighting</Go>}>
          <div className="truncate text-[22px] font-medium leading-tight tracking-[-0.025em]">{fx.name}</div>
          <div className="mt-2.5 flex items-center gap-2 text-[12.5px] text-fg-3"><ColourDot colour={p.colour} /> {PRESETS[p.colour].name} · speed {p.speed + 1}</div>
        </Cell>

        <Cell label="Brightness" foot="Applies to the current effect">
          <StepDial
            label="Brightness" value={p.brightness} tint={stepTint(p.colour)}
            onPreview={(v) => s.setPreview(v === null ? null : { effect: settings.effect, colour: p.colour, speed: p.speed, brightness: v })}
            onCommit={(v) => void s.applySettings({ brightness: v, forEffect: settings.effect }, 'Brightness').finally(() => s.setPreview(null))}
          />
        </Cell>

        {live && !live.batteryKnown ? (
          <Cell label="Battery" foot={live.charger ? <Tag tone="mint">Charging</Tag> : 'On battery'}>
            <div className="num text-[34px] font-medium leading-none tracking-[-0.03em] text-fg-3">—</div>
            <div className="mt-2.5 text-[12.5px] text-fg-3">The keyboard only reports its level in wireless mode</div>
          </Cell>
        ) : live ? (
          <Cell label="Battery" foot={live.charger ? <Tag tone="mint">Charging</Tag> : 'On battery'}>
            <div className="flex items-end gap-3">
              <svg width="46" height="24" viewBox="0 0 46 24" aria-hidden className="text-fg-2">
                <rect x="1" y="1" width="40" height="22" rx="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <rect x="42.5" y="8" width="2.5" height="8" rx="1.25" fill="currentColor" />
                <motion.rect x="5" y="5" height="14" rx="3" initial={false} animate={{ width: Math.max(2, (live.battery / 15) * 32) }} transition={glide}
                  fill={live.battery < 3 ? 'var(--color-rose)' : live.charger ? 'var(--color-mint)' : 'currentColor'} />
              </svg>
              <span className="num text-[34px] font-medium leading-none tracking-[-0.03em]">{Math.round((live.battery / 15) * 100)}<span className="text-[18px] text-fg-3">%</span></span>
            </div>
            <div className="mt-2.5 text-[12.5px] text-fg-3">{live.wireless ? `Level ${live.battery} of 15, from the wireless chip` : `Last reported in wireless mode: ${live.battery} of 15`}</div>
          </Cell>
        ) : (
        <Cell label="Battery" foot={<Tip label="The wireless chip knows the level, but the stock firmware never sends it over USB. Firmware+ adds that."><span className="cursor-help"><Tag>Needs Firmware+</Tag></span></Tip>}>
          <div className="flex items-end gap-3">
            <svg width="46" height="24" viewBox="0 0 46 24" aria-hidden className="text-fg-4">
              <rect x="1" y="1" width="40" height="22" rx="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <rect x="42.5" y="8" width="2.5" height="8" rx="1.25" fill="currentColor" />
              <rect x="5" y="5" width="32" height="14" rx="3" fill="url(#bat-shimmer)" />
              <defs>
                <linearGradient id="bat-shimmer" x1="0" x2="1">
                  <stop offset="0" stopColor="currentColor" stopOpacity="0.05" />
                  <stop offset="0.5" stopColor="currentColor" stopOpacity="0.45" />
                  <stop offset="1" stopColor="currentColor" stopOpacity="0.05" />
                  <animate attributeName="x1" values="-1;1" dur="2.6s" repeatCount="indefinite" />
                  <animate attributeName="x2" values="0;2" dur="2.6s" repeatCount="indefinite" />
                </linearGradient>
              </defs>
            </svg>
            <span className="text-[34px] font-medium leading-none tracking-[-0.03em] text-fg-4">—</span>
          </div>
          <div className="mt-2.5 text-[12.5px] text-fg-3">Not reported over USB</div>
        </Cell>
        )}

        <Cell label="Windows key" foot={settings.winLock ? 'Win and Menu are blocked' : 'Lock it for games'}>
          <div className="flex items-center justify-between gap-3">
            <div className="text-[34px] font-medium leading-none tracking-[-0.03em]">{settings.winLock ? 'Locked' : 'On'}</div>
            <Switch label="Lock the Windows key" checked={settings.winLock} onChange={(v) => void s.applySettings({ winLock: v }, 'Win lock')} />
          </div>
          {live ? (
            <div className="mt-2.5 flex items-center justify-between text-[12.5px] text-fg-3">Fn lock <Switch label="Fn lock" checked={live.fnLock} onChange={() => void s.plusRun(0x12, 'Fn lock')} /></div>
          ) : (
            <div className="mt-2.5 text-[12.5px] text-fg-3">Fn lock: <span className="text-fg-2">on the keyboard</span></div>
          )}
        </Cell>
      </motion.section>
    </>
  );
}
