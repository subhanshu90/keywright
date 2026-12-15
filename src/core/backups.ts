// Backups kept in this browser (IndexedDB), plus comparing two flash images region by region.
import { BLOCK_SIZE, decodeProfile, describe, sameAction } from './keymap';
import type { BoardProfile } from '../boards/types';

export interface StoredBackup { id: number; deviceId: string; name: string; created: number; size: number; bytes: Uint8Array }

const DB = 'keywright';
const STORE = 'backups';
const KEEP = 8; // per keyboard

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true }).createIndex('device', 'deviceId');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const done = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

export async function listBackups(deviceId?: string): Promise<StoredBackup[]> {
  const tx = (await db()).transaction(STORE, 'readonly').objectStore(STORE);
  const all = await done(tx.getAll()) as StoredBackup[];
  return all.filter((b) => !deviceId || b.deviceId === deviceId).sort((a, b) => b.created - a.created);
}

export async function saveBackup(deviceId: string, name: string, bytes: Uint8Array): Promise<void> {
  const store = (await db()).transaction(STORE, 'readwrite').objectStore(STORE);
  await done(store.add({ deviceId, name, created: Date.now(), size: bytes.length, bytes }));
  const old = (await listBackups(deviceId)).slice(KEEP);
  if (old.length) {
    const s = (await db()).transaction(STORE, 'readwrite').objectStore(STORE);
    await Promise.all(old.map((b) => done(s.delete(b.id))));
  }
}

export async function deleteBackup(id: number): Promise<void> {
  await done((await db()).transaction(STORE, 'readwrite').objectStore(STORE).delete(id));
}

// ---------------------------------------------------------------- comparing

export interface RegionDiff { name: string; from: number; to: number; bytes: number; restorable: 'keymap' | 'settings' | null }
export interface KeyDiff { index: number; profile: 0 | 1; layer: 'base' | 'fn'; before: string; after: string }
export interface Comparison { sameFirmware: boolean; regions: RegionDiff[]; keys: KeyDiff[] }

const countDiff = (a: Uint8Array, b: Uint8Array, from: number, to: number) => {
  let n = 0;
  for (let i = from; i < Math.min(to, a.length, b.length); i++) if (a[i] !== b[i]) n++;
  return n;
};

/** Differences between `from` (e.g. a backup) and `to` (e.g. the keyboard now), grouped by what lives where. */
export function compareImages(from: Uint8Array, to: Uint8Array, board: BoardProfile): Comparison {
  const f = board.flash;
  const regions: RegionDiff[] = [
    { name: 'Program code', from: 0x0000, to: 0xb000, bytes: 0, restorable: null },
    { name: 'Firmware+ area', from: 0xb000, to: 0xb200, bytes: 0, restorable: null },
    { name: 'Settings (lighting, profile, locks)', from: f.settings + 0x200, to: f.settings + BLOCK_SIZE, bytes: 0, restorable: 'settings' },
    { name: 'Effect colours', from: 0xb800, to: 0xbc00, bytes: 0, restorable: null },
    { name: 'Per-key colours', from: 0xbc00, to: 0xc400, bytes: 0, restorable: null },
    { name: 'Key map, profile 1', from: f.profiles[0], to: f.profiles[0] + BLOCK_SIZE, bytes: 0, restorable: 'keymap' },
    { name: 'Key map, profile 2', from: f.profiles[1], to: f.profiles[1] + BLOCK_SIZE, bytes: 0, restorable: 'keymap' },
    { name: 'Macros', from: 0xdc00, to: 0xec00, bytes: 0, restorable: null },
    { name: 'Boot loader', from: 0xf000, to: 0x10000, bytes: 0, restorable: null },
  ];
  for (const r of regions) r.bytes = countDiff(from, to, r.from, r.to);
  // the update tool relocates the reset vector, so ignore those bytes when judging the firmware build
  const code = regions[0].bytes - countDiff(from, to, 0x0001, 0x0003);
  const keys: KeyDiff[] = [];
  f.profiles.forEach((addr, profile) => {
    if (from.length < addr + BLOCK_SIZE || to.length < addr + BLOCK_SIZE) return;
    const a = decodeProfile(from.subarray(addr, addr + BLOCK_SIZE));
    const b = decodeProfile(to.subarray(addr, addr + BLOCK_SIZE));
    a.forEach((k, i) => {
      if (!sameAction(k.normal, b[i].normal)) keys.push({ index: i, profile: profile as 0 | 1, layer: 'base', before: describe(k.normal).long, after: describe(b[i].normal).long });
      const fa = k.fn ?? { kind: 'none' as const }, fb = b[i].fn ?? { kind: 'none' as const };
      if (!sameAction(fa, fb)) keys.push({ index: i, profile: profile as 0 | 1, layer: 'fn', before: describe(fa).long, after: describe(fb).long });
    });
  });
  return { sameFirmware: code === 0, regions, keys };
}
