// A software keyboard that answers the vendor reports the way the BYK916 firmware does.
// Used by unit tests, the offline demo and UI development. It mirrors these behaviours from the firmware map:
//   - GET report 6 after 0x83-0x89: [06, cmd, hi, lo, cmd, 0, 0, 0] + 1 KB of flash
//   - SET report 6 with 0x04-0x09: erase + program both 512-byte halves (no reload)
//   - SET report 6 with 0x03: bytes 0xFE-0x1F9 replaced from flash 0xB4FE.., first 512 bytes programmed, then reload
//   - flash guard: program only 0xB400-0xEFFF (writes elsewhere are ignored, like the real chip)
import type { HidLike } from './transport';
import { PLUS_ADDR, PLUS_RUN, PLUS_STATUS, PLUS_SUBS, encodePlusStatus, isPlusInstalled } from './firmwarePlus';

type Listener = (e: HIDInputReportEvent) => void;

export interface SimulatedKeyboard extends HidLike {
  flash: Uint8Array;
  writes: { cmd: number; addr: number }[];
  reloads: number;
  emitNotification(type: number, sub: number, code: number): void;
  /** Firmware+ state, when the image contains the add-on */
  plus: { battery: number; charger: boolean; fnLock: boolean; backlightOff: boolean; wireless: boolean; executed: number; accepted: number; rejected: number; last: number } | null;
}

const collections: HIDCollectionInfo[] = [
  { usagePage: 0xff00, usage: 1, type: 1, children: [], inputReports: [{ reportId: 3, items: [] }], outputReports: [], featureReports: [] },
  { usagePage: 0xff00, usage: 1, type: 1, children: [], inputReports: [], outputReports: [], featureReports: [{ reportId: 5, items: [] }] },
  { usagePage: 0xff00, usage: 1, type: 1, children: [], inputReports: [], outputReports: [], featureReports: [{ reportId: 6, items: [] }] },
];

export function createSimulatedKeyboard(image: Uint8Array, opts: { vendorId?: number; productId?: number; reply?: 'stock' | 'echo' | 'unknown' } = {}): SimulatedKeyboard {
  const flash = new Uint8Array(0x10000);
  flash.set(image.subarray(0, 0x10000));
  const listeners = new Set<Listener>();
  let pending: number[] = [0, 0, 0];
  const LIVE = 0xb600 + 0x06; // live profile-1 settings record

  const program = (addr: number, data: Uint8Array) => {
    for (let i = 0; i < data.length; i++) {
      const a = addr + i;
      if (a >= 0xb400 && a < 0xf000) flash[a] = data[i];
    }
  };

  const sim: SimulatedKeyboard = {
    vendorId: opts.vendorId ?? 0x258a,
    productId: opts.productId ?? 0x0049,
    productName: 'Hydra 10 (simulated)',
    opened: false,
    collections,
    flash,
    writes: [],
    reloads: 0,
    plus: isPlusInstalled(flash.subarray(PLUS_ADDR, PLUS_ADDR + 4)) ? { battery: 11, charger: true, fnLock: false, backlightOff: false, wireless: false, executed: 0, accepted: 0, rejected: 0, last: 0 } : null,
    async open() { sim.opened = true; },
    async close() { sim.opened = false; },
    async sendFeatureReport(reportId, data) {
      const d = new Uint8Array(ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data);
      if (reportId === 5) {
        if (d[0] === PLUS_RUN && sim.plus) {
          // queued system function; the pending GET command is left alone, like the add-on
          const p = sim.plus;
          if (!(PLUS_SUBS as readonly number[]).includes(d[1])) { p.rejected++; return; }
          p.accepted++; p.executed++; p.last = d[1];
          if (d[1] === 0x01) flash[LIVE + 0x0b] ^= 1; // Win lock (saved)
          if (d[1] === 0x09) p.backlightOff = !p.backlightOff;
          if (d[1] === 0x12) p.fnLock = !p.fnLock;
          if (d[1] === 0x13) p.wireless = !p.wireless;
          return;
        }
        pending = [d[0], d[1], d[2]];
        return;
      }
      if (reportId !== 6) throw new Error(`simulator: unexpected SET report ${reportId}`);
      const [cmd, hi, lo] = d;
      const addr = (hi << 8) | lo;
      const body = d.slice(7, 7 + 1024);
      if (cmd >= 0x04 && cmd <= 0x09) {
        program(addr, body);
        sim.writes.push({ cmd, addr });
      } else if (cmd === 0x03) {
        const b = new Uint8Array(body);
        b.set(flash.subarray(0xb4fe, 0xb4fe + 0x7e), 0xfe);
        b.set(flash.subarray(0xb57c, 0xb57c + 0x7e), 0x17c);
        program(addr, b.subarray(0, 512));
        sim.writes.push({ cmd, addr });
        sim.reloads++;
      }
    },
    async receiveFeatureReport(reportId) {
      if (reportId !== 6) throw new Error(`simulator: unexpected GET report ${reportId}`);
      const [cmd, hi, lo] = pending;
      const out = new Uint8Array(1032);
      out.set([6, cmd, hi, lo, cmd, 0, 0, 0]);
      if (cmd >= 0x83 && cmd <= 0x89) {
        const addr = (hi << 8) | lo;
        out.set(flash.subarray(addr, addr + 1024), 8);
        // the form one Hydra 10 answers in, and one nobody has seen
        if (opts.reply === 'echo') out.set([5, cmd, hi, lo, 0, 0, 6, 0]);
        if (opts.reply === 'unknown') out.set([5, 0, 0, 0, 0, 0, 0, 0]);
      } else if (cmd === PLUS_STATUS) {
        if (!sim.plus) throw new Error('simulator: stock firmware does not answer 0x8A');
        const p = sim.plus;
        out.set(encodePlusStatus({
          battery: p.battery, charger: p.charger, fnLock: p.fnLock, backlightOff: p.backlightOff, wireless: p.wireless,
          linkState: 'idle', channel: flash[LIVE + 0x09] & 3, winLock: !!flash[LIVE + 0x0b], profile: flash[0xb600],
          effect: flash[LIVE + 0x07], counters: { executed: p.executed, accepted: p.accepted, rejected: p.rejected, last: p.last },
        }), 8);
      }
      return new DataView(out.buffer);
    },
    addEventListener(_type, l) { listeners.add(l); },
    removeEventListener(_type, l) { listeners.delete(l); },
    emitNotification(type, sub, code) {
      const data = new DataView(new Uint8Array([type, sub, code]).buffer);
      const e = { reportId: 3, data, device: sim } as unknown as HIDInputReportEvent;
      listeners.forEach((l) => l(e));
    },
  };
  return sim;
}
