// Macro editor: 32 on-board slots that the keyboard plays by itself, even with the app closed.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { create } from 'zustand';
import { ArrowDown, ArrowUp, Circle, Clock, MousePointerClick, RotateCcw, Square, Trash2, Undo2 } from 'lucide-react';
import clsx from 'clsx';
import { useStore, pendingMacros } from '../state/store';
import { decodeMacro, encodeMacro, macroSize, countsToMs, msToCounts, summarise, MAX_ITEMS, MACRO_SLOTS, type Macro, type MacroStep } from '../core/macros';
import { decodeProfile, MOUSE_FUNCTIONS } from '../core/keymap';
import { usageInfo, usageFromCode, MODIFIER_USAGE } from '../core/hidcodes';
import { Button, Eyebrow, IconButton, Keycap, glide, item, spring } from '../ui/kit';

export const useMacroUi = create<{ slot: number; setSlot(n: number): void }>((set) => ({ slot: 0, setSlot: (slot) => set({ slot }) }));

export const codeLabel = (c: number) =>
  c >= 0xf0 ? MOUSE_FUNCTIONS.find((m) => m.code === c)?.info.label ?? 'Mouse' : usageInfo(c).short;

function useSlots() {
  const blocks = useStore((s) => s.macroBlocks);
  return useMemo(() => Array.from({ length: MACRO_SLOTS }, (_, n) => {
    const b = blocks[Math.floor(n / 8)];
    if (!b) return null;
    const o = (n % 8) * 0x80;
    const draft = b.draft.subarray(o, o + 0x80), saved = b.saved.subarray(o, o + 0x80);
    let changed = false;
    for (let i = 0; i < 0x80; i++) if (draft[i] !== saved[i]) { changed = true; break; }
    return { n, macro: decodeMacro(draft), changed };
  }), [blocks]);
}

/** Which keys play each slot, from both profiles' key maps. */
function useUsage() {
  const profiles = useStore((s) => s.profiles);
  return useMemo(() => {
    const used: Record<number, string[]> = {};
    profiles.forEach((p, pi) => decodeProfile(p.draft).forEach((k) => {
      for (const [a, layer] of [[k.normal, ''], [k.fn, ' (Fn)']] as const) {
        if (a?.kind === 'macro') (used[a.slot] ??= []).push(`P${pi + 1} key ${k.index}${layer}`);
      }
    }));
    return used;
  }, [profiles]);
}

// ---------------------------------------------------------------- slot list

export function MacrosInspector() {
  const slots = useSlots();
  const names = useStore((s) => s.macroNames);
  const slot = useMacroUi((u) => u.slot);
  const setSlot = useMacroUi((u) => u.setSlot);
  const used = useUsage();
  return (
    <div className="scroll-fade flex min-h-0 flex-1 flex-col overflow-y-auto">
      <motion.div variants={item} className="px-6 pb-4 pt-7">
        <Eyebrow>On the keyboard</Eyebrow>
        <p className="mt-2 text-[12.5px] leading-relaxed text-fg-3">
          32 slots, shared by both profiles. Macros run on the keyboard itself, so they work with this app closed. Put one on a key from the Macros tab on the Keys page.
        </p>
      </motion.div>
      <motion.div variants={item} className="flex flex-col gap-0.5 px-3 pb-6">
        {slots.map((s) => s && (
          <button key={s.n} onClick={() => setSlot(s.n)} aria-current={slot === s.n}
            className={clsx('flex items-center gap-3 rounded-[12px] px-3 py-2 text-left transition-colors', slot === s.n ? 'bg-ink/[0.07] shadow-[inset_0_0_0_1px_rgb(var(--ink-rgb)/0.12)]' : 'hover:bg-ink/[0.04]')}>
            <span className="num w-7 shrink-0 font-mono text-[11px] text-fg-4">M{s.n + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{names[s.n] || summarise(s.macro, codeLabel)}</span>
              <span className="block truncate text-[11.5px] text-fg-3">{used[s.n]?.length ? `On ${used[s.n].length} key${used[s.n].length > 1 ? 's' : ''}` : 'Not on any key'}</span>
            </span>
            {s.changed && <span className="size-1.5 shrink-0 rounded-full bg-amber" aria-label="unsaved" />}
          </button>
        ))}
      </motion.div>
    </div>
  );
}

// ---------------------------------------------------------------- editor

export function MacrosOverlay() {
  const slots = useSlots();
  const n = useMacroUi((u) => u.slot);
  const s = useStore();
  const entry = slots[n];
  const macro = entry?.macro ?? { repeat: 1, steps: [] };
  const [recording, setRecording] = useState(false);
  const [keepTiming, setKeepTiming] = useState(true);
  const pending = pendingMacros(s);
  const size = useMemo(() => { try { return macroSize(macro); } catch { return 0; } }, [macro]);

  const save = (m: Macro) => {
    try { s.setMacroSlot(n, encodeMacro(m)); } catch (err) { s.toast({ tone: 'err', title: 'Can’t save that', body: (err as Error).message }); }
  };
  const update = (i: number, patch: Partial<MacroStep>) => save({ ...macro, steps: macro.steps.map((st, j) => (j === i ? { ...st, ...patch } as MacroStep : st)) });
  const remove = (i: number) => save({ ...macro, steps: macro.steps.filter((_, j) => j !== i) });
  const move = (i: number, d: number) => {
    const steps = [...macro.steps];
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    [steps[i], steps[j]] = [steps[j], steps[i]];
    save({ ...macro, steps });
  };
  const addWait = () => save({ ...macro, steps: [...macro.steps, { type: 'wait', delay: msToCounts(100) }] });
  const addClick = (code: number) => save({ ...macro, steps: [...macro.steps, { type: 'down', code, delay: 4 }, { type: 'up', code, delay: 4 }] });

  // recording: every key down and up, with the time until the next one
  const rec = useRef<{ code: number; up: boolean; t: number }[]>([]);
  useEffect(() => {
    if (!recording) return;
    rec.current = [];
    const held = new Set<string>();
    const on = (e: KeyboardEvent, up: boolean) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!up && held.has(e.code)) return; // auto-repeat
      if (up) held.delete(e.code); else held.add(e.code);
      const code = MODIFIER_USAGE[e.code] ?? usageFromCode(e.code);
      if (code !== null && code !== undefined) rec.current.push({ code, up, t: performance.now() });
    };
    const down = (e: KeyboardEvent) => on(e, false);
    const upH = (e: KeyboardEvent) => on(e, true);
    window.addEventListener('keydown', down, { capture: true });
    window.addEventListener('keyup', upH, { capture: true });
    return () => { window.removeEventListener('keydown', down, { capture: true }); window.removeEventListener('keyup', upH, { capture: true }); };
  }, [recording]);
  const stop = () => {
    setRecording(false);
    const r = rec.current;
    if (!r.length) return;
    const steps: MacroStep[] = r.map((e, i) => ({
      type: e.up ? 'up' : 'down', code: e.code,
      delay: keepTiming ? msToCounts(i + 1 < r.length ? r[i + 1].t - e.t : 0) : msToCounts(i + 1 < r.length ? 15 : 0),
    }));
    save({ ...macro, steps: [...macro.steps, ...steps] });
  };

  const name = s.macroNames[n] ?? '';
  return (
    <motion.section
      initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ ...glide, delay: 0.05 }}
      aria-label="Macro editor"
      className="material pointer-events-auto absolute bottom-4 left-4 right-[var(--beside-strip)] top-[44vh] flex flex-col overflow-hidden rounded-[var(--radius-panel)]"
    >
      <div className="flex flex-wrap items-center gap-3 px-6 pb-3 pt-5">
        <span className="num font-mono text-[12px] text-fg-4">M{n + 1}</span>
        <input value={name} onChange={(e) => s.renameMacro(n, e.target.value)} placeholder={`Macro ${n + 1}`} aria-label="Macro name"
          className="min-w-0 flex-1 bg-transparent text-[20px] font-semibold tracking-[-0.02em] outline-none placeholder:text-fg-4" />
        <span className={clsx('text-[12px]', size > MAX_ITEMS ? 'text-rose' : 'text-fg-3')}>{size} of {MAX_ITEMS} steps</span>
        <label className="flex items-center gap-2 text-[12.5px] text-fg-3">
          Repeat
          <input type="number" min={1} max={65535} value={macro.repeat || 65536} onChange={(e) => save({ ...macro, repeat: Math.max(1, Math.min(65535, Number(e.target.value) || 1)) })}
            className="well num h-8 w-20 rounded-[10px] px-2 text-[13px] text-fg outline-none" aria-label="Times to play" />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-6 pb-3">
        {recording ? (
          <Button tone="primary" size="sm" icon={<Square size={12} className="fill-current" />} onClick={stop}>Stop recording</Button>
        ) : (
          <Button size="sm" icon={<Circle size={11} className="fill-rose text-rose" />} onClick={() => setRecording(true)}>Record keys</Button>
        )}
        <label className="flex items-center gap-1.5 text-[12px] text-fg-3">
          <input type="checkbox" checked={keepTiming} onChange={(e) => setKeepTiming(e.target.checked)} className="accent-current" /> Keep my timing
        </label>
        <span className="mx-1 h-5 w-px bg-ink/10" />
        <Button size="sm" tone="ghost" icon={<Clock size={14} />} onClick={addWait}>Add wait</Button>
        <Button size="sm" tone="ghost" icon={<MousePointerClick size={14} />} onClick={() => addClick(0xf0)}>Left click</Button>
        <Button size="sm" tone="ghost" icon={<MousePointerClick size={14} />} onClick={() => addClick(0xf1)}>Right click</Button>
        <span className="ml-auto" />
        <Button size="sm" tone="ghost" icon={<Trash2 size={14} />} disabled={!macro.steps.length} onClick={() => save({ ...macro, steps: [] })}>Clear</Button>
      </div>
      <div className="rule" />

      <div className="scroll-fade min-h-0 flex-1 overflow-y-auto px-6 py-3">
        {recording && <p className="mb-3 rounded-[12px] bg-rose/10 px-3 py-2 text-[12.5px] text-rose">Recording: type the sequence on your keyboard, then press Stop recording.</p>}
        {!entry?.macro && <p className="mb-3 text-[12.5px] text-amber">This slot holds data that isn’t a valid macro. Clear it to start fresh.</p>}
        {macro.steps.length === 0 && !recording && <p className="py-6 text-center text-[13px] text-fg-3">No steps yet. Record keys, or add a wait or a click.</p>}
        <ol className="flex flex-col gap-1">
          <AnimatePresence initial={false}>
            {macro.steps.map((st, i) => (
              <motion.li key={i} layout transition={spring} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                className="group flex items-center gap-3 rounded-[12px] px-2 py-1 hover:bg-ink/[0.04]">
                <span className="num w-6 shrink-0 text-right font-mono text-[11px] text-fg-4">{i + 1}</span>
                {st.type === 'wait' ? (
                  <span className="flex w-[150px] items-center gap-2 text-[13px] text-fg-2"><Clock size={14} /> Wait</span>
                ) : (
                  <span className="flex w-[150px] items-center gap-2 text-[13px]">
                    {st.type === 'down' ? <ArrowDown size={14} className="text-mint" /> : <ArrowUp size={14} className="text-fg-3" />}
                    <Keycap size="sm" tabIndex={-1} aria-hidden className="!h-8 !min-w-8 cursor-default text-[12px]">{codeLabel(st.code)}</Keycap>
                    <span className="text-fg-3">{st.type === 'down' ? 'press' : 'release'}</span>
                  </span>
                )}
                <label className="flex items-center gap-1.5 text-[12px] text-fg-3">
                  {st.type === 'wait' ? 'for' : 'then wait'}
                  <input type="number" min={0} value={countsToMs(st.delay)} onChange={(e) => update(i, { delay: msToCounts(Number(e.target.value) || 0) })}
                    className="well num h-7 w-20 rounded-[8px] px-2 text-[12.5px] text-fg outline-none" aria-label="Milliseconds" />
                  ms
                </label>
                <span className="ml-auto flex opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                  <IconButton label="Move up" onClick={() => move(i, -1)}><ArrowUp size={14} /></IconButton>
                  <IconButton label="Move down" onClick={() => move(i, 1)}><ArrowDown size={14} /></IconButton>
                  <IconButton label="Remove" onClick={() => remove(i)}><Trash2 size={14} /></IconButton>
                </span>
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>
      </div>

      <AnimatePresence>
        {pending > 0 && (
          <motion.div initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }} transition={spring}
            className="flex items-center gap-2 border-t border-ink/[0.07] px-6 py-3">
            <span className="size-2 rounded-full bg-amber" />
            <span className="text-[13px] font-medium">{pending} macro{pending > 1 ? 's' : ''} changed</span>
            <span className="text-[12px] text-fg-3">not on the keyboard yet</span>
            <span className="ml-auto" />
            {entry?.changed && <Button size="sm" tone="ghost" icon={<RotateCcw size={14} />} onClick={() => {
              const b = s.macroBlocks[Math.floor(n / 8)];
              const o = (n % 8) * 0x80;
              s.setMacroSlot(n, b.saved.slice(o, o + 0x80));
            }}>Revert this one</Button>}
            <Button size="sm" tone="ghost" icon={<Undo2 size={14} />} onClick={s.discardMacros}>Discard all</Button>
            <Button size="sm" tone="primary" loading={!!s.busy} onClick={() => void s.applyMacros()}>Save to keyboard</Button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}
