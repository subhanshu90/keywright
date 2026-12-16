import { useDeferredValue, useEffect, type FC } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import clsx from 'clsx';
import { useStore, type Page } from './state/store';
import { useLight } from './state/derived';
import { TopBar, Toasts, NAV } from './ui/shell';
import CommandPalette from './ui/CommandPalette';
import { ForeignDialog } from './ui/Report';
import { BlockedDialog, HandoffOverlay, HelpDialog, ReceiverDialog, SettingsDialog, WelcomeDialog } from './ui/Dialogs';
import { useUi } from './state/ui';
import { PanelRightClose, PanelRightOpen } from 'lucide-react';
import { IconButton } from './ui/kit';
import Stage, { FlatStage, hasWebGL, type StageMode } from './ui/Stage';
import { ambientOf, setBackdrop, setFrame } from './ui/frame';
import { glide } from './ui/kit';
import type { View } from './three/Keyboard3D';
import Connect from './pages/Connect';
import Overview from './pages/Dashboard';
import { KeysOverlay, KeysInspector } from './pages/Keys';
import { LightingOverlay, LightingInspector } from './pages/Lighting';
import { TesterOverlay, TesterInspector, useKeyListener } from './pages/Tester';
import { DeviceInspector } from './pages/Firmware';
import { PlusInstall } from './pages/PlusInstall';
import { MacrosInspector, MacrosOverlay } from './pages/Macros';

type Screen = Page | 'connect';

// Where the keyboard sits on each screen. Pages with an inspector keep the board left of it.
const BESIDE = 'left-10 right-[460px] max-xl:right-[408px]';
const FULL = 'left-10 right-10';
const SCREENS: Record<Screen, { view: View; mode: StageMode; frame: string; titled?: boolean; Overlay?: FC; Inspector?: FC }> = {
  connect: { view: 'hero', mode: 'connect', frame: 'top-[72px] left-[12vw] right-[12vw] bottom-[47vh] max-lg:[@media(max-height:780px)]:bottom-[55vh] [@media(max-height:500px)]:!left-[54vw] [@media(max-height:500px)]:!right-4 [@media(max-height:500px)]:!bottom-[16vh] max-md:portrait:!left-4 max-md:portrait:!right-4 max-md:portrait:!top-[72px] max-md:portrait:!bottom-auto max-md:portrait:h-[28svh]', Overlay: Connect },
  dashboard: { view: 'hero', mode: 'hero', frame: 'top-[150px] left-[8vw] right-[8vw] bottom-[268px]', Overlay: Overview },
  keys: { view: 'top', mode: 'keys', frame: `top-[150px] bottom-[104px] ${BESIDE}`, titled: true, Overlay: KeysOverlay, Inspector: KeysInspector },
  macros: { view: 'top', mode: 'firmware', frame: `top-[150px] bottom-[58vh] ${BESIDE}`, titled: true, Overlay: MacrosOverlay, Inspector: MacrosInspector },
  lighting: { view: 'angled', mode: 'lighting', frame: `top-[140px] bottom-[244px] ${BESIDE}`, titled: true, Overlay: LightingOverlay, Inspector: LightingInspector },
  tester: { view: 'top', mode: 'tester', frame: `top-[150px] bottom-[72px] ${BESIDE}`, titled: true, Overlay: TesterOverlay, Inspector: TesterInspector },
  firmware: { view: 'low', mode: 'firmware', frame: `top-[140px] bottom-[60px] ${BESIDE}`, titled: true, Inspector: DeviceInspector },
};

/**
 * Pages read the connected keyboard straight from the store. When it goes away (unplugged, disconnected),
 * their exit animation would render once more without it; this unmounts them first.
 */
function Needs({ screen, children }: { screen: Screen; children: React.ReactNode }) {
  const ok = useStore((s) => screen === 'connect' || (!!s.link && (screen === 'firmware' || screen === 'tester' || !!s.settings)));
  return ok ? <>{children}</> : null;
}

function GlobalKeys() {
  useKeyListener(false);
  return null;
}

function PageTitle({ page }: { page: Page }) {
  const nav = NAV.find((n) => n.id === page)!;
  const open = useUi((u) => u.inspectorOpen);
  const ui = useUi((u) => u.set);
  return (
    <motion.div
      className="pointer-events-auto absolute left-10 top-[84px]"
      initial={{ opacity: 0, y: 10, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={glide}
    >
      <h1 className="flex items-center gap-2 text-[30px] font-semibold leading-none tracking-[-0.035em]">
        {nav.title}
        <IconButton label={open ? 'Hide the side panel' : 'Show the side panel'} side="right" onClick={() => ui({ inspectorOpen: !open })}>
          {open ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
        </IconButton>
      </h1>
      <p className="mt-2 text-[13.5px] text-fg-3">{nav.subtitle}</p>
    </motion.div>
  );
}

/** The room takes on the keyboard's colour. */
function useAmbient() {
  const light = useLight();
  useEffect(() => {
    const a = ambientOf(light);
    const root = document.documentElement.style;
    root.setProperty('--ambient', a.rgb);
    root.setProperty('--ambient-fill', a.fill);
    root.setProperty('--glow', a.glow);
  }, [light]);
}

export default function App() {
  // the nav highlight (TopBar reads the store directly) moves on the click; the new page renders as an
  // interruptible background render, so the switch never freezes the board or the pill animation
  const page = useDeferredValue(useStore((s) => s.page));
  const linked = useStore((s) => !!s.link);
  const hasSettings = useStore((s) => !!s.settings);
  // an unrecognised keyboard may have no settings page we understand: it still gets the Device page
  const mode = useStore((s) => s.mode);
  const ready = linked && (hasSettings || mode === 'device');
  const autoConnect = useStore((s) => s.autoConnect);
  const deviceGone = useStore((s) => s.deviceGone);
  useAmbient();

  useEffect(() => {
    void autoConnect();
    const onHash = () => useStore.getState().go((location.hash.slice(1) as Page) || 'dashboard');
    window.addEventListener('hashchange', onHash);
    if (!('hid' in navigator)) return () => window.removeEventListener('hashchange', onHash);
    const onConnect = () => void autoConnect();
    const onDisconnect = (e: HIDConnectionEvent) => void deviceGone(e.device);
    navigator.hid.addEventListener('connect', onConnect);
    navigator.hid.addEventListener('disconnect', onDisconnect);
    return () => {
      navigator.hid.removeEventListener('connect', onConnect);
      navigator.hid.removeEventListener('disconnect', onDisconnect);
      window.removeEventListener('hashchange', onHash);
    };
  }, [autoConnect, deviceGone]);

  const screen: Screen = !ready ? 'connect' : hasSettings ? page : 'firmware';
  const inspectorOpen = useUi((u) => u.inspectorOpen);
  const base = SCREENS[screen];
  // with the side panel hidden the keyboard gets the full width
  const def = base.Inspector && !inspectorOpen ? { ...base, frame: base.frame.replace(BESIDE, FULL), Inspector: undefined } : base;

  return (
    <div className="relative h-full overflow-hidden">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[90] focus:rounded-[10px] focus:bg-s3 focus:px-3 focus:py-2">Skip to content</a>
      <div ref={setBackdrop} className="stage-backdrop" />
      <Stage view={def.view} mode={def.mode} />
      <div className="stage-vignette !z-[2]" />

      <main id="main" className={clsx('pointer-events-none fixed inset-0 z-10', inspectorOpen ? '[--beside:460px] [--beside-strip:444px] max-xl:[--beside:408px] max-xl:[--beside-strip:392px]' : '[--beside:40px] [--beside-strip:16px]')}>
        <div ref={setFrame} className={clsx('absolute', def.frame)}>
          {!hasWebGL && <FlatStage view={def.view} mode={def.mode} />}
        </div>

        <AnimatePresence initial={false}>
          <motion.div key={screen} className="absolute inset-0" exit={{ opacity: 0, transition: { duration: 0.14 } }}>
            {def.titled && <PageTitle page={page} />}
            {def.Overlay && <Needs screen={screen}><def.Overlay /></Needs>}
          </motion.div>
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {def.Inspector && (
            <motion.aside
              key="inspector"
              aria-label="Inspector"
              initial={{ x: 48, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 32, opacity: 0, transition: { duration: 0.18 } }}
              transition={glide}
              className="material pointer-events-auto fixed bottom-4 right-4 top-[72px] flex w-[412px] flex-col overflow-hidden rounded-[var(--radius-panel)] max-xl:w-[360px]"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={screen}
                  initial="initial" animate="animate" exit="exit"
                  // the old panel clears quickly and the new one starts at once: page switches should feel instant
                  variants={{ animate: { transition: { staggerChildren: 0.03 } }, exit: { opacity: 0, transition: { duration: 0.07 } } }}
                  className="flex min-h-0 flex-1 flex-col"
                >
                  <Needs screen={screen}><def.Inspector /></Needs>
                </motion.div>
              </AnimatePresence>
            </motion.aside>
          )}
        </AnimatePresence>
      </main>

      <TopBar ready={ready} />
      {page !== 'tester' && <GlobalKeys />}
      <CommandPalette />
      <ForeignDialog />
      <SettingsDialog />
      <WelcomeDialog />
      <HelpDialog />
      <BlockedDialog />
      <PlusInstall />
      <ReceiverDialog />
      <HandoffOverlay />
      <Toasts />
    </div>
  );
}
