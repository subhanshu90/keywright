// One keyboard on one full-screen stage. Pages never re-create it; they only move the frame it must fit,
// so navigating feels like a camera move in a single studio rather than a jump between screens.
import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import { useStore } from '../state/store';
import { useBoard, useKeyData, useLayout, useLight, legendFor, capLegend } from '../state/derived';
import type { View } from '../three/Keyboard3D';
import type { PhysicalKey } from '../core/layouts';
import type { Rgb } from '../three/effects';
import Board2D from '../three/Board2D';
import { HUE192 } from '../three/effects';
import { useTesterView } from '../pages/Tester';
import { useFinish } from './theme';
import { useLightingUi } from '../state/ui';
import { paintCell } from '../pages/LightingCustom';
import { gridOf } from '../three/effects';

const Keyboard3D = lazy(() => import('../three/Keyboard3D'));

export type StageMode = 'connect' | 'hero' | 'keys' | 'lighting' | 'tester' | 'firmware';

function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}

// ?flat in development shows the flat keyboard, as on machines without WebGL
export const hasWebGL = !(import.meta.env.DEV && new URLSearchParams(location.search).has('flat')) && webglAvailable();

const SEEN: Rgb = [0.32, 0.92, 0.58];
const UNSEEN: Rgb = [0.03, 0.03, 0.035];

function useStageProps(mode: StageMode, view: View) {
  const board = useBoard();
  const layout = useLayout();
  const light = useLight();
  const data = useKeyData();
  const layer = useStore((s) => s.layer);
  const selected = useStore((s) => s.selected);
  const pressed = useStore((s) => s.pressed);
  const seen = useStore((s) => s.seen);
  const counts = useStore((s) => s.counts);
  const heatmap = useTesterView((v) => v.heatmap);
  const select = useStore((s) => s.select);
  const go = useStore((s) => s.go);
  const finish = useFinish((s) => s.finish);

  const legend = useCallback((k: PhysicalKey) => {
    const stockFn = board.stockFn;
    if (mode === 'keys') return legendFor(k, data, layer, { print: true, stockFn });
    if (mode === 'tester') {
      // the key's light says whether it was seen; the legend itself always stays readable
      const lg = legendFor(k, data, 'base', { print: true, stockFn });
      return { ...lg, main: lg.main || capLegend(k), tone: 'ink' as const };
    }
    return legendFor(k, data, 'base', { print: true, stockFn });
  }, [mode, data, layer, board]);

  // the tester paints the board itself: dark until a key is proven, then green; white while held
  const maxCount = useMemo(() => Math.max(1, ...Object.values(counts)), [counts]);
  const tint = useCallback((k: PhysicalKey, out: Rgb) => {
    if (mode !== 'tester') return false;
    if (heatmap) {
      // blue for rarely pressed, through green and yellow, to red for the most pressed
      const n = k.code ? counts[k.code] ?? 0 : 0;
      if (!n) { out[0] = UNSEEN[0]; out[1] = UNSEEN[1]; out[2] = UNSEEN[2]; return true; }
      const h = HUE192[Math.round(127 * (1 - n / maxCount))];
      out[0] = h[0] / 255; out[1] = h[1] / 255; out[2] = h[2] / 255;
      return true;
    }
    const src = k.code && pressed.has(k.code) ? [1, 1, 1] : k.code && seen.has(k.code) ? SEEN : UNSEEN;
    out[0] = src[0]; out[1] = src[1]; out[2] = src[2];
    return true;
  }, [mode, pressed, seen, heatmap, counts, maxCount]);

  const onSelect = useCallback((i: number) => {
    if (mode === 'keys') select(selected === i ? null : i);
    else if (mode === 'hero') { select(i); go('keys'); }
  }, [mode, select, selected, go]);

  const onDrop = useCallback((i: number) => {
    const st = useStore.getState();
    if (mode !== 'keys' || !st.dragging) return;
    st.assign(i, st.layer, st.dragging);
    st.select(i);
    st.setDragging(null);
  }, [mode]);

  // per-key painting on the Lighting page: press or drag across keys
  const painting = useLightingUi((u) => u.tab === 'perkey') && mode === 'lighting' && !!board.flash.perKey;
  const onStroke = useCallback((i: number) => {
    const k = layout.keys.find((x) => x.index === i);
    if (k) { const { x, y } = gridOf(k); paintCell(x, y); }
  }, [layout]);

  const changed = mode === 'keys' ? data?.changed : undefined;
  return useMemo(() => ({
    layout, light, legend, view, changed, pressed, tint, finish, model: board.model,
    selected: mode === 'keys' ? selected : null,
    onSelect, onDrop,
    onStroke: painting ? onStroke : undefined,
    interactive: mode === 'keys' || mode === 'hero' || painting,
    tilt: !painting && (mode === 'hero' || mode === 'lighting' || mode === 'connect'),
    orbit: mode === 'connect',
  }), [layout, light, legend, view, changed, pressed, tint, finish, board, mode, selected, onSelect, onDrop, painting, onStroke]);
}

/** Full-screen 3D stage (or nothing when WebGL is missing; see FlatStage). */
export default function Stage({ view, mode }: { view: View; mode: StageMode }) {
  const props = useStageProps(mode, view);
  const [gl] = useState(hasWebGL);
  if (!gl) return null;
  return (
    <Suspense fallback={null}>
      <Keyboard3D className="fixed inset-0 z-[1]" {...props} />
    </Suspense>
  );
}

/** Fallback for machines without WebGL: a flat board drawn inside the page's frame. */
export function FlatStage({ view, mode }: { view: View; mode: StageMode }) {
  const props = useStageProps(mode, view);
  return <Board2D className="pointer-events-auto absolute inset-0" {...props} />;
}
