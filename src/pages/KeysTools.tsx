// Key-mapping helpers: pick keys by pressing them, move with Shift + arrows, review changes, profile tools.
import { useEffect, useRef } from 'react';
import * as Popover from '@radix-ui/react-popover';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { motion } from 'motion/react';
import { ArrowRight, Copy, Download, Ellipsis, RotateCcw, Upload } from 'lucide-react';
import { useStore } from '../state/store';
import { useBoard, useKeyData, capLegend } from '../state/derived';
import { describe, sameAction } from '../core/keymap';
import type { Layout, PhysicalKey } from '../core/layouts';
import { Button, Eyebrow, IconButton, spring } from '../ui/kit';

const MODIFIERS = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight']);
const keyName = (k: PhysicalKey) => (k.code ? capLegend(k) || 'Space' : 'Fn');

/** The key next to `from` in a direction, by position on the board. */
function neighbour(layout: Layout, from: PhysicalKey, dx: number, dy: number): PhysicalKey | null {
  const cx = from.x + from.w / 2, cy = from.y + 0.5;
  let best: PhysicalKey | null = null, bestScore = Infinity;
  for (const k of layout.keys) {
    if (k === from) continue;
    const ox = k.x + k.w / 2 - cx, oy = k.y + 0.5 - cy;
    const along = ox * dx + oy * dy;
    if (along <= 0.01) continue;
    const across = Math.abs(ox * dy - oy * dx);
    const score = along + across * 2.5;
    if (score < bestScore) { bestScore = score; best = k; }
  }
  return best;
}

/**
 * On the Keys page, pressing a key on the keyboard selects it; Shift + arrows move the selection; Esc clears it.
 * Only while nothing else has focus, so Tab still moves through the controls for keyboard users.
 */
export function useKeySelection(layout: Layout) {
  const lone = useRef<string | null>(null);
  useEffect(() => {
    const free = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, [contenteditable="true"], [role="dialog"], [role="menu"]')) return false;
      const a = document.activeElement;
      return !a || a === document.body || a instanceof HTMLCanvasElement;
    };
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || !free(e)) { lone.current = null; return; }
      const st = useStore.getState();
      if (e.code === 'Escape') { st.select(null); return; }
      if (MODIFIERS.has(e.code)) { lone.current = e.code; return; }
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (e.shiftKey && arrows[e.code]) {
        lone.current = null;
        e.preventDefault();
        const from = layout.keys.find((k) => k.index === st.selected) ?? layout.keys[0];
        const next = st.selected === null ? from : neighbour(layout, from, ...arrows[e.code]);
        if (next) st.select(next.index);
        return;
      }
      lone.current = null;
      const k = layout.keys.find((x) => x.code === e.code);
      if (k) { e.preventDefault(); st.select(k.index); }
    };
    // a modifier pressed and released on its own selects itself
    const up = (e: KeyboardEvent) => {
      if (lone.current === e.code && free(e)) {
        const k = layout.keys.find((x) => x.code === e.code);
        if (k) useStore.getState().select(k.index);
      }
      lone.current = null;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, [layout]);
}

/** "Review" in the pending bar: exactly what will be written. */
export function ReviewChanges({ layout }: { layout: Layout }) {
  const data = useKeyData();
  const select = useStore((s) => s.select);
  if (!data) return null;
  const rows = [...data.changed].flatMap((i) => {
    const k = layout.keys.find((x) => x.index === i);
    const before = data.saved[i], after = data.draft[i];
    const out: { key: string; index: number; layer: string; from: string; to: string }[] = [];
    if (!sameAction(before.normal, after.normal)) out.push({ key: k ? keyName(k) : `#${i}`, index: i, layer: 'On its own', from: describe(before.normal).long, to: describe(after.normal).long });
    const fb = before.fn ?? { kind: 'none' as const }, fa = after.fn ?? { kind: 'none' as const };
    if (!sameAction(fb, fa)) out.push({ key: k ? keyName(k) : `#${i}`, index: i, layer: 'With Fn', from: describe(fb).long, to: describe(fa).long });
    return out;
  });
  return (
    <Popover.Root>
      <Popover.Trigger asChild><Button tone="ghost" size="sm">Review</Button></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="center" sideOffset={12} asChild>
          <motion.div initial={{ opacity: 0, y: 8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring} className="material z-[60] w-[420px] rounded-[20px] p-2">
            <Eyebrow className="px-3 pb-2 pt-2.5">Will be written</Eyebrow>
            <div className="max-h-[300px] overflow-y-auto">
              {rows.map((r, i) => (
                <button key={i} onClick={() => select(r.index)} className="flex w-full items-center gap-3 rounded-[12px] px-3 py-2 text-left transition-colors hover:bg-ink/[0.05]">
                  <span className="w-16 shrink-0 truncate text-[13px] font-medium">{r.key}</span>
                  <span className="w-[72px] shrink-0 text-[11.5px] text-fg-3">{r.layer}</span>
                  <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg-3 line-through decoration-fg-4/60">{r.from}</span>
                  <ArrowRight size={13} className="shrink-0 text-fg-4" />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-amber">{r.to}</span>
                </button>
              ))}
            </div>
          </motion.div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Copy, export, import and reset a profile. */
export function ProfileMenu() {
  const s = useStore();
  const board = useBoard();
  const file = useRef<HTMLInputElement>(null);
  const p = s.editProfile;
  const other = (p === 0 ? 1 : 0) as 0 | 1;

  const exportProfile = () => {
    const prof = s.profiles[p];
    if (!prof) return;
    const data = {
      format: 'keywright-profile', version: 1, board: board.id, created: new Date().toISOString(),
      keymap: b64(prof.draft),
      lighting: s.settings ? { effect: s.settings.effect, effects: s.settings.effects } : undefined,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: `${board.id}-profile-${p + 1}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const importProfile = async (f: File) => {
    try {
      const data = JSON.parse(await f.text());
      if (data.format !== 'keywright-profile') throw new Error('Not a Keywright profile file');
      if (data.board !== board.id) s.toast({ tone: 'info', title: 'Made for a different keyboard', body: `This file is for ${data.board}. Check the keys before applying.` });
      s.loadDraft(p, unb64(data.keymap));
      s.toast({ tone: 'ok', title: `Loaded into profile ${p + 1}`, body: 'Review and apply to write the keys.' });
      if (data.lighting?.effects) {
        await s.applySettings({ effect: data.lighting.effect, effects: data.lighting.effects }, 'Lighting');
      }
    } catch (err) {
      s.toast({ tone: 'err', title: 'Couldn’t import that file', body: (err as Error).message });
    }
  };

  const item = 'flex h-9 cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-[13px] text-fg-2 outline-none data-[highlighted]:bg-ink/[0.06] data-[highlighted]:text-fg';
  return (
    <>
      <Menu.Root>
        <Menu.Trigger asChild><IconButton label="Profile tools"><Ellipsis size={16} /></IconButton></Menu.Trigger>
        <Menu.Portal>
          <Menu.Content align="end" sideOffset={8} asChild>
            <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring} className="material z-[60] w-[260px] rounded-[18px] p-1.5">
              <Menu.Item className={item} onSelect={() => s.copyProfile(p, other)}><Copy size={15} /> Copy profile {p + 1} to profile {other + 1}</Menu.Item>
              <Menu.Item className={item} onSelect={exportProfile}><Download size={15} /> Export profile {p + 1}</Menu.Item>
              <Menu.Item className={item} onSelect={() => file.current?.click()}><Upload size={15} /> Import into profile {p + 1}</Menu.Item>
              <Menu.Separator className="rule my-1" />
              <Menu.Item className={item} disabled={!s.factory} onSelect={() => s.factory && s.loadDraft(p, s.factory)}><RotateCcw size={15} /> Reset profile {p + 1} to factory</Menu.Item>
            </motion.div>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importProfile(f); e.target.value = ''; }} />
    </>
  );
}
