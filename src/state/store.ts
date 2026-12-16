import { create } from 'zustand';
import { BOARDS } from '../boards';
import { BlockedError, KeyboardLink, UnknownReplyError, type HidLike, type ReplySample, type TraceEntry, type Notification } from '../core/transport';
import { createSimulatedKeyboard } from '../core/simulator';
import { speaksByk916 } from '../core/identify';
import { system } from '../core/platform';
import type { PlusStatus } from '../core/firmwarePlus';
import { saveBackup } from '../core/backups';
import { usePrefs } from './prefs';
import { useUi } from './ui';
import { decodeProfile, setNormal, setFn, diffBlocks, looksLikeKeymap, type Action, type KeyAssignment } from '../core/keymap';
import { parseSettings, patchSettings, type Settings, type SettingsPatch } from '../core/settings';

export type Page = 'dashboard' | 'keys' | 'macros' | 'lighting' | 'tester' | 'firmware';
export type Layer = 'base' | 'fn';
export type ConnStatus = 'idle' | 'connecting' | 'connected' | 'error';

export interface Toast { id: number; tone: 'ok' | 'err' | 'info'; title: string; body?: string }

interface ProfileState { addr: number; saved: Uint8Array; draft: Uint8Array }

interface State {
  page: Page;
  status: ConnStatus;
  mode: 'device' | 'sandbox' | null;
  error: string | null;
  link: KeyboardLink | null;
  profiles: ProfileState[];
  factory: Uint8Array | null;
  settingsPage: Uint8Array | null;
  settings: Settings | null;
  editProfile: 0 | 1;
  layer: Layer;
  selected: number | null;
  undo: { profile: 0 | 1; block: Uint8Array }[];
  redo: { profile: 0 | 1; block: Uint8Array }[];
  busy: string | null;
  trace: TraceEntry[];
  pressed: Set<string>;
  seen: Set<string>;
  /** tester: presses per key, suspected chatter per key, most keys held at once */
  counts: Record<string, number>;
  chatter: Record<string, number>;
  maxHeld: number;
  /** switching to wireless through Firmware+: USB is about to drop */
  handoff: 'idle' | 'switching' | 'gone';
  /** devices that already have a backup saved in this browser during this visit */
  backedUp: Set<string>;
  /** on-board macro blocks (8 slots each), as on the keyboard and as edited */
  macroBlocks: { addr: number; saved: Uint8Array; draft: Uint8Array }[];
  /** names for macro slots (the keyboard has no names; kept in this browser) */
  macroNames: Record<number, string>;
  /** effect palettes and per-key colour layouts, as on the keyboard and as edited */
  lightBlocks: { addr: number; saved: Uint8Array; draft: Uint8Array }[];
  toasts: Toast[];
  lastNotification: { n: Notification; at: number } | null;
  preview: { effect: number; colour: number; speed: number; brightness: number } | null;
  paletteOpen: boolean;
  dragging: Action | null;
  /** Firmware+ add-on: null until checked */
  plus: { installed: boolean; version: number; status: PlusStatus | null } | null;
  /** a device the user picked that doesn't speak this protocol (shown as a report only) */
  foreign: HidLike[] | null;
  /** how it answered, when it has the right reports but an unknown reply form */
  foreignReplies: ReplySample[] | null;
  /** a known wireless receiver was picked instead of the keyboard */
  receiver: { board: string; receiver: string } | null;
  /** the computer refused to let the browser open this keyboard */
  blocked: { vendorId: number; productId: number } | null;

  identifyAny(): Promise<void>;
  closeForeign(): void;
  refreshPlus(): Promise<void>;
  plusRun(sub: number, label: string): Promise<boolean>;

  setDragging(a: Action | null): void;
  setPreview(p: State['preview']): void;
  setPaletteOpen(v: boolean): void;
  backup(onProgress: (f: number) => void): Promise<Uint8Array | null>;

  go(page: Page): void;
  connect(): Promise<void>;
  autoConnect(): Promise<void>;
  deviceGone(device: HIDDevice): Promise<void>;
  openBackup(file: File): Promise<void>;
  disconnect(): Promise<void>;
  reload(): Promise<void>;
  select(index: number | null): void;
  setLayer(l: Layer): void;
  setEditProfile(p: 0 | 1): void;
  assign(index: number, layer: Layer, action: Action): void;
  resetKey(index: number): void;
  undoEdit(): void;
  redoEdit(): void;
  discard(): void;
  applyKeymap(): Promise<void>;
  applySettings(patch: SettingsPatch, label?: string): Promise<boolean>;
  toast(t: Omit<Toast, 'id'>): void;
  dismiss(id: number): void;
  keyEvent(code: string, down: boolean): void;
  resetTester(): void;
  /** saves a full backup in this browser before the first write of the visit (if enabled) */
  ensureBackup(): Promise<boolean>;
  /** make profile `to`'s draft a copy of profile `from` */
  copyProfile(from: 0 | 1, to: 0 | 1): void;
  /** load a key-map block into a profile's draft (import, restore) */
  loadDraft(profile: 0 | 1, block: Uint8Array): void;
  switchToWireless(): Promise<void>;
  setMacroSlot(slot: number, bytes: Uint8Array): void;
  renameMacro(slot: number, name: string): void;
  discardMacros(): void;
  applyMacros(): Promise<boolean>;
  setLightBlocks(changes: { addr: number; draft: Uint8Array }[]): void;
  discardLighting(): void;
  applyLighting(): Promise<boolean>;
  /** write key maps and/or settings back from a flash image (a backup); each write is read back */
  restoreFrom(image: Uint8Array, opts: { profiles: (0 | 1)[]; settings: boolean }): Promise<boolean>;
  endHandoff(): void;
}

let toastId = 1;
const lastUp: Record<string, number> = {};
const CHATTER_MS = 35;
let plusTimer: number | undefined;
const stopPlus = () => { window.clearInterval(plusTimer); plusTimer = undefined; };
const NEW_FIRMWARE = { tone: 'info', title: 'Opened read-only', body: 'This keyboard runs a firmware version the app hasn’t been tested with. Scan it on the Device page and send the report.' } as const;
const FILTERS: HIDDeviceFilter[] = [
  { vendorId: 0x258a, usagePage: 0xff00 },
  // known receivers, so the browser lists them too and the app can explain what they can't do
  ...BOARDS.flatMap((b) => (b.receivers ?? []).map((r) => ({ vendorId: r.vendorId, productId: r.productId }))),
];

/** Opens the picked keyboard and reads from it once, so access and reply problems show up before the app does. */
async function openLink(picked: HidLike[]) {
  const link = await KeyboardLink.open(picked);
  try { await link.check(); } catch (err) { await link.close(); throw err; }
  return link;
}

/**
 * The keyboard behind a failed connection when the computer refused access, so the app can show how to allow it.
 * Linux may also open it read-only, and then the first command is what fails.
 */
function blockedBy(err: unknown, picked: readonly { vendorId: number; productId: number }[]) {
  if (err instanceof BlockedError) return err.device;
  if (system() === 'linux' && (err as Error).name === 'NotAllowedError' && picked[0]) return { vendorId: picked[0].vendorId, productId: picked[0].productId };
  return null;
}

/** The board and receiver a device belongs to, when it is a known wireless receiver. */
export function receiverOf(devices: readonly { vendorId: number; productId: number }[]) {
  for (const b of BOARDS) for (const r of b.receivers ?? []) {
    if (devices.some((d) => d.vendorId === r.vendorId && d.productId === r.productId)) return { board: b.name, receiver: r.name };
  }
  return null;
}

export const useStore = create<State>((set, get) => {
  const toast = (t: Omit<Toast, 'id'>) => {
    const id = toastId++;
    set((s) => ({ toasts: [...s.toasts, { ...t, id }] }));
    setTimeout(() => get().dismiss(id), t.tone === 'err' ? 7000 : 3800);
  };

  async function attach(link: KeyboardLink, mode: 'device' | 'sandbox') {
    link.trace = (e) => set((s) => ({ trace: [e, ...s.trace].slice(0, 300) }));
    link.onNotify((n) => {
      set({ lastNotification: { n, at: Date.now() } });
      void get().reload();
    });
    set({ link, mode, status: 'connected', error: null, plus: null, handoff: 'idle' });
    await get().reload();
    // Firmware+ is detected with a plain flash read, so this is safe on stock firmware
    const version = await link.plusVersion().catch(() => 0);
    link.plusVer = version;
    const installed = version >= 1;
    set({ plus: { installed, version, status: null } });
    if (installed) {
      await get().refreshPlus();
      stopPlus();
      plusTimer = window.setInterval(() => void get().refreshPlus(), 5000);
    }
  }

  return {
    page: (location.hash.slice(1) as Page) || 'dashboard',
    status: 'idle',
    mode: null,
    error: null,
    link: null,
    profiles: [],
    factory: null,
    settingsPage: null,
    settings: null,
    editProfile: 0,
    layer: 'base',
    selected: null,
    undo: [],
    redo: [],
    busy: null,
    trace: [],
    pressed: new Set(),
    seen: new Set(),
    toasts: [],
    lastNotification: null,
    preview: null,
    paletteOpen: false,
    dragging: null,
    plus: null,
    foreign: null,
    foreignReplies: null,
    receiver: null,
    blocked: null,
    counts: {},
    chatter: {},
    maxHeld: 0,
    handoff: 'idle',
    backedUp: new Set(),
    macroBlocks: [],
    macroNames: {},
    lightBlocks: [],

    setLightBlocks(changes) {
      set((st) => ({ lightBlocks: st.lightBlocks.map((b) => { const c = changes.find((x) => x.addr === b.addr); return c ? { ...b, draft: c.draft } : b; }) }));
    },
    discardLighting() { set((st) => ({ lightBlocks: st.lightBlocks.map((b) => ({ ...b, draft: b.saved })) })); },
    async applyLighting() {
      const { link, lightBlocks } = get();
      if (!link) return false;
      const changed = lightBlocks.filter((b) => diffBlocks(b.saved, b.draft).length);
      if (!changed.length) return true;
      if (!(await get().ensureBackup())) return false;
      set({ busy: 'Writing colours…' });
      try {
        for (const b of changed) {
          const written = await link.writeLighting(b.addr, b.draft);
          set((st) => ({ lightBlocks: st.lightBlocks.map((x) => (x.addr === b.addr ? { ...x, saved: written, draft: written } : x)) }));
        }
        toast({ tone: 'ok', title: 'Colours saved to the keyboard', body: 'Written and read back.' });
        return true;
      } catch (err) {
        toast({ tone: 'err', title: 'Colours not saved', body: (err as Error).message });
        return false;
      } finally {
        set({ busy: null });
      }
    },

    setMacroSlot(slot, bytes) {
      const i = Math.floor(slot / 8);
      const blocks = [...get().macroBlocks];
      const b = blocks[i];
      if (!b || bytes.length !== 0x80) return;
      const draft = new Uint8Array(b.draft);
      draft.set(bytes, (slot % 8) * 0x80);
      blocks[i] = { ...b, draft };
      set({ macroBlocks: blocks });
    },
    renameMacro(slot, name) {
      const { link } = get();
      const macroNames = { ...get().macroNames, [slot]: name };
      set({ macroNames });
      if (link) try { localStorage.setItem(`keywright-macros-${link.id}`, JSON.stringify(macroNames)); } catch { /* private mode */ }
    },
    discardMacros() { set((st) => ({ macroBlocks: st.macroBlocks.map((b) => ({ ...b, draft: b.saved })) })); },
    async applyMacros() {
      const { link, macroBlocks } = get();
      if (!link) return false;
      const changed = macroBlocks.filter((b) => diffBlocks(b.saved, b.draft).length);
      if (!changed.length) return true;
      if (!(await get().ensureBackup())) return false;
      set({ busy: 'Writing macros…' });
      try {
        for (const b of changed) {
          const written = await link.writeMacros(b.addr, b.draft);
          set((st) => ({ macroBlocks: st.macroBlocks.map((x) => (x.addr === b.addr ? { ...x, saved: written, draft: written } : x)) }));
        }
        toast({ tone: 'ok', title: 'Macros saved to the keyboard', body: 'Written and read back.' });
        return true;
      } catch (err) {
        toast({ tone: 'err', title: 'Macros not saved', body: (err as Error).message });
        return false;
      } finally {
        set({ busy: null });
      }
    },

    async ensureBackup() {
      const { link, mode, backedUp } = get();
      if (!link || mode !== 'device' || !usePrefs.getState().autoBackup || backedUp.has(link.id)) return true;
      set({ busy: 'Saving a backup first…' });
      try {
        const bytes = await link.readRange(0, 0x10000);
        await saveBackup(link.id, `${link.name} · before first change`, bytes);
        set({ backedUp: new Set([...get().backedUp, link.id]) });
        toast({ tone: 'info', title: 'Backup saved in this browser', body: 'Taken before the first change. Find it on the Device page.' });
        return true;
      } catch (err) {
        toast({ tone: 'err', title: 'Backup failed, nothing was written', body: (err as Error).message });
        return false;
      } finally {
        set({ busy: null });
      }
    },

    copyProfile(from, to) {
      const { profiles } = get();
      if (!profiles[from] || !profiles[to] || from === to) return;
      const copy = [...profiles];
      copy[to] = { ...profiles[to], draft: new Uint8Array(profiles[from].draft) };
      set((s) => ({ profiles: copy, editProfile: to, undo: [...s.undo, { profile: to, block: profiles[to].draft }].slice(-100), redo: [] }));
      toast({ tone: 'info', title: `Profile ${from + 1} copied to profile ${to + 1}`, body: 'Apply to write it to the keyboard.' });
    },

    loadDraft(profile, block) {
      const { profiles } = get();
      if (!profiles[profile]) return;
      if (!looksLikeKeymap(block)) { toast({ tone: 'err', title: 'That isn’t a key map' }); return; }
      const copy = [...profiles];
      copy[profile] = { ...profiles[profile], draft: new Uint8Array(block) };
      set((s) => ({ profiles: copy, editProfile: profile, undo: [...s.undo, { profile, block: profiles[profile].draft }].slice(-100), redo: [] }));
    },

    async switchToWireless() {
      set({ handoff: 'switching' });
      const ok = await get().plusRun(0x13, 'Switch to wireless');
      if (!ok) set({ handoff: 'idle' });
    },
    endHandoff() { set({ handoff: 'idle' }); },

    async restoreFrom(image, opts) {
      const { link } = get();
      if (!link) return false;
      if (!(await get().ensureBackup())) return false;
      const f = link.board.flash;
      set({ busy: 'Restoring…' });
      try {
        for (const p of opts.profiles) {
          const block = image.slice(f.profiles[p], f.profiles[p] + 0x400);
          if (!looksLikeKeymap(block)) throw new Error(`Profile ${p + 1} in that backup isn’t a valid key map`);
          await link.writeKeymap(f.profiles[p], block);
        }
        if (opts.settings) {
          const current = get().settingsPage;
          if (!current) throw new Error('Settings not loaded');
          // only the live half comes from the backup; the master half stays as it is on the keyboard
          const next = new Uint8Array(current);
          next.set(image.subarray(f.settings + 0x200, f.settings + 0x400), 0x200);
          await link.applySettings(next);
        }
        set({ undo: [], redo: [] });
        await get().reload();
        set((st) => ({ profiles: st.profiles.map((p) => ({ ...p, draft: p.saved })) }));
        toast({ tone: 'ok', title: 'Restored', body: 'Written and read back from the keyboard.' });
        return true;
      } catch (err) {
        toast({ tone: 'err', title: 'Restore stopped', body: (err as Error).message });
        await get().reload();
        return false;
      } finally {
        set({ busy: null });
      }
    },

    async identifyAny() {
      if (!('hid' in navigator)) {
        toast({ tone: 'err', title: 'WebHID not available', body: 'Use Chrome, Edge or Opera on a computer.' });
        return;
      }
      const picked = (await navigator.hid.requestDevice({ filters: [] })) as unknown as HidLike[];
      if (!picked.length) return;
      if (!speaksByk916(picked)) {
        const rx = receiverOf(picked);
        if (rx) set({ receiver: rx }); else set({ foreign: picked });
        return;
      }
      try {
        await get().disconnect();
        const link = await openLink(picked);
        await attach(link, 'device');
        if (!link.board.verified) {
          get().go('firmware');
          useUi.getState().set({ inspectorOpen: true });
          toast(link.echoes ? NEW_FIRMWARE : { tone: 'info', title: 'Unrecognised keyboard', body: 'It speaks the same protocol, so it opened read-only. Scan it on the Device page and save a report.' });
        }
      } catch (err) {
        const blocked = blockedBy(err, picked);
        if (blocked) { set({ status: 'idle', blocked }); return; }
        if (err instanceof UnknownReplyError) { set({ status: 'idle', foreign: picked, foreignReplies: err.samples }); return; }
        toast({ tone: 'err', title: 'Could not open it', body: (err as Error).message });
      }
    },
    closeForeign() { set({ foreign: null, foreignReplies: null }); },

    async refreshPlus() {
      const { link, plus } = get();
      if (!link || !plus?.installed) return;
      try {
        const status = await link.plusStatus();
        const prev = get().plus?.status;
        if (prev) {
          if (!prev.charger && status.charger) toast({ tone: 'ok', title: 'Charging' });
          if (prev.charger && !status.charger) toast({ tone: 'info', title: 'Charger disconnected' });
          if (status.batteryKnown && !status.charger && status.battery < 3 && prev.battery >= 3) toast({ tone: 'err', title: 'Battery low', body: 'Plug in the cable to charge.' });
        }
        set({ plus: { installed: true, version: get().plus?.version ?? 1, status } });
      } catch { /* keep the last status */ }
    },

    async plusRun(sub, label) {
      const { link } = get();
      if (!link || !get().plus?.installed) return false;
      try {
        await link.plusRun(sub);
        await new Promise((r) => setTimeout(r, 250));
        await get().refreshPlus();
        await get().reload();
        return true;
      } catch (err) {
        toast({ tone: 'err', title: `${label} failed`, body: (err as Error).message });
        return false;
      }
    },

    setDragging(dragging) { set({ dragging }); },
    setPreview(preview) { set({ preview }); },
    setPaletteOpen(paletteOpen) { set({ paletteOpen }); },

    async backup(onProgress) {
      const { link } = get();
      if (!link) return null;
      set({ busy: 'Reading flash…' });
      try {
        return await link.readRange(0, 0x10000, onProgress);
      } catch (err) {
        toast({ tone: 'err', title: 'Backup failed', body: (err as Error).message });
        return null;
      } finally {
        set({ busy: null });
      }
    },

    go(page) {
      if (location.hash.slice(1) !== page) history.replaceState(null, '', `#${page}`);
      set({ page });
    },

    async connect() {
      if (!('hid' in navigator)) {
        toast({ tone: 'err', title: 'WebHID not available', body: 'Use Chrome, Edge or Opera on a computer.' });
        return;
      }
      set({ status: 'connecting', error: null });
      let picked: HIDDevice[] = [];
      try {
        picked = await navigator.hid.requestDevice({ filters: FILTERS });
        if (!picked.length) { set({ status: get().link ? 'connected' : 'idle' }); return; }
        const rx = !speaksByk916(picked as unknown as HidLike[]) ? receiverOf(picked) : null;
        if (rx) { set({ status: get().link ? 'connected' : 'idle', receiver: rx }); return; }
        await get().disconnect();
        const link = await openLink(picked as unknown as HidLike[]);
        await attach(link, 'device');
        if (link.echoes) { get().go('firmware'); useUi.getState().set({ inspectorOpen: true }); toast(NEW_FIRMWARE); }
        else toast({ tone: 'ok', title: `${link.name} connected`, body: 'Wired · settings channel ready' });
      } catch (err) {
        const blocked = blockedBy(err, picked);
        if (blocked) { set({ status: 'idle', blocked }); return; }
        if (err instanceof UnknownReplyError) { set({ status: 'idle', foreign: picked as unknown as HidLike[], foreignReplies: err.samples }); return; }
        set({ status: 'error', error: (err as Error).message });
        toast({ tone: 'err', title: 'Could not connect', body: (err as Error).message });
        useUi.getState().set({ helpOpen: true });
      }
    },

    async autoConnect() {
      if (!('hid' in navigator) || get().link || get().status === 'connecting') return;
      const granted = (await navigator.hid.getDevices()).filter((d) => d.vendorId === 0x258a);
      if (!granted.length) return;
      set({ status: 'connecting' });
      try {
        const link = await openLink(granted as unknown as HidLike[]);
        await attach(link, 'device');
        toast({ tone: 'ok', title: `${link.name} reconnected` });
      } catch {
        set({ status: 'idle' });
      }
    },

    async deviceGone(device) {
      const { link, mode } = get();
      if (mode !== 'device' || !link?.owns(device as unknown as HidLike)) return;
      stopPlus();
      if (get().handoff === 'switching') set({ handoff: 'gone' });
      set({ plus: null, link: null, mode: null, status: 'idle', profiles: [], factory: null, settingsPage: null, settings: null, macroBlocks: [], lightBlocks: [], undo: [], redo: [], selected: null, preview: null });
      if (get().handoff !== 'gone') toast({ tone: 'info', title: 'Keyboard disconnected', body: 'Plug it back in and it will reconnect on its own.' });
    },

    async openBackup(file) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.length < 0xe000) {
        toast({ tone: 'err', title: 'Not a full backup', body: `That file is ${bytes.length.toLocaleString()} bytes; a BYK916 backup is 61,440 or 65,536.` });
        return;
      }
      await get().disconnect();
      const link = await KeyboardLink.open([createSimulatedKeyboard(bytes)]);
      await attach(link, 'sandbox');
      toast({ tone: 'info', title: 'Sandbox mode', body: `Running a simulated keyboard from ${file.name}. Changes stay in this tab.` });
    },

    async disconnect() {
      const { link } = get();
      stopPlus();
      if (link) await link.close().catch(() => {});
      set({ plus: null, link: null, mode: null, status: 'idle', profiles: [], factory: null, settingsPage: null, settings: null, macroBlocks: [], lightBlocks: [], undo: [], redo: [], selected: null });
    },

    async reload() {
      const { link } = get();
      if (!link) return;
      try {
        const [p1, p2, factory, page] = await Promise.all([
          link.readBlock(link.info.profiles[0]),
          link.readBlock(link.info.profiles[1]),
          link.readBlock(link.info.factory),
          link.readBlock(link.info.settings),
        ]);
        const prev = get().profiles;
        const keepDraft = (i: number, saved: Uint8Array) =>
          prev[i] && diffBlocks(prev[i].saved, prev[i].draft).length ? prev[i].draft : saved;
        const settings = parseSettings(page);
        // macros: keep unsaved edits, as for key maps
        const prevMacros = get().macroBlocks;
        const macroBlocks = await Promise.all((link.board.flash.macros ?? []).map(async (addr) => {
          const saved = await link.readBlock(addr);
          const old = prevMacros.find((b) => b.addr === addr);
          return { addr, saved, draft: old && diffBlocks(old.saved, old.draft).length ? old.draft : saved };
        }));
        const prevLight = get().lightBlocks;
        const f = link.board.flash;
        const lightAddrs = [...(f.palettes !== undefined ? [f.palettes] : []), ...(f.perKey ?? [])];
        const lightBlocks = [];
        for (const addr of lightAddrs) {
          const saved = await link.readBlock(addr);
          const old = prevLight.find((b) => b.addr === addr);
          lightBlocks.push({ addr, saved, draft: old && diffBlocks(old.saved, old.draft).length ? old.draft : saved });
        }
        let macroNames: Record<number, string> = {};
        try { macroNames = JSON.parse(localStorage.getItem(`keywright-macros-${link.id}`) ?? '{}'); } catch { /* none */ }
        set({
          macroBlocks,
          macroNames,
          lightBlocks,
          profiles: [
            { addr: link.info.profiles[0], saved: p1, draft: keepDraft(0, p1) },
            { addr: link.info.profiles[1], saved: p2, draft: keepDraft(1, p2) },
          ],
          factory: looksLikeKeymap(factory) ? factory : null,
          settingsPage: page,
          settings,
          editProfile: prev.length ? get().editProfile : (settings?.profile ?? 0),
        });
      } catch (err) {
        toast({ tone: 'err', title: 'Read failed', body: (err as Error).message });
      }
    },

    select(index) { set({ selected: index }); },
    setLayer(layer) { set({ layer }); },
    setEditProfile(p) { set({ editProfile: p, selected: null }); },

    assign(index, layer, action) {
      const { profiles, editProfile } = get();
      const prof = profiles[editProfile];
      if (!prof) return;
      try {
        const next = layer === 'base' ? setNormal(prof.draft, index, action) : setFn(prof.draft, index, action);
        const copy = [...profiles];
        copy[editProfile] = { ...prof, draft: next };
        set((s) => ({ profiles: copy, undo: [...s.undo, { profile: editProfile, block: prof.draft }].slice(-100), redo: [] }));
      } catch (err) {
        toast({ tone: 'err', title: 'Can’t assign that', body: (err as Error).message });
      }
    },

    resetKey(index) {
      const { factory, profiles, editProfile, layer } = get();
      const prof = profiles[editProfile];
      if (!factory || !prof) return;
      const f: KeyAssignment = decodeProfile(factory)[index];
      const action = layer === 'base' ? f.normal : (f.fn ?? { kind: 'none' as const });
      get().assign(index, layer, action);
    },

    undoEdit() {
      const { undo, profiles } = get();
      const last = undo.at(-1);
      if (!last) return;
      const copy = [...profiles];
      const cur = copy[last.profile];
      copy[last.profile] = { ...cur, draft: last.block };
      set((s) => ({ profiles: copy, undo: s.undo.slice(0, -1), redo: [...s.redo, { profile: last.profile, block: cur.draft }] }));
    },

    redoEdit() {
      const { redo, profiles } = get();
      const last = redo.at(-1);
      if (!last) return;
      const copy = [...profiles];
      const cur = copy[last.profile];
      copy[last.profile] = { ...cur, draft: last.block };
      set((s) => ({ profiles: copy, redo: s.redo.slice(0, -1), undo: [...s.undo, { profile: last.profile, block: cur.draft }] }));
    },

    discard() {
      set((s) => ({ profiles: s.profiles.map((p) => ({ ...p, draft: p.saved })), undo: [], redo: [] }));
    },

    async applyKeymap() {
      const { link, profiles, editProfile } = get();
      const prof = profiles[editProfile];
      if (!link || !prof) return;
      const changes = diffBlocks(prof.saved, prof.draft).length;
      if (!changes) return;
      if (!(await get().ensureBackup())) return;
      set({ busy: 'Writing key map…' });
      try {
        const written = await link.writeKeymap(prof.addr, prof.draft);
        const copy = [...get().profiles];
        copy[editProfile] = { ...prof, saved: written, draft: written };
        set({ profiles: copy, undo: [], redo: [] });
        toast({ tone: 'ok', title: 'Key map applied', body: `Profile ${editProfile + 1} · ${changes} byte${changes === 1 ? '' : 's'} written and verified` });
      } catch (err) {
        toast({ tone: 'err', title: 'Key map not applied', body: (err as Error).message });
      } finally {
        set({ busy: null });
      }
    },

    async applySettings(patch, label = 'Settings') {
      const { link, settingsPage } = get();
      if (!link || !settingsPage) return false;
      if (!(await get().ensureBackup())) return false;
      set({ busy: `Applying ${label.toLowerCase()}…` });
      try {
        const next = patchSettings(settingsPage, patch);
        const written = await link.applySettings(next);
        set({ settingsPage: written, settings: parseSettings(written) });
        return true;
      } catch (err) {
        toast({ tone: 'err', title: `${label} not applied`, body: (err as Error).message });
        return false;
      } finally {
        set({ busy: null });
      }
    },

    toast,
    dismiss(id) { set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })); },

    keyEvent(code, down) {
      set((s) => {
        if (down && s.pressed.has(code)) return {}; // auto-repeat
        const pressed = new Set(s.pressed);
        const seen = new Set(s.seen);
        const now = performance.now();
        if (down) {
          pressed.add(code); seen.add(code);
          // a press arriving moments after the release of the same key is switch bounce (chatter)
          const bounced = lastUp[code] !== undefined && now - lastUp[code] < CHATTER_MS;
          return {
            pressed, seen,
            counts: { ...s.counts, [code]: (s.counts[code] ?? 0) + 1 },
            chatter: bounced ? { ...s.chatter, [code]: (s.chatter[code] ?? 0) + 1 } : s.chatter,
            maxHeld: Math.max(s.maxHeld, pressed.size),
          };
        }
        lastUp[code] = now;
        pressed.delete(code);
        return { pressed, seen };
      });
    },
    resetTester() { set({ seen: new Set(), pressed: new Set(), counts: {}, chatter: {}, maxHeld: 0 }); },
  };
});

export const pendingChanges = (s: Pick<State, 'profiles' | 'editProfile'>) => {
  const p = s.profiles[s.editProfile];
  return p ? diffBlocks(p.saved, p.draft).length : 0;
};

/** Macro slots with unsaved edits. */
export const pendingMacros = (s: Pick<State, 'macroBlocks'>) => {
  let n = 0;
  s.macroBlocks.forEach((b) => { for (let k = 0; k < 8; k++) { const o = k * 0x80; for (let i = 0; i < 0x80; i++) if (b.saved[o + i] !== b.draft[o + i]) { n++; break; } } });
  return n;
};
