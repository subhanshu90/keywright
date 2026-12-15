// Backups kept in this browser: download, compare with the keyboard, restore, delete.
import { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Download, FileUp, GitCompare, Trash2, X } from 'lucide-react';
import clsx from 'clsx';
import { useStore } from '../state/store';
import { compareImages, deleteBackup, listBackups, type Comparison, type StoredBackup } from '../core/backups';
import { Button, Eyebrow, IconButton, Section, Tag } from '../ui/kit';

const when = (t: number) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function BackupsSection({ refreshKey }: { refreshKey: number }) {
  const link = useStore((s) => s.link)!;
  const [items, setItems] = useState<StoredBackup[]>([]);
  const [compare, setCompare] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const load = useCallback(() => { void listBackups(link.id).then(setItems).catch(() => setItems([])); }, [link.id]);
  useEffect(load, [load, refreshKey]);

  return (
    <Section title="Saved in this browser" right={<span className="num font-mono text-[11px] text-fg-4">{items.length}</span>}>
      {items.length === 0 ? (
        <p className="text-[12.5px] leading-relaxed text-fg-3">None yet. Full backups you take here, and the automatic one before the first change, are kept in this browser (the last 8 per keyboard).</p>
      ) : (
        <div className="flex flex-col gap-1">
          {items.map((b) => (
            <div key={b.id} className="group flex items-center gap-2 rounded-[12px] px-2 py-1.5 transition-colors hover:bg-ink/[0.04]">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{when(b.created)}</div>
                <div className="truncate text-[11.5px] text-fg-3">{b.name}</div>
              </div>
              <IconButton label="Compare with the keyboard" onClick={() => setCompare({ name: when(b.created), bytes: b.bytes })}><GitCompare size={15} /></IconButton>
              <IconButton label="Download" onClick={() => download(`byk916-${link.id.replace(':', '-')}-${new Date(b.created).toISOString().slice(0, 10)}.bin`, b.bytes)}><Download size={15} /></IconButton>
              <IconButton label="Delete" onClick={() => void deleteBackup(b.id).then(load)}><Trash2 size={15} /></IconButton>
            </div>
          ))}
        </div>
      )}
      <Button size="sm" className="mt-3" icon={<FileUp size={14} />} onClick={() => file.current?.click()}>Compare with a backup file</Button>
      <input ref={file} type="file" accept=".bin,application/octet-stream" hidden onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) setCompare({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
      }} />
      <CompareDialog target={compare} onClose={() => setCompare(null)} />
    </Section>
  );
}

function CompareDialog({ target, onClose }: { target: { name: string; bytes: Uint8Array } | null; onClose: () => void }) {
  const s = useStore();
  const link = s.link;
  const [result, setResult] = useState<Comparison | null>(null);
  const [pick, setPick] = useState({ p1: false, p2: false, settings: false });

  useEffect(() => {
    setResult(null);
    setPick({ p1: false, p2: false, settings: false });
    if (!target || !link) return;
    let alive = true;
    void s.backup(() => {}).then((now) => {
      if (alive && now) setResult(compareImages(target.bytes, now, link.board));
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const region = (name: string) => result?.regions.find((r) => r.name.startsWith(name));
  const canRestore = {
    p1: (region('Key map, profile 1')?.bytes ?? 0) > 0,
    p2: (region('Key map, profile 2')?.bytes ?? 0) > 0,
    settings: (region('Settings')?.bytes ?? 0) > 0,
  };
  const chosen = (canRestore.p1 && pick.p1) || (canRestore.p2 && pick.p2) || (canRestore.settings && pick.settings);
  const restore = async () => {
    if (!target) return;
    const ok = await s.restoreFrom(target.bytes, {
      profiles: [...(pick.p1 && canRestore.p1 ? [0 as const] : []), ...(pick.p2 && canRestore.p2 ? [1 as const] : [])],
      settings: pick.settings && canRestore.settings,
    });
    if (ok) onClose();
  };

  return (
    <Dialog.Root open={!!target} onOpenChange={(o) => !o && onClose()}>
      <AnimatePresence>
        {target && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="scrim fixed inset-0 z-[80] backdrop-blur-[3px]" />
            </Dialog.Overlay>
            <Dialog.Content asChild forceMount>
              <motion.div
                initial={{ opacity: 0, scale: 0.97, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}
                transition={{ type: 'spring', duration: 0.45, bounce: 0 }}
                className="material fixed left-1/2 top-[7vh] z-[81] flex max-h-[86vh] w-[min(620px,92vw)] -translate-x-1/2 flex-col overflow-hidden rounded-[24px]"
              >
                <div className="flex items-start justify-between px-6 pb-3 pt-6">
                  <div>
                    <Eyebrow>Compare</Eyebrow>
                    <Dialog.Title className="mt-2 text-[22px] font-semibold tracking-[-0.025em]">{target.name}</Dialog.Title>
                    <Dialog.Description className="mt-1 text-[12.5px] text-fg-3">The backup on the left, the keyboard as it is now on the right.</Dialog.Description>
                  </div>
                  <Dialog.Close asChild><IconButton label="Close"><X size={16} /></IconButton></Dialog.Close>
                </div>
                <div className="rule" />
                <div className="scroll-fade min-h-0 flex-1 overflow-y-auto px-6 py-5">
                  {!result ? (
                    <div className="py-10 text-center text-[13px] text-fg-3">Reading the keyboard…</div>
                  ) : (
                    <>
                      {!result.sameFirmware && (
                        <p className="mb-4 rounded-[12px] bg-amber/10 p-3 text-[12.5px] leading-relaxed text-fg-2">
                          The program code differs: this backup is from a different firmware build (or a different keyboard). Restoring key maps or settings across builds isn’t recommended.
                        </p>
                      )}
                      <div className="flex flex-col">
                        {result.regions.map((r) => (
                          <div key={r.name} className="flex h-9 items-center justify-between border-b border-ink/[0.06] text-[13px] last:border-0">
                            <span className="text-fg-2">{r.name}</span>
                            {r.bytes ? <Tag tone="amber">{r.bytes} bytes differ</Tag> : <span className="text-[12px] text-fg-4">Same</span>}
                          </div>
                        ))}
                      </div>
                      {result.keys.length > 0 && (
                        <>
                          <Eyebrow className="mb-2 mt-6">Keys that differ</Eyebrow>
                          <div className="flex flex-col gap-0.5">
                            {result.keys.slice(0, 40).map((k, i) => (
                              <div key={i} className="flex items-center gap-2.5 text-[12.5px]">
                                <span className="w-[86px] shrink-0 text-fg-3">P{k.profile + 1} · {k.layer === 'base' ? 'key' : 'Fn'} #{k.index}</span>
                                <span className="min-w-0 flex-1 truncate">{k.before}</span>
                                <ArrowRight size={12} className="shrink-0 text-fg-4" />
                                <span className="min-w-0 flex-1 truncate text-fg-2">{k.after}</span>
                              </div>
                            ))}
                          </div>
                        </>
                      )}
                    </>
                  )}
                </div>
                {result && (canRestore.p1 || canRestore.p2 || canRestore.settings) && (
                  <>
                    <div className="rule" />
                    <div className="flex flex-wrap items-center gap-2 px-6 py-4">
                      <span className="mr-1 text-[12.5px] text-fg-3">Restore from the backup:</span>
                      {([['p1', 'Key map 1'], ['p2', 'Key map 2'], ['settings', 'Lighting and settings']] as const).map(([id, label]) => canRestore[id] && (
                        <button key={id} onClick={() => setPick((p) => ({ ...p, [id]: !p[id] }))} aria-pressed={pick[id]}
                          className={clsx('h-8 rounded-full px-3 text-[12.5px] transition-colors', pick[id] ? 'bg-fg text-bg' : 'hair text-fg-2 hover:bg-ink/[0.05]')}>
                          {label}
                        </button>
                      ))}
                      <Button tone="primary" size="sm" className="ml-auto" disabled={!chosen} loading={!!s.busy} onClick={() => void restore()}>Restore to keyboard</Button>
                    </div>
                  </>
                )}
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}
