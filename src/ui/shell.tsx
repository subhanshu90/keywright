import { AnimatePresence, motion } from 'motion/react';
import * as Popover from '@radix-ui/react-popover';
import { REPO_URL } from '../config';
import { GitHubMark } from './GitHubMark';
import { Command, Check, TriangleAlert, Info, X, ChevronDown, Unplug, HardDriveDownload, FlaskConical, Sun, Moon, Settings } from 'lucide-react';
import { useUi } from '../state/ui';
import clsx from 'clsx';
import { useStore, pendingChanges, type Page } from '../state/store';
import { Button, Eyebrow, Kbd, LiveDot, Spinner, Tag, Tip, spring } from './kit';
import { useTheme } from './theme';

export const NAV: { id: Page; label: string; title: string; subtitle: string }[] = [
  { id: 'dashboard', label: 'Overview', title: 'Overview', subtitle: 'Status and quick controls' },
  { id: 'keys', label: 'Keys', title: 'Key mapping', subtitle: 'Give any key a new job, on its own or with Fn held' },
  { id: 'macros', label: 'Macros', title: 'Macros', subtitle: 'Sequences the keyboard plays by itself' },
  { id: 'lighting', label: 'Lighting', title: 'Lighting', subtitle: 'Twenty effects, applied live' },
  { id: 'tester', label: 'Tester', title: 'Key tester', subtitle: 'Press every key to prove its switch' },
  { id: 'firmware', label: 'Device', title: 'Device', subtitle: 'Details, backups and the protocol log' },
];

/** Keycap seen from above: the skirt and the dished top. */
export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
      <rect x="2.75" y="2.75" width="26.5" height="26.5" rx="8.25" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.5" />
      <rect x="8" y="6.5" width="16" height="15" rx="4.5" fill="currentColor" />
      <path d="M11 24.75h10" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function TopBar({ ready }: { ready: boolean }) {
  const page = useStore((s) => s.page);
  const go = useStore((s) => s.go);
  const pending = useStore(pendingChanges);
  const setPaletteOpen = useStore((s) => s.setPaletteOpen);

  return (
    <header className="pointer-events-auto fixed inset-x-0 top-0 z-30 flex h-16 items-center px-5">
      <button onClick={() => ready && go('dashboard')} className="flex items-center gap-2.5 rounded-[10px] py-1 pl-1 pr-2 text-fg" aria-label="Keywright, overview">
        <Logo />
        <span className="text-[15px] font-semibold tracking-[-0.02em]">Keywright</span>
      </button>

      <AnimatePresence initial={false}>
        {ready && (
          <motion.nav
            initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring}
            aria-label="Pages"
            className="nav-track absolute left-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-[14px] p-[3px] backdrop-blur-xl"
          >
            {NAV.map((n) => {
              const active = page === n.id;
              return (
                <button
                  key={n.id}
                  onClick={() => go(n.id)}
                  aria-current={active ? 'page' : undefined}
                  className={clsx('relative flex h-[34px] items-center gap-1.5 rounded-[11px] px-4 text-[13.5px] font-medium transition-colors duration-150', active ? 'text-fg' : 'text-fg-3 hover:text-fg-2')}
                >
                  {active && (
                    <motion.span layoutId="nav-pill" transition={spring} className="nav-pill absolute inset-0 rounded-[11px]" />
                  )}
                  <span className="relative">{n.label}</span>
                  {n.id === 'keys' && pending > 0 && (
                    <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="relative size-1.5 rounded-full bg-amber shadow-[0_0_8px_rgb(242_193_78/0.9)]" aria-label={`${pending} unapplied`} />
                  )}
                </button>
              );
            })}
          </motion.nav>
        )}
      </AnimatePresence>

      <div className="ml-auto flex items-center gap-2">
        {ready && <DeviceChip />}
        <ThemeSwitch />
        <Tip label="Settings" side="bottom">
          <button aria-label="Settings" onClick={() => useUi.getState().set({ settingsOpen: true })} className="flex size-9 items-center justify-center rounded-[11px] text-fg-2 transition-[background-color,color,scale] duration-150 hover:bg-ink/[0.06] hover:text-fg active:scale-[0.94]">
            <Settings size={16} />
          </button>
        </Tip>
        {REPO_URL && (
          <Tip label="Source code on GitHub" side="bottom">
            <a href={REPO_URL} target="_blank" rel="noreferrer" aria-label="Source code on GitHub" className="flex size-9 items-center justify-center rounded-[11px] text-fg-2 transition-[background-color,color,scale] duration-150 hover:bg-ink/[0.06] hover:text-fg active:scale-[0.94]">
              <GitHubMark size={16} />
            </a>
          </Tip>
        )}
        <button
          onClick={() => setPaletteOpen(true)}
          className="flex h-9 items-center gap-2 rounded-[11px] px-2.5 text-fg-3 transition-colors hover:bg-ink/[0.06] hover:text-fg-2 pointer-coarse:hidden"
          aria-label="Open command menu"
        >
          <Command size={15} />
          <Kbd>Ctrl K</Kbd>
        </button>
      </div>
    </header>
  );
}

/** Sun / moon switch. The icons swap with a scale-and-blur cross-fade; the page reveals the new theme in a circle. */
function ThemeSwitch() {
  const theme = useTheme((s) => s.theme);
  const setPref = useTheme((s) => s.setPref);
  const next = theme === 'dark' ? 'light' : 'dark';
  const icon = { initial: { opacity: 0, scale: 0.25, filter: 'blur(4px)' }, animate: { opacity: 1, scale: 1, filter: 'blur(0px)' }, exit: { opacity: 0, scale: 0.25, filter: 'blur(4px)' } };
  return (
    <Tip label={`Switch to ${next} theme`} side="bottom">
      <button
        aria-label={`Switch to ${next} theme`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setPref(next, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
        }}
        className="relative flex size-9 items-center justify-center rounded-[11px] text-fg-2 transition-[background-color,color,scale] duration-150 hover:bg-ink/[0.06] hover:text-fg active:scale-[0.94]"
      >
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span key={theme} variants={icon} initial="initial" animate="animate" exit="exit" transition={{ type: 'spring', duration: 0.3, bounce: 0 }} className="flex">
            {theme === 'dark' ? <Moon size={16} /> : <Sun size={16} />}
          </motion.span>
        </AnimatePresence>
      </button>
    </Tip>
  );
}

function DeviceChip() {
  const link = useStore((s) => s.link)!;
  const mode = useStore((s) => s.mode);
  const busy = useStore((s) => s.busy);
  const settings = useStore((s) => s.settings);
  const disconnect = useStore((s) => s.disconnect);
  const go = useStore((s) => s.go);

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button className="flex h-9 items-center gap-2.5 rounded-[11px] pl-3 pr-2 text-[13px] font-medium text-fg hair transition-colors hover:bg-ink/[0.05] data-[state=open]:bg-ink/[0.07]">
          {busy ? <Spinner className="text-fg-2" /> : <LiveDot />}
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span key={busy ?? 'idle'} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }} className="whitespace-nowrap" role={busy ? 'status' : undefined}>
              {busy ?? link.name}
            </motion.span>
          </AnimatePresence>
          {mode === 'sandbox' && !busy && <Tag tone="amber">Sandbox</Tag>}
          <ChevronDown size={14} className="text-fg-3" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} asChild>
          <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring} className="material z-[60] w-[300px] origin-top-right rounded-[20px] p-2">
            <div className="px-3 pb-3 pt-2.5">
              <Eyebrow>{mode === 'sandbox' ? 'Simulated keyboard' : 'Connected · USB'}</Eyebrow>
              <div className="mt-1.5 text-[18px] font-semibold tracking-[-0.02em]">{link.name}</div>
              <div className="mt-0.5 text-[12.5px] text-fg-3">Sinowealth BYK916 · {link.id}</div>
              <div className="mt-3 flex gap-1.5">
                <Tag>Profile {(settings?.profile ?? 0) + 1}</Tag>
                <Tag>Wired</Tag>
                {mode === 'sandbox' && <Tag tone="amber"><FlaskConical size={11} /> Sandbox</Tag>}
              </div>
            </div>
            <div className="rule mx-2" />
            <div className="flex flex-col p-1 pt-2">
              <Popover.Close asChild>
                <button onClick={() => go('firmware')} className="flex h-10 items-center gap-3 rounded-[10px] px-3 text-[13.5px] text-fg-2 transition-colors hover:bg-ink/[0.06] hover:text-fg">
                  <HardDriveDownload size={16} /> Back up firmware
                </button>
              </Popover.Close>
              <Popover.Close asChild>
                <button onClick={() => void disconnect()} className="flex h-10 items-center gap-3 rounded-[10px] px-3 text-[13.5px] text-fg-2 transition-colors hover:bg-ink/[0.06] hover:text-fg">
                  <Unplug size={16} /> Disconnect
                </button>
              </Popover.Close>
            </div>
          </motion.div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismiss);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[72px] z-[70] flex flex-col items-center gap-2" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const Icon = t.tone === 'ok' ? Check : t.tone === 'err' ? TriangleAlert : Info;
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: -14, scale: 0.96, filter: 'blur(4px)' }}
              animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -8, scale: 0.98, transition: { duration: 0.16 } }}
              transition={spring}
              className="material pointer-events-auto flex w-max max-w-[min(520px,92vw)] items-start gap-3 rounded-[18px] py-3 pl-3.5 pr-2"
            >
              <span className={clsx(
                'mt-px flex size-6 shrink-0 items-center justify-center rounded-full',
                t.tone === 'ok' && 'bg-mint/15 text-mint', t.tone === 'err' && 'bg-rose/15 text-rose', t.tone === 'info' && 'bg-ink/10 text-fg-2',
              )}>
                <Icon size={13} strokeWidth={2.5} />
              </span>
              <div className="min-w-0 flex-1 py-0.5">
                <div className="text-[13.5px] font-medium">{t.title}</div>
                {t.body && <div className="mt-0.5 text-[12.5px] leading-relaxed text-fg-3">{t.body}</div>}
              </div>
              <Button tone="ghost" size="sm" aria-label="Dismiss" className="!h-7 !px-1.5 text-fg-3" onClick={() => dismiss(t.id)}><X size={14} /></Button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
