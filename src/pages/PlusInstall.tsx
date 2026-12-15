// The Firmware+ guide: prepare, build the file from this keyboard, write it with sinowisp, restart, check.
// The app never writes firmware itself. It builds the file locally, then steps aside while the tool runs.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BatteryFull, Cable, Check, CircleAlert, Copy, Download, ExternalLink, FlaskConical, Plug, Unplug } from 'lucide-react';
import clsx from 'clsx';
import { useStore } from '../state/store';
import { useUi } from '../state/ui';
import { applyPatch, patchState, sha256, toIspForm } from '../core/plusPatch';
import { saveBackup } from '../core/backups';
import { isMac } from '../core/platform';
import { Sheet } from '../ui/Dialogs';
import { Button, Tag, glide } from '../ui/kit';

const SINOWISP = 'https://github.com/carlossless/sinowisp/releases';
const RESTART_SECONDS = 20;
const isWindows = typeof navigator !== 'undefined' && /Win/i.test(navigator.platform ?? '');

type Step = 'prepare' | 'build' | 'write' | 'restart' | 'done';
const STEPS: { id: Step; label: string }[] = [
  { id: 'prepare', label: 'Prepare' }, { id: 'build', label: 'Build' }, { id: 'write', label: 'Write' }, { id: 'restart', label: 'Restart' }, { id: 'done', label: 'Check' },
];

interface Built { target: string; targetData: Uint8Array; spare: string; spareData: Uint8Array; hash: string; saved: { target: boolean; spare: boolean } }

const download = (data: Uint8Array, name: string) => {
  const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

export function PlusInstall() {
  const mode = useUi((u) => u.plusGuide);
  const setUi = useUi((u) => u.set);
  const [step, setStep] = useState<Step>('prepare');
  const [built, setBuilt] = useState<Built | null>(null);
  const [device, setDevice] = useState('portronics-hydra10');
  useEffect(() => { if (mode) { setStep('prepare'); setBuilt(null); } }, [mode]);
  // once the write has started, closing by accident would lose the instructions
  const locked = step === 'write' || step === 'restart';
  const leave = () => setUi({ plusGuide: null });
  const removing = mode === 'remove';
  const at = STEPS.findIndex((x) => x.id === step);
  return (
    <Sheet open={!!mode} onClose={leave} locked={locked} width={600} title={removing ? 'Remove Firmware+' : 'Install Firmware+'} description={removing ? 'Puts your keyboard’s original firmware back' : 'Experimental, and you can take it out again'}>
      <ol className="mb-6 mt-1 flex items-center gap-2" aria-label="Steps">
        {STEPS.map((x, i) => (
          <li key={x.id} aria-current={i === at ? 'step' : undefined} className="flex flex-1 flex-col gap-1.5">
            <span className="h-1 overflow-hidden rounded-full bg-ink/[0.08]"><motion.span className="block h-full rounded-full bg-fg" initial={false} animate={{ width: i < at ? '100%' : i === at ? '50%' : '0%' }} transition={glide} /></span>
            <span className={clsx('text-[11.5px]', i === at ? 'font-medium text-fg' : 'text-fg-4')}>{x.label}</span>
          </li>
        ))}
      </ol>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={step} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8, transition: { duration: 0.12 } }} transition={glide}>
          {step === 'prepare' && <Prepare removing={removing} onNext={() => setStep('build')} />}
          {step === 'build' && <Build removing={removing} built={built} setBuilt={setBuilt} onDevice={setDevice} onNext={() => { void useStore.getState().disconnect(); setStep('write'); }} />}
          {step === 'write' && built && <Write built={built} device={device} onLeave={leave} onNext={() => setStep('restart')} />}
          {step === 'restart' && built && <Restart built={built} device={device} onDone={() => setStep('done')} />}
          {step === 'done' && <Done removing={removing} onRetry={() => setStep('write')} onClose={leave} />}
        </motion.div>
      </AnimatePresence>
    </Sheet>
  );
}

// ---------------------------------------------------------------- steps

function Tick({ icon, title, body, on, onChange }: { icon: ReactNode; title: string; body: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="checkbox" aria-checked={on} onClick={() => onChange(!on)}
      className={clsx('flex w-full items-start gap-3.5 rounded-[16px] px-4 py-3.5 text-left transition-[background-color,box-shadow]', on ? 'bg-ink/[0.06] shadow-[inset_0_0_0_1px_rgb(var(--ink-rgb)/0.14)]' : 'hair hover:bg-ink/[0.03]')}>
      <span className="mt-0.5 text-fg-2">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-medium">{title}</span>
        <span className="mt-0.5 block text-[12.5px] leading-relaxed text-fg-3">{body}</span>
      </span>
      <span className={clsx('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-[7px] transition-colors', on ? 'bg-fg text-bg' : 'shadow-[inset_0_0_0_1.5px_rgb(var(--ink-rgb)/0.25)]')}>{on && <Check size={13} strokeWidth={3} />}</span>
    </button>
  );
}

function Prepare({ removing, onNext }: { removing: boolean; onNext: () => void }) {
  const [ok, setOk] = useState([false, false, false]);
  const set = (i: number) => (v: boolean) => setOk((o) => o.map((x, j) => (j === i ? v : x)));
  return (
    <div>
      <div className="flex flex-col gap-2">
        <Tick icon={<BatteryFull size={17} />} title="Battery switch off" body="Turn off the switch on the keyboard so it runs from the cable alone. Unplugging it later then restarts it completely." on={ok[0]} onChange={set(0)} />
        <Tick icon={<Cable size={17} />} title="Cable straight into this computer" body="No hub or dock in between. Keep it plugged in until this guide tells you to unplug it." on={ok[1]} onChange={set(1)} />
        <Tick icon={<FlaskConical size={17} />} title={removing ? 'I know this rewrites the firmware' : 'I know this is experimental'}
          body={removing ? 'Your settings, key maps and macros stay as they are. If something goes wrong, the file you save next puts things back.' : 'It has run on one Hydra 10 so far. If something goes wrong, the copy of your original firmware you save next puts it back, but some failures can need special hardware to repair.'} on={ok[2]} onChange={set(2)} />
      </div>
      <p className="mt-4 text-[12.5px] leading-relaxed text-fg-3">Use another keyboard or your mouse for the steps that follow. You’ll also need <a className="text-fg-2 underline decoration-ink/25 underline-offset-4" href={SINOWISP} target="_blank" rel="noreferrer">sinowisp</a>, a free command-line tool.</p>
      <div className="mt-5 flex justify-end"><Button tone="primary" disabled={!ok.every(Boolean)} onClick={onNext}>Continue</Button></div>
    </div>
  );
}

function Build({ removing, built, setBuilt, onDevice, onNext }: { removing: boolean; built: Built | null; setBuilt: (b: Built) => void; onDevice: (d: string) => void; onNext: () => void }) {
  const s = useStore();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const build = async () => {
    if (!s.link) return;
    setError(null); setProgress(0);
    const image = await s.backup(setProgress);
    setProgress(null);
    if (!image) { setError('The keyboard couldn’t be read. Check the cable and try again.'); return; }
    try {
      const isp = toIspForm(image);
      if (patchState(isp) === 'unknown') throw new Error('This keyboard runs a different firmware version, so Firmware+ can’t be built for it. Nothing was changed.');
      const stock = applyPatch(isp, 'stock');
      const plus = applyPatch(isp, 'patched');
      await saveBackup(s.link.id, `${s.link.name} · before ${removing ? 'removing' : 'installing'} Firmware+`, image).catch(() => { /* the two files below are the real safety net */ });
      const day = new Date().toISOString().slice(0, 10);
      const slug = s.link.board.id;
      onDevice(s.link.board.firmwarePlus?.sinowisp ?? 'portronics-hydra10');
      const original = { name: `${slug}-original-${day}.bin`, data: stock };
      const added = { name: `${slug}-firmware-plus-${day}.bin`, data: plus };
      const [t, sp] = removing ? [original, added] : [added, original];
      setBuilt({ target: t.name, targetData: t.data, spare: sp.name, spareData: sp.data, hash: await sha256(t.data), saved: { target: false, spare: false } });
    } catch (err) { setError((err as Error).message); }
  };
  const files = built && [
    { key: 'spare' as const, name: built.spare, data: built.spareData, what: removing ? 'Firmware+, to put it back if removing fails' : 'Your original firmware. Keep it somewhere safe' },
    { key: 'target' as const, name: built.target, data: built.targetData, what: removing ? 'Your original firmware, to write next' : 'Firmware+ built for your keyboard, to write next' },
  ];
  return (
    <div>
      <p className="text-[13.5px] leading-relaxed text-fg-2">The app reads your keyboard’s firmware and builds the new file from it, here on your computer. Nothing is uploaded, and nothing is written to the keyboard yet.</p>
      {!built && (
        <Button className="mt-4 w-full" loading={progress !== null} onClick={() => void build()}>{progress !== null ? `Reading… ${Math.round(progress * 100)}%` : 'Read the keyboard and build the files'}</Button>
      )}
      {error && <p className="mt-3 flex gap-2 rounded-[12px] bg-rose/10 px-3 py-2.5 text-[12.5px] leading-relaxed text-rose"><CircleAlert size={15} className="mt-0.5 shrink-0" />{error}</p>}
      {files && built && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={glide} className="mt-4 flex flex-col gap-2">
          {files.map((f) => (
            <div key={f.key} className="hair flex items-center gap-3 rounded-[16px] px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-[12.5px]">{f.name}</div>
                <div className="mt-0.5 text-[12px] text-fg-3">{f.what}</div>
              </div>
              <Button size="sm" tone={built.saved[f.key] ? 'ghost' : 'secondary'} icon={built.saved[f.key] ? <Check size={14} /> : <Download size={14} />} onClick={() => { download(f.data, f.name); setBuilt({ ...built, saved: { ...built.saved, [f.key]: true } }); }}>
                {built.saved[f.key] ? 'Saved' : 'Save'}
              </Button>
            </div>
          ))}
          <p className="mt-1 truncate font-mono text-[11px] text-fg-4" title={built.hash}>SHA-256 {built.hash}</p>
        </motion.div>
      )}
      {s.mode === 'sandbox' && <p className="mt-3 text-[12px] text-amber">This is a simulated keyboard, so the files come from its backup, not a real one.</p>}
      <div className="mt-5 flex items-center justify-between gap-3">
        <span className="text-[12px] text-fg-3">{built && !(built.saved.target && built.saved.spare) ? 'Save both files to continue' : ''}</span>
        <Button tone="primary" disabled={!built || !built.saved.target || !built.saved.spare} onClick={onNext}>Continue</Button>
      </div>
    </div>
  );
}

const command = (device: string, file: string) => `${isWindows ? '.\\sinowisp.exe' : './sinowisp'} write -d ${device} --format bin ${file}`;

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="well flex items-center gap-2 rounded-[14px] py-2 pl-4 pr-2">
      <code className="min-w-0 flex-1 break-all py-1 font-mono text-[12px] leading-relaxed">{text}</code>
      <Button size="sm" tone="ghost" icon={copied ? <Check size={14} /> : <Copy size={14} />} onClick={() => { void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }); }}>{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  );
}

function Recovery({ built, device }: { built: Built; device: string }) {
  return (
    <details className="group mt-4 rounded-[14px] bg-ink/[0.03] px-4 py-3 text-[12.5px] leading-relaxed text-fg-3">
      <summary className="cursor-pointer text-fg-2">Something went wrong?</summary>
      <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-4">
        <li><span className="text-fg-2">An error before “Writing”:</span> nothing was changed. Check the cable and run the command again.</li>
        <li><span className="text-fg-2">An error while writing or verifying:</span> leave the keyboard plugged in and run the same command again. The part that accepts new firmware isn’t touched by the write.</li>
        <li><span className="text-fg-2">To undo everything,</span> run the command with the other file:<div className="mt-1.5"><Command text={command(device, built.spare)} /></div></li>
      </ul>
    </details>
  );
}

function Write({ built, device, onNext, onLeave }: { built: Built; device: string; onNext: () => void; onLeave: () => void }) {
  return (
    <div>
      <ol className="flex flex-col gap-4 text-[13.5px] leading-relaxed">
        <li className="flex gap-3"><Num n={1} /><div className="min-w-0 flex-1">Download sinowisp and put it in the same folder as the two files you saved.
          <div className="mt-2"><a href={SINOWISP} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-medium shadow-[inset_0_0_0_1px_rgb(var(--ink-rgb)/0.14)] hover:bg-ink/[0.05]">sinowisp downloads <ExternalLink size={13} /></a></div></div></li>
        <li className="flex gap-3"><Num n={2} /><div className="min-w-0 flex-1">Open a {isWindows ? 'PowerShell' : isMac() ? 'Terminal' : 'terminal'} window in that folder and run:
          <div className="mt-2"><Command text={command(device, built.target)} /></div></div></li>
        <li className="flex gap-3"><Num n={3} /><div className="min-w-0 flex-1">Wait until it says <span className="font-medium">“Successfully wrote 61440 bytes”</span>.</div></li>
      </ol>
      <div className="mt-5 rounded-[16px] bg-amber/[0.08] px-4 py-3 text-[12.5px] leading-relaxed text-fg-2">
        The keyboard stops typing while this runs, and it may stay quiet afterwards with its lights on or off. That’s normal. Don’t unplug it or close the window until you see the success message.
      </div>
      <Recovery built={built} device={device} />
      <div className="mt-5 flex justify-between gap-3"><Button tone="ghost" onClick={onLeave}>I haven’t run it, stop here</Button><Button tone="primary" onClick={onNext}>It says “Successfully wrote”</Button></div>
    </div>
  );
}

function Num({ n }: { n: number }) {
  return <span className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] font-mono text-[11px] text-fg-2">{n}</span>;
}

/** Unplug, wait for the keyboard to power down fully, plug back in, and wait for it to reappear. */
function Restart({ built, device, onDone }: { built: Built; device: string; onDone: () => void }) {
  const [phase, setPhase] = useState<'unplug' | 'wait' | 'plug'>('unplug');
  const [left, setLeft] = useState(RESTART_SECONDS);
  const [slow, setSlow] = useState(false);
  const link = useStore((s) => s.link);
  const plus = useStore((s) => s.plus);
  const connect = useStore((s) => s.connect);
  const finished = useRef(false);

  useEffect(() => {
    if (phase !== 'wait') return;
    const end = Date.now() + RESTART_SECONDS * 1000;
    const t = window.setInterval(() => {
      const n = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft(n);
      if (n === 0) { window.clearInterval(t); setPhase('plug'); }
    }, 200);
    return () => window.clearInterval(t);
  }, [phase]);

  // the app reconnects by itself when the keyboard comes back
  useEffect(() => {
    if (phase !== 'plug') return;
    const t = window.setTimeout(() => setSlow(true), 12_000);
    return () => window.clearTimeout(t);
  }, [phase]);
  useEffect(() => {
    if (phase === 'plug' && link && plus && !finished.current) { finished.current = true; onDone(); }
  }, [phase, link, plus, onDone]);

  const R = 52;
  const C = 2 * Math.PI * R;
  return (
    <div className="flex flex-col items-center text-center">
      <div className="relative flex size-36 items-center justify-center">
        <svg width="144" height="144" viewBox="0 0 144 144" className="absolute inset-0 -rotate-90" aria-hidden>
          <circle cx="72" cy="72" r={R} fill="none" stroke="rgb(var(--ink-rgb) / 0.08)" strokeWidth="3" />
          {phase === 'wait' && <motion.circle cx="72" cy="72" r={R} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeDasharray={C} animate={{ strokeDashoffset: C * (left / RESTART_SECONDS) }} transition={{ duration: 0.3, ease: 'linear' }} />}
          {phase === 'plug' && <motion.circle cx="72" cy="72" r={R} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${C * 0.22} ${C}`} animate={{ rotate: 360 }} style={{ transformOrigin: '72px 72px' }} transition={{ duration: 1.6, repeat: Infinity, ease: 'linear' }} />}
        </svg>
        {phase === 'unplug' && <Unplug size={34} strokeWidth={1.5} />}
        {phase === 'wait' && <span className="num text-[40px] font-semibold tracking-[-0.04em]" aria-live="polite">{left}</span>}
        {phase === 'plug' && <Plug size={34} strokeWidth={1.5} />}
      </div>
      <h3 className="mt-5 text-[20px] font-semibold tracking-[-0.02em]">
        {phase === 'unplug' ? 'Unplug the cable' : phase === 'wait' ? 'Leave it unplugged' : 'Plug it back in'}
      </h3>
      <p className="mt-2 max-w-[400px] text-[13.5px] leading-relaxed text-fg-2">
        {phase === 'unplug' && 'The new firmware is in. The keyboard needs to lose power completely before it starts.'}
        {phase === 'wait' && 'It’s powering down. Leave the battery switch off.'}
        {phase === 'plug' && 'The app connects to it by itself. The lights come back first.'}
      </p>
      {phase === 'unplug' && <Button tone="primary" className="mt-6" onClick={() => setPhase('wait')}>It’s unplugged</Button>}
      {phase === 'plug' && slow && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-6 w-full text-left">
          <p className="text-center text-[12.5px] text-fg-3">Not back yet? Try another USB port, or unplug it for another 20 seconds. If the browser forgot the keyboard, choose it again:</p>
          <div className="mt-3 flex justify-center gap-2"><Button size="sm" onClick={() => void connect()}>Choose keyboard</Button><Button size="sm" tone="ghost" onClick={() => { setPhase('unplug'); setSlow(false); setLeft(RESTART_SECONDS); }}>Unplug again</Button></div>
          <Recovery built={built} device={device} />
        </motion.div>
      )}
    </div>
  );
}

function Done({ removing, onRetry, onClose }: { removing: boolean; onRetry: () => void; onClose: () => void }) {
  const plus = useStore((s) => s.plus);
  const ok = removing ? !plus?.installed : !!plus?.installed;
  return (
    <div className="flex flex-col items-center py-2 text-center">
      <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', duration: 0.5, bounce: 0.2 }}
        className={clsx('flex size-16 items-center justify-center rounded-full', ok ? 'bg-mint/15 text-mint' : 'bg-amber/15 text-amber')}>{ok ? <Check size={28} /> : <CircleAlert size={28} />}</motion.span>
      <h3 className="mt-5 text-[20px] font-semibold tracking-[-0.02em]">
        {ok ? (removing ? 'Original firmware is back' : 'Firmware+ is running') : (removing ? 'Firmware+ is still there' : 'The keyboard is back, without Firmware+')}
      </h3>
      <p className="mt-2 max-w-[420px] text-[13.5px] leading-relaxed text-fg-2">
        {ok
          ? (removing ? 'Everything works as it did before.' : 'Live status, the backlight and Fn lock switches are now on the Overview page.')
          : 'The write probably didn’t finish. Your keyboard is fine; run the command again.'}
      </p>
      {ok && <p className="mt-3 text-[12.5px] text-fg-3">You can turn the battery switch back on.</p>}
      {ok && !removing && plus?.version ? <Tag className="mt-4" tone="mint">Version {plus.version}</Tag> : null}
      <div className="mt-6 flex gap-2">
        {!ok && <Button tone="ghost" onClick={onRetry}>Back to the command</Button>}
        <Button tone="primary" onClick={onClose}>Done</Button>
      </div>
    </div>
  );
}
