'use client';

/**
 * The doctor's day beside the consultation workspace: who is in, who is
 * next, and every booked token with one-tap actions (call in and open,
 * no-show, back to queue, open the visit). Collapses to a slim strip of
 * token numbers; on small screens it opens as a side sheet.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import { ArrowUpDown, ExternalLink, Eye, Loader2, Megaphone, PanelRightClose, PanelRightOpen, Play, RotateCcw, Timer, UserX, Users, WifiOff } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { cellKind, STATE_META, to12h } from '@/components/live-queue/queue-visuals';
import { elapsedSince, queueAction, useMediaQuery, useNow, useStoredValue, type LiveQueueData } from '@/components/live-queue/use-live-queue';
import { allowedActions, type QueueCell } from '@/lib/healthcare/live-queue';
import { useCallInGuard } from '@/components/live-queue/call-in-guard';
import { MoveTokenDialog } from '@/components/live-queue/move-token-dialog';
import { cn } from '@/lib/utils';

const RAIL_KEY = 'consult-queue-rail:open';

interface Props {
  data: LiveQueueData | null;
  live: boolean;
  currentAppointmentId?: string;
  onOpenConsultation: (consultationId: string) => void | Promise<void>;
  onWhoIsNext: () => void;
  reload: () => Promise<LiveQueueData | null>;
}

/** Sticky right-hand rail (lg and up) plus a floating button and sheet below lg. */
export function QueueRail(props: Props) {
  const [saved, setSaved] = useStoredValue(RAIL_KEY);
  const wide = useMediaQuery('(min-width: 1440px)');
  // Open by default on wide screens; the doctor's own choice wins after that.
  const open = saved === null ? wide : saved === '1';
  const [sheet, setSheet] = useState(false);
  const toggle = () => setSaved(open ? '0' : '1');
  const board = props.data?.board;
  const waiting = board?.counts.waiting ?? 0;

  return (
    <>
      <motion.aside
        initial={false}
        animate={{ width: open ? 300 : 56 }}
        transition={{ type: 'spring', stiffness: 320, damping: 34 }}
        className="hidden overflow-hidden rounded-xl border border-border/70 bg-card lg:sticky lg:top-[3.25rem] lg:col-start-3 lg:row-start-1 lg:flex lg:max-h-[calc(100dvh-9rem)] lg:flex-col"
        aria-label="Today's queue"
      >
        {open ? (
          <QueuePanel {...props} onCollapse={toggle} />
        ) : (
          <CollapsedRail {...props} onExpand={toggle} />
        )}
      </motion.aside>

      {/* Below lg: a floating button opens the queue as a sheet. */}
      <button
        type="button"
        onClick={() => setSheet(true)}
        className="fixed right-4 bottom-4 z-40 flex items-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-lg lg:hidden"
      >
        <Users className="size-4" /> Queue
        {board?.serving[0] && <span className="rounded-full bg-primary-foreground/20 px-1.5 text-xs tabular-nums">Now {board.serving[0].token}</span>}
        {waiting > 0 && <span className="rounded-full bg-primary-foreground/20 px-1.5 text-xs tabular-nums">{waiting} waiting</span>}
      </button>
      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-sm" showCloseButton={false}>
          <SheetTitle className="sr-only">Today&apos;s queue</SheetTitle>
          <QueuePanel
            {...props}
            onCollapse={() => setSheet(false)}
            onOpenConsultation={async (id) => {
              setSheet(false);
              await props.onOpenConsultation(id);
            }}
            onWhoIsNext={() => {
              setSheet(false);
              props.onWhoIsNext();
            }}
          />
        </SheetContent>
      </Sheet>
    </>
  );
}

function CollapsedRail({ data, live, currentAppointmentId, onWhoIsNext, onExpand }: Props & { onExpand: () => void }) {
  const board = data?.board;
  const serving = board?.serving[0] ?? null;
  return (
    <div className="flex h-full flex-col items-center gap-2 py-2.5">
      <Button variant="ghost" size="icon-sm" onClick={onExpand} aria-label="Show today's queue" title="Show today's queue"><PanelRightOpen className="size-4" /></Button>
      <span className={cn('size-1.5 rounded-full', live ? 'bg-emerald-500' : 'bg-amber-500')} title={live ? 'Live' : 'Reconnecting'} />
      <p className="text-[9px] font-semibold tracking-wider text-muted-foreground uppercase">Now</p>
      <button
        type="button"
        onClick={onExpand}
        className={cn('flex size-10 items-center justify-center rounded-xl text-lg font-black tabular-nums', serving ? 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/40 dark:text-emerald-300' : 'bg-muted text-muted-foreground')}
        title={serving ? `Token ${serving.token} with the doctor` : 'Nobody with the doctor'}
      >
        {serving?.token ?? '–'}
      </button>
      {board?.when === 'today' && (
        <Button size="icon-sm" className="size-9 rounded-xl" onClick={onWhoIsNext} aria-label="Call the next patient" title="Who's next?"><Megaphone className="size-4" /></Button>
      )}
      <p className="mt-1 text-[9px] font-semibold tracking-wider text-muted-foreground uppercase">Next</p>
      <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto px-1">
        {(board?.line ?? []).slice(0, 12).map((c) => (
          <button
            key={c.appointment!.id}
            type="button"
            onClick={onExpand}
            title={`${c.appointment!.patientName || 'Patient'} · ${to12h(c.time)}`}
            className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold tabular-nums', c.appointment!.id === currentAppointmentId ? 'bg-primary text-primary-foreground' : STATE_META.waiting.tile, 'border')}
          >
            {c.token}
          </button>
        ))}
        {(board?.line.length ?? 0) > 12 && <span className="text-[10px] text-muted-foreground">+{board!.line.length - 12}</span>}
      </div>
    </div>
  );
}

export function QueuePanel({ data, live, currentAppointmentId, onOpenConsultation, onWhoIsNext, reload, onCollapse }: Props & { onCollapse?: () => void }) {
  const board = data?.board ?? null;
  const isToday = board?.when === 'today';
  const serving = board?.serving[0] ?? null;
  const now = useNow(1000);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [showFree, setShowFree] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const doctor = data?.doctors.find((d) => d.id === data.doctorId);
  const listRef = useRef<HTMLUListElement>(null);

  // Bring the patient on screen into view once the list is there.
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || !board || !currentAppointmentId) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-appt="${currentAppointmentId}"]`);
    if (el && listRef.current) {
      listRef.current.scrollTo({ top: Math.max(0, el.offsetTop - listRef.current.offsetTop - 80) });
      scrolled.current = true;
    }
  }, [board, currentAppointmentId]);

  const cells = (board?.cells ?? []).filter((c) => c.appointment || (showFree && !c.past));

  const [moving, setMoving] = useState<QueueCell | null>(null);
  const guard = useCallInGuard({ board, currentAppointmentId, call: (cell) => act(cell, 'call', true) });

  const act = async (cell: QueueCell, action: 'call' | 'no_show' | 'requeue', checked = false) => {
    if (action === 'call' && !checked) return guard.request(cell);
    const id = cell.appointment!.id;
    setBusy(`${action}-${id}`);
    const res = await queueAction(cell, action, true);
    setBusy(null);
    if (!res) return;
    if (action === 'call') {
      toast.success(`Token ${cell.token} called in.${res.messaged ? ' Patient told on WhatsApp.' : ''}`);
      const consultationId = res.consultationId ?? (await reload())?.consultations[id];
      if (consultationId) await onOpenConsultation(consultationId);
      return;
    }
    toast.success(`Token ${cell.token}: ${action === 'no_show' ? 'marked as no-show' : 'back in the queue'}.${res.messaged ? ' Patient told on WhatsApp.' : ''}`);
    setOpenRow(null);
    void reload();
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      {guard.element}
      {moving && board && <MoveTokenDialog board={board} cell={moving} onClose={() => setMoving(null)} onMoved={() => void reload()} />}
      <div className="flex items-start justify-between gap-2 border-b border-border/60 px-3.5 pt-3 pb-2.5">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold">
            {isToday ? 'Today’s queue' : board ? `Queue · ${new Date(`${board.date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}` : 'Queue'}
            {live ? (
              <span className="relative flex size-1.5" title="Live"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-75" /><span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" /></span>
            ) : (
              <WifiOff className="size-3 text-amber-600" aria-label="Reconnecting" />
            )}
          </p>
          <p className="truncate text-[11px] text-muted-foreground">{doctor?.name ?? '—'}</p>
        </div>
        <div className="flex shrink-0 items-center">
          <Button variant="ghost" size="icon-sm" render={<Link href="/healthcare/live-queue" />} aria-label="Open the full live queue" title="Open the full live queue"><ExternalLink className="size-3.5" /></Button>
          {onCollapse && <Button variant="ghost" size="icon-sm" onClick={onCollapse} aria-label="Hide the queue" title="Hide the queue"><PanelRightClose className="size-4" /></Button>}
        </div>
      </div>

      {!board ? (
        <div className="flex flex-1 items-center justify-center py-10 text-muted-foreground"><Loader2 className="size-4 animate-spin" /></div>
      ) : (
        <>
          {/* Now + counts */}
          <div className="space-y-2.5 px-3.5 py-3">
            <div className={cn('flex items-center gap-3 rounded-xl p-2.5', serving ? 'bg-emerald-500/10 ring-1 ring-emerald-500/30' : 'bg-muted/50')}>
              <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-xl text-xl font-black tabular-nums', serving ? 'bg-emerald-500 text-white' : 'bg-background text-muted-foreground')}>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span key={serving?.token ?? 'none'} initial={{ y: 12, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -12, opacity: 0 }}>{serving?.token ?? '–'}</motion.span>
                </AnimatePresence>
              </span>
              <div className="min-w-0 text-xs">
                <p className="text-[10px] font-semibold tracking-wider text-emerald-700 uppercase dark:text-emerald-400">With the doctor</p>
                <p className="truncate font-medium">{serving ? serving.appointment?.patientName || 'Patient' : 'Nobody right now'}</p>
                {serving?.appointment?.calledAt && (
                  <p className="flex items-center gap-1 text-muted-foreground tabular-nums"><Timer className="size-3" /> {elapsedSince(serving.appointment.calledAt, now)}{serving.appointment.id === currentAppointmentId ? ' · on screen' : ''}</p>
                )}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5 text-center">
              {[
                { label: 'Waiting', value: board.counts.waiting, cls: 'text-sky-600 dark:text-sky-400' },
                { label: 'Done', value: board.counts.done, cls: 'text-foreground' },
                { label: 'No-show', value: board.counts.noShow, cls: 'text-amber-600 dark:text-amber-400' },
              ].map((s) => (
                <div key={s.label} className="rounded-lg bg-muted/50 py-1">
                  <p className={cn('text-base leading-tight font-bold tabular-nums', s.cls)}>{s.value}</p>
                  <p className="text-[9px] font-medium tracking-wider text-muted-foreground uppercase">{s.label}</p>
                </div>
              ))}
            </div>
            {isToday && (
              <Button className="w-full gap-1.5" size="sm" onClick={onWhoIsNext} disabled={!board.serving.concat(board.upNext).some((c) => c.appointment?.id !== currentAppointmentId)}>
                <Megaphone className="size-3.5" /> {((n) => (n ? `Who's next? · token ${n.token}` : 'Nobody waiting'))(board.serving.concat(board.upNext).find((c) => c.appointment?.id !== currentAppointmentId))}
              </Button>
            )}
            {board.delayMinutes !== null && board.delayMinutes > 5 && <p className="text-center text-[11px] text-amber-700 dark:text-amber-400">Running ~{board.delayMinutes} min behind</p>}
          </div>

          {/* Every token */}
          <div className="flex items-center justify-between border-t border-border/60 px-3.5 pt-2.5 pb-1.5">
            <p className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">All appointments</p>
            <button type="button" className="text-[11px] text-primary hover:underline" onClick={() => setShowFree((s) => !s)}>{showFree ? 'Hide free slots' : 'Show free slots'}</button>
          </div>
          <ul ref={listRef} className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3">
            {cells.length === 0 && <li className="px-2 py-6 text-center text-xs text-muted-foreground">{board.closedReason ?? 'No appointments on this day.'}</li>}
            {cells.map((c) => {
              const kind = cellKind(c);
              const meta = STATE_META[kind];
              const appt = c.appointment;
              const mine = appt?.id === currentAppointmentId;
              const expanded = appt && openRow === appt.id;
              const consultationId = appt ? data?.consultations[appt.id] : undefined;
              const actions = appt ? allowedActions(appt.state) : [];
              return (
                <li key={`${c.token}-${c.time}`} data-appt={appt?.id}>
                  <button
                    type="button"
                    disabled={!appt}
                    onClick={() => appt && setOpenRow(expanded ? null : appt.id)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors',
                      appt && 'hover:bg-muted/70',
                      mine && 'bg-primary/10 ring-1 ring-primary/40',
                      expanded && !mine && 'bg-muted/70',
                    )}
                    aria-expanded={appt ? Boolean(expanded) : undefined}
                  >
                    <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg border text-sm font-bold tabular-nums', meta.tile, (kind === 'done' || kind === 'past') && 'line-through decoration-1')}>{c.token}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className={cn('truncate text-xs font-medium', !appt && 'text-muted-foreground')}>{appt ? appt.patientName || 'Patient' : 'Free slot'}</span>
                        {mine && <span className="shrink-0 rounded bg-primary px-1 text-[9px] font-bold tracking-wider text-primary-foreground uppercase">On screen</span>}
                      </span>
                      <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                        {to12h(c.time)} · <span className={cn('inline-block size-1.5 rounded-full', meta.dot)} /> {meta.label}
                      </span>
                    </span>
                  </button>
                  <AnimatePresence initial={false}>
                    {expanded && appt && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                        <div className="flex flex-wrap gap-1.5 px-1.5 pt-1 pb-2 pl-12">
                          {isToday && actions.includes('call') && (
                            <Button size="xs" className="gap-1" disabled={busy !== null} onClick={() => void act(c, 'call')}>
                              {busy === `call-${appt.id}` ? <Loader2 className="size-3 animate-spin" /> : <Megaphone className="size-3" />} Call in
                            </Button>
                          )}
                          {consultationId && !mine && (
                            <Button size="xs" variant="outline" className="gap-1" onClick={() => void onOpenConsultation(consultationId)}>
                              {kind === 'done' ? <Eye className="size-3" /> : <Play className="size-3" />} {kind === 'done' ? 'View' : 'Open'}
                            </Button>
                          )}
                          {actions.includes('no_show') && (
                            <Button size="xs" variant="outline" className="gap-1" disabled={busy !== null} onClick={() => void act(c, 'no_show')}>
                              {busy === `no_show-${appt.id}` ? <Loader2 className="size-3 animate-spin" /> : <UserX className="size-3" />} No-show
                            </Button>
                          )}
                          {isToday || board.when === 'future' ? appt.state === 'waiting' && (
                            <Button size="xs" variant="outline" className="gap-1" disabled={busy !== null} onClick={() => setMoving(c)} title="Move to another slot or swap with a waiting patient">
                              <ArrowUpDown className="size-3" /> Move
                            </Button>
                          ) : null}
                          {actions.includes('requeue') && (
                            <Button size="xs" variant="outline" className="gap-1" disabled={busy !== null} onClick={() => void act(c, 'requeue')}>
                              {busy === `requeue-${appt.id}` ? <Loader2 className="size-3 animate-spin" /> : <RotateCcw className="size-3" />} Back to queue
                            </Button>
                          )}
                          {mine && <span className="text-[11px] text-muted-foreground">This is the patient on screen.</span>}
                          {!mine && !consultationId && !actions.length && <span className="text-[11px] text-muted-foreground">Nothing to do here.</span>}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
