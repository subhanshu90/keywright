// App preferences, remembered in this browser.
import { create } from 'zustand';

export type Performance = 'high' | 'balanced' | 'low';

interface Prefs {
  /** 3D quality: low turns off the glow and shadows for slower computers */
  performance: Performance;
  /** save a full backup in this browser before the first change to a keyboard */
  autoBackup: boolean;
  /** the welcome tips have been seen */
  welcomed: boolean;
  set(p: Partial<Omit<Prefs, 'set'>>): void;
}

const KEY = 'keywright-prefs';
const load = (): Partial<Prefs> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } };

export const usePrefs = create<Prefs>((set, get) => ({
  performance: 'balanced',
  autoBackup: true,
  welcomed: false,
  ...load(),
  set(p) {
    set(p);
    const { performance, autoBackup, welcomed } = { ...get(), ...p };
    try { localStorage.setItem(KEY, JSON.stringify({ performance, autoBackup, welcomed })); } catch { /* private mode */ }
  },
}));
