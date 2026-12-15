import { useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, Check, FileUp, Link2, Monitor, Share } from 'lucide-react';
import { useStore } from '../state/store';
import { useUi } from '../state/ui';
import { Button, Eyebrow, glide } from '../ui/kit';

const STEPS = [
  { n: '01', t: 'Plug in the cable', d: 'Settings travel over USB. Fn + Tab puts the keyboard in wired mode.' },
  { n: '02', t: 'Pick it in the list', d: 'Choose the keyboard when the browser asks. Next time it reconnects on its own.' },
  { n: '03', t: 'Make it yours', d: 'Every change is checked against a safe list and read back from the keyboard.' },
];

const word = {
  initial: { opacity: 0, y: '0.5em', filter: 'blur(10px)' },
  animate: { opacity: 1, y: '0em', filter: 'blur(0px)', transition: { type: 'spring', duration: 0.9, bounce: 0 } },
} as const;

function BackupButton() {
  const openBackup = useStore((s) => s.openBackup);
  const file = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button tone="ghost" size="lg" icon={<FileUp size={17} />} onClick={() => file.current?.click()}>Open a backup</Button>
      <input ref={file} type="file" accept=".bin,application/octet-stream" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void openBackup(f); e.target.value = ''; }} />
    </>
  );
}

/** Phones, Firefox and Safari can't reach USB keyboards, so offer to take the link to a browser that can. */
function NeedsComputer() {
  const [copied, setCopied] = useState(false);
  const phone = matchMedia('(hover: none) and (pointer: coarse)').matches;
  const url = location.origin + location.pathname;
  const canShare = phone && 'share' in navigator;
  const send = async () => {
    if (canShare) { await navigator.share({ title: 'Keywright', url }).catch(() => { /* closed without sharing */ }); return; }
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <motion.div variants={word} className="mt-7 [@media(max-height:780px)]:mt-5">
      <p className="flex max-w-[46ch] gap-3 text-[14px] leading-relaxed text-fg-2">
        <Monitor size={18} className="mt-0.5 shrink-0 text-fg-3" />
        <span><span className="font-medium text-fg">{phone ? 'You’ll need a computer for this.' : 'This browser can’t reach USB keyboards.'}</span> Plug the keyboard in there and open this page in Chrome, Edge, Brave or Opera.</span>
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button tone="primary" size="lg" icon={canShare ? <Share size={17} /> : copied ? <Check size={17} /> : <Link2 size={17} />} onClick={() => void send()}>
          {canShare ? 'Send the link' : copied ? 'Link copied' : 'Copy the link'}
        </Button>
        {!phone && <BackupButton />}
      </div>
    </motion.div>
  );
}

export default function Connect() {
  const connect = useStore((s) => s.connect);
  const identifyAny = useStore((s) => s.identifyAny);
  const status = useStore((s) => s.status);
  const supported = 'hid' in navigator;

  return (
    <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-10 px-[10vw] pb-[7vh] max-lg:flex-col max-lg:items-start max-lg:px-10 max-md:portrait:bottom-auto max-md:portrait:top-[calc(80px+28svh)] max-md:portrait:px-6 max-md:portrait:pb-0">
      <motion.div initial="initial" animate="animate" variants={{ animate: { transition: { staggerChildren: 0.07, delayChildren: 0.15 } } }} className="pointer-events-auto max-w-[640px] [@media(max-height:500px)]:max-w-[52vw]">
        <motion.div variants={word} className="[@media(max-height:500px)]:hidden"><Eyebrow>Configurator for BYK916 keyboards</Eyebrow></motion.div>
        <h1 className="display mt-5 text-[clamp(30px,min(6.2vw,9.4vh),84px)] max-md:portrait:mt-4 max-md:portrait:text-[clamp(34px,11.5vw,56px)]">
          {['Your', 'keyboard,'].map((w) => <motion.span key={w} variants={word} className="mr-[0.24em] inline-block">{w}</motion.span>)}
          <br />
          {['fully', 'yours.'].map((w) => <motion.span key={w} variants={word} className="mr-[0.24em] inline-block text-fg-3">{w}</motion.span>)}
        </h1>
        <motion.p variants={word} className="mt-6 max-w-[46ch] text-[15.5px] leading-relaxed text-fg-2 [@media(max-height:780px)]:mt-4 max-md:portrait:mt-4 [@media(max-height:500px)]:hidden">
          Remap every key, shape the lighting and keep a full backup. It runs in your browser; nothing leaves your computer.
        </motion.p>
        {supported ? (
          <>
            <motion.div variants={word} className="mt-9 flex flex-wrap items-center gap-3 [@media(max-height:780px)]:mt-6 [@media(max-height:500px)]:mt-4">
              <Button tone="primary" size="lg" trailing={<ArrowRight size={17} />} loading={status === 'connecting'} onClick={() => void connect()}>
                Connect keyboard
              </Button>
              <BackupButton />
            </motion.div>
            <motion.div variants={word} className="mt-5 flex flex-wrap gap-x-5 gap-y-3 text-[13px] text-fg-3 [&>button]:underline [&>button]:decoration-ink/20 [&>button]:underline-offset-4 [&>button:hover]:text-fg">
              <button onClick={() => void identifyAny()}>A different keyboard? Identify it</button>
              <button onClick={() => useUi.getState().set({ helpOpen: true })}>Keyboard not showing up?</button>
            </motion.div>
          </>
        ) : <NeedsComputer />}
      </motion.div>

      <motion.ol
        initial="initial" animate="animate" variants={{ animate: { transition: { staggerChildren: 0.08, delayChildren: 0.5 } } }}
        className="pointer-events-auto flex w-[300px] shrink-0 flex-col max-lg:w-full max-lg:flex-row max-lg:gap-6 max-lg:[@media(max-height:780px)]:hidden max-md:portrait:hidden [@media(max-height:500px)]:hidden"
      >
        {STEPS.map((s) => (
          <motion.li key={s.n} variants={{ initial: { opacity: 0, x: 12 }, animate: { opacity: 1, x: 0, transition: glide } }} className="flex gap-4 border-t border-ink/[0.08] py-4 max-lg:flex-1">
            <span className="num pt-0.5 font-mono text-[11px] text-fg-4">{s.n}</span>
            <div>
              <div className="text-[14px] font-medium">{s.t}</div>
              <div className="mt-1 text-[12.5px] leading-relaxed text-fg-3">{s.d}</div>
            </div>
          </motion.li>
        ))}
      </motion.ol>
    </div>
  );
}
