/** True on macOS, where the Windows key is Command and Alt is Option. */
export const isMac = () => typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform ?? '');
