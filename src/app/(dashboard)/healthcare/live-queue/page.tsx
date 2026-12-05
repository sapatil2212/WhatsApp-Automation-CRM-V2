'use client';

/**
 * Live queue ("running token") board for the front desk and doctors.
 *
 * One doctor's day at a time: every slot of their schedule as a token tile
 * (booked / vacant / past), who is with the doctor now, who is next, and the
 * counts. Updates live from `appointments:changed` (any booking, call-in,
 * consultation finish, no-show or cancellation anywhere in the app), with a
 * periodic re-read as a fallback when the socket is down.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import {
  ArrowRight, CalendarDays, Check, ChevronLeft, ChevronRight, Clock, Copy, ExternalLink, Link2, Loader2, Megaphone, MonitorPlay, MoreHorizontal,
  RefreshCw, RotateCcw, Timer, UserX, Users, Wifi, WifiOff,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { STATE_META, ServingToken, SlotTile, StateLegend, cellKind, to12h } from '@/components/live-queue/queue-visuals';
import { QUEUE_ACTION_STATUS, allowedActions, type QueueAction, type QueueBoard, type QueueCell } from '@/lib/healthcare/live-queue';
import { api } from '@/lib/campaigns/api';
import { getSocket } from '@/lib/socket';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';

interface LiveQueueData {
  clinic: { name: string };
  doctors: Array<{ id: string; name: string; specialization: string | null }>;
  doctorId: string | null;
  date: string;
  today: string;
  timeZone: string;
  board: QueueBoard | null;
  display: { path: string };
  patientLinks: Record<string, string>;
}

const DOCTOR_KEY = 'live-queue:doctor';
const ACTION_LABEL: Record<QueueAction, string> = { call: 'Call in', done: 'Mark done', no_show: 'No-show', requeue: 'Back to queue' };
const ACTION_ICON: Record<QueueAction, typeof Check> = { call: Megaphone, done: Check, no_show: UserX, requeue: RotateCcw };

const shiftDate = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const prettyDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const minutesSince = (iso: string | null) => (iso ? Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)) : null);

type Confirm = { kind: 'action'; cell: QueueCell; action: QueueAction } | { kind: 'done_next' } | { kind: 'reset_link' };

export default function LiveQueuePage() {
  const { profile } = useAuth();
  const tenantId = (profile as { tenant_id?: string; tenantId?: string } | null)?.tenant_id ?? (profile as { tenantId?: string } | null)?.tenantId;

  const [data, setData] = useState<LiveQueueData | null>(null);
  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notify, setNotify] = useState(true);
  const [live, setLive] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [, setTick] = useState(0);

  useEffect(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem(DOCTOR_KEY) : null;
    if (saved) setDoctorId(saved);
  }, []);

  // Requests can overlap (socket pings + polling); only the latest one lands.
  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    const qs = new URLSearchParams();
    if (doctorId) qs.set('doctorId', doctorId);
    if (date) qs.set('date', date);
    try {
      const res = await api<LiveQueueData>(`/api/healthcare/live-queue?${qs}`);
      if (mine !== seq.current) return;
      setData(res.data);
      setError(null);
      if (!doctorId && res.data.doctorId) setDoctorId(res.data.doctorId);
      if (!date) setDate(res.data.date);
    } catch (e) {
      if (mine !== seq.current) return;
      // A remembered doctor that no longer exists: fall back to the first.
      if (doctorId && /doctor/i.test((e as Error).message)) {
        window.localStorage.removeItem(DOCTOR_KEY);
        setDoctorId(null);
        return;
      }
      setError((e as Error).message);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [doctorId, date]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live: any appointment change in the tenant re-reads the board (debounced).
  // Fallback: re-read every 15 s while the socket is down, every 60 s otherwise.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!tenantId) return;
    const socket = getSocket();
    const join = () => {
      socket.emit('join-tenant', tenantId);
      setLive(true);
      void load();
    };
    const drop = () => setLive(false);
    const refresh = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void load(), 250);
    };
    if (!socket.connected) socket.connect();
    else {
      socket.emit('join-tenant', tenantId);
      setLive(true);
    }
    socket.on('connect', join);
    socket.on('disconnect', drop);
    socket.on('appointments:changed', refresh);
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      socket.off('connect', join);
      socket.off('disconnect', drop);
      socket.off('appointments:changed', refresh);
      document.removeEventListener('visibilitychange', onVisible);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [tenantId, load]);

  useEffect(() => {
    const id = setInterval(() => void load(), live ? 60_000 : 15_000);
    return () => clearInterval(id);
  }, [live, load]);

  // "With doctor for N min" stays current between reads.
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const board = data?.board ?? null;
  const isToday = board?.when === 'today';
  const serving = board?.serving[0] ?? null;
  const selected = useMemo(() => board?.cells.find((c) => c.appointment?.id === selectedId) ?? null, [board, selectedId]);
  const doctor = data?.doctors.find((d) => d.id === data.doctorId) ?? null;
  const displayUrl = data && typeof window !== 'undefined' ? `${window.location.origin}${data.display.path}?doctorId=${data.doctorId ?? ''}` : '';

  const chooseDoctor = (id: string) => {
    window.localStorage.setItem(DOCTOR_KEY, id);
    setSelectedId(null);
    setDoctorId(id);
  };
  const chooseDate = (d: string) => {
    setSelectedId(null);
    setDate(d);
  };

  const runAction = async (cell: QueueCell, action: QueueAction) => {
    if (!cell.appointment) return;
    setBusy(cell.appointment.id);
    try {
      const res = await api<{ messaged: boolean }>(`/api/healthcare/consultations/queue/${cell.appointment.id}/status`, {
        method: 'POST',
        json: { status: QUEUE_ACTION_STATUS[action], notify },
      });
      toast.success(`Token ${cell.token}: ${ACTION_LABEL[action].toLowerCase()}.${res.data.messaged ? ' Patient notified on WhatsApp.' : ''}`);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const callNext = async (completeCurrent: boolean) => {
    if (!data?.doctorId) return;
    setBusy('call-next');
    try {
      const res = await api<{ called: { token: number } | null; completed: number[]; messaged: boolean }>('/api/healthcare/live-queue/call-next', {
        method: 'POST',
        json: { doctorId: data.doctorId, completeCurrent, notify },
      });
      const { called, completed } = res.data;
      const parts = [completed.length ? `Token ${completed.join(', ')} done` : '', called ? `token ${called.token} called in` : 'nobody else is waiting'].filter(Boolean);
      toast.success(`${parts.join(' · ').replace(/^./, (c) => c.toUpperCase())}.${res.data.messaged ? ' Patient notified on WhatsApp.' : ''}`);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const onAction = (cell: QueueCell, action: QueueAction) => {
    // Calling in and re-queueing are routine; ending a visit or a no-show asks first.
    if (action === 'call' || action === 'requeue') void runAction(cell, action);
    else setConfirm({ kind: 'action', cell, action });
  };

  const copyText = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      toast.error('Could not copy the link.');
    }
  };
  const copyLink = () => copyText(displayUrl, 'Screen link copied.');

  const resetLink = async () => {
    try {
      await api('/api/healthcare/live-queue/display-link', { method: 'POST', json: {} });
      toast.success('Screen link reset. Open the screen again on each TV.');
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const counts = board?.counts;
  const tiles = [
    { label: 'Waiting', value: counts?.waiting, cls: 'text-sky-600 dark:text-sky-400', icon: Users },
    { label: 'With doctor', value: counts?.serving, cls: 'text-emerald-600 dark:text-emerald-400', icon: Megaphone },
    { label: 'Done', value: counts?.done, cls: 'text-foreground', icon: Check },
    { label: 'No-show', value: counts?.noShow, cls: 'text-amber-600 dark:text-amber-400', icon: UserX },
    { label: 'Vacant', value: counts?.vacant, cls: 'text-muted-foreground', icon: CalendarDays },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            Live queue
            <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider', live ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-amber-500/10 text-amber-700 dark:text-amber-400')} title={live ? 'Updates arrive instantly' : 'Reconnecting; the board re-reads every 15 seconds meanwhile'}>
              {live ? <Wifi className="size-3" /> : <WifiOff className="size-3" />} {live ? 'Live' : 'Reconnecting'}
            </span>
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">Running tokens for each doctor&apos;s day, updated the moment anything changes.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 rounded-lg border border-border/70 bg-card px-2.5 py-1 text-xs" title="Send the patient a WhatsApp message on each change (only patients who agreed)">
            <Switch checked={notify} onCheckedChange={setNotify} aria-label="Notify patients on WhatsApp" />
            WhatsApp patients
          </label>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => window.open(displayUrl, '_blank', 'noopener')} disabled={!data}>
            <MonitorPlay className="size-3.5" /> Waiting-room screen
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="icon-sm" aria-label="Screen link options" title="Screen link options" disabled={!data} />}>
              <MoreHorizontal className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem onClick={() => void copyLink()}><Copy className="size-4" /> Copy screen link</DropdownMenuItem>
              <DropdownMenuItem onClick={() => window.open(data?.display.path, '_blank', 'noopener')}><ExternalLink className="size-4" /> Screen for all doctors</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setConfirm({ kind: 'reset_link' })}><RotateCcw className="size-4" /> Reset screen link</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" size="icon-sm" onClick={() => void load()} aria-label="Refresh" title="Refresh"><RefreshCw className={cn('size-3.5', loading && 'animate-spin')} /></Button>
        </div>
      </div>

      {/* Doctor + date */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={data?.doctorId ?? ''}
          onChange={(e) => chooseDoctor(e.target.value)}
          className="h-8 min-w-52 rounded-lg border border-border/70 bg-card px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          aria-label="Doctor"
          disabled={!data?.doctors.length}
        >
          {!data?.doctors.length && <option value="">No doctors yet</option>}
          {data?.doctors.map((d) => (
            <option key={d.id} value={d.id}>{d.name}{d.specialization ? ` · ${d.specialization}` : ''}</option>
          ))}
        </select>
        <div className="flex items-center rounded-lg border border-border/70 bg-card">
          <Button variant="ghost" size="icon-sm" aria-label="Previous day" onClick={() => data && chooseDate(shiftDate(data.date, -1))}><ChevronLeft className="size-4" /></Button>
          <input type="date" value={data?.date ?? ''} onChange={(e) => e.target.value && chooseDate(e.target.value)} className="h-7 bg-transparent px-1 text-sm tabular-nums outline-none" aria-label="Date" />
          <Button variant="ghost" size="icon-sm" aria-label="Next day" onClick={() => data && chooseDate(shiftDate(data.date, 1))}><ChevronRight className="size-4" /></Button>
        </div>
        {data && data.date !== data.today && (
          <Button variant="outline" size="sm" onClick={() => chooseDate(data.today)}>Today</Button>
        )}
        {data && <span className="text-xs text-muted-foreground">{prettyDate(data.date)}{board && board.when !== 'today' ? ` · ${board.when === 'past' ? 'past day' : 'upcoming day'}` : ''}</span>}
      </div>

      {error && <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</div>}

      {loading && !data ? (
        <div className="flex h-64 items-center justify-center text-muted-foreground"><Loader2 className="size-5 animate-spin" /></div>
      ) : !data?.doctors.length ? (
        <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">Add a doctor and their working hours in Business Setup to see the queue.</div>
      ) : board ? (
        <>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            {/* Now serving */}
            <div className="relative overflow-hidden rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 via-card to-card p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-700 dark:text-emerald-400">Now serving</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{doctor?.name}</p>
                </div>
                {board.delayMinutes !== null && board.delayMinutes > 5 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400"><Timer className="size-3" /> Running ~{board.delayMinutes} min late</span>
                )}
              </div>
              <div className="mt-2 flex items-end gap-5">
                <ServingToken token={serving?.token ?? null} className="text-7xl font-black leading-none tracking-tight text-emerald-700 sm:text-8xl dark:text-emerald-300" />
                <div className="min-w-0 pb-2">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div key={serving?.appointment?.id ?? 'none'} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.25 }}>
                      {serving ? (
                        <>
                          <p className="truncate text-lg font-semibold">{serving.appointment?.patientName || 'Patient'}</p>
                          <p className="flex items-center gap-1 text-xs text-muted-foreground">
                            <Clock className="size-3" /> Slot {to12h(serving.time)}
                            {minutesSince(serving.appointment?.calledAt ?? null) !== null && ` · with doctor ${minutesSince(serving.appointment?.calledAt ?? null)} min`}
                          </p>
                          {board.serving.length > 1 && <p className="mt-1 text-[11px] text-muted-foreground">Also in: token {board.serving.slice(1).map((c) => c.token).join(', ')}</p>}
                        </>
                      ) : (
                        <p className="text-sm text-muted-foreground">{board.upNext.length ? 'Nobody is with the doctor.' : board.counts.booked ? 'Queue finished for the day.' : 'No patients booked.'}</p>
                      )}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>
              {isToday && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {serving ? (
                    <>
                      <Button size="sm" className="gap-1.5" disabled={busy !== null} onClick={() => setConfirm({ kind: 'done_next' })}>
                        {busy === 'call-next' ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowRight className="size-3.5" />} Done &amp; call next
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={() => onAction(serving, 'done')}><Check className="size-3.5" /> Mark done</Button>
                    </>
                  ) : (
                    <Button size="sm" className="gap-1.5" disabled={busy !== null || !board.upNext.length} onClick={() => void callNext(false)}>
                      {busy === 'call-next' ? <Loader2 className="size-3.5 animate-spin" /> : <Megaphone className="size-3.5" />}
                      {board.upNext.length ? `Call next · token ${board.upNext[0].token}` : 'Nobody waiting'}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* Counts + up next */}
            <div className="space-y-3">
              <div className="grid grid-cols-5 gap-2">
                {tiles.map((t) => (
                  <div key={t.label} className="rounded-xl border border-border/70 bg-card px-2.5 py-2">
                    <p className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{t.label}</p>
                    <motion.p key={t.value} initial={{ y: -6, opacity: 0.3 }} animate={{ y: 0, opacity: 1 }} className={cn('text-xl font-bold tabular-nums', t.cls)}>{t.value ?? '—'}</motion.p>
                  </div>
                ))}
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-muted-foreground">
                  <span>{board.counts.done + board.counts.noShow} of {board.counts.booked} seen</span>
                  <span>{board.counts.slots} slots · {board.counts.booked} booked</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <motion.div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-sky-500" initial={false} animate={{ width: `${Math.round(board.progress * 100)}%` }} transition={{ type: 'spring', stiffness: 120, damping: 20 }} />
                </div>
              </div>
              <div className="rounded-2xl border border-border/70 bg-card p-3">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Up next</p>
                {board.upNext.length ? (
                  <ul className="space-y-1.5">
                    <AnimatePresence initial={false}>
                      {board.upNext.slice(0, 5).map((c, i) => (
                        <motion.li key={c.appointment!.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.25 }} className={cn('flex items-center gap-3 rounded-xl px-2.5 py-1.5', i === 0 ? 'bg-sky-500/10' : 'hover:bg-muted/50')}>
                          <span className="w-9 text-xl font-bold tabular-nums text-sky-700 dark:text-sky-300">{c.token}</span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{c.appointment!.patientName || 'Patient'}</p>
                            <p className="text-[11px] text-muted-foreground">{to12h(c.time)}{c.past ? ' · slot passed' : ''}</p>
                          </div>
                          {isToday && (
                            <div className="flex gap-1">
                              <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => onAction(c, 'call')} title="Call this token in now">Call</Button>
                              <Button size="xs" variant="ghost" disabled={busy !== null} onClick={() => onAction(c, 'no_show')} title="Mark no-show" aria-label={`Token ${c.token} no-show`}><UserX className="size-3" /></Button>
                            </div>
                          )}
                        </motion.li>
                      ))}
                    </AnimatePresence>
                    {board.upNext.length > 5 && <li className="px-2.5 text-[11px] text-muted-foreground">+{board.upNext.length - 5} more waiting</li>}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">Nobody waiting.</p>
                )}
              </div>
            </div>
          </div>

          {/* Slots */}
          <div className="rounded-2xl border border-border/70 bg-card p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">Today&apos;s tokens <span className="font-normal text-muted-foreground">· tap a token for actions</span></p>
              <StateLegend />
            </div>
            {board.cells.length ? (
              <motion.div layout className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8">
                {board.cells.map((c) => (
                  <SlotTile
                    key={`${c.token}-${c.time}`}
                    cell={c}
                    busy={busy === c.appointment?.id}
                    onClick={c.appointment ? () => setSelectedId(c.appointment!.id === selectedId ? null : c.appointment!.id) : undefined}
                  />
                ))}
              </motion.div>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">{board.closedReason ?? 'No slots on this day.'}</p>
            )}

            <AnimatePresence>
              {selected?.appointment && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                  <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2.5">
                    <span className="text-2xl font-black tabular-nums">{selected.token}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{selected.appointment.patientName || 'Patient'}</p>
                      <p className="text-[11px] text-muted-foreground">{to12h(selected.time)}–{to12h(selected.end)} · {STATE_META[cellKind(selected)].label}</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {allowedActions(selected.appointment.state)
                        .filter((a) => isToday || a === 'done' || a === 'no_show' || a === 'requeue')
                        .map((a) => {
                          const Icon = ACTION_ICON[a];
                          return (
                            <Button key={a} size="sm" variant={a === 'call' ? 'default' : 'outline'} className="gap-1.5" disabled={busy !== null} onClick={() => onAction(selected, a)}>
                              {busy === selected.appointment!.id ? <Loader2 className="size-3.5 animate-spin" /> : <Icon className="size-3.5" />} {ACTION_LABEL[a]}
                            </Button>
                          );
                        })}
                      {!allowedActions(selected.appointment.state).length && <span className="text-xs text-muted-foreground">Visit completed.</span>}
                      {data?.patientLinks[selected.appointment.id] && (
                        <Button size="sm" variant="ghost" className="gap-1.5" title="The patient's own live-queue page (sent on WhatsApp after booking)" onClick={() => void copyText(`${window.location.origin}${data.patientLinks[selected.appointment!.id]}`, 'Patient link copied.')}>
                          <Link2 className="size-3.5" /> Patient link
                        </Button>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </>
      ) : null}

      <ConfirmationDialog
        isOpen={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        variant={confirm?.kind === 'reset_link' || (confirm?.kind === 'action' && confirm.action === 'no_show') ? 'destructive' : 'default'}
        icon="warning"
        title={
          confirm?.kind === 'done_next'
            ? `Finish token ${serving?.token ?? ''} and call the next?`
            : confirm?.kind === 'reset_link'
              ? 'Reset the waiting-room screen link?'
              : confirm?.kind === 'action'
                ? `${ACTION_LABEL[confirm.action]}: token ${confirm.cell.token}?`
                : ''
        }
        description={
          confirm?.kind === 'done_next'
            ? `Token ${serving?.token ?? ''} is marked done and token ${board?.upNext[0]?.token ?? '—'} is called in.`
            : confirm?.kind === 'reset_link'
              ? 'Every screen showing the current link stops updating. Open the new link on each TV.'
              : confirm?.kind === 'action' && confirm.action === 'no_show'
                ? 'The patient is marked as missed and can be brought back to the queue later.'
                : 'The visit is closed.'
        }
        notes={
          confirm?.kind === 'done_next' || (confirm?.kind === 'action' && confirm.action === 'done')
            ? ['An open consultation is closed as it is; a draft prescription is not issued. Doctors should finish from the consultation screen to issue one.', ...(notify ? ['Patients who agreed get the WhatsApp message.'] : [])]
            : confirm?.kind === 'action' && notify
              ? ['Patients who agreed get the WhatsApp message.']
              : undefined
        }
        confirmText={confirm?.kind === 'done_next' ? 'Done & call next' : confirm?.kind === 'reset_link' ? 'Reset link' : confirm?.kind === 'action' ? ACTION_LABEL[confirm.action] : 'Confirm'}
        onConfirm={async () => {
          if (!confirm) return;
          if (confirm.kind === 'done_next') await callNext(true);
          else if (confirm.kind === 'reset_link') await resetLink();
          else await runAction(confirm.cell, confirm.action);
        }}
      />
    </div>
  );
}
