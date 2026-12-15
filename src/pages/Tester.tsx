import { useEffect, useMemo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { RotateCcw, Check } from 'lucide-react';
import { useStore } from '../state/store';
import { useLayout, capLegend } from '../state/derived';
import { create } from 'zustand';
import { Button, Eyebrow, Row, Section, Switch, glide, item } from '../ui/kit';

/** Whether the board shows press counts as a heat map instead of tested / untested. */
export const useTesterView = create<{ heatmap: boolean; setHeatmap(v: boolean): void }>((set) => ({ heatmap: false, setHeatmap: (heatmap) => set({ heatmap }) }));

/** Listens for physical key presses while mounted and feeds the store. */
export function useKeyListener(block: boolean) {
  const keyEvent = useStore((s) => s.keyEvent);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (block && !(e.ctrlKey && e.key.toLowerCase() === 'k')) e.preventDefault();
      keyEvent(e.code, true);
    };
    const up = (e: KeyboardEvent) => keyEvent(e.code, false);
    const blur = () => useStore.setState({ pressed: new Set() });
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, [block, keyEvent]);
}

function useProgress() {
  const seen = useStore((s) => s.seen);
  const layout = useLayout();
  const testable = useMemo(() => layout.keys.filter((k) => k.code), [layout]);
  const done = testable.filter((k) => seen.has(k.code!)).length;
  return { seen, testable, done, missing: testable.filter((k) => !seen.has(k.code!)) };
}

export function TesterOverlay() {
  useKeyListener(true);
  const { done } = useProgress();
  return (
    <div className="absolute bottom-6 left-10 right-[var(--beside)] flex justify-center">
      <AnimatePresence>
        {done === 0 && (
          <motion.p initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={glide} className="text-[13px] text-fg-3">
            Start typing. Each key turns green once the browser sees it.
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

export function TesterInspector() {
  const reset = useStore((s) => s.resetTester);
  const { testable, done, missing } = useProgress();
  const pct = testable.length ? done / testable.length : 0;
  const all = missing.length === 0;

  return (
    <div className="scroll-fade flex min-h-0 flex-1 flex-col overflow-y-auto">
      <motion.div variants={item} className="px-6 pb-6 pt-7">
        <div className="flex items-start justify-between">
          <Eyebrow>Keys registered</Eyebrow>
          <Button tone="ghost" size="sm" className="-mr-2 -mt-1.5" icon={<RotateCcw size={14} />} onClick={reset}>Reset</Button>
        </div>
        <div className="mt-3 flex items-baseline gap-2">
          <span className="num display text-[76px]">{done}</span>
          <span className="num text-[22px] font-medium tracking-[-0.02em] text-fg-4">/ {testable.length}</span>
        </div>
        <div className="mt-4 h-1 overflow-hidden rounded-full bg-ink/[0.08]">
          <motion.div className="h-full rounded-full bg-mint shadow-[0_0_12px_rgb(126_226_168/0.7)]" initial={false} animate={{ width: `${pct * 100}%` }} transition={glide} />
        </div>
        <p className="mt-3 text-[12.5px] text-fg-3">
          {all ? <span className="flex items-center gap-1.5 text-mint"><Check size={14} /> Every key works.</span> : 'Fn never reaches the browser, so it isn’t counted.'}
        </p>
      </motion.div>
      <div className="rule mx-6" />

      <Health />

      {!all && (
        <Section title={`Not pressed yet · ${missing.length}`}>
          <div className="flex flex-wrap gap-1.5">
            <AnimatePresence initial={false}>
              {missing.map((k) => (
                <motion.span
                  layout key={k.id}
                  exit={{ opacity: 0, scale: 0.6, transition: { duration: 0.15 } }}
                  className="keycap flex h-8 min-w-8 items-center justify-center rounded-[8px] px-2 text-[11.5px] font-medium text-fg-2"
                >
                  {capLegend(k) || 'Space'}
                </motion.span>
              ))}
            </AnimatePresence>
          </div>
        </Section>
      )}
    </div>
  );
}

/** Chatter (one press registering twice), most keys at once, and press counts. */
function Health() {
  const counts = useStore((s) => s.counts);
  const chatter = useStore((s) => s.chatter);
  const maxHeld = useStore((s) => s.maxHeld);
  const layout = useLayout();
  const heatmap = useTesterView((v) => v.heatmap);
  const setHeatmap = useTesterView((v) => v.setHeatmap);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const name = (code: string) => { const k = layout.keys.find((x) => x.code === code); return k ? capLegend(k) || 'Space' : code; };
  const chattering = Object.entries(chatter).sort((a, b) => b[1] - a[1]);
  return (
    <Section title="Health">
      <div className="divide-hair">
        <Row label="Presses so far"><span className="num">{total}</span></Row>
        <Row label="Most keys held at once" hint="Hold several keys together to test rollover"><span className="num">{maxHeld}</span></Row>
        <Row label="Chatter" hint="A press that registers twice within 35 ms usually means a worn or dirty switch">
          {chattering.length ? <span className="text-amber">{chattering.slice(0, 4).map(([c, n]) => `${name(c)} ×${n}`).join(', ')}</span> : <span className="text-fg-3">None seen</span>}
        </Row>
        <Row label="Heat map" hint="Colour the board by how often each key was pressed">
          <Switch label="Heat map" checked={heatmap} onChange={setHeatmap} />
        </Row>
      </div>
    </Section>
  );
}
