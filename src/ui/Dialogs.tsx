// Settings, first-run tips, troubleshooting and the wireless hand-off screen.
import { useEffect, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'motion/react';
import { X, Usb, MousePointerClick, Command, HardDriveDownload } from 'lucide-react';
import { useStore } from '../state/store';
import { usePrefs, type Performance } from '../state/prefs';
import { useUi, APP_VERSION } from '../state/ui';
import { ISSUES_URL, REPO_URL } from '../config';
import { LINUX_RULE_FILE, linuxAllowCommand, system } from '../core/platform';
import { useFinish, useTheme, type Finish, type ThemePref } from './theme';
import { Button, CopyLine, Eyebrow, IconButton, Kbd, Row, Segmented, Switch } from './kit';

/** `locked` hides the close button and ignores Esc and outside clicks, for steps that must not vanish by accident. */
export function Sheet({ open, onClose, title, description, children, width = 520, locked }: {
  open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; width?: number; locked?: boolean;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && !locked && onClose()}>
      <AnimatePresence>
        {open && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="scrim fixed inset-0 z-[80] backdrop-blur-[3px]" />
            </Dialog.Overlay>
            <Dialog.Content asChild forceMount {...(!description && { 'aria-describedby': undefined })}>
              <motion.div
                initial={{ opacity: 0, scale: 0.97, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
                transition={{ type: 'spring', duration: 0.45, bounce: 0 }}
                style={{ width: `min(${width}px, 92vw)` }}
                className="material fixed left-1/2 top-[10vh] z-[81] flex max-h-[80vh] -translate-x-1/2 flex-col overflow-hidden rounded-[24px]"
              >
                <div className="flex items-start justify-between px-6 pb-3 pt-6">
                  <div>
                    <Dialog.Title className="text-[22px] font-semibold tracking-[-0.025em]">{title}</Dialog.Title>
                    {description && <Dialog.Description className="mt-1 text-[12.5px] text-fg-3">{description}</Dialog.Description>}
                  </div>
                  {!locked && <Dialog.Close asChild><IconButton label="Close"><X size={16} /></IconButton></Dialog.Close>}
                </div>
                <div className="scroll-fade min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-2">{children}</div>
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}

export function SettingsDialog() {
  const open = useUi((u) => u.settingsOpen);
  const ui = useUi((u) => u.set);
  const prefs = usePrefs();
  const pref = useTheme((t) => t.pref);
  const setPref = useTheme((t) => t.setPref);
  const finish = useFinish((f) => f.finish);
  const setFinish = useFinish((f) => f.setFinish);
  const close = () => ui({ settingsOpen: false });
  return (
    <Sheet open={open} onClose={close} title="Settings">
      <Eyebrow className="mb-1 mt-2">Appearance</Eyebrow>
      <div className="divide-hair">
        <Row label="Theme">
          <Segmented size="sm" label="Theme" value={pref} onChange={(v) => setPref(v as ThemePref)} items={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }]} />
        </Row>
        <Row label="Keyboard colour" hint="How the 3D model looks">
          <Segmented size="sm" label="Keyboard colour" value={finish} onChange={(v) => setFinish(v as Finish)} items={[{ value: 'white', label: 'White' }, { value: 'black', label: 'Black' }]} />
        </Row>
        <Row label="3D quality" hint={prefs.performance === 'low' ? 'No glow or shadows: smoother on older computers' : prefs.performance === 'high' ? 'Sharpest picture, needs a good graphics chip' : 'Glow and soft shadows'}>
          <Segmented size="sm" label="3D quality" value={prefs.performance} onChange={(v) => prefs.set({ performance: v as Performance })} items={[{ value: 'low', label: 'Low' }, { value: 'balanced', label: 'Balanced' }, { value: 'high', label: 'High' }]} />
        </Row>
      </div>

      <Eyebrow className="mb-1 mt-6">Safety</Eyebrow>
      <div className="divide-hair">
        <Row label="Back up before the first change" hint="Saves a full backup in this browser before Keywright first writes to a keyboard in each visit">
          <Switch label="Back up before the first change" checked={prefs.autoBackup} onChange={(v) => prefs.set({ autoBackup: v })} />
        </Row>
      </div>

      <Eyebrow className="mb-1 mt-6">Help</Eyebrow>
      <div className="flex flex-wrap gap-2 pt-2">
        <Button size="sm" onClick={() => ui({ settingsOpen: false, welcomeOpen: true })}>Show the tips again</Button>
        <Button size="sm" onClick={() => ui({ settingsOpen: false, helpOpen: true })}>Troubleshooting</Button>
      </div>
      <p className="mt-6 text-[12px] leading-relaxed text-fg-3">
        Keywright {APP_VERSION}, open source under the MIT licence. Settings and backups are stored only in this browser.
        {REPO_URL && <> <a className="text-fg-2 underline decoration-ink/25 underline-offset-4 hover:text-fg" href={REPO_URL} target="_blank" rel="noreferrer">Source code</a> · <a className="text-fg-2 underline decoration-ink/25 underline-offset-4 hover:text-fg" href={ISSUES_URL} target="_blank" rel="noreferrer">Report a problem</a></>}
      </p>
    </Sheet>
  );
}

const TIPS = [
  { icon: Usb, title: 'Settings travel over the cable', body: 'Keep the keyboard plugged in and in wired mode. On the Hydra 10, Fn + Tab switches between wired and wireless.' },
  { icon: MousePointerClick, title: 'Press a key to find it', body: 'On the Keys page, press any key on your keyboard to select it, or use Shift + arrow keys to move between keys.' },
  { icon: HardDriveDownload, title: 'Backups are automatic', body: 'Before the first change in a visit, Keywright saves a full backup in this browser. You can download or restore it on the Device page.' },
  { icon: Command, title: 'Everything is a few keys away', body: 'Ctrl K opens the command menu: pages, profiles, effects and themes.' },
];

export function WelcomeDialog() {
  const open = useUi((u) => u.welcomeOpen);
  const ui = useUi((u) => u.set);
  const welcomed = usePrefs((p) => p.welcomed);
  const setPrefs = usePrefs((p) => p.set);
  const ready = useStore((s) => !!s.link && !!s.settings && s.mode === 'device');
  // first real keyboard connection: show the tips once
  useEffect(() => { if (ready && !welcomed) ui({ welcomeOpen: true }); }, [ready, welcomed, ui]);
  const close = () => { ui({ welcomeOpen: false }); setPrefs({ welcomed: true }); };
  return (
    <Sheet open={open} onClose={close} title="Welcome to Keywright" description="Four things worth knowing">
      <div className="flex flex-col gap-4 pt-2">
        {TIPS.map(({ icon: I, title, body }) => (
          <div key={title} className="flex gap-3.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-ink/[0.07] text-fg-2"><I size={17} /></span>
            <div>
              <div className="text-[14px] font-medium">{title}</div>
              <div className="mt-0.5 text-[12.5px] leading-relaxed text-fg-3">{body}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-6 flex justify-end"><Button tone="primary" onClick={close}>Got it</Button></div>
    </Sheet>
  );
}

const CHECKS = [
  ['Use Chrome, Edge or Opera on a computer.', 'Other browsers, and phones, can’t talk to USB keyboards.'],
  ['Put the keyboard in wired mode.', 'Settings only travel over the cable. On the Hydra 10, Fn + Tab toggles wired and wireless; in wireless mode the Tab key glows white.'],
  ['Use a data cable.', 'Some USB-C cables only charge. If the keyboard doesn’t type over the cable, try another one.'],
  ['Close other keyboard software.', 'Lighting apps or the maker’s own driver can keep the keyboard busy. Close them and reconnect.'],
  ['Unplug it and plug it back in.', 'Then press Connect again. If it appears in the list but won’t open, reload this page.'],
  ['Still nothing?', 'Try “A different keyboard? Identify it” on the start screen to see what the browser can see.'],
];

export function HelpDialog() {
  const open = useUi((u) => u.helpOpen);
  const ui = useUi((u) => u.set);
  return (
    <Sheet open={open} onClose={() => ui({ helpOpen: false })} title="Keyboard not showing up?" description="Work down the list">
      <ol className="flex flex-col gap-3.5 pt-2">
        {CHECKS.map(([title, body], i) => (
          <li key={title} className="flex gap-3.5">
            <span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] font-mono text-[11px] text-fg-2">{i + 1}</span>
            <div>
              <div className="text-[14px] font-medium">{title}</div>
              <div className="mt-0.5 text-[12.5px] leading-relaxed text-fg-3">{body}</div>
            </div>
          </li>
        ))}
      </ol>
    </Sheet>
  );
}

/** The browser was given the keyboard, but the computer refused to open it. What to do depends on the system. */
export function BlockedDialog() {
  const blocked = useStore((s) => s.blocked);
  const connect = useStore((s) => s.connect);
  const close = () => useStore.setState({ blocked: null });
  const os = system();
  const steps: [string, ReactNode][] = !blocked ? [] : os === 'linux' ? [
    ['Run this in a terminal.', <><div className="mb-2 mt-2"><CopyLine text={linuxAllowCommand(blocked)} /></div>It asks for your password, because only an administrator can change this.</>],
    ['Unplug the keyboard and plug it back in.', 'The change applies when it’s connected again.'],
    ['Connect again.', 'Still blocked? Browsers installed as a Snap often can’t reach keyboards at all. Use your system’s own package or the download from the browser’s website.'],
  ] : os === 'mac' ? [
    ['Open System Settings, then Privacy & Security, then Input Monitoring.', 'macOS wants your permission before any app can open a keyboard.'],
    ['Turn on your browser.', 'If it isn’t in the list, add it with the + button.'],
    ['Quit the browser, open it again and connect.', 'Use Quit, not just the red button. The permission only applies after a restart.'],
  ] : [
    ['Close other keyboard software.', 'Lighting apps or the maker’s own program can keep the keyboard to themselves.'],
    ['Unplug the keyboard and plug it back in.', 'Use a port on the computer itself if it’s on a hub.'],
    ['Restart the browser and connect again.', 'Close every window of it first.'],
  ];
  return (
    <Sheet open={!!blocked} onClose={close} width={560} title="Your computer is blocking the keyboard"
      description={os === 'linux' ? 'Linux doesn’t let browsers open a keyboard until you allow it. You only do this once.' : os === 'mac' ? 'It needs a permission that’s off by default.' : 'The browser found it but wasn’t allowed to open it.'}>
      <ol className="flex flex-col gap-4 pt-2">
        {steps.map(([title, body], i) => (
          <li key={title} className="flex gap-3.5">
            <span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] font-mono text-[11px] text-fg-2">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium">{title}</div>
              <div className="mt-0.5 text-[12.5px] leading-relaxed text-fg-3">{body}</div>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-5 flex flex-col gap-2 rounded-[16px] bg-ink/[0.04] px-4 py-3 text-[12.5px] leading-relaxed text-fg-3">
        {os === 'linux' && <p>This lets the programs you run talk to this keyboard directly, including reading what you type on it. To undo it, delete <span className="break-words font-mono text-[11.5px] text-fg-2">{LINUX_RULE_FILE}</span>.</p>}
        {os === 'mac' && <p>This permission also lets the browser see what you type in other apps. You can turn it off again when you’re done here.</p>}
        <p><span className="text-fg-2">On a work or school computer?</span> Its security settings can block this too. Check with your IT team before you change anything.</p>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button tone="ghost" onClick={close}>Close</Button>
        <Button tone="primary" onClick={() => { close(); void connect(); }}>Connect again</Button>
      </div>
    </Sheet>
  );
}

/** A known wireless receiver was picked: it carries typing, not settings. */
export function ReceiverDialog() {
  const rx = useStore((s) => s.receiver);
  const close = () => useStore.setState({ receiver: null });
  return (
    <Sheet open={!!rx} onClose={close} title={rx ? `That’s the ${rx.board}’s ${rx.receiver}` : ''} description="Typing works through it. Settings need the cable.">
      <div className="flex flex-col gap-3.5 pt-2 text-[13px] leading-relaxed text-fg-2">
        <p>The receiver passes your typing on to the computer, but not the keyboard’s settings channel, so this app can’t read or change anything through it.</p>
        <p>To change keys, lighting or macros: plug in the cable, then press <span className="font-medium text-fg">Fn + Tab</span> to switch the keyboard to wired. Everything you save is stored on the keyboard, so it keeps working when you go back to wireless.</p>
        <div className="flex justify-end pt-1"><Button tone="primary" size="sm" onClick={close}>Got it</Button></div>
      </div>
    </Sheet>
  );
}

/** Firmware+ switching to wireless drops USB on purpose; this explains what's happening instead of a "disconnected" error. */
export function HandoffOverlay() {
  const handoff = useStore((s) => s.handoff);
  const end = useStore((s) => s.endHandoff);
  return (
    <AnimatePresence>
      {handoff !== 'idle' && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="scrim fixed inset-0 z-[85] flex items-center justify-center backdrop-blur-md">
          <motion.div initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', duration: 0.6, bounce: 0 }} className="flex max-w-[420px] flex-col items-center text-center">
            <div className="relative flex size-40 items-center justify-center">
              {[0, 1, 2].map((i) => (
                <motion.span key={i} className="absolute rounded-full border border-fg/40"
                  initial={{ width: 40, height: 40, opacity: 0.8 }} animate={{ width: 160, height: 160, opacity: 0 }}
                  transition={{ duration: 2.2, repeat: Infinity, delay: i * 0.7, ease: 'easeOut' }} />
              ))}
              <span className="size-3 rounded-full bg-fg shadow-[0_0_20px_rgb(var(--fg-rgb)/0.6)]" />
            </div>
            <h2 className="mt-4 text-[26px] font-semibold tracking-[-0.03em]">{handoff === 'switching' ? 'Switching to wireless…' : 'Your keyboard is wireless now'}</h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-fg-2">
              {handoff === 'switching'
                ? 'The keyboard leaves USB mode, so this page loses it for a moment. That’s expected.'
                : <>It’s using its saved wireless channel. To change settings again, plug in the cable and press <Kbd>Fn</Kbd> <Kbd>Tab</Kbd>; Keywright reconnects on its own.</>}
            </p>
            {handoff === 'gone' && <Button className="mt-6" onClick={end}>Done</Button>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
