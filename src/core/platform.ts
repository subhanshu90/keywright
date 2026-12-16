/** True on macOS, where the Windows key is Command and Alt is Option. */
export const isMac = () => typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform ?? '');

export type System = 'windows' | 'mac' | 'linux' | 'other';

export function system(platform = typeof navigator !== 'undefined' ? navigator.platform ?? '' : ''): System {
  return /Win/i.test(platform) ? 'windows' : /Mac/i.test(platform) ? 'mac' : /Linux/i.test(platform) ? 'linux' : 'other';
}

/** The number has to be below 73, where systemd hands out access to the person at the computer. */
export const LINUX_RULE_FILE = '/etc/udev/rules.d/60-keywright.rules';

/** One terminal command that lets the signed-in person open this keyboard on Linux. */
export function linuxAllowCommand({ vendorId, productId }: { vendorId: number; productId: number }) {
  const id = (n: number) => n.toString(16).padStart(4, '0');
  const rule = `KERNEL=="hidraw*", ATTRS{idVendor}=="${id(vendorId)}", ATTRS{idProduct}=="${id(productId)}", MODE="0660", TAG+="uaccess"`;
  return `echo '${rule}' | sudo tee ${LINUX_RULE_FILE} && sudo udevadm control --reload-rules`;
}
