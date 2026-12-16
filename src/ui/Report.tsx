// Identification report: what a keyboard is, shown readably, with copy and save for contributors.
import { useMemo } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'motion/react';
import { Copy, Download, X } from 'lucide-react';
import { useStore } from '../state/store';
import { buildReport, type DeviceReport } from '../core/identify';
import { REPO_URL } from '../config';
import { findBoard } from '../boards';
import { Button, Eyebrow, IconButton, Row, Tag } from './kit';

const mono = 'font-mono text-[12px]';

export function ReportView({ report }: { report: DeviceReport }) {
  const fw = report.firmware;
  return (
    <div className="flex flex-col gap-5">
      <div className="divide-hair">
        <Row label="Product name">{report.device.name}</Row>
        <Row label="USB id"><span className={mono}>{report.device.vendorId.slice(2)}:{report.device.productId.slice(2)}</span></Row>
        <Row label="USB vendor">{report.device.vendor ?? 'Not in the list'}</Row>
        <Row label="Profile in the app">{report.device.matchedProfile ?? <Tag tone="amber">None yet</Tag>}</Row>
        <Row label="Protocol">{report.device.protocol === 'byk916' ? 'BYK916 vendor reports' : <Tag tone="rose">Not supported</Tag>}</Row>
      </div>

      {fw && (
        <div>
          <Eyebrow className="mb-2">Firmware</Eyebrow>
          <p className="mb-2 text-[12.5px] leading-relaxed text-fg-2">{fw.chipGuess}</p>
          <div className="divide-hair">
            {fw.strings.length > 0 && <Row label="Names inside the firmware">{fw.strings.map((s) => s.text).join(' · ')}</Row>}
            {fw.usbDescriptors.map((d) => (
              <Row key={d.offset} label={`USB id at ${d.offset}`} hint={d.vendor ?? undefined}>
                <span className={mono}>{d.vendorId.slice(2)}:{d.productId.slice(2)}</span>
              </Row>
            ))}
            <Row label="Key maps"><span className={mono}>{fw.keymaps.join(' ') || 'none found'}</span></Row>
            <Row label="Settings page">{fw.settings ? (fw.settings.valid ? `valid at ${fw.settings.at}` : `not recognised at ${fw.settings.at}`) : 'n/a'}</Row>
            <Row label="Boot loader">{fw.bootloader.present ? `present at ${fw.bootloader.at}` : 'not found'}</Row>
            {fw.matrix && <Row label="Key matrix">{fw.matrix.keys} keys · rows {fw.matrix.rows.join(',')} · {fw.matrix.columns} columns</Row>}
            {fw.codeHash && <Row label="Firmware fingerprint"><span className={mono} title={fw.codeHash}>{fw.codeHash.slice(0, 16)}…</span></Row>}
          </div>
        </div>
      )}

      <div>
        <Eyebrow className="mb-2">USB interfaces</Eyebrow>
        <div className="flex flex-col gap-2">
          {report.interfaces.map((itf, i) => itf.collections.map((c, j) => (
            <div key={`${i}-${j}`} className="well rounded-[12px] px-3 py-2.5">
              <div className="text-[12.5px] font-medium">{c.name}</div>
              <div className={`${mono} mt-1 text-fg-3`}>
                {[...c.input.map((r) => `in #${r.id} ${r.bytes} B`), ...c.output.map((r) => `out #${r.id} ${r.bytes} B`), ...c.feature.map((r) => `feature #${r.id} ${r.bytes} B`)].join(' · ') || 'no reports'}
              </div>
            </div>
          )))}
        </div>
      </div>

      {report.replies && (
        <div>
          <Eyebrow className="mb-2">How it answers</Eyebrow>
          <div className="flex flex-col gap-2">
            {report.replies.map((r, i) => (
              <div key={i} className="well rounded-[12px] px-3 py-2.5">
                <div className="text-[12.5px] font-medium">Read {r.address}{r.waitMs ? ` after ${r.waitMs} ms` : ''}</div>
                {r.replies.map((x, j) => <div key={j} className={`${mono} mt-1 break-words text-fg-3 [font-variant-ligatures:none]`}>{x}</div>)}
              </div>
            ))}
          </div>
        </div>
      )}

      {report.notes.length > 0 && <ul className="list-disc pl-4 text-[12px] leading-relaxed text-fg-3">{report.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </div>
  );
}

export function ReportActions({ report }: { report: DeviceReport }) {
  const toast = useStore((s) => s.toast);
  const json = JSON.stringify(report, null, 2);
  const name = `keyboard-report-${report.device.vendorId.slice(2)}-${report.device.productId.slice(2)}.json`.toLowerCase();
  return (
    <div className="flex gap-2">
      <Button size="sm" icon={<Copy size={14} />} onClick={() => void navigator.clipboard.writeText(json).then(() => toast({ tone: 'ok', title: 'Report copied' }))}>Copy report</Button>
      <Button size="sm" icon={<Download size={14} />} onClick={() => {
        const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
        Object.assign(document.createElement('a'), { href: url, download: name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      }}>Save report</Button>
      {REPO_URL && <a href={`${REPO_URL}/issues/new?template=new-keyboard.yml`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-full px-3 text-[12.5px] font-medium text-fg-2 hover:bg-ink/[0.06] hover:text-fg">Request support</a>}
    </div>
  );
}

/** Shown when the picked device can't be read: everything the browser can tell us about it. */
export function ForeignDialog() {
  const foreign = useStore((s) => s.foreign);
  const close = useStore((s) => s.closeForeign);
  const replies = useStore((s) => s.foreignReplies);
  const report = useMemo(() => (foreign ? buildReport(foreign, { replies, profile: findBoard(foreign[0].vendorId, foreign[0].productId)?.id }) : null), [foreign, replies]);
  return (
    <Dialog.Root open={!!foreign} onOpenChange={(o) => !o && close()}>
      <AnimatePresence>
        {report && (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="scrim fixed inset-0 z-[80] backdrop-blur-[3px]" />
            </Dialog.Overlay>
            <Dialog.Content asChild forceMount>
              <motion.div
                initial={{ opacity: 0, scale: 0.97, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.12 } }}
                transition={{ type: 'spring', duration: 0.45, bounce: 0 }}
                className="material fixed left-1/2 top-[8vh] z-[81] flex max-h-[84vh] w-[min(560px,92vw)] -translate-x-1/2 flex-col overflow-hidden rounded-[24px]"
              >
                <div className="flex items-start justify-between px-6 pb-4 pt-6">
                  <div>
                    <Eyebrow>Device report</Eyebrow>
                    <Dialog.Title className="mt-2 text-[22px] font-semibold tracking-[-0.025em]">{report.device.name}</Dialog.Title>
                    <Dialog.Description className="mt-1 text-[12.5px] text-fg-3">
                      {report.replies
                        ? 'It answers in a way Keywright doesn’t know yet, probably because it runs a different firmware version. Nothing on it was changed. Send this report to get it supported.'
                        : 'This device doesn’t use the protocol Keywright speaks, so it can’t be configured here. This is everything the browser could read.'}
                    </Dialog.Description>
                  </div>
                  <Dialog.Close asChild><IconButton label="Close"><X size={16} /></IconButton></Dialog.Close>
                </div>
                <div className="rule" />
                <div className="scroll-fade min-h-0 flex-1 overflow-y-auto px-6 py-5"><ReportView report={report} /></div>
                <div className="rule" />
                <div className="flex justify-end px-6 py-4"><ReportActions report={report} /></div>
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}
