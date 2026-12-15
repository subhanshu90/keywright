// Physical layouts. Each key: matrix column/row, width and x/y position in key units, and the
// KeyboardEvent.code the key tester listens for. Board-specific layouts live in src/boards/.

export const MATRIX_ROWS = 6;
export const MATRIX_COLS = 22;
export const matrixIndex = (col: number, row: number) => col * MATRIX_ROWS + row;

export interface PhysicalKey {
  id: string;          // stable id, e.g. "c0r1"
  col: number;
  row: number;
  index: number;       // matrix index = col*6 + row
  x: number;           // left edge, key units
  y: number;           // row, key units
  w: number;           // width, key units
  code: string | null; // KeyboardEvent.code (null for Fn and keys the browser can't see)
}

export interface Layout {
  id: string;
  name: string;
  width: number;  // key units
  height: number; // key units
  keys: PhysicalKey[];
}

/** One key: [matrix column, width in key units, KeyboardEvent.code or null, optional gap before it]. */
export type KeySpec = [col: number, w: number, code: string | null, gap?: number];

/**
 * Builds a layout from rows of keys, left to right. Each row names its matrix row; keys are placed one after
 * another, so widths (and optional gaps) decide the x positions. Row order top to bottom gives y.
 */
export function buildLayout(id: string, name: string, rows: { row: number; keys: KeySpec[] }[]): Layout {
  const keys: PhysicalKey[] = [];
  let width = 0;
  rows.forEach((r, y) => {
    let x = 0;
    for (const [col, w, code, gap = 0] of r.keys) {
      x += gap;
      keys.push({ id: `c${col}r${r.row}`, col, row: r.row, index: matrixIndex(col, r.row), x, y, w, code });
      x += w;
    }
    width = Math.max(width, x);
  });
  return { id, name, width, height: rows.length, keys };
}

/** Every matrix position as a 1u key: the fallback when nothing is known about a board. */
export function gridLayout(): Layout {
  const rows = Array.from({ length: MATRIX_ROWS }, (_, row) => ({
    row,
    keys: Array.from({ length: MATRIX_COLS }, (_, col): KeySpec => [col, 1, null]),
  }));
  return buildLayout('grid', `Raw matrix (${MATRIX_ROWS} × ${MATRIX_COLS})`, rows);
}
