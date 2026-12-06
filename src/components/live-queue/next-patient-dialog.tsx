'use client';

/**
 * "Who's next?" — shown to the doctor when a consultation is finished (or
 * from the queue rail). Offers the next token in calling order with one-press
 * choices: call in (opens their consultation right here), no-show, skip for
 * now, or pick any other token.
 */

import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { toast } from 'sonner';
import { CheckCircle2, ChevronRight, Hash, Loader2, Megaphone, MessageCircle, Play, RotateCcw, SkipForward, UserX } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cellKind, STATE_META, to12h } from '@/components/live-queue/queue-visuals';
import { queueAction, type LiveQueueData } from '@/components/live-queue/use-live-queue';
import { useCallInGuard } from '@/components/live-queue/call-in-guard';
import type { QueueCell } from '@/lib/healthcare/live-queue';
import { cn } from '@/lib/utils';

export function NextPatientDialog({
  open,
  onOpenChange,
  data,
  currentAppointmentId,
  finished,
  onOpenConsultation,
  reload,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: LiveQueueData | null;
  /** The visit on screen; never offered as "next". */
  currentAppointmentId?: string;
  /** The patient just finished, for the "done" line. */
  finished?: { token: number | null; name: string } | null;
  /** Opens a consultation in place (navigates the workspace to it). */
  onOpenConsultation: (consultationId: string) => void | Promise<void>;
  reload: () => Promise<LiveQueueData | null>;
}) {
  const [skipped, setSkipped] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [typed, setTyped] = useState('');
  const [notify, setNotify] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);

  const board = data?.board ?? null;
  const isToday = board?.when === 'today';

  // Already called in by the desk (and not this visit) comes first, then the waiting line.
  const line = useMemo(() => {
    if (!board) return [] as QueueCell[];
    const others = (c: QueueCell) => c.appointment && c.appointment.id !== currentAppointmentId;
    return [...board.serving.filter(others), ...board.upNext.filter(others)];
  }, [board, currentAppointmentId]);
  const queue = line.filter((c) => !skipped.includes(c.appointment!.id));
  const pickedCell = picked ? board?.cells.find((c) => c.appointment?.id === picked) ?? null : null;
  const candidate = pickedCell ?? queue[0] ?? null;
  const after = queue.filter((c) => c !== candidate).slice(0, 6);
  const choosable = (board?.cells ?? []).filter((c) => c.appointment && c.appointment.id !== currentAppointmentId && ['waiting', 'no_show', 'serving'].includes(c.appointment.state));

  const reset = () => {
    setSkipped([]);
    setPicked(null);
    setPicking(false);
    setTyped('');
  };
  const close = (o: boolean) => {
    if (!o) reset();
    onOpenChange(o);
  };

  const doCall = async (cell: QueueCell) => {
    const id = cell.appointment!.id;
    setBusy(id);
    const res = await queueAction(cell, 'call', notify);
    setBusy(null);
    if (!res) return;
    toast.success(`Token ${cell.token} called in.${res.messaged ? ' Patient told on WhatsApp.' : ''}`);
    const consultationId = res.consultationId ?? (await reload())?.consultations[id];
    close(false);
    if (consultationId) await onOpenConsultation(consultationId);
  };
  const guard = useCallInGuard({ board, notify, currentAppointmentId, call: doCall });
  const callIn = async (cell: QueueCell) => {
    const existing = data?.consultations[cell.appointment!.id];
    if (cell.appointment!.state === 'serving' && existing) {
      close(false);
      await onOpenConsultation(existing);
      return;
    }
    guard.request(cell);
  };

  const noShow = async (cell: QueueCell) => {
    setBusy(`ns-${cell.appointment!.id}`);
    const res = await queueAction(cell, 'no_show', notify);
    setBusy(null);
    if (!res) return;
    toast.success(`Token ${cell.token} marked as no-show.${res.messaged ? ' Patient told on WhatsApp.' : ''}`);
    setSkipped((s) => [...s, cell.appointment!.id]);
    setPicked(null);
    void reload();
  };

  const skip = (cell: QueueCell) => {
    setSkipped((s) => [...s, cell.appointment!.id]);
    setPicked(null);
  };

  const pickTyped = () => {
    const n = Number(typed);
    const hit = choosable.find((c) => c.token === n);
    if (!hit) return toast.error(`Token ${typed} isn't waiting or can't be called.`);
    setPicked(hit.appointment!.id);
    setPicking(false);
    setTyped('');
  };

  const kind = candidate ? cellKind(candidate) : null;
  const late = candidate && candidate.past && kind === 'waiting';

  return (
    <>
    {guard.element}
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[460px]">
        {finished && (
          <div className="flex items-center gap-2 border-b border-emerald-500/20 bg-emerald-500/10 px-5 py-2.5 text-[13px] text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="size-4 shrink-0" />
            <span className="truncate">{finished.token ? `Token ${finished.token} · ` : ''}{finished.name}: consultation complete</span>
          </div>
        )}
        <div className="px-5 pt-4 pb-5">
          <DialogTitle className="text-base font-semibold">Who&apos;s next?</DialogTitle>
          <DialogDescription className="text-[12px]">
            {!board ? 'Loading the queue…' : !isToday ? 'Calling patients in works on today’s queue only.' : queue.length ? `${queue.length} patient${queue.length === 1 ? '' : 's'} waiting${skipped.length ? `, ${skipped.length} skipped` : ''}.` : 'Nobody else is waiting.'}
          </DialogDescription>

          {isToday && (
            <AnimatePresence mode="wait" initial={false}>
              {candidate ? (
                <motion.div
                  key={candidate.appointment!.id}
                  initial={{ opacity: 0, x: 24 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -24 }}
                  transition={{ duration: 0.2 }}
                  className="mt-4"
                >
                  <div className="flex items-center gap-4 rounded-2xl border border-sky-500/30 bg-sky-500/5 p-4">
                    <span className={cn('flex size-16 shrink-0 items-center justify-center rounded-2xl border text-3xl font-black tabular-nums', STATE_META[kind!].tile)}>{candidate.token}</span>
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold tracking-[0.16em] text-sky-700 uppercase dark:text-sky-300">{pickedCell ? 'You picked' : kind === 'serving' ? 'Already called in' : 'Next in line'}</p>
                      <p className="truncate text-lg font-semibold">{candidate.appointment!.patientName || 'Patient'}</p>
                      <p className="text-xs text-muted-foreground">
                        Booked {to12h(candidate.time)}
                        {kind === 'no_show' ? ' · was marked no-show' : late ? ' · slot time passed' : ''}
                      </p>
                    </div>
                  </div>

                  <Button size="lg" className="mt-3 h-11 w-full gap-2 text-[15px]" disabled={busy !== null} onClick={() => void callIn(candidate)} autoFocus>
                    {busy === candidate.appointment!.id ? <Loader2 className="size-4 animate-spin" /> : kind === 'serving' ? <Play className="size-4" /> : <Megaphone className="size-4" />}
                    {kind === 'serving' ? `Open token ${candidate.token}’s consultation` : `Call in token ${candidate.token}`}
                  </Button>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <Button variant="outline" className="gap-1.5" disabled={busy !== null || kind !== 'waiting'} onClick={() => void noShow(candidate)} title="The patient did not turn up">
                      {busy === `ns-${candidate.appointment!.id}` ? <Loader2 className="size-3.5 animate-spin" /> : <UserX className="size-3.5" />} No-show
                    </Button>
                    <Button variant="outline" className="gap-1.5" disabled={busy !== null || (queue.length <= 1 && !pickedCell)} onClick={() => skip(candidate)} title="Leave them waiting and offer the next patient">
                      <SkipForward className="size-3.5" /> Skip
                    </Button>
                    <Button variant={picking ? 'secondary' : 'outline'} className="gap-1.5" disabled={busy !== null || !choosable.length} onClick={() => setPicking((p) => !p)} title="Call any other token">
                      <Hash className="size-3.5" /> Other token
                    </Button>
                  </div>
                </motion.div>
              ) : (
                <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-4 rounded-2xl border border-dashed border-border p-6 text-center">
                  <CheckCircle2 className="mx-auto size-8 text-emerald-500" />
                  <p className="mt-2 font-medium">{skipped.length ? 'Everyone left was skipped' : 'Queue is clear'}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{skipped.length ? 'Bring the skipped patients back, or pick a token.' : 'No one else is waiting for this doctor right now.'}</p>
                  <div className="mt-3 flex justify-center gap-2">
                    {skipped.length > 0 && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setSkipped([])}><RotateCcw className="size-3.5" /> Show skipped</Button>}
                    {choosable.length > 0 && <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setPicking((p) => !p)}><Hash className="size-3.5" /> Pick a token</Button>}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          )}

          <AnimatePresence initial={false}>
            {isToday && picking && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                <div className="mt-3 rounded-xl border border-border/70 bg-muted/30 p-3">
                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      pickTyped();
                    }}
                  >
                    <input
                      value={typed}
                      onChange={(e) => setTyped(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      inputMode="numeric"
                      placeholder="Token no."
                      className="h-8 w-28 rounded-lg border border-input bg-background px-2.5 text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                      aria-label="Token number"
                    />
                    <Button type="submit" size="sm" variant="outline" disabled={!typed}>Choose</Button>
                  </form>
                  <div className="mt-2.5 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                    {choosable.map((c) => {
                      const k = cellKind(c);
                      return (
                        <button
                          key={c.appointment!.id}
                          type="button"
                          onClick={() => {
                            setPicked(c.appointment!.id);
                            setPicking(false);
                          }}
                          className={cn('flex items-center gap-1.5 rounded-lg border px-2 py-1 text-left text-xs transition-colors hover:ring-2 hover:ring-primary/30', STATE_META[k].tile, picked === c.appointment!.id && 'ring-2 ring-primary')}
                          title={`${c.appointment!.patientName || 'Patient'} · ${to12h(c.time)} · ${STATE_META[k].label}`}
                        >
                          <span className="font-bold tabular-nums">{c.token}</span>
                          <span className="max-w-24 truncate">{c.appointment!.patientName?.split(' ')[0] || 'Patient'}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {isToday && after.length > 0 && (
            <p className="mt-3 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
              Then:
              {after.map((c) => (
                <span key={c.appointment!.id} className="rounded-md bg-muted px-1.5 py-0.5 font-semibold tabular-nums text-foreground/80">{c.token}</span>
              ))}
              {skipped.length > 0 && (
                <button type="button" className="ml-1 inline-flex items-center gap-0.5 font-medium text-primary hover:underline" onClick={() => setSkipped([])}>
                  <RotateCcw className="size-3" /> undo skips
                </button>
              )}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-5 py-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground" title="Tell the patient on WhatsApp (only patients who agreed)">
            <Switch checked={notify} onCheckedChange={setNotify} aria-label="Message the patient on WhatsApp" />
            <MessageCircle className="size-3.5" /> WhatsApp the patient
          </label>
          <Button variant="ghost" size="sm" className="gap-1" onClick={() => close(false)}>
            Stay here <ChevronRight className="size-3.5" />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}
