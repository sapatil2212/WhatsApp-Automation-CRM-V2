'use client';

/**
 * Live queue for the Consultations page: today's running token for a
 * doctor, who is next, and every booked token as a tappable chip, so the
 * doctor can call patients in and open their consultation without going to
 * the Live Queue page.
 */

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import { ArrowUpDown, ChevronDown, ExternalLink, Eye, Loader2, Megaphone, MonitorPlay, Play, RotateCcw, Timer, UserX, WifiOff } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cellKind, STATE_META, to12h } from '@/components/live-queue/queue-visuals';
import { NextPatientDialog } from '@/components/live-queue/next-patient-dialog';
import { elapsedSince, queueAction, useLiveQueue, useNow, useStoredValue } from '@/components/live-queue/use-live-queue';
import { allowedActions, type QueueCell } from '@/lib/healthcare/live-queue';
import { useCallInGuard } from '@/components/live-queue/call-in-guard';
import { MoveTokenDialog } from '@/components/live-queue/move-token-dialog';
import { cn } from '@/lib/utils';

const DOCTOR_KEY = 'live-queue:doctor';
const OPEN_KEY = 'consultations:queue-strip-open';

const initials = (name: string) =>
  name
    .replace(/^dr\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

export function ConsultationQueueStrip() {
  const router = useRouter();
  const [doctorId, setDoctorId] = useStoredValue(DOCTOR_KEY);
  const [collapsed, setCollapsed] = useStoredValue(OPEN_KEY);
  const open = collapsed !== '0';
  const [nextOpen, setNextOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // A remembered doctor that no longer exists falls back to the clinic's first.
  const forget = useCallback(() => setDoctorId(null), [setDoctorId]);
  const { data, live, error, reload } = useLiveQueue({ doctorId, onMissingDoctor: forget });
  const now = useNow(1000);

  const board = data?.board ?? null;
  const isToday = board?.when === 'today';
  const serving = board?.serving[0] ?? null;
  const next = board?.line[0] ?? null;
  const booked = (board?.cells ?? []).filter((c) => c.appointment);

  const chooseDoctor = (id: string) => setDoctorId(id);
  const toggle = () => setCollapsed(open ? '0' : '1');

  const openConsultation = (consultationId: string) => router.push(`/healthcare/consultations/${consultationId}`);

  const [moving, setMoving] = useState<QueueCell | null>(null);
  const guard = useCallInGuard({ board, call: (cell) => act(cell, 'call', true) });

  const act = async (cell: QueueCell, action: 'call' | 'no_show' | 'requeue', checked = false) => {
    if (action === 'call' && !checked) return guard.request(cell);
    const id = cell.appointment!.id;
    setBusy(id);
    const res = await queueAction(cell, action, true);
    setBusy(null);
    if (!res) return;
    if (action === 'call') {
      toast.success(`Token ${cell.token} called in.${res.messaged ? ' Patient told on WhatsApp.' : ''}`);
      const consultationId = res.consultationId ?? (await reload())?.consultations[id];
      if (consultationId) openConsultation(consultationId);
      return;
    }
    toast.success(`Token ${cell.token}: ${action === 'no_show' ? 'marked as no-show' : 'back in the queue'}.${res.messaged ? ' Patient told on WhatsApp.' : ''}`);
    void reload();
  };

  if (data && !data.doctors.length) return null;

  return (
    <section className="overflow-hidden rounded-2xl border border-border/70 bg-card" aria-label="Live queue">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/60 px-3.5 py-2.5">
        <button type="button" onClick={toggle} className="flex items-center gap-2 text-left" aria-expanded={open}>
          <ChevronDown className={cn('size-4 text-muted-foreground transition-transform', !open && '-rotate-90')} />
          <span className="text-[13px] font-semibold">Live queue</span>
          {live ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-semibold tracking-wider text-emerald-700 uppercase dark:text-emerald-400">
              <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-75" /><span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" /></span>
              Live
            </span>
          ) : (
            <WifiOff className="size-3 text-amber-600" aria-label="Reconnecting" />
          )}
          {!open && board && (
            <span className="text-xs text-muted-foreground">
              Now <b className="text-foreground tabular-nums">{serving?.token ?? '–'}</b> · next <b className="text-foreground tabular-nums">{next?.token ?? '–'}</b> · {board.counts.waiting} waiting
            </span>
          )}
        </button>

        {data && data.doctors.length > 1 && (
          <div className="-my-1 flex min-w-0 flex-1 gap-1 overflow-x-auto py-1" role="tablist" aria-label="Doctor">
            {data.doctors.map((d) => {
              const on = d.id === data.doctorId;
              return (
                <button
                  key={d.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => chooseDoctor(d.id)}
                  className={cn('relative flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition-colors', on ? 'text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
                >
                  {on && <motion.span layoutId="cq-doctor" className="absolute inset-0 rounded-lg bg-primary" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
                  <span className={cn('relative flex size-5 items-center justify-center rounded-full text-[9px] font-bold', on ? 'bg-primary-foreground/20' : 'bg-muted')}>{initials(d.name) || 'D'}</span>
                  <span className="relative max-w-36 truncate">{d.name}</span>
                </button>
              );
            })}
          </div>
        )}
        {data && data.doctors.length === 1 && <span className="flex-1 truncate text-xs text-muted-foreground">{data.doctors[0].name}</span>}

        <div className="ml-auto flex items-center gap-1">
          {data && (
            <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => window.open(`${data.display.path}?doctorId=${data.doctorId ?? ''}`, '_blank', 'noopener')} title="Open the waiting-room TV screen">
              <MonitorPlay className="size-3.5" /> <span className="hidden sm:inline">TV screen</span>
            </Button>
          )}
          <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" render={<Link href="/healthcare/live-queue" />}>
            <ExternalLink className="size-3.5" /> <span className="hidden sm:inline">Full board</span>
          </Button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
            {!board ? (
              <div className="flex h-28 items-center justify-center text-muted-foreground">{error ? <span className="text-xs text-destructive">{error}</span> : <Loader2 className="size-4 animate-spin" />}</div>
            ) : (
              <div className="grid gap-3 p-3.5 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
                {/* Now + next action */}
                <div className={cn('flex flex-col justify-between gap-3 rounded-xl p-3', serving ? 'bg-gradient-to-br from-emerald-500/15 to-emerald-500/5 ring-1 ring-emerald-500/30' : 'bg-muted/40')}>
                  <div className="flex items-center gap-3">
                    <span className={cn('flex size-16 shrink-0 items-center justify-center rounded-2xl text-3xl font-black tabular-nums', serving ? 'bg-emerald-500 text-white shadow-sm' : 'bg-background text-muted-foreground')}>
                      <AnimatePresence mode="popLayout" initial={false}>
                        <motion.span key={serving?.token ?? 'none'} initial={{ y: 16, opacity: 0, scale: 0.7 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: -16, opacity: 0, scale: 0.7 }} transition={{ type: 'spring', stiffness: 300, damping: 24 }}>
                          {serving?.token ?? '–'}
                        </motion.span>
                      </AnimatePresence>
                    </span>
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold tracking-[0.16em] text-emerald-700 uppercase dark:text-emerald-400">With the doctor</p>
                      <p className="truncate text-sm font-semibold">{serving ? serving.appointment?.patientName || 'Patient' : isToday ? (next ? 'Room is free' : 'Nobody waiting') : 'Not today'}</p>
                      <p className="flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
                        {serving?.appointment?.calledAt ? <><Timer className="size-3" /> In for {elapsedSince(serving.appointment.calledAt, now)}</> : next ? `Next: token ${next.token}` : board.closedReason ?? `${board.counts.booked} booked today`}
                      </p>
                    </div>
                  </div>
                  {isToday && (
                    <div className="flex flex-wrap gap-1.5">
                      {serving && data?.consultations[serving.appointment!.id] && (
                        <Button size="sm" className="gap-1.5" onClick={() => openConsultation(data.consultations[serving.appointment!.id])}>
                          <Play className="size-3.5" /> Open consultation
                        </Button>
                      )}
                      <Button size="sm" variant={serving ? 'outline' : 'default'} className="gap-1.5" disabled={!next} onClick={() => setNextOpen(true)}>
                        <Megaphone className="size-3.5" /> {next ? `Call next · ${next.token}` : 'Nobody waiting'}
                      </Button>
                    </div>
                  )}
                </div>

                {/* Counts + tokens */}
                <div className="min-w-0 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                    {[
                      { label: 'Waiting', value: board.counts.waiting, dot: STATE_META.waiting.dot },
                      { label: 'With doctor', value: board.counts.serving, dot: STATE_META.serving.dot },
                      { label: 'Done', value: board.counts.done, dot: STATE_META.done.dot },
                      { label: 'No-show', value: board.counts.noShow, dot: STATE_META.no_show.dot },
                      { label: 'Free slots', value: board.counts.vacant, dot: STATE_META.vacant.dot },
                    ].map((s) => (
                      <span key={s.label} className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <span className={cn('size-2 rounded-full', s.dot)} /> {s.label} <b className="text-foreground tabular-nums">{s.value}</b>
                      </span>
                    ))}
                    {board.delayMinutes !== null && board.delayMinutes > 5 && <span className="font-medium text-amber-700 dark:text-amber-400">~{board.delayMinutes} min behind</span>}
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(board.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Patients seen">
                    <motion.div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-sky-500" initial={false} animate={{ width: `${Math.round(board.progress * 100)}%` }} />
                  </div>

                  {booked.length ? (
                    <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pt-0.5 pb-1.5">
                      {booked.map((c) => (
                        <TokenChip
                          key={c.appointment!.id}
                          cell={c}
                          isNext={c === next}
                          isToday={isToday}
                          busy={busy === c.appointment!.id}
                          consultationId={data?.consultations[c.appointment!.id]}
                          onAct={(cell, a) => void act(cell, a)}
                          onOpen={openConsultation}
                          onMove={setMoving}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="py-3 text-xs text-muted-foreground">{board.closedReason ?? 'No patients booked with this doctor today.'}</p>
                  )}
                  <p className="text-[11px] text-muted-foreground">Tap a token to call the patient in, mark a no-show or open their consultation.</p>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {guard.element}
      {moving && board && <MoveTokenDialog board={board} cell={moving} onClose={() => setMoving(null)} onMoved={() => void reload()} />}
      <NextPatientDialog open={nextOpen} onOpenChange={setNextOpen} data={data} onOpenConsultation={openConsultation} reload={reload} />
    </section>
  );
}

function TokenChip({ cell, isNext, isToday, busy, consultationId, onAct, onOpen, onMove }: {
  cell: QueueCell;
  isNext: boolean;
  isToday: boolean;
  busy: boolean;
  consultationId?: string;
  onAct: (cell: QueueCell, action: 'call' | 'no_show' | 'requeue') => void;
  onOpen: (consultationId: string) => void;
  onMove: (cell: QueueCell) => void;
}) {
  const kind = cellKind(cell);
  const meta = STATE_META[kind];
  const actions = allowedActions(cell.appointment!.state);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          'relative flex w-[92px] shrink-0 flex-col items-start rounded-xl border px-2.5 py-1.5 text-left transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
          meta.tile,
          isNext && 'ring-2 ring-sky-500/60',
          busy && 'opacity-60',
        )}
        aria-label={`Token ${cell.token}, ${cell.appointment!.patientName || 'patient'}, ${meta.label}`}
      >
        {kind === 'serving' && <span className="absolute inset-0 animate-pulse rounded-xl bg-emerald-400/10" aria-hidden />}
        <span className="relative flex w-full items-center justify-between">
          <span className={cn('text-base font-bold tabular-nums', kind === 'done' && 'line-through decoration-1 opacity-70')}>{cell.token}</span>
          {busy ? <Loader2 className="size-3 animate-spin" /> : isNext ? <span className="rounded bg-sky-500 px-1 text-[8px] font-bold text-white uppercase">Next</span> : <span className={cn('size-1.5 rounded-full', meta.dot, kind === 'serving' && 'animate-ping')} />}
        </span>
        <span className="relative w-full truncate text-[10px] font-medium">{cell.appointment!.patientName?.split(' ')[0] || 'Patient'}</span>
        <span className="relative text-[9px] tabular-nums opacity-70">{to12h(cell.time)}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-xs text-foreground">
            Token {cell.token} · {cell.appointment!.patientName || 'Patient'}
            <span className="block font-normal text-muted-foreground">{to12h(cell.time)} · {meta.label}</span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {isToday && actions.includes('call') && (
          <DropdownMenuItem onClick={() => onAct(cell, 'call')}><Megaphone className="size-4" /> Call in &amp; start consultation</DropdownMenuItem>
        )}
        {consultationId && (
          <DropdownMenuItem onClick={() => onOpen(consultationId)}>{kind === 'done' ? <Eye className="size-4" /> : <Play className="size-4" />} {kind === 'done' ? 'View consultation' : 'Open consultation'}</DropdownMenuItem>
        )}
        {isToday && cell.appointment!.state === 'waiting' && <DropdownMenuItem onClick={() => onMove(cell)}><ArrowUpDown className="size-4" /> Move to another slot…</DropdownMenuItem>}
        {actions.includes('no_show') && <DropdownMenuItem onClick={() => onAct(cell, 'no_show')}><UserX className="size-4" /> Mark no-show</DropdownMenuItem>}
        {actions.includes('requeue') && <DropdownMenuItem onClick={() => onAct(cell, 'requeue')}><RotateCcw className="size-4" /> Back to queue</DropdownMenuItem>}
        {!consultationId && !actions.length && <DropdownMenuItem disabled>Nothing to do</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
