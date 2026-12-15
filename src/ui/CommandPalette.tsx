import { useEffect } from 'react';
import { Command } from 'cmdk';
import * as Dialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'motion/react';
import { Plug, Undo2, Redo2, Upload, Lock, Unlock, Layers, Sparkles, Search, ArrowRight, LayoutGrid, Keyboard, ScanLine, Cpu, Sun, Moon, Monitor, Check, Repeat } from 'lucide-react';
import { useStore, pendingChanges, type Page } from '../state/store';
import { NAV } from './shell';
import { EFFECTS } from '../three/effects';
import { Kbd, LiveDot } from './kit';
import { useFinish, useTheme, type ThemePref } from './theme';
import { useUi } from '../state/ui';

const ICONS: Record<Page, typeof Keyboard> = { dashboard: LayoutGrid, keys: Keyboard, macros: Repeat, lighting: Sparkles, tester: ScanLine, firmware: Cpu };

export default function CommandPalette() {
  const open = useStore((s) => s.paletteOpen);
  const setOpen = useStore((s) => s.setPaletteOpen);
  const s = useStore();
  const pending = pendingChanges(s);
  const ready = !!s.link && !!s.settings;
  const pref = useTheme((t) => t.pref);
  const setPref = useTheme((t) => t.setPref);
  const finish = useFinish((f) => f.finish);
  const setFinish = useFinish((f) => f.setFinish);
  const THEMES: { id: ThemePref; label: string; icon: typeof Sun }[] = [
    { id: 'light', label: 'Light theme', icon: Sun },
    { id: 'dark', label: 'Dark theme', icon: Moon },
    { id: 'system', label: 'Match system theme', icon: Monitor },
  ];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(!useStore.getState().paletteOpen); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setOpen]);

  const run = (fn: () => void) => () => { setOpen(false); fn(); };
  const row = 'group flex h-11 cursor-pointer items-center gap-3 rounded-[12px] px-3 text-[13.5px] text-fg-2 transition-colors data-[selected=true]:bg-ink/[0.07] data-[selected=true]:text-fg [&>svg]:text-fg-3 data-[selected=true]:[&>svg]:text-fg';
  const group = 'px-1.5 pt-2 [&_[cmdk-group-heading]]:font-mono [&_[cmdk-group-heading]]:text-[10.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.16em] [&_[cmdk-group-heading]]:text-fg-3 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-2 [&_[cmdk-group-heading]]:pt-2';
  const go = <ArrowRight size={14} className="ml-auto opacity-0 transition-opacity group-data-[selected=true]:opacity-60" />;

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <AnimatePresence>
        {open && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="scrim fixed inset-0 z-[80] backdrop-blur-[3px]" />
            </Dialog.Overlay>
            <Dialog.Content asChild forceMount aria-describedby={undefined}>
              <motion.div
                initial={{ opacity: 0, scale: 0.97, y: -10, filter: 'blur(6px)' }}
                animate={{ opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' }}
                exit={{ opacity: 0, scale: 0.98, y: -6, transition: { duration: 0.12 } }}
                transition={{ type: 'spring', duration: 0.4, bounce: 0 }}
                className="material fixed left-1/2 top-[16vh] z-[81] w-[min(600px,92vw)] -translate-x-1/2 overflow-hidden rounded-[24px]"
              >
                <Dialog.Title className="sr-only">Command menu</Dialog.Title>
                <Command loop label="Command menu">
                  <div className="flex items-center gap-3 px-5">
                    <Search size={17} className="text-fg-3" />
                    <Command.Input autoFocus placeholder="Type a command or search…" className="h-[60px] flex-1 bg-transparent text-[16px] tracking-[-0.01em] text-fg outline-none placeholder:text-fg-4" />
                    <Kbd>Esc</Kbd>
                  </div>
                  <div className="rule" />
                  <Command.List className="max-h-[min(52vh,460px)] overflow-y-auto pb-2">
                    <Command.Empty className="py-12 text-center text-[13.5px] text-fg-3">Nothing matches that.</Command.Empty>
                    {ready && (
                      <Command.Group heading="Go to" className={group}>
                        {NAV.map((n) => {
                          const I = ICONS[n.id];
                          return (
                            <Command.Item key={n.id} value={`go ${n.label} ${n.title}`} onSelect={run(() => s.go(n.id))} className={row}>
                              <I size={16} /> {n.title} {go}
                            </Command.Item>
                          );
                        })}
                      </Command.Group>
                    )}
                    <Command.Group heading="Keyboard" className={group}>
                      {!s.link && <Command.Item value="connect keyboard" onSelect={run(() => void s.connect())} className={row}><Plug size={16} /> Connect keyboard {go}</Command.Item>}
                      {ready && (
                        <>
                          <Command.Item value="switch profile" onSelect={run(() => void s.applySettings({ profile: s.settings!.profile === 0 ? 1 : 0 }, 'Profile'))} className={row}>
                            <Layers size={16} /> Switch to profile {s.settings!.profile === 0 ? 2 : 1}
                          </Command.Item>
                          <Command.Item value="win lock windows key" onSelect={run(() => void s.applySettings({ winLock: !s.settings!.winLock }, 'Win lock'))} className={row}>
                            {s.settings!.winLock ? <Unlock size={16} /> : <Lock size={16} />} {s.settings!.winLock ? 'Unlock' : 'Lock'} the Windows key
                          </Command.Item>
                        </>
                      )}
                      {pending > 0 && <Command.Item value="apply key map changes" onSelect={run(() => void s.applyKeymap())} className={row}><Upload size={16} /> Apply key changes to the keyboard</Command.Item>}
                      {s.undo.length > 0 && <Command.Item value="undo" onSelect={run(s.undoEdit)} className={row}><Undo2 size={16} /> Undo</Command.Item>}
                      {s.redo.length > 0 && <Command.Item value="redo" onSelect={run(s.redoEdit)} className={row}><Redo2 size={16} /> Redo</Command.Item>}
                    </Command.Group>
                    <Command.Group heading="App" className={group}>
                      <Command.Item value="settings preferences" onSelect={run(() => useUi.getState().set({ settingsOpen: true }))} className={row}><Cpu size={16} /> Settings</Command.Item>
                      <Command.Item value="help troubleshooting keyboard not showing" onSelect={run(() => useUi.getState().set({ helpOpen: true }))} className={row}><Search size={16} /> Keyboard not showing up?</Command.Item>
                      <Command.Item value="toggle side panel inspector" onSelect={run(() => useUi.getState().set({ inspectorOpen: !useUi.getState().inspectorOpen }))} className={row}><LayoutGrid size={16} /> Show or hide the side panel</Command.Item>
                    </Command.Group>
                    <Command.Group heading="Appearance" className={group}>
                      {THEMES.map((t) => (
                        <Command.Item key={t.id} value={`theme appearance ${t.label}`} onSelect={run(() => setPref(t.id))} className={row}>
                          <t.icon size={16} /> {t.label}
                          {pref === t.id && <Check size={14} className="ml-auto text-fg-3" />}
                        </Command.Item>
                      ))}
                      {(['white', 'black'] as const).map((f) => (
                        <Command.Item key={f} value={`keyboard colourway finish ${f}`} onSelect={run(() => setFinish(f))} className={row}>
                          <Keyboard size={16} /> {f === 'white' ? 'White' : 'Black'} keyboard model
                          {finish === f && <Check size={14} className="ml-auto text-fg-3" />}
                        </Command.Item>
                      ))}
                    </Command.Group>
                    {ready && (
                      <Command.Group heading="Lighting effect" className={group}>
                        {EFFECTS.filter((e) => e.known).map((e) => (
                          <Command.Item key={e.id} value={`effect ${e.name}`} onSelect={run(() => void s.applySettings({ effect: e.id }, 'Effect'))} className={row}>
                            <Sparkles size={16} /> {e.name}
                            {s.settings!.effect === e.id && <span className="ml-auto flex items-center gap-2 text-[12px] text-fg-3"><LiveDot /> Active</span>}
                          </Command.Item>
                        ))}
                      </Command.Group>
                    )}
                  </Command.List>
                </Command>
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}
