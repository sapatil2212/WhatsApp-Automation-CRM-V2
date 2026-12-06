'use client';

/**
 * Visual pieces shared by the staff live-queue board and the waiting-room
 * screen: state colours, the animated slot tile and the "now serving" token.
 */

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

import type { QueueCell, QueueState } from '@/lib/healthcare/live-queue';
import { cn } from '@/lib/utils';

export const STATE_META: Record<QueueState | 'vacant' | 'past', { label: string; tile: string; dot: string }> = {
  serving: { label: 'With doctor', tile: 'border-emerald-500/60 bg-emerald-500/15 text-emerald-900 dark:text-emerald-100', dot: 'bg-emerald-500' },
  waiting: { label: 'Waiting', tile: 'border-sky-500/40 bg-sky-500/10 text-sky-900 dark:text-sky-100', dot: 'bg-sky-500' },
  done: { label: 'Done', tile: 'border-border bg-muted/60 text-muted-foreground', dot: 'bg-slate-400' },
  no_show: { label: 'No-show', tile: 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-100', dot: 'bg-amber-500' },
  cancelled: { label: 'Cancelled', tile: 'border-rose-500/30 bg-rose-500/5 text-rose-800 dark:text-rose-200', dot: 'bg-rose-500' },
  vacant: { label: 'Vacant', tile: 'border-dashed border-border bg-transparent text-muted-foreground', dot: 'bg-transparent ring-1 ring-border' },
  past: { label: 'Past', tile: 'border-dashed border-border/60 bg-muted/20 text-muted-foreground/60', dot: 'bg-muted-foreground/30' },
};

export function cellKind(c: QueueCell): QueueState | 'vacant' | 'past' {
  if (c.appointment) return c.appointment.state;
  return c.past ? 'past' : 'vacant';
}

/** `14:30` → `2:30 PM`. */
export function to12h(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** True for 1.6 s each time `value` changes after mount. */
export function useFlash(value: unknown): boolean {
  const [prev, setPrev] = useState(value);
  const [flash, setFlash] = useState(false);
  // Adjusting state while rendering (not in an effect) when the value changes.
  if (prev !== value) {
    setPrev(value);
    setFlash(true);
  }
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(false), 1600);
    return () => clearTimeout(t);
  }, [flash]);
  return flash;
}

export function SlotTile({ cell, compact, onClick, busy, dark, selected, dimmed, current }: {
  cell: QueueCell;
  compact?: boolean;
  onClick?: () => void;
  busy?: boolean;
  dark?: boolean;
  /** Open in the details panel. */
  selected?: boolean;
  /** Filtered out: faded but kept in place so the day keeps its shape. */
  dimmed?: boolean;
  /** The slot the clock is in right now. */
  current?: boolean;
}) {
  const kind = cellKind(cell);
  const meta = STATE_META[kind];
  const flash = useFlash(kind);
  const Tag = onClick ? motion.button : motion.div;
  return (
    <Tag
      layout
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      initial={false}
      animate={flash ? { scale: [1, 1.08, 1] } : { scale: 1 }}
      whileHover={onClick ? { y: -2 } : undefined}
      whileTap={onClick ? { scale: 0.97 } : undefined}
      transition={{ duration: 0.6, ease: 'easeOut' }}
      className={cn(
        'relative flex flex-col items-start overflow-hidden rounded-xl border text-left transition-[color,background-color,border-color,opacity,box-shadow] duration-300',
        compact ? 'px-2 py-1.5' : 'px-3 py-2.5',
        dark ? darkTile(kind) : meta.tile,
        onClick && 'cursor-pointer hover:shadow-md hover:ring-2 hover:ring-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        flash && 'ring-2 ring-primary/50',
        selected && 'ring-2 ring-primary shadow-md',
        current && !selected && 'ring-1 ring-primary/40',
        dimmed && 'opacity-25 saturate-50',
        busy && 'opacity-60',
      )}
      aria-pressed={onClick ? Boolean(selected) : undefined}
      aria-label={`Token ${cell.token}, ${to12h(cell.time)}, ${meta.label}${cell.appointment?.patientName ? `, ${cell.appointment.patientName}` : ''}`}
    >
      {kind === 'serving' && <span className="absolute inset-0 animate-pulse bg-emerald-400/10" aria-hidden />}
      {current && !compact && (
        <span className="absolute right-0 bottom-0 rounded-tl-lg bg-primary px-1.5 py-px text-[8px] font-bold tracking-wider text-primary-foreground uppercase" aria-hidden>
          Now
        </span>
      )}
      <div className="relative flex w-full items-center justify-between gap-2">
        <span className={cn('font-bold tabular-nums', compact ? 'text-base' : 'text-xl', (kind === 'done' || kind === 'past') && 'line-through decoration-1 opacity-70')}>{cell.token}</span>
        <span className={cn('size-2 shrink-0 rounded-full', meta.dot, kind === 'serving' && 'animate-ping')} aria-hidden />
      </div>
      <span className={cn('relative tabular-nums opacity-80', compact ? 'text-[10px]' : 'text-[11px]')}>{to12h(cell.time)}</span>
      {!compact && (
        <span className="relative mt-0.5 w-full truncate text-[11px] font-medium">
          {cell.appointment ? cell.appointment.patientName || meta.label : cell.cancelled ? `Vacant · ${cell.cancelled} cancelled` : meta.label}
        </span>
      )}
      {cell.extra && !compact && <span className="relative text-[9px] uppercase tracking-wider opacity-60">Outside schedule</span>}
    </Tag>
  );
}

function darkTile(kind: QueueState | 'vacant' | 'past'): string {
  switch (kind) {
    case 'serving':
      return 'border-emerald-400/70 bg-emerald-500/25 text-emerald-50';
    case 'waiting':
      return 'border-sky-400/40 bg-sky-500/15 text-sky-50';
    case 'done':
      return 'border-white/10 bg-white/5 text-white/40';
    case 'no_show':
      return 'border-amber-400/40 bg-amber-500/10 text-amber-100/80';
    case 'cancelled':
      return 'border-rose-400/30 bg-rose-500/10 text-rose-100/70';
    case 'vacant':
      return 'border-dashed border-white/15 bg-transparent text-white/50';
    case 'past':
      return 'border-dashed border-white/10 bg-transparent text-white/25';
  }
}

/** The big animated "now serving" number; slides a new token in when it changes. */
export function ServingToken({ token, className }: { token: number | null; className?: string }) {
  return (
    <div className={cn('relative overflow-hidden', className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={token ?? 'none'}
          initial={{ y: '60%', opacity: 0, scale: 0.6, filter: 'blur(6px)' }}
          animate={{ y: 0, opacity: token === null ? 0.2 : 1, scale: 1, filter: 'blur(0px)' }}
          exit={{ y: '-60%', opacity: 0, scale: 0.6, filter: 'blur(6px)' }}
          transition={{ type: 'spring', stiffness: 260, damping: 24 }}
          className="block tabular-nums"
        >
          {token ?? '–'}
        </motion.span>
      </AnimatePresence>
    </div>
  );
}

export function StateLegend({ dark }: { dark?: boolean }) {
  const kinds: Array<QueueState | 'vacant' | 'past'> = ['serving', 'waiting', 'done', 'no_show', 'vacant'];
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]', dark ? 'text-white/60' : 'text-muted-foreground')}>
      {kinds.map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span className={cn('size-2 rounded-full', STATE_META[k].dot)} aria-hidden />
          {STATE_META[k].label}
        </span>
      ))}
    </div>
  );
}
