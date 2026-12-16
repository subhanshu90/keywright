// Graphite design system: monochrome controls, tactile keycaps, one ambient accent from the keyboard's light.
import { forwardRef, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { motion, type HTMLMotionProps } from 'motion/react';
import * as RSwitch from '@radix-ui/react-switch';
import * as RToggle from '@radix-ui/react-toggle-group';
import * as RTooltip from '@radix-ui/react-tooltip';
import clsx from 'clsx';
import { Check, Copy } from 'lucide-react';

export const spring = { type: 'spring', stiffness: 520, damping: 40, mass: 0.7 } as const;
export const glide = { type: 'spring', duration: 0.55, bounce: 0 } as const;

/** Content chunks that rise in one after another. */
export const item = {
  initial: { opacity: 0, y: 10, filter: 'blur(4px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)', transition: glide },
  exit: { opacity: 0, y: -4, filter: 'blur(2px)', transition: { duration: 0.12 } },
};

// ---------------------------------------------------------------- buttons

type Tone = 'primary' | 'secondary' | 'ghost' | 'danger';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: Tone;
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
  trailing?: ReactNode;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { tone = 'secondary', size = 'md', icon, trailing, children, loading, className, disabled, ...rest }, ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={clsx(
        'relative inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap font-medium tracking-[-0.01em]',
        'transition-[background-color,color,box-shadow,scale,opacity] duration-150 ease-[var(--ease-snappy)] active:scale-[0.96] disabled:active:scale-100',
        size === 'sm' && 'h-8 rounded-[10px] px-3 text-[13px]',
        size === 'md' && 'h-10 rounded-[12px] px-4 text-[14px]',
        size === 'lg' && 'h-12 rounded-[14px] px-5 text-[15px]',
        tone === 'primary' && 'btn-primary',
        tone === 'secondary' && 'btn-secondary',
        tone === 'ghost' && 'text-fg-2 hover:bg-ink/[0.06] hover:text-fg',
        tone === 'danger' && 'text-rose shadow-[0_0_0_1px_rgb(255_122_107/0.3)] hover:bg-rose/10',
        (disabled || loading) && 'opacity-40',
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner /> : icon}
      {children}
      {trailing}
    </button>
  );
});

export function Spinner({ className }: { className?: string }) {
  return <span aria-hidden className={clsx('inline-block size-3.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent', className)} />;
}

export function IconButton({ label, children, className, side = 'bottom', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <Tip label={label} side={side}>
      <button
        aria-label={label}
        className={clsx(
          'inline-flex size-9 items-center justify-center rounded-[10px] text-fg-2 transition-[background-color,color,scale] duration-150 hover:bg-ink/[0.07] hover:text-fg active:scale-[0.94] disabled:opacity-30 disabled:hover:bg-transparent',
          className,
        )}
        {...rest}
      >
        {children}
      </button>
    </Tip>
  );
}

// ---------------------------------------------------------------- labels

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('eyebrow', className)}>{children}</div>;
}

export function Tag({ tone = 'neutral', children, className }: { tone?: 'neutral' | 'amber' | 'mint' | 'rose' | 'solid'; children: ReactNode; className?: string }) {
  return (
    <span className={clsx(
      'inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em]',
      tone === 'neutral' && 'bg-ink/[0.07] text-fg-2',
      tone === 'amber' && 'bg-amber/12 text-amber',
      tone === 'mint' && 'bg-mint/12 text-mint',
      tone === 'rose' && 'bg-rose/12 text-rose',
      tone === 'solid' && 'bg-fg text-bg',
      className,
    )}>{children}</span>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={clsx('kbd inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-[6px] px-1.5 font-mono text-[10.5px] font-medium text-fg-2', className)}>
      {children}
    </kbd>
  );
}

/** The live status dot: tinted by the keyboard's current lighting. */
export function LiveDot({ live = true, className }: { live?: boolean; className?: string }) {
  return (
    <span className={clsx('relative inline-flex size-2 shrink-0', className)} aria-hidden>
      {live && <span className="absolute inset-0 animate-breathe rounded-full" style={{ background: 'var(--ambient-fill)' }} />}
      <span className="relative size-2 rounded-full" style={{ background: live ? 'var(--ambient-fill)' : 'var(--color-fg-4)', boxShadow: live ? '0 0 10px rgb(var(--ambient) / 0.8)' : undefined }} />
    </span>
  );
}

// ---------------------------------------------------------------- keycap

export const Keycap = forwardRef<HTMLButtonElement, HTMLMotionProps<'button'> & { size?: 'sm' | 'md' | 'xl'; active?: boolean; tone?: 'changed' }>(
  function Keycap({ size = 'md', active, tone, className, children, ...rest }, ref) {
    return (
      <motion.button
        ref={ref}
        data-active={active || undefined}
        className={clsx(
          'keycap flex select-none items-center justify-center font-medium',
          size === 'sm' && 'h-10 min-w-10 rounded-[9px] px-2 text-[12.5px]',
          size === 'md' && 'h-11 min-w-11 rounded-[10px] px-2.5 text-[13px]',
          size === 'xl' && 'h-[84px] min-w-[84px] cursor-default rounded-[18px] px-4 text-[26px] font-semibold tracking-[-0.02em]',
          tone === 'changed' && !active && 'text-amber',
          className,
        )}
        {...rest}
      >
        {children}
      </motion.button>
    );
  },
);

// ---------------------------------------------------------------- selection controls

export function Segmented<T extends string>({ value, onChange, items, label, size = 'md', className }: {
  value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; disabled?: boolean }[]; label: string; size?: 'sm' | 'md'; className?: string;
}) {
  return (
    <RToggle.Root
      type="single" value={value} aria-label={label}
      onValueChange={(v) => v && onChange(v as T)}
      className={clsx('well relative inline-flex rounded-[12px] p-[3px]', className)}
    >
      {items.map((it) => (
        <RToggle.Item
          key={it.value} value={it.value} disabled={it.disabled}
          className={clsx(
            'relative z-10 flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] font-medium text-fg-3 transition-colors duration-150 hover:text-fg-2 data-[state=on]:text-fg disabled:opacity-35',
            size === 'md' ? 'h-8 px-3.5 text-[13px]' : 'h-7 px-2.5 text-[12px]',
          )}
        >
          {value === it.value && (
            <motion.span
              layoutId={`seg-${label}`} transition={spring}
              className="thumb absolute inset-0 -z-10 rounded-[9px]"
            />
          )}
          {it.label}
        </RToggle.Item>
      ))}
    </RToggle.Root>
  );
}

/**
 * A five-step selector for values the firmware stores in five levels (brightness, speed).
 * Hovering previews a level; clicking or arrow keys apply it. Arrow-key changes are committed
 * once the keys go quiet, so holding an arrow doesn't write the keyboard's flash on every step.
 */
export function StepDial({ value, onCommit, onPreview, label, steps = 5, shape = 'bars', format, tint }: {
  value: number; onCommit: (v: number) => void; onPreview?: (v: number | null) => void; label: string;
  steps?: number; shape?: 'bars' | 'blocks'; format?: (v: number) => string;
  /** colour of step i; defaults to the keyboard's ambient colour */
  tint?: (i: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [local, setLocal] = useState<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const shown = hover ?? local ?? value;

  const keyStep = (dir: number) => {
    const next = Math.max(0, Math.min(steps - 1, (local ?? value) + dir));
    setLocal(next);
    onPreview?.(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { onCommit(next); setLocal(null); onPreview?.(null); }, 380);
  };

  return (
    <div className="flex items-center gap-4">
      <div
        role="radiogroup" aria-label={label}
        className="well flex h-11 flex-1 items-end gap-[3px] rounded-[12px] p-[5px]"
        onMouseLeave={() => { setHover(null); onPreview?.(local); }}
      >
        {Array.from({ length: steps }, (_, i) => {
          const on = i <= shown;
          const h = shape === 'bars' ? 28 + (i / (steps - 1)) * 72 : 100;
          return (
            <button
              key={i}
              role="radio"
              aria-checked={value === i}
              aria-label={`${label} ${format ? format(i) : i + 1}`}
              tabIndex={value === i ? 0 : -1}
              onMouseEnter={() => { setHover(i); onPreview?.(i); }}
              onFocus={() => onPreview?.(null)}
              onClick={() => { window.clearTimeout(timer.current); setLocal(null); onCommit(i); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); keyStep(1); }
                if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); keyStep(-1); }
              }}
              className="group relative flex h-full flex-1 items-end justify-center rounded-[7px] outline-offset-1"
            >
              <span
                className="w-full rounded-[6px] transition-[height,background-color,box-shadow,opacity] duration-200 ease-[var(--ease-out-quint)]"
                style={{
                  height: `${h}%`,
                  background: on ? (tint?.(i) ?? 'rgb(var(--ambient))') : 'rgb(var(--ink-rgb) / 0.08)',
                  opacity: on ? (hover !== null && i > value ? 0.55 : 1) : 1,
                  boxShadow: on ? `0 0 16px -4px ${tint?.(i) ?? 'rgb(var(--ambient) / 0.7)'}, inset 0 1px 0 rgb(255 255 255 / 0.35)` : 'inset 0 1px 0 rgb(var(--ink-rgb) / 0.04)',
                }}
              />
            </button>
          );
        })}
      </div>
      <div className="num w-12 text-right text-[22px] font-medium tracking-[-0.02em]">{format ? format(shown) : shown + 1}</div>
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <RSwitch.Root
      checked={checked} onCheckedChange={onChange} aria-label={label} disabled={disabled}
      className="switch-track relative h-[26px] w-[44px] shrink-0 rounded-full p-[3px] transition-colors duration-200 disabled:opacity-40"
    >
      <RSwitch.Thumb asChild>
        <motion.span
          layout transition={spring}
          className={clsx('block size-5 rounded-full shadow-[0_1px_3px_rgb(0_0_0/0.5)]', checked ? 'ml-[18px] bg-bg' : 'bg-fg-2')}
        />
      </RSwitch.Thumb>
    </RSwitch.Root>
  );
}

export function Tip({ label, children, side = 'top' }: { label: ReactNode; children: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left' }) {
  return (
    <RTooltip.Root delayDuration={300}>
      <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content side={side} sideOffset={8} className="tooltip z-[80] rounded-[8px] px-2.5 py-1.5 text-[12px] font-medium">
          {label}
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  );
}

// ---------------------------------------------------------------- layout pieces

/** One block of the inspector panel. */
/** A command to run elsewhere, with a copy button. */
export function CopyLine({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="well flex items-center gap-2 rounded-[14px] py-2 pl-4 pr-2">
      <code className="min-w-0 flex-1 select-text py-1 font-mono text-[12px] leading-relaxed [font-variant-ligatures:none] [overflow-wrap:anywhere]">{text}</code>
      <Button size="sm" tone="ghost" icon={copied ? <Check size={14} /> : <Copy size={14} />} onClick={() => { void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }); }}>{copied ? 'Copied' : 'Copy'}</Button>
    </div>
  );
}

export function Section({ title, right, children, className }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <motion.section variants={item} className={clsx('px-6 py-5', className)}>
      {(title || right) && (
        <div className="mb-3.5 flex min-h-5 items-center justify-between gap-3">
          {title && <Eyebrow>{title}</Eyebrow>}
          {right}
        </div>
      )}
      {children}
    </motion.section>
  );
}

export function Row({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <div className="text-[13.5px] text-fg-2">{label}</div>
        {hint && <div className="mt-0.5 text-[12px] leading-snug text-fg-3">{hint}</div>}
      </div>
      <div className="shrink-0 text-right text-[13.5px] font-medium text-fg">{children}</div>
    </div>
  );
}
