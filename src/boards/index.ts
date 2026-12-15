// The board registry. Add new keyboards here (see docs/BOARDS.md).
import { HYDRA_10 } from './hydra10';
import { genericBoard } from './generic';
import type { BoardProfile } from './types';

export const BOARDS: BoardProfile[] = [
  HYDRA_10,
];

/** The profile for a USB id, or undefined when no profile matches. */
export function findBoard(vendorId: number, productId: number): BoardProfile | undefined {
  return BOARDS.find((b) => b.usb.some((u) => u.vendorId === vendorId && u.productId === productId));
}

/** The profile for a USB id, falling back to a read-only generic profile. */
export function boardFor(vendorId: number, productId: number, productName?: string): BoardProfile {
  return findBoard(vendorId, productId) ?? genericBoard(vendorId, productId, productName);
}

/** Shown before a keyboard is connected. */
export const DEFAULT_BOARD = HYDRA_10;

export type { BoardProfile } from './types';
export { genericBoard, autoLayout, GENERIC_ID } from './generic';
