import { describe, expect, it } from 'vitest';
import { BlockedError, KeyboardLink, type HidLike } from './transport';
import { linuxAllowCommand, system } from './platform';

const refused = () => Object.assign(new Error('Failed to open the device.'), { name: 'NotAllowedError' });

/** One HID interface with just enough to be opened or refused. */
function iface(featureReports: number[], fail?: Error): HidLike {
  const d = {
    vendorId: 0x258a, productId: 0x0049, productName: 'Test', opened: false,
    collections: [{ featureReports: featureReports.map((reportId) => ({ reportId })), inputReports: [] }] as unknown as HIDCollectionInfo[],
    async open() { if (fail) throw fail; d.opened = true; },
    async close() { d.opened = false; },
    async sendFeatureReport() {}, async receiveFeatureReport() { return new DataView(new ArrayBuffer(0)); },
    addEventListener() {}, removeEventListener() {},
  };
  return d;
}

describe('opening the keyboard', () => {
  it('reports a refusal by the computer, with the keyboard it was about', async () => {
    const err = await KeyboardLink.open([iface([]), iface([5, 6], refused())]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BlockedError);
    expect((err as BlockedError).device).toEqual({ vendorId: 0x258a, productId: 0x0049 });
  });
  it('still connects when only the typing interface is refused', async () => {
    const typing = iface([], refused()), settings = iface([5, 6]);
    await KeyboardLink.open([typing, settings]);
    expect(settings.opened).toBe(true);
    expect(typing.opened).toBe(false);
  });
  it('passes other failures through', async () => {
    const err = await KeyboardLink.open([iface([5, 6], new Error('something else'))]).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(BlockedError);
    expect((err as Error).message).toBe('something else');
  });
});

describe('help for the system in use', () => {
  it('recognises the system', () => {
    expect([system('Win32'), system('MacIntel'), system('Linux x86_64'), system('')]).toEqual(['windows', 'mac', 'linux', 'other']);
  });
  it('allows only the keyboard in question on Linux', () => {
    expect(linuxAllowCommand({ vendorId: 0x258a, productId: 0x49 })).toBe(
      `echo 'KERNEL=="hidraw*", ATTRS{idVendor}=="258a", ATTRS{idProduct}=="0049", MODE="0660", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/60-keywright.rules && sudo udevadm control --reload-rules`);
  });
});
