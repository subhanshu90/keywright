// Interface state that isn't about the keyboard: which dialogs are open, whether the side panel shows.
import { create } from 'zustand';
import { version } from '../../package.json';

interface Ui {
  settingsOpen: boolean;
  welcomeOpen: boolean;
  helpOpen: boolean;
  /** the Firmware+ guide: installing, removing, or closed */
  plusGuide: 'install' | 'remove' | null;
  /** the side panel; collapsed by default on narrow windows */
  inspectorOpen: boolean;
  set(p: Partial<Omit<Ui, 'set'>>): void;
}

export const useUi = create<Ui>((set) => ({
  settingsOpen: false,
  welcomeOpen: false,
  helpOpen: false,
  plusGuide: null,
  inspectorOpen: typeof innerWidth === 'number' ? innerWidth >= 1180 : true,
  set,
}));

/** Lighting page: effects, or painting a per-key layout. */
interface LightingUi {
  tab: 'effects' | 'perkey';
  /** per-key layout being edited, 0-4 */
  slot: number;
  /** brush colour, 0-255 per channel */
  brush: [number, number, number];
  /** brightness shown while hovering the layout's brightness dial */
  level: number | null;
  set(p: Partial<Omit<LightingUi, 'set'>>): void;
}

export const useLightingUi = create<LightingUi>((set) => ({ tab: 'effects', slot: 0, brush: [255, 32, 48], level: null, set }));

export const APP_VERSION = version;
