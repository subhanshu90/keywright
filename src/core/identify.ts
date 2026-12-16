// Identification: everything we can learn about a keyboard without changing it.
//  1. USB / HID: what the browser reports (ids, product name, every interface, usage and report size).
//  2. Firmware: for keyboards that speak the BYK916 protocol, a read-only scan of the whole flash for the
//     USB descriptors and strings compiled into it, key maps, the settings page and the boot loader.
// The result is a plain JSON report a contributor can attach when adding a new board (see docs/BOARDS.md).
import { BLOCK_SIZE, decodeProfile, describe, looksLikeKeymap } from './keymap';
import { LIVE_HALF, hasSignature } from './settings';
import type { HidLike, ReplySample } from './transport';

const hex = (n: number, w = 4) => '0x' + n.toString(16).toUpperCase().padStart(w, '0');

/** USB vendor ids seen on keyboards and keyboard chips. */
const VENDORS: Record<number, string> = {
  0x258a: 'Sinowealth (SINO WEALTH)',
  0x0603: 'Novatek id used by Sinowealth ISP boot loaders',
  0x0c45: 'Sonix (Microdia)',
  0x04d9: 'Holtek Semiconductor',
  0x320f: 'Evision Semiconductor',
  0x3151: 'YiChip',
  0x1a2c: 'China Resource Semico',
  0x05ac: 'Apple',
  0x045e: 'Microsoft',
  0x046d: 'Logitech',
  0x1532: 'Razer',
  0x1b1c: 'Corsair',
  0x1038: 'SteelSeries',
  0x0951: 'Kingston (HyperX)',
  0x3434: 'Keychron',
};
export const vendorName = (vid: number) => VENDORS[vid] ?? null;

const USAGE_PAGES: Record<number, string> = {
  0x01: 'Generic Desktop', 0x07: 'Keyboard', 0x08: 'LEDs', 0x09: 'Buttons', 0x0c: 'Consumer',
};
const DESKTOP_USAGES: Record<number, string> = { 0x02: 'Mouse', 0x06: 'Keyboard', 0x80: 'System Control' };
function usageName(page: number, usage: number) {
  if (page >= 0xff00) return `Vendor-defined (${hex(page)}:${hex(usage, 2)})`;
  if (page === 0x01) return DESKTOP_USAGES[usage] ?? `Generic Desktop ${hex(usage, 2)}`;
  if (page === 0x0c && usage === 0x01) return 'Consumer Control';
  return `${USAGE_PAGES[page] ?? `Page ${hex(page)}`} ${hex(usage, 2)}`;
}

export interface ReportInfo { id: number; bytes: number }
export interface CollectionInfo { usagePage: number; usage: number; name: string; input: ReportInfo[]; output: ReportInfo[]; feature: ReportInfo[] }
export interface InterfaceInfo { productName: string; vendorId: string; productId: string; collections: CollectionInfo[] }

/** Size in bytes of a report: the sum of each item's size × count, plus the report id byte. */
function reportBytes(r: HIDReportInfo) {
  const bits = (r.items ?? []).reduce((n, it) => n + (it.reportSize ?? 0) * (it.reportCount ?? 0), 0);
  return Math.ceil(bits / 8) + (r.reportId ? 1 : 0);
}

export function describeHid(devices: readonly HidLike[]): InterfaceInfo[] {
  return devices.map((d) => ({
    productName: d.productName,
    vendorId: hex(d.vendorId),
    productId: hex(d.productId),
    collections: d.collections.map((c) => ({
      usagePage: c.usagePage ?? 0,
      usage: c.usage ?? 0,
      name: usageName(c.usagePage ?? 0, c.usage ?? 0),
      input: (c.inputReports ?? []).map((r) => ({ id: r.reportId ?? 0, bytes: reportBytes(r) })),
      output: (c.outputReports ?? []).map((r) => ({ id: r.reportId ?? 0, bytes: reportBytes(r) })),
      feature: (c.featureReports ?? []).map((r) => ({ id: r.reportId ?? 0, bytes: reportBytes(r) })),
    })),
  }));
}

/** True when the device exposes the BYK916 vendor reports (feature 5 for commands, feature 6 for data). */
export function speaksByk916(devices: readonly HidLike[]) {
  const feats = devices.flatMap((d) => d.collections.flatMap((c) => c.featureReports ?? []));
  return feats.some((r) => r.reportId === 5) && feats.some((r) => r.reportId === 6);
}

// ---------------------------------------------------------------- firmware scan

export interface FirmwareFacts {
  size: number;
  /** 8051 images start with LJMP (0x02) to the reset handler */
  resetVector: string | null;
  /** USB device descriptors compiled into the firmware (the ids it can present: wired, update mode, …) */
  usbDescriptors: { offset: string; vendorId: string; productId: string; release: string; vendor: string | null }[];
  /** USB string descriptors compiled into the firmware (manufacturer, product names) */
  strings: { offset: string; text: string }[];
  /** 1 KB blocks that decode as key maps */
  keymaps: string[];
  /** settings page with a valid live record */
  settings: { at: string; valid: boolean } | null;
  bootloader: { present: boolean; at: string; usedBytes: number };
  /** last byte of program code before the data area (0xB000) */
  codeEnd: string;
  /** SHA-256 of the program code (0x0000 up to 0xB000): identifies the firmware build */
  codeHash?: string;
  matrix: { keys: number; rows: number[]; columns: number; sample: string[] } | null;
  chipGuess: string;
}

function scanStrings(img: Uint8Array) {
  const out: { offset: string; text: string }[] = [];
  const seen = new Set<string>();
  for (let i = 0; i + 4 < img.length; i++) {
    const len = img[i];
    if (img[i + 1] !== 0x03 || len < 8 || len > 80 || len % 2 || i + len > img.length) continue;
    let text = '';
    let ok = true;
    for (let j = i + 2; j < i + len; j += 2) {
      const c = img[j];
      if (img[j + 1] !== 0 || c < 0x20 || c > 0x7e) { ok = false; break; }
      text += String.fromCharCode(c);
    }
    if (ok && /[A-Za-z]{2}/.test(text) && !seen.has(text)) { seen.add(text); out.push({ offset: hex(i), text }); }
  }
  return out;
}

function scanDeviceDescriptors(img: Uint8Array) {
  const out: FirmwareFacts['usbDescriptors'] = [];
  for (let i = 0; i + 18 <= img.length; i++) {
    if (img[i] !== 0x12 || img[i + 1] !== 0x01) continue;
    const usb = img[i + 2] | (img[i + 3] << 8);
    if (usb !== 0x0110 && usb !== 0x0200 && usb !== 0x0101) continue;
    if (![8, 16, 32, 64].includes(img[i + 7])) continue; // max packet size for endpoint 0
    const vid = img[i + 8] | (img[i + 9] << 8);
    const pid = img[i + 10] | (img[i + 11] << 8);
    const rel = img[i + 12] | (img[i + 13] << 8);
    out.push({ offset: hex(i), vendorId: hex(vid), productId: hex(pid), release: `${(rel >> 8).toString(16)}.${(rel & 0xff).toString(16).padStart(2, '0')}`, vendor: vendorName(vid) });
  }
  return out;
}

/** Everything readable from a flash image. Pure and synchronous; see `hashCode` for the fingerprint. */
export function analyseFirmware(img: Uint8Array, opts: { settings?: number; factory?: number } = {}): FirmwareFacts {
  const keymaps: number[] = [];
  for (let a = 0; a + BLOCK_SIZE <= img.length; a += BLOCK_SIZE) if (looksLikeKeymap(img.subarray(a, a + BLOCK_SIZE))) keymaps.push(a);

  const settingsAt = opts.settings ?? 0xb400;
  const settings = img.length >= settingsAt + BLOCK_SIZE
    ? { at: hex(settingsAt), valid: hasSignature(img.subarray(settingsAt, settingsAt + BLOCK_SIZE), LIVE_HALF + 0x06) }
    : null;

  const boot = img.subarray(0xf000, 0x10000);
  const bootUsed = boot.reduce((n, b) => n + (b !== 0xff && b !== 0x00 ? 1 : 0), 0);
  let codeEnd = Math.min(0xb000, img.length) - 1;
  while (codeEnd > 0 && (img[codeEnd] === 0xff || img[codeEnd] === 0x00)) codeEnd--;

  const factoryAt = opts.factory ?? keymaps[0];
  let matrix: FirmwareFacts['matrix'] = null;
  if (factoryAt !== undefined && img.length >= factoryAt + BLOCK_SIZE && looksLikeKeymap(img.subarray(factoryAt, factoryAt + BLOCK_SIZE))) {
    const keys = decodeProfile(img.subarray(factoryAt, factoryAt + BLOCK_SIZE)).filter((k) => k.normal.kind !== 'none');
    matrix = {
      keys: keys.length,
      rows: [...new Set(keys.map((k) => k.index % 6))].sort((a, b) => a - b),
      columns: Math.max(...keys.map((k) => Math.floor(k.index / 6))) + 1,
      sample: keys.slice(0, 24).map((k) => `c${Math.floor(k.index / 6)}r${k.index % 6}=${describe(k.normal).label}`),
    };
  }

  const descriptors = scanDeviceDescriptors(img);
  const sino = descriptors.some((d) => d.vendorId === '0x258A');
  const chipGuess = img[0] === 0x02 && bootUsed > 64 && img.length === 0x10000
    ? `${sino ? 'Sinowealth' : 'Unknown vendor'} 8051 microcontroller, 64 KB flash, ISP boot loader at 0xF000${sino ? ' (BYK9xx / SH68F9x family)' : ''}`
    : img[0] === 0x02 ? '8051 microcontroller (reset vector is an LJMP)' : 'Unknown architecture';

  return {
    size: img.length,
    resetVector: img[0] === 0x02 ? hex((img[1] << 8) | img[2]) : null,
    usbDescriptors: descriptors,
    strings: scanStrings(img),
    keymaps: keymaps.map((a) => hex(a)),
    settings,
    bootloader: { present: bootUsed > 64, at: '0xF000', usedBytes: bootUsed },
    codeEnd: hex(codeEnd),
    matrix,
    chipGuess,
  };
}

export async function hashCode(img: Uint8Array) {
  const code = img.slice(0, Math.min(0xb000, img.length));
  const d = await crypto.subtle.digest('SHA-256', code as unknown as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- the report

export interface DeviceReport {
  generated: string;
  app: string;
  device: { name: string; vendorId: string; productId: string; vendor: string | null; matchedProfile: string | null; protocol: 'byk916' | 'unsupported' };
  interfaces: InterfaceInfo[];
  firmware: FirmwareFacts | null;
  /** raw answers to a few reads, when they aren't in the usual form */
  replies?: ReplySample[];
  notes: string[];
}

export function buildReport(devices: readonly HidLike[], opts: { profile?: string | null; firmware?: FirmwareFacts | null; replies?: ReplySample[] | null } = {}): DeviceReport {
  const d = devices[0];
  const proto = speaksByk916(devices);
  const notes: string[] = [];
  if (!proto) notes.push('This device does not expose the BYK916 vendor reports (feature reports 5 and 6), so its firmware could not be read.');
  if (proto && opts.replies && !opts.firmware) notes.push('It has the BYK916 vendor reports but answers reads in an unknown form, so its firmware could not be read.');
  else if (proto && !opts.firmware) notes.push('Run the firmware scan to include flash details.');
  return {
    generated: new Date().toISOString(),
    app: 'Keywright',
    device: {
      name: d?.productName ?? 'Unknown',
      vendorId: hex(d?.vendorId ?? 0),
      productId: hex(d?.productId ?? 0),
      vendor: vendorName(d?.vendorId ?? 0),
      matchedProfile: opts.profile ?? null,
      protocol: proto ? 'byk916' : 'unsupported',
    },
    interfaces: describeHid(devices),
    firmware: opts.firmware ?? null,
    ...(opts.replies ? { replies: opts.replies } : {}),
    notes,
  };
}
