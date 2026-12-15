import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Undo2, Redo2, RotateCcw, Search, X, Ban, Check, Circle, Plus } from 'lucide-react';
import clsx from 'clsx';
import { createPortal } from 'react-dom';
import { useStore, pendingChanges } from '../state/store';
import { useKeyData, useLayout, prettyLabel, capLegend } from '../state/derived';
import { describe, sameAction, modsLabel, SYSTEM_FUNCTIONS, LIGHT_FUNCTIONS, MOUSE_FUNCTIONS, type Action, type ActionInfo } from '../core/keymap';
import { ALL_USAGES, isModifier, usageFromCode, usageInfo, MOD_BIT, type KeyCategory } from '../core/hidcodes';
import { decodeMacro, summarise, MACRO_SLOTS, PLAY_MODES } from '../core/macros';
import { codeLabel } from './Macros';
import { suggestions, type Suggestion } from '../core/suggestions';
import { isMac } from '../core/platform';
import { Button, Eyebrow, IconButton, Kbd, Keycap, Segmented, Tag, glide, item, spring } from '../ui/kit';
import { ProfileMenu, ReviewChanges, useKeySelection } from './KeysTools';

// ---------------------------------------------------------------- library

type Layout = 'keys' | 'mid' | 'wide';
interface Entry { action: Action; info: ActionInfo; search: string; name?: string }

const entry = (action: Action, name?: string): Entry => {
  const info = describe(action);
  return { action, info, name, search: `${name ?? ''} ${info.label} ${info.long}`.toLowerCase() };
};
const keyEntry = (usage: number) => entry(isModifier(usage) ? { kind: 'mod', usage } : { kind: 'key', usage });
const byCat = (cats: KeyCategory[]) => ALL_USAGES.filter((u) => cats.includes(u.category)).map((u) => keyEntry(u.usage));
const systemWhere = (f: (g: string) => boolean) => Object.keys(SYSTEM_FUNCTIONS).map(Number).filter((k) => f(SYSTEM_FUNCTIONS[k].group)).map((sub) => entry({ kind: 'system', sub }));
const media = (...usages: number[]) => usages.map((usage) => entry({ kind: 'media', usage }));
// modifier mask bits: Ctrl 1, Shift 2, Alt 4, Win 8
const combo = (name: string, mods: number, usage: number) => entry({ kind: 'key', usage, mods }, name);

interface Group { title: string; entries: Entry[]; layout?: Layout; note?: string }
// editing and browser shortcuts use Command on a Mac and Ctrl elsewhere
const MAIN = isMac() ? 8 : 1;
const LIBRARY: { id: string; label: string; groups: Group[] }[] = [
  {
    id: 'keys', label: 'Keys', groups: [
      { title: 'Letters', entries: byCat(['letter']) },
      { title: 'Numbers', entries: byCat(['number']) },
      { title: 'Modifiers', entries: byCat(['modifier']) },
      { title: 'Editing', entries: byCat(['editing']) },
      { title: 'Navigation', entries: byCat(['navigation']) },
      { title: 'Symbols', entries: byCat(['symbol']) },
      { title: 'Function keys F1–F24', entries: byCat(['function']) },
      { title: 'Keypad and system', entries: byCat(['keypad', 'system']) },
    ],
  },
  {
    id: 'shortcuts', label: 'Shortcuts', groups: [
      { title: 'Editing', layout: 'wide', entries: [
        combo('Copy', MAIN, 0x06), combo('Paste', MAIN, 0x19), combo('Cut', MAIN, 0x1b), combo('Undo', MAIN, 0x1d),
        isMac() ? combo('Redo', 8 | 2, 0x1d) : combo('Redo', 1, 0x1c), combo('Select all', MAIN, 0x04), combo('Save', MAIN, 0x16), combo('Find', MAIN, 0x09),
      ] },
      isMac() ? { title: 'macOS', layout: 'wide', entries: [
        combo('Screenshot', 8 | 2, 0x21), combo('Whole screen', 8 | 2, 0x20), combo('Lock', 1 | 8, 0x14), combo('Spotlight', 8, 0x2c),
        combo('Mission Control', 1, 0x52), combo('Emoji', 1 | 8, 0x2c), combo('Force Quit', 4 | 8, 0x29), combo('Close window', 8, 0x1a),
        combo('Hide app', 8, 0x0b), combo('Desktop left', 1, 0x50), combo('Desktop right', 1, 0x4f),
      ] } : { title: 'Windows', layout: 'wide', entries: [
        combo('Lock PC', 8, 0x0f), combo('Show desktop', 8, 0x07), combo('Screenshot', 8 | 2, 0x16), combo('Task Manager', 1 | 2, 0x29),
        combo('Task view', 8, 0x2b), combo('File Explorer', 8, 0x08), combo('Clipboard', 8, 0x19), combo('Emoji', 8, 0x37),
        combo('Settings', 8, 0x0c), combo('Close window', 4, 0x3d), combo('Desktop left', 1 | 8, 0x50), combo('Desktop right', 1 | 8, 0x4f),
      ] },
      { title: 'Browser', layout: 'wide', entries: [
        combo('New tab', MAIN, 0x17), combo('Close tab', MAIN, 0x1a), combo('Reopen tab', MAIN | 2, 0x17), combo('Next tab', 1, 0x2b),
        combo('Previous tab', 1 | 2, 0x2b), combo('Zoom in', MAIN, 0x2e), combo('Zoom out', MAIN, 0x2d), combo('Reset zoom', MAIN, 0x27),
      ] },
    ],
  },
  {
    id: 'media', label: 'Media', groups: [
      { title: 'Playback', layout: 'mid', entries: media(0x0cd, 0x0b6, 0x0b5, 0x0b7) },
      { title: 'Volume', layout: 'mid', entries: media(0x0e9, 0x0ea, 0x0e2) },
      { title: 'Screen', layout: 'mid', entries: media(0x06f, 0x070) },
      { title: 'Apps', layout: 'mid', entries: media(0x183, 0x18a, 0x192, 0x194, 0x221) },
      { title: 'Browser', layout: 'mid', entries: media(0x223, 0x224, 0x225, 0x227, 0x22a) },
      { title: 'Mouse', layout: 'mid', note: 'USB only: the firmware doesn’t send mouse actions over 2.4 GHz or Bluetooth.', entries: MOUSE_FUNCTIONS.map((m) => entry({ kind: 'mouse', op: m.op, code: m.code })) },
      { title: 'Power', layout: 'mid', note: 'USB only.', entries: [2, 1, 4].map((bits) => entry({ kind: 'power', bits })) },
    ],
  },
  // macro slots are listed live from the keyboard (MacroTab)
  { id: 'macros', label: 'Macros', groups: [] },
  {
    id: 'board', label: 'System', groups: [
      { title: 'Special', layout: 'wide', entries: [entry({ kind: 'fn' }), entry({ kind: 'none' })] },
      { title: 'Profiles', layout: 'wide', note: 'The switch is saved, so the keyboard stays on that profile.', entries: [entry({ kind: 'profile', op: 'p1' }), entry({ kind: 'profile', op: 'p2' }), entry({ kind: 'profile', op: 'toggle' })] },
      { title: 'Lighting', layout: 'wide', entries: Object.entries(LIGHT_FUNCTIONS).flatMap(([type, subs]) => Object.keys(subs).map((sub) => entry({ kind: 'light', type: Number(type) as 0x0b, sub: Number(sub) }))) },
      { title: 'Connection', layout: 'wide', note: 'These only act while the keyboard is in wireless mode.', entries: systemWhere((g) => g === 'connection') },
      { title: 'System', layout: 'wide', entries: systemWhere((g) => g !== 'connection') },
    ],
  },
];

const ALL = LIBRARY.flatMap((t) => t.groups.flatMap((g) => g.entries.map((e) => ({ e, layout: g.layout ?? 'keys' as Layout }))));

// ---------------------------------------------------------------- overlay: toolbar and pending bar

export function KeysOverlay() {
  const s = useStore();
  const data = useKeyData();
  const pending = pendingChanges(s);
  const changedKeys = data?.changed.size ?? 0;
  const layout = useLayout();
  useKeySelection(layout);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const st = useStore.getState();
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); st.undoEdit(); }
      if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') { e.preventDefault(); st.redoEdit(); }
      if (e.key === 'Enter' && pendingChanges(st)) { e.preventDefault(); void st.applyKeymap(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...glide, delay: 0.05 }}
        className="pointer-events-auto absolute right-[var(--beside)] top-[92px] flex items-center gap-2"
      >
        {s.settings && s.settings.profile !== s.editProfile && <Tag tone="amber">Not the active profile</Tag>}
        <Segmented label="Profile to edit" value={String(s.editProfile)} onChange={(v) => s.setEditProfile(Number(v) as 0 | 1)}
          items={[{ value: '0', label: 'Profile 1' }, { value: '1', label: 'Profile 2' }]} />
        <Segmented label="Layer" value={s.layer} onChange={s.setLayer}
          items={[{ value: 'base', label: 'Base' }, { value: 'fn', label: 'Fn layer' }]} />
        <ProfileMenu />
      </motion.div>

      <div className="absolute bottom-6 left-10 right-[var(--beside)] flex justify-center">
        <AnimatePresence mode="popLayout" initial={false}>
          {pending > 0 ? (
            <motion.div
              key="bar"
              initial={{ y: 24, opacity: 0, scale: 0.97 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: 16, opacity: 0, transition: { duration: 0.15 } }}
              transition={spring}
              className="material pointer-events-auto flex items-center gap-1 rounded-[18px] py-2 pl-4 pr-2"
              role="region" aria-label="Unapplied changes"
            >
              <span className="relative mr-2 flex size-2"><span className="absolute inset-0 animate-breathe rounded-full bg-amber" /><span className="relative size-2 rounded-full bg-amber" /></span>
              <span className="num text-[13.5px] font-medium">{changedKeys || 1} key{(changedKeys || 1) === 1 ? '' : 's'} changed</span>
              <span className="ml-2 mr-3 text-[12.5px] text-fg-3">Profile {s.editProfile + 1} · not on the keyboard yet</span>
              <IconButton label="Undo (Ctrl Z)" side="top" disabled={!s.undo.length} onClick={s.undoEdit}><Undo2 size={16} /></IconButton>
              <IconButton label="Redo (Ctrl Y)" side="top" disabled={!s.redo.length} onClick={s.redoEdit}><Redo2 size={16} /></IconButton>
              <ReviewChanges layout={layout} />
              <Button tone="ghost" size="sm" onClick={s.discard}>Discard</Button>
              <Button tone="primary" size="sm" loading={!!s.busy} onClick={() => void s.applyKeymap()} trailing={<Kbd className="!bg-bg/15 !text-bg/70 !shadow-none">Ctrl ↵</Kbd>}>
                Apply to keyboard
              </Button>
            </motion.div>
          ) : (
            <motion.p key="hint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="py-3 text-[12.5px] text-fg-3">
              Click a key or press it on your keyboard · Shift + arrows to move · drag actions onto keys
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- inspector

export function KeysInspector() {
  const s = useStore();
  const data = useKeyData();
  const layout = useLayout();
  const sel = s.selected;
  const phys = layout.keys.find((k) => k.index === sel);
  const a = sel !== null ? data?.draft[sel] : undefined;
  const factory = sel !== null ? data?.factory?.[sel] : undefined;
  const fnCount = useMemo(() => data?.draft.filter((k) => k.normal.kind === 'fn').length ?? 0, [data]);
  const current = a ? (s.layer === 'base' ? a.normal : a.fn ?? { kind: 'none' as const }) : null;

  const assign = (action: Action, index = sel) => {
    if (index === null || !data) return;
    const k = data.draft[index];
    if (s.layer === 'base' && k.normal.kind === 'fn' && action.kind !== 'fn' && fnCount <= 1) {
      s.toast({ tone: 'err', title: 'Keep one Fn key', body: 'This is the only Fn key. Give another key the Fn action first, or the Fn layer becomes unreachable.' });
      return;
    }
    if (s.layer === 'fn' && k.normal.kind === 'fn') {
      s.toast({ tone: 'info', title: 'Fn has no Fn layer', body: 'Holding Fn and pressing Fn itself does nothing.' });
      return;
    }
    if (s.layer === 'fn' && action.kind === 'macro') {
      s.toast({ tone: 'info', title: 'Macro on the Fn layer', body: 'If you let go of Fn while it plays, the keyboard can leave a key held down. A plain key is safer.' });
    }
    s.assign(index, s.layer, action);
  };

  return (
    <>
      <p className="sr-only" aria-live="polite">
        {phys && a ? `Selected ${phys.code ? capLegend(phys) || 'Space' : 'Fn'}: ${describe(a.normal).long} on its own, ${a.fn && a.fn.kind !== 'none' ? describe(a.fn).long : 'nothing'} with Fn` : ''}
      </p>
      <div className="relative min-h-[214px]">
        <AnimatePresence mode="popLayout" initial={false}>
          {phys && a ? (
            <motion.div key={sel} initial={{ opacity: 0, y: 8, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -4, transition: { duration: 0.1 } }} transition={glide} className="px-6 pb-5 pt-6">
              <div className="flex items-center gap-5">
                <Keycap size="xl" tabIndex={-1} aria-hidden tone={data?.changed.has(sel!) ? 'changed' : undefined}>
                  {a.normal.kind === 'none' ? <Ban size={22} className="text-fg-4" /> : prettyLabel(describe(a.normal).label)}
                </Keycap>
                <div className="min-w-0">
                  <Eyebrow>Selected key</Eyebrow>
                  <div className="mt-1.5 truncate text-[22px] font-semibold tracking-[-0.025em]">{phys.code ? capLegend(phys) || 'Space' : 'Fn'}</div>
                  <div className="mt-1 font-mono text-[11px] text-fg-3">Matrix column {phys.col} · row {phys.row}</div>
                </div>
              </div>
              <div className="mt-5 flex flex-col gap-1.5">
                <Slot title="On its own" action={a.normal} factory={factory?.normal} active={s.layer === 'base'} onClick={() => s.setLayer('base')} />
                <Slot title="With Fn held" action={a.fn ?? { kind: 'none' }} factory={factory?.fn ?? { kind: 'none' }} active={s.layer === 'fn'} onClick={() => s.setLayer('fn')} />
              </div>
              <div className="mt-3 flex items-center justify-between">
                <Button tone="ghost" size="sm" icon={<RotateCcw size={14} />} disabled={!data?.factory} onClick={() => sel !== null && s.resetKey(sel)}>Factory default</Button>
                <Button tone="ghost" size="sm" onClick={() => s.select(null)}>Done</Button>
              </div>
            </motion.div>
          ) : (
            <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} className="flex h-[214px] flex-col items-center justify-center px-10 text-center">
              <EmptyKey />
              <div className="mt-5 text-[15px] font-medium">Select a key</div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-fg-3">Click any key on the board. Changes wait here until you apply them, then work instantly; no restart needed.</p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="rule" />
      <Library current={current} onPick={assign} enabled={sel !== null} layer={s.layer} />
    </>
  );
}

/** One-click Fn-layer ideas, shown while no key is selected. They go into the draft like any other change. */
function Suggestions() {
  const s = useStore();
  const data = useKeyData();
  const layout = useLayout();
  const [all, setAll] = useState(false);
  if (!data) return null;
  const list = suggestions().map((x) => ({ x, key: layout.keys.find((k) => k.code === x.code) })).filter((r): r is { x: Suggestion; key: NonNullable<typeof r.key> } => !!r.key);
  const add = (x: Suggestion, index: number) => { s.setLayer('fn'); s.assign(index, 'fn', x.action); };
  return (
    <div className="mb-6">
      <div className="mb-2.5 flex items-center justify-between text-[12px] font-medium text-fg-3">
        Suggestions
        <button onClick={() => setAll((v) => !v)} className="font-normal text-fg-2 hover:text-fg">{all ? 'Show fewer' : `Show all ${list.length}`}</button>
      </div>
      <ul className="flex flex-col gap-1">
        {list.slice(0, all ? undefined : 4).map(({ x, key }) => {
          const now = data.draft[key.index].fn;
          const done = !!now && sameAction(now, x.action);
          const replaces = now && now.kind !== 'none' && !done ? describe(now).label : null;
          return (
            <li key={x.id} className="flex items-center gap-3 rounded-[14px] px-2 py-2 hover:bg-ink/[0.04]">
              <span className="flex shrink-0 items-center gap-1">
                <Keycap size="sm" tabIndex={-1} aria-hidden className="!min-w-0 cursor-default px-2 text-[11px]">Fn</Keycap>
                <Keycap size="sm" tabIndex={-1} aria-hidden className="!min-w-8 cursor-default px-2 text-[11px]">{capLegend(key)}</Keycap>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{x.title}</span>
                <span className="block text-[11.5px] leading-snug text-fg-3">{x.why}{replaces && <span className="text-amber"> Replaces {replaces}.</span>}</span>
              </span>
              {done
                ? <span className="flex items-center gap-1 text-[12px] text-fg-3"><Check size={13} /> Set</span>
                : <IconButton label={`Put ${x.title} on Fn + ${capLegend(key)}`} onClick={() => add(x, key.index)}><Plus size={15} /></IconButton>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function EmptyKey() {
  return (
    <motion.svg className="text-ink" width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden initial={{ y: 0 }} animate={{ y: [0, -4, 0] }} transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}>
      <rect x="6" y="8" width="52" height="50" rx="14" stroke="currentColor" strokeOpacity="0.16" strokeWidth="1.5" />
      <rect x="15" y="13" width="34" height="32" rx="9" fill="currentColor" fillOpacity="0.05" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.5" />
      <path d="M40 38l9 3.5-4 1.5-1.5 4z" fill="var(--color-fg)" stroke="var(--color-bg)" strokeWidth="1.2" strokeLinejoin="round" />
    </motion.svg>
  );
}

function Slot({ title, action, factory, active, onClick }: { title: string; action: Action; factory?: Action; active: boolean; onClick: () => void }) {
  const info = describe(action);
  const custom = factory ? !sameAction(action, factory) : false;
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={clsx(
        'group flex h-12 items-center gap-3 rounded-[14px] px-4 text-left transition-[background-color,box-shadow] duration-150',
        active ? 'bg-ink/[0.07] shadow-[inset_0_0_0_1px_rgb(var(--ink-rgb)/0.13)]' : 'hover:bg-ink/[0.04]',
      )}
    >
      <span className={clsx('size-1.5 rounded-full transition-colors', active ? 'bg-fg' : 'bg-fg-4')} />
      <span className="text-[13px] text-fg-3">{title}</span>
      <span className="ml-auto flex min-w-0 items-center gap-2">
        {custom && <Tag tone="amber">Custom</Tag>}
        <span className={clsx('truncate text-[14px] font-medium', action.kind === 'none' ? 'text-fg-4' : 'text-fg')} title={info.long}>
          {action.kind === 'none' ? 'Nothing' : prettyLabel(info.label) || info.long}
        </span>
      </span>
    </button>
  );
}

function Library({ current, onPick, enabled, layer }: { current: Action | null; onPick: (a: Action) => void; enabled: boolean; layer: 'base' | 'fn' }) {
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('keys');
  const query = q.trim().toLowerCase();
  const results = query ? ALL.filter(({ e }) => e.search.includes(query)) : null;
  const t = LIBRARY.find((x) => x.id === tab)!;

  return (
    <motion.div variants={item} className="flex min-h-0 flex-1 flex-col">
      <div className="px-6 pb-3 pt-5">
        <div className="flex items-center justify-between">
          <Eyebrow>Library</Eyebrow>
          <span className="text-[12px] text-fg-3">{enabled ? <>Assigns to <span className="text-fg-2">{layer === 'base' ? 'the key itself' : 'Fn + key'}</span></> : 'Drag onto any key'}</span>
        </div>
        <label className="well mt-3 flex h-10 items-center gap-2.5 rounded-[12px] px-3 transition-shadow focus-within:shadow-[inset_0_0_0_1px_rgb(var(--ink-rgb)/0.25)]">
          <Search size={15} className="text-fg-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search keys and actions" className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-fg-4" aria-label="Search keys and actions" />
          {q && <button onClick={() => setQ('')} aria-label="Clear search" className="text-fg-3 hover:text-fg"><X size={14} /></button>}
        </label>
        {!results && (
          <Segmented label="Library group" size="sm" className="mt-3 flex w-full [&>*]:flex-1" value={tab} onChange={setTab} items={LIBRARY.map((x) => ({ value: x.id, label: x.label }))} />
        )}
      </div>
      <div className="scroll-fade min-h-0 flex-1 overflow-y-auto px-6 pb-8 pt-2">
        {results ? (
          <>
            <div className="mb-3 text-[12px] text-fg-3">{results.length} result{results.length === 1 ? '' : 's'}</div>
            {(['keys', 'mid', 'wide'] as const).map((l) => results.some((r) => r.layout === l) && (
              <div key={l} className="mb-2"><ChipGrid layout={l} entries={results.filter((r) => r.layout === l).map((r) => r.e)} current={current} onPick={onPick} /></div>
            ))}
          </>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.08 } }} transition={glide}>
              {!enabled && tab === 'keys' && <Suggestions />}
              {tab === 'shortcuts' && <ShortcutRecorder current={current} onPick={onPick} enabled={enabled} />}
              {tab === 'macros' && <MacroTab current={current} onPick={onPick} />}
              {t.groups.map((g) => g.entries.length > 0 && (
                <div key={g.title} className="mb-5">
                  <div className="mb-2.5 text-[12px] font-medium text-fg-3">{g.title}</div>
                  <ChipGrid entries={g.entries} current={current} onPick={onPick} layout={g.layout ?? 'keys'} />
                  {g.note && <p className="mt-2 text-[11.5px] leading-relaxed text-fg-3">{g.note}</p>}
                </div>
              ))}
              {t.id === 'media' && (
                <p className="text-[12px] leading-relaxed text-fg-3">Media keys work wired and over the 2.4 GHz and Bluetooth links. One media key can be held at a time.</p>
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </div>
    </motion.div>
  );
}

/** Record a key combination by pressing it, or build one with the modifier toggles. */
function ShortcutRecorder({ current, onPick, enabled }: { current: Action | null; onPick: (a: Action) => void; enabled: boolean }) {
  const [mods, setMods] = useState(0);
  const [usage, setUsage] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    if (!recording) return;
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code === 'Escape' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) { setRecording(false); return; }
      const held = (e.ctrlKey ? 1 : 0) | (e.shiftKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0);
      if (e.code in MOD_BIT) { setMods(held); return; }
      const u = usageFromCode(e.code);
      if (u === null) return;
      setMods(held);
      setUsage(u);
      setRecording(false);
    };
    window.addEventListener('keydown', down, { capture: true });
    return () => window.removeEventListener('keydown', down, { capture: true });
  }, [recording]);

  const action: Action | null = usage !== null ? { kind: 'key', usage, mods } : null;
  const toggle = (bit: number) => setMods((m) => m ^ bit);
  return (
    <div className="well mb-6 rounded-[16px] p-4">
      <div className="flex items-center justify-between">
        <div className="text-[13px] font-medium">Your own shortcut</div>
        <Button size="sm" tone={recording ? 'primary' : 'secondary'} icon={<Circle size={10} className={recording ? 'animate-pulse fill-rose text-rose' : 'fill-current'} />} onClick={() => setRecording((r) => !r)}>
          {recording ? 'Press keys…' : 'Record'}
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {[['Ctrl', 1], ['Shift', 2], ['Alt', 4], ['Win', 8]].map(([n, bit]) => (
          <Keycap key={n} size="sm" active={!!(mods & (bit as number))} aria-pressed={!!(mods & (bit as number))} onClick={() => toggle(bit as number)} className="!min-w-0 px-2.5">{n}</Keycap>
        ))}
        <span className="mx-1 text-fg-4">+</span>
        <span className="keycap flex h-10 min-w-10 items-center justify-center rounded-[9px] px-3 text-[12.5px] font-medium">{usage !== null ? usageInfo(usage).short : '?'}</span>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-[12px] text-fg-3">{action ? describe(action).long : 'Press Record, then the shortcut'}</span>
        <Button size="sm" tone="primary" disabled={!action || !enabled || (!!current && !!action && sameAction(current, action))} onClick={() => action && onPick(action)}>Assign</Button>
      </div>
      <p className="mt-2.5 text-[11px] leading-relaxed text-fg-4">Windows and the browser grab some combos first (Win + L, Ctrl + W). Use the toggles for those.</p>
    </div>
  );
}

function ChipGrid({ entries, current, onPick, layout }: { entries: Entry[]; current: Action | null; onPick: (a: Action) => void; layout: Layout }) {
  return (
    <div className={clsx('grid gap-2', layout === 'wide' ? 'grid-cols-2' : layout === 'mid' ? 'grid-cols-3' : 'grid-cols-[repeat(auto-fill,minmax(44px,1fr))]')}>
      {entries.map((e, i) => <Chip key={i} entry={e} active={!!current && sameAction(current, e.action)} onPick={onPick} layout={layout} />)}
    </div>
  );
}

function Chip({ entry: en, active, onPick, layout }: { entry: Entry; active: boolean; onPick: (a: Action) => void; layout: Layout }) {
  const wide = layout === 'wide';
  const setDragging = useStore((s) => s.setDragging);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);

  const onPointerDown = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    start.current = { x: e.clientX, y: e.clientY };
    dragged.current = false;
    const move = (ev: PointerEvent) => {
      if (!start.current) return;
      if (!dragged.current && Math.hypot(ev.clientX - start.current.x, ev.clientY - start.current.y) > 6) {
        dragged.current = true;
        setDragging(en.action);
        document.body.style.cursor = 'grabbing';
      }
      if (dragged.current) setGhost({ x: ev.clientX, y: ev.clientY });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      start.current = null;
      setGhost(null);
      document.body.style.cursor = '';
      // let the 3D key's pointer-up handler read the dragged action first
      setTimeout(() => setDragging(null), 0);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const label = en.action.kind === 'none' ? <Ban size={14} /> : en.name ?? prettyLabel(en.info.label);
  const combo = en.name && en.action.kind === 'key' && en.action.mods ? `${modsLabel(en.action.mods)}+${usageInfo(en.action.usage).short}` : null;
  return (
    <>
      <Keycap
        size="sm"
        active={active}
        aria-pressed={active}
        whileTap={{ scale: 0.94 }}
        transition={spring}
        onPointerDown={onPointerDown}
        onClick={() => { if (!dragged.current) onPick(en.action); }}
        title={en.info.long}
        aria-label={en.info.long}
        className={clsx('touch-none', wide && '!justify-start gap-2 !px-3 text-left', layout === 'mid' && 'text-[12.5px]')}
      >
        <span className="truncate">{label}</span>
        {combo && <span className="ml-auto truncate font-mono text-[9.5px] opacity-55">{combo}</span>}
        {wide && en.info.hold && <span className="ml-auto font-mono text-[9.5px] uppercase tracking-[0.1em] opacity-50">hold</span>}
        {wide && en.info.confidence === 'low' && <span className="ml-auto font-mono text-[9.5px] uppercase tracking-[0.1em] text-amber">beta</span>}
      </Keycap>
      {ghost && createPortal(
        <div className="keycap pointer-events-none fixed z-[90] flex h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[10px] px-3 text-[13px] font-medium" style={{ left: ghost.x, top: ghost.y, rotate: '-4deg' }} data-active="true">
          {label}
        </div>,
        document.body,
      )}
    </>
  );
}

/** Macro slots from the keyboard, with how the key should play them. */
function MacroTab({ current, onPick }: { current: Action | null; onPick: (a: Action) => void }) {
  const blocks = useStore((st) => st.macroBlocks);
  const names = useStore((st) => st.macroNames);
  const go = useStore((st) => st.go);
  const [mode, setMode] = useState(current?.kind === 'macro' ? current.mode : 1);
  if (!blocks.length) return <p className="text-[12.5px] text-fg-3">This keyboard has no macro memory the app knows about.</p>;
  const info = PLAY_MODES.find((m) => m.mode === mode)!;
  return (
    <div>
      <div className="mb-2.5 text-[12px] font-medium text-fg-3">When the key is pressed</div>
      <div className="flex flex-wrap gap-1.5">
        {PLAY_MODES.map((m) => (
          <button key={m.mode} onClick={() => setMode(m.mode)} aria-pressed={mode === m.mode}
            className={clsx('h-8 rounded-full px-3 text-[12px] transition-colors', mode === m.mode ? 'bg-fg text-bg' : 'hair text-fg-2 hover:bg-ink/[0.05]')}>{m.label}</button>
        ))}
      </div>
      <p className="mt-2 text-[11.5px] leading-relaxed text-fg-3">{info.long}</p>
      <div className="mb-2.5 mt-5 flex items-center justify-between text-[12px] font-medium text-fg-3">
        Slots <button onClick={() => go('macros')} className="text-fg-2 underline decoration-ink/20 underline-offset-4 hover:text-fg">Edit macros</button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {Array.from({ length: MACRO_SLOTS }, (_, n) => {
          const b = blocks[Math.floor(n / 8)];
          const o = (n % 8) * 0x80;
          const m = b ? decodeMacro(b.draft.subarray(o, o + 0x80)) : null;
          const action: Action = { kind: 'macro', slot: n, mode };
          const active = current?.kind === 'macro' && current.slot === n;
          return (
            <Keycap key={n} size="sm" active={active} aria-pressed={active} onClick={() => onPick(action)} title={summarise(m, codeLabel)}
              className="!justify-start gap-2 !px-3 text-left">
              <span className="num font-mono text-[10px] opacity-50">M{n + 1}</span>
              <span className="truncate">{names[n] || summarise(m, codeLabel)}</span>
            </Keycap>
          );
        })}
      </div>
      <p className="mt-4 text-[11.5px] leading-relaxed text-fg-3">Macros can send keys, shortcuts and mouse clicks; media keys can’t be used inside one. Mouse steps only work over the cable.</p>
    </div>
  );
}
