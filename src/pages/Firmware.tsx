import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { HardDriveDownload, Check, BatteryCharging, Radio, Activity, ShieldCheck, ScanSearch, TriangleAlert } from 'lucide-react';
import { useUi } from '../state/ui';
import { useStore } from '../state/store';
import { analyseFirmware, buildReport, hashCode, type DeviceReport } from '../core/identify';
import { GENERIC_ID } from '../boards';
import { Button, Eyebrow, Row, Section, Segmented, Tag, glide, item } from '../ui/kit';
import { ReportActions, ReportView } from '../ui/Report';
import { saveBackup } from '../core/backups';
import { BackupsSection } from './Backups';
import { useFinish, type Finish } from '../ui/theme';

const hex = (n: number, w = 4) => '0x' + n.toString(16).toUpperCase().padStart(w, '0');

async function sha256(bytes: Uint8Array) {
  const d = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function DeviceInspector() {
  const s = useStore();
  const link = s.link!;
  const finish = useFinish((f) => f.finish);
  const setFinish = useFinish((f) => f.setFinish);
  const [progress, setProgress] = useState<number | null>(null);
  const [last, setLast] = useState<{ name: string; hash: string } | null>(null);
  const [scan, setScan] = useState<number | null>(null);
  const [saved, setSaved] = useState(0);
  const [report, setReport] = useState<DeviceReport | null>(null);
  const board = link.board;
  const plus = s.plus;

  const identify = async () => {
    setScan(0);
    const bytes = await s.backup(setScan);
    setScan(null);
    if (!bytes) return;
    const firmware = analyseFirmware(bytes, { settings: board.flash.settings, factory: board.flash.factory });
    firmware.codeHash = await hashCode(bytes);
    const replies = link.echoes ? await link.sampleReplies() : null;
    setReport(buildReport(link.devices, { profile: board.id === GENERIC_ID ? null : board.id, firmware, replies }));
  };

  const backup = async () => {
    setProgress(0);
    const bytes = await s.backup(setProgress);
    setProgress(null);
    if (!bytes) return;
    const hash = await sha256(bytes);
    const name = `byk916-${link.id.replace(':', '-')}-${new Date().toISOString().slice(0, 10)}.bin`;
    const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    setLast({ name, hash });
    if (s.mode === 'device') await saveBackup(link.id, `${link.name} · saved by hand`, bytes).then(() => setSaved((n) => n + 1)).catch(() => {});
    s.toast({ tone: 'ok', title: 'Backup saved', body: `${name} · 64 KB, also kept in this browser` });
  };

  return (
    <div className="scroll-fade flex min-h-0 flex-1 flex-col overflow-y-auto">
      <motion.div variants={item} className="px-6 pb-5 pt-7">
        <div className="flex items-center justify-between">
          <Eyebrow>{s.mode === 'sandbox' ? 'Simulated keyboard' : 'Connected keyboard'}</Eyebrow>
          {link.info.verified ? <Tag tone="mint"><ShieldCheck size={11} /> Verified</Tag> : <Tag tone="amber">Read-only</Tag>}
        </div>
        <h2 className="mt-3 text-[30px] font-semibold tracking-[-0.035em]">{link.name}</h2>
        {board.maker !== 'Unknown' && <p className="mt-1 text-[13px] text-fg-3">{board.maker}{board.models?.length ? ` · ${board.models.join(', ')}` : ''}</p>}
        {!board.verified && (
          <div className="mt-4 flex gap-2.5 rounded-[14px] bg-amber/10 p-3.5 text-[12.5px] leading-relaxed text-fg-2">
            <TriangleAlert size={15} className="mt-0.5 shrink-0 text-amber" />
            <span>{board.id === GENERIC_ID
              ? 'This keyboard isn’t in the app yet, so everything is read-only. Scan it below and save the report; docs/BOARDS.md explains how to add it.'
              : 'This keyboard runs a firmware version the app hasn’t been tested with, so everything is read-only. Scan it below and send the report so support can be added.'}</span>
          </div>
        )}
      </motion.div>

      <Section className="!pt-0">
        <div className="divide-hair">
          <Row label="Controller">{board.chip.vendor} {board.chip.part ?? board.chip.family}</Row>
          <Row label="USB ID"><span className="font-mono text-[12.5px]">{link.id}</span></Row>
          <Row label="Connection">{s.mode === 'sandbox' ? 'Simulated' : 'USB, wired'}</Row>
          <Row label="Profiles"><span className="font-mono text-[12.5px]">{link.info.profiles.map((p) => hex(p)).join(' · ')}</span></Row>
          <Row label="Factory map"><span className="font-mono text-[12.5px]">{hex(link.info.factory)}</span></Row>
          <Row label="Colourway" hint="How the 3D model looks">
            <Segmented size="sm" label="Keyboard colourway" value={finish} onChange={(v) => setFinish(v as Finish)} items={[{ value: 'white', label: 'White' }, { value: 'black', label: 'Black' }]} />
          </Row>
        </div>
      </Section>
      <div className="rule mx-6" />

      <Section title="Backup">
        <p className="text-[12.5px] leading-relaxed text-fg-3">
          Reads all 64 KB of flash, boot loader included, and saves it to your computer. It’s what makes recovery possible, so keep a fresh one before big changes.
        </p>
        <Button tone="primary" className="mt-4 w-full" icon={<HardDriveDownload size={16} />} loading={progress !== null} onClick={() => void backup()}>
          {progress !== null ? `Reading flash… ${Math.round(progress * 100)}%` : 'Save full backup'}
        </Button>
        <AnimatePresence>
          {progress !== null && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-3 h-1 overflow-hidden rounded-full bg-ink/[0.08]">
              <motion.div className="h-full rounded-full bg-fg" animate={{ width: `${Math.round(progress * 100)}%` }} transition={{ ease: 'easeOut', duration: 0.15 }} />
            </motion.div>
          )}
          {last && progress === null && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={glide} className="mt-3 flex gap-2.5 rounded-[12px] bg-mint/[0.08] p-3 text-[12px]">
              <Check size={14} className="mt-0.5 shrink-0 text-mint" />
              <div className="min-w-0">
                <div className="truncate font-medium text-fg">{last.name}</div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-fg-3" title={last.hash}>SHA-256 {last.hash}</div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </Section>
      <div className="rule mx-6" />

      <BackupsSection refreshKey={saved} />
      <div className="rule mx-6" />

      <Section title="Identify" right={report ? <Tag tone="mint">Scanned</Tag> : undefined}>
        <p className="text-[12.5px] leading-relaxed text-fg-3">
          Reads the keyboard’s memory (nothing is written) and lists what it is: the names and USB ids built into its firmware, its chip, key maps and interfaces.
        </p>
        {!report && (
          <Button className="mt-4 w-full" icon={<ScanSearch size={16} />} loading={scan !== null} onClick={() => void identify()}>
            {scan !== null ? `Scanning… ${Math.round(scan * 100)}%` : 'Scan this keyboard'}
          </Button>
        )}
        {report && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={glide} className="mt-4 flex flex-col gap-4">
            <ReportView report={report} />
            <ReportActions report={report} />
          </motion.div>
        )}
      </Section>
      <div className="rule mx-6" />

      <Section title="Firmware+" right={plus?.installed ? <Tag tone="mint">Installed</Tag> : <Tag>Not installed</Tag>}>
        {plus?.installed && plus.status && (
          <div className="divide-hair mb-4">
            <Row label="Battery" hint="0-15 from the wireless chip">{plus.status.batteryKnown ? `${plus.status.battery} / 15` : 'Not reported while wired'}</Row>
            <Row label="Charger">{plus.status.charger ? 'Connected' : 'Not connected'}</Row>
            <Row label="Wireless link">{plus.status.linkState}</Row>
            <Row label="Fn lock">{plus.status.fnLock ? 'On' : 'Off'}</Row>
            <Row label="Backlight">{plus.status.backlightOff ? 'Off' : 'On'}</Row>
            <Row label="Commands run" hint="accepted / rejected"><span className="font-mono text-[12px]">{plus.status.counters.accepted} / {plus.status.counters.rejected}</span></Row>
          </div>
        )}
        <div className="flex flex-col gap-3.5">
          {[
            { icon: BatteryCharging, t: 'Battery and charging', d: 'The live level from the wireless chip.' },
            { icon: Radio, t: 'Controls', d: 'Backlight, Fn lock and switching to wireless from here.' },
            { icon: Activity, t: 'Live status', d: 'Mode, Fn lock and charging, read every few seconds.' },
          ].map(({ icon: I, t, d }) => (
            <div key={t} className="flex gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-ink/[0.07] text-fg-2"><I size={15} /></span>
              <div>
                <div className="text-[13.5px] font-medium">{t}</div>
                <div className="text-[12px] leading-relaxed text-fg-3">{d}</div>
              </div>
            </div>
          ))}
        </div>
        {!plus?.installed && (
          <div className="mt-4">
            <p className="text-[12px] leading-relaxed text-fg-3">A small experimental add-on (449 bytes) for the keyboard’s own firmware. The app builds it from your keyboard and walks you through installing it. You can take it out again.</p>
            {s.link?.board.firmwarePlus
              ? <Button className="mt-4 w-full" onClick={() => useUi.getState().set({ plusGuide: 'install' })}>Install Firmware+</Button>
              : <p className="mt-3 text-[12px] text-fg-3">Not available for this keyboard yet.</p>}
          </div>
        )}
        {plus?.installed && s.link?.board.firmwarePlus && (
          <Button size="sm" tone="ghost" className="mt-4" onClick={() => useUi.getState().set({ plusGuide: 'remove' })}>Remove Firmware+…</Button>
        )}
      </Section>
      <div className="rule mx-6" />

      <Section title="Protocol log" right={<span className="num font-mono text-[11px] text-fg-4">{s.trace.length}</span>}>
        <div className="well max-h-[260px] overflow-y-auto rounded-[12px] p-3 font-mono text-[11px] leading-[1.7]">
          {s.trace.length === 0 && <div className="text-fg-4">Waiting for traffic…</div>}
          {s.trace.slice(0, 120).map((t, i) => (
            <div key={t.at + '-' + i} className="flex gap-3 whitespace-nowrap">
              <span className="text-fg-4">{new Date(t.at).toLocaleTimeString([], { hour12: false })}</span>
              <span className={t.dir === 'write' ? 'text-amber' : 'text-fg-2'}>{t.dir === 'write' ? 'SET' : 'GET'} {hex(t.cmd, 2)}</span>
              <span className="text-fg-2">{hex(t.addr)}</span>
              <span className={t.ok ? 'truncate text-fg-3' : 'truncate text-rose'}>{t.note}</span>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
