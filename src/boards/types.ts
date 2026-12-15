// A board profile is everything the app needs to know about one keyboard model.
// To add a keyboard, copy hydra10.ts, fill it in, and register it in index.ts. See docs/BOARDS.md.
import type { Layout } from '../core/layouts';
import type { Action } from '../core/keymap';

/** The microcontroller inside the keyboard. */
export interface ChipInfo {
  /** silicon vendor, e.g. "Sinowealth" */
  vendor: string;
  /** firmware/chip family the protocol was decoded on, e.g. "BYK916" */
  family: string;
  /** exact part number when known, e.g. "SH68F90A" */
  part?: string;
  /** CPU core, e.g. "8051" */
  core: string;
  /** flash size in KB */
  flashKB: number;
}

/** Where things live in the keyboard's flash. Addresses are 1 KB block starts. */
export interface FlashMap {
  /** settings page (two 512-byte halves; the live half is the second) */
  settings: number;
  /** the two on-board key-map profiles */
  profiles: [number, number];
  /** factory key map (read only, used for "factory default") */
  factory: number;
  /** 1 KB blocks holding the on-board macros, if the firmware has them (8 slots of 128 bytes each) */
  macros?: number[];
  /** 1 KB block of effect palettes (7 colours per effect, both profiles) */
  palettes?: number;
  /** 1 KB blocks holding the per-key colour layouts */
  perKey?: number[];
}

/** Physical model for the 3D view, in millimetres. 1 key unit (1u) = 19.05 mm. */
export interface CaseModel {
  /** case border around the key field */
  bezel: { top: number; right: number; bottom: number; left: number };
  /** case height from the desk to the top rim */
  height: number;
  /** corner radius of the case */
  radius: number;
  /** keycap height */
  capHeight: number;
  /** gap between the case rim and the bottom of the keycaps (floating caps show their switches) */
  capLift: number;
  /** colourways the keyboard is sold in; the first is the default */
  colourways: ('white' | 'black')[];
  /** a coloured tab on the front edge, measured from the right end */
  badge?: { fromRight: number; width: number; height: number; colour: string };
}

export interface BoardProfile {
  /** stable id, lower-case, e.g. "portronics-hydra-10" */
  id: string;
  /** short product name shown in the app */
  name: string;
  /** brand */
  maker: string;
  /** retail model numbers, if any */
  models?: string[];
  /** USB ids this profile matches (wired mode) */
  usb: { vendorId: number; productId: number }[];
  /**
   * wireless receivers sold with the board. They carry typing but not the settings channel, so the app can
   * only recognise them and explain that changes need the cable.
   */
  receivers?: { vendorId: number; productId: number; name: string }[];
  chip: ChipInfo;
  /**
   * true only after the flash map was checked against a real keyboard. Unverified boards are read-only:
   * the app shows everything but never writes.
   */
  verified: boolean;
  layout: Layout;
  flash: FlashMap;
  /** Fn legends printed on the stock keycaps, by KeyboardEvent.code (shown before a keyboard is connected) */
  stockFn?: Record<string, Action>;
  model: CaseModel;
  /** set when Firmware+ has a patch for this board: the device name its installer (sinowisp) uses */
  firmwarePlus?: { sinowisp: string };
  /** anything a contributor should know */
  notes?: string[];
}

export const MM_PER_U = 19.05;
