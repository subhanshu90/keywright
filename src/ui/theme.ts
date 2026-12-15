// Light / dark theme. The choice is remembered; "system" follows the operating system.
// index.html applies the saved theme before first paint so the page never flashes the wrong one.
import { create } from 'zustand';
import { flushSync } from 'react-dom';

export type ThemePref = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const KEY = 'keywright-theme';
const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;

const readPref = (): ThemePref => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch { return 'system'; }
};
const resolve = (p: ThemePref): Theme => (p === 'system' ? (mq?.matches ? 'light' : 'dark') : p);

function paint(theme: Theme) {
  const el = document.documentElement;
  el.dataset.theme = theme;
  el.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f1f0ed' : '#09090b');
}

interface ThemeState {
  pref: ThemePref;
  theme: Theme;
  /** Change theme; with an origin point the new theme is revealed in a growing circle from there. */
  setPref(pref: ThemePref, origin?: { x: number; y: number }): void;
}

export const useTheme = create<ThemeState>((set, get) => {
  mq?.addEventListener('change', () => {
    if (get().pref !== 'system') return;
    const theme = resolve('system');
    paint(theme);
    set({ theme });
  });

  return {
    pref: readPref(),
    theme: resolve(readPref()),
    setPref(pref, origin) {
      try { if (pref === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, pref); } catch { /* private mode */ }
      const theme = resolve(pref);
      const apply = () => { paint(theme); flushSync(() => set({ pref, theme })); };
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (theme === get().theme || reduced || !document.startViewTransition) { apply(); return; }
      const t = document.startViewTransition(apply);
      const x = origin?.x ?? innerWidth - 40;
      const y = origin?.y ?? 32;
      const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      void t.ready.then(() => {
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
          { duration: 620, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' },
        );
      });
    },
  };
});

// ---------------------------------------------------------------- keyboard colourway

export type Finish = 'white' | 'black';
const FINISH_KEY = 'keywright-finish';

/** Which Hydra 10 colourway the 3D model shows. Defaults to white, the board this app was built on. */
export const useFinish = create<{ finish: Finish; setFinish(f: Finish): void }>((set) => ({
  finish: (() => { try { return localStorage.getItem(FINISH_KEY) === 'black' ? 'black' : 'white'; } catch { return 'white'; } })(),
  setFinish(finish) {
    try { localStorage.setItem(FINISH_KEY, finish); } catch { /* private mode */ }
    set({ finish });
  },
}));
