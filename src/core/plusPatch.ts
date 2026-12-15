// Builds the Firmware+ image from the user's own keyboard: full flash read -> ISP form -> patch. Nothing of
// the maker's firmware ships with the app; patch.json holds only the add-on and the few bytes it replaces.
import patchV1 from '../../firmware-plus/patch.json';

export const ISP_SIZE = 0xf000;
const REAL_SIZE = 0x10000;
const STUB = 0xeffb;

interface PatchDoc {
  require_blank: { start: string; end: string; value: string };
  patches: { address: string; original: string; new: string }[];
}

const bytes = (s: string) => Uint8Array.from(s.trim().split(/\s+/), (h) => parseInt(h, 16));
const same = (a: Uint8Array, at: number, b: Uint8Array) => b.every((v, i) => a[at + i] === v);

/**
 * The 61,440-byte form the update tool reads and writes. In flash, 0x0000 jumps to the boot loader and the
 * application's own reset jump sits at 0xEFFB; the update tool shows it at 0x0000 and moves it back on write.
 * Writing the 65,536-byte form instead leaves the keyboard in a boot loop, so only this form is ever offered.
 */
export function toIspForm(real: Uint8Array): Uint8Array {
  if (real.length !== REAL_SIZE) throw new Error('Expected a full 64 KB read');
  if (real[0] !== 0x02 || real[1] !== 0xf0 || real[2] !== 0x00 || real[STUB] !== 0x02) {
    throw new Error('This doesn’t look like a complete read of a BYK916 keyboard');
  }
  const isp = real.slice(0, ISP_SIZE);
  isp.set(real.subarray(STUB, STUB + 3), 0);
  isp.fill(0, STUB, STUB + 3);
  return isp;
}

/** Which firmware an image holds, as far as this patch is concerned. */
export function patchState(image: Uint8Array, doc: PatchDoc = patchV1): 'stock' | 'patched' | 'unknown' {
  const blank = doc.require_blank;
  const v = parseInt(blank.value, 16);
  const empty = image.subarray(parseInt(blank.start, 16), parseInt(blank.end, 16) + 1).every((b) => b === v);
  const all = (k: 'original' | 'new') => doc.patches.every((p) => same(image, parseInt(p.address, 16), bytes(p[k])));
  if (empty && all('original')) return 'stock';
  if (all('new')) return 'patched';
  return 'unknown';
}

/** Add (or take out) the add-on. Refuses unless every byte it replaces is exactly what it expects. */
export function applyPatch(isp: Uint8Array, want: 'stock' | 'patched', doc: PatchDoc = patchV1): Uint8Array {
  if (isp.length !== ISP_SIZE) throw new Error('Only the 61,440-byte form can be patched');
  const state = patchState(isp, doc);
  if (state === 'unknown') throw new Error('This keyboard runs a different firmware version, so Firmware+ can’t be built for it');
  const out = new Uint8Array(isp);
  if (state === want) return out;
  for (const p of doc.patches) out.set(bytes(want === 'patched' ? p.new : p.original), parseInt(p.address, 16));
  return out;
}

export async function sha256(data: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new Uint8Array(data));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
