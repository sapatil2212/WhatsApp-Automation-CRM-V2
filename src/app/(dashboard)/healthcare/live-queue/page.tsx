'use client';

/**
 * Live queue ("running token") board for the front desk and doctors.
 *
 * One doctor's day at a time: every slot of their schedule as a token tile
 * (booked / vacant / past), who is with the doctor now, who is next, and the
 * counts. Updates live from `appointments:changed` (any booking, call-in,
 * consultation finish, no-show or cancellation anywhere in the app), with a
 * periodic re-read as a fallback when the socket is down.
 *
 * Built to be readable at a glance by someone new at the desk: a short
 * "how it works" strip, a single obvious next action, counts that double as
 * filters, token search, a details panel that explains each action, and
 * keyboard shortcuts for regulars.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import {
  ArrowRight, ArrowUpDown, CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, CircleDashed, Clock, Copy, ExternalLink, HelpCircle, Keyboard, Link2,
  Loader2, Megaphone, MessageCircle, MonitorPlay, MoreHorizontal, RefreshCw, RotateCcw, Search, Stethoscope, Timer, UserX, Users, Wifi, WifiOff, X,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { STATE_META, ServingToken, SlotTile, cellKind, to12h } from '@/components/live-queue/queue-visuals';
import { QUEUE_ACTION_STATUS, allowedActions, fromMinutes, toMinutes, type QueueAction, type QueueBoard, type QueueCell, type QueueState } from '@/lib/healthcare/live-queue';
import { api } from '@/lib/campaigns/api';
import { getSocket } from '@/lib/socket';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import { useCallInGuard } from '@/components/live-queue/call-in-guard';
import { MoveTokenDialog } from '@/components/live-queue/move-token-dialog';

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

type Kind = QueueState | 'vacant' | 'past';
type Filter = 'all' | 'waiting' | 'serving' | 'done' | 'no_show' | 'vacant';
type Confirm = { kind: 'action'; cell: QueueCell; action: QueueAction } | { kind: 'done_next' } | { kind: 'reset_link' };

const DOCTOR_KEY = 'live-queue:doctor';
const GUIDE_KEY = 'live-queue:guide-hidden';

const ACTION_LABEL: Record<QueueAction, string> = { call: 'Call in', done: 'Mark done', no_show: 'No-show', requeue: 'Back to queue' };
const ACTION_ICON: Record<QueueAction, typeof Check> = { call: Megaphone, done: Check, no_show: UserX, requeue: RotateCcw };
const ACTION_HELP: Record<QueueAction, string> = {
  call: 'Shows this token on the waiting-room screen as “now serving”.',
  done: 'The visit is over and the patient has left the room.',
  no_show: 'The patient did not turn up. You can bring them back later.',
  requeue: 'Puts the patient back in line to be called.',
};

const shiftDate = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const prettyDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const initials = (name: string) =>
  name
    .replace(/^dr\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

/** Minutes since midnight on the clinic's clock. */
function clinicMinutes(timeZone: string, at = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
    const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    return n('hour') * 60 + n('minute');
  } catch {
    return at.getHours() * 60 + at.getMinutes();
  }
}

/** `4:05` under an hour, `1 h 05 m` after. */
function elapsed(fromIso: string | null, now: number): string | null {
  if (!fromIso) return null;
  const s = Math.max(0, Math.floor((now - Date.parse(fromIso)) / 1000));
  const m = Math.floor(s / 60);
  if (m >= 60) return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} m`;
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** Re-renders every `ms` while `on`; returns Date.now(). */
function useNow(ms: number, on = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms, on]);
  return now;
}

const FILTERS: Array<{ id: Exclude<Filter, 'all'>; label: string; hint: string; icon: typeof Users; dot: string; text: string; count: (b: QueueBoard) => number }> = [
  { id: 'waiting', label: 'Waiting', hint: 'Booked and not called yet', icon: Users, dot: STATE_META.waiting.dot, text: 'text-sky-600 dark:text-sky-400', count: (b) => b.counts.waiting },
  { id: 'serving', label: 'With doctor', hint: 'Called in, being seen now', icon: Stethoscope, dot: STATE_META.serving.dot, text: 'text-emerald-600 dark:text-emerald-400', count: (b) => b.counts.serving },
  { id: 'done', label: 'Done', hint: 'Visit finished', icon: CheckCircle2, dot: STATE_META.done.dot, text: 'text-foreground', count: (b) => b.counts.done },
  { id: 'no_show', label: 'No-show', hint: 'Did not turn up', icon: UserX, dot: STATE_META.no_show.dot, text: 'text-amber-600 dark:text-amber-400', count: (b) => b.counts.noShow },
  { id: 'vacant', label: 'Free slots', hint: 'Still open for booking', icon: CircleDashed, dot: STATE_META.vacant.dot, text: 'text-muted-foreground', count: (b) => b.counts.vacant },
];

const PERIODS = [
  { label: 'Morning', until: 12 * 60 },
  { label: 'Afternoon', until: 17 * 60 },
  { label: 'Evening', until: 24 * 60 },
];

function matchesFilter(kind: Kind, f: Filter): boolean {
  if (f === 'all') return true;
  return kind === f;
}

function matchesSearch(c: QueueCell, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  if (/^\d+$/.test(s)) return String(c.token) === s;
  return Boolean(c.appointment?.patientName?.toLowerCase().includes(s));
}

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
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [guide, setGuide] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem(DOCTOR_KEY);
    if (saved) setDoctorId(saved);
    setGuide(window.localStorage.getItem(GUIDE_KEY) !== '1');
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

  const board = data?.board ?? null;
  const isToday = board?.when === 'today';
  const serving = board?.serving[0] ?? null;
  // Next to go in: a token already called in while another was still in, else the first waiting.
  const next = board?.line[0] ?? null;
  // The consultation timer ticks every second while someone is in.
  const now = useNow(serving ? 1000 : 30_000);
  const nowMin = data ? clinicMinutes(data.timeZone, new Date(now)) : 0;
  const selected = useMemo(() => board?.cells.find((c) => c.appointment?.id === selectedId) ?? null, [board, selectedId]);
  const doctor = data?.doctors.find((d) => d.id === data.doctorId) ?? null;
  const displayUrl = data && typeof window !== 'undefined' ? `${window.location.origin}${data.display.path}?doctorId=${data.doctorId ?? ''}` : '';
  const searching = query.trim() !== '';

  /** When a waiting token is likely to be called: its slot, pushed back by the current delay. */
  const expectedAt = (c: QueueCell) => (isToday ? fromMinutes(Math.max(nowMin, toMinutes(c.time) + (board?.delayMinutes ?? 0))) : c.time);

  const groups = useMemo(() => {
    if (!board) return [];
    const out: Array<{ label: string; cells: QueueCell[] }> = [];
    for (const c of board.cells) {
      const label = PERIODS.find((p) => toMinutes(c.time) < p.until)?.label ?? 'Evening';
      const g = out.find((x) => x.label === label);
      if (g) g.cells.push(c);
      else out.push({ label, cells: [c] });
    }
    return out;
  }, [board]);

  const visibleCount = useMemo(
    () => (board ? board.cells.filter((c) => matchesFilter(cellKind(c), filter) && matchesSearch(c, query)).length : 0),
    [board, filter, query],
  );

  const chooseDoctor = (id: string) => {
    window.localStorage.setItem(DOCTOR_KEY, id);
    setSelectedId(null);
    setDoctorId(id);
  };
  const chooseDate = (d: string) => {
    setSelectedId(null);
    setDate(d);
  };
  const hideGuide = () => {
    window.localStorage.setItem(GUIDE_KEY, '1');
    setGuide(false);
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

  // One patient with the doctor at a time: calling another in while someone is still in asks first.
  const guard = useCallInGuard({ board, notify, call: (cell) => runAction(cell, 'call') });
  const [moving, setMoving] = useState<QueueCell | null>(null);

  const onAction = (cell: QueueCell, action: QueueAction) => {
    // Calling in and re-queueing are routine; ending a visit or a no-show asks first.
    if (action === 'call') guard.request(cell);
    else if (action === 'requeue') void runAction(cell, action);
    else setConfirm({ kind: 'action', cell, action });
  };

  /** The one thing to do next: finish the current visit and call the next, or call the next. */
  const primary = () => {
    if (!isToday || busy) return;
    if (serving) setConfirm({ kind: 'done_next' });
    else if (next) void callNext(false);
  };

  const copyText = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      toast.error('Could not copy the link.');
    }
  };

  const resetLink = async () => {
    try {
      await api('/api/healthcare/live-queue/display-link', { method: 'POST', json: {} });
      toast.success('Screen link reset. Open the screen again on each TV.');
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  // Shortcuts: N next, / find, T today, Esc clear. Never while typing or in a dialog.
  const keys = useRef({ primary, data, chooseDate });
  keys.current = { primary, data, chooseDate };
  const overlayOpen = confirm !== null || selected !== null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) {
        if (e.key === 'Escape' && t === searchRef.current) {
          setQuery('');
          t.blur();
        }
        return;
      }
      if (overlayOpen) return;
      const k = e.key.toLowerCase();
      if (k === 'n') {
        e.preventDefault();
        keys.current.primary();
      } else if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (k === 't' && keys.current.data) {
        keys.current.chooseDate(keys.current.data.today);
      } else if (e.key === 'Escape') {
        setFilter('all');
        setQuery('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlayOpen]);

  const hint = !board
    ? null
    : board.when === 'past'
      ? 'This day is over. You can still correct a token (mark done, no-show or back to queue).'
      : board.when === 'future'
        ? 'This day hasn’t started. Calling patients in opens on the day.'
        : serving
          ? `When token ${serving.token} leaves the room, press “Done & call next”${next ? ` to bring in token ${next.token}` : ''}.`
          : next
            ? `Nobody is with the doctor. Press “Call in” to bring in token ${next.token}.`
            : board.counts.booked
              ? 'Everyone booked for today has been seen. 🎉'
              : 'No patients are booked for today yet.';

  return (
    <div className="space-y-5 pb-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            Live queue
            <span
              className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase', live ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-amber-500/10 text-amber-700 dark:text-amber-400')}
              title={live ? 'Changes appear instantly' : 'Reconnecting; the board re-reads every 15 seconds meanwhile'}
            >
              {live ? <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-75" /><span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" /></span> : <WifiOff className="size-3" />}
              {live ? 'Live' : 'Reconnecting'}
            </span>
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">Call patients in, track who is with the doctor, and keep the waiting room informed.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label
            className={cn('flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1 text-xs transition-colors', notify ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-border/70 bg-card')}
            title="Send the patient a WhatsApp message when they are called in, marked done or missed (only patients who agreed to messages)"
          >
            <Switch checked={notify} onCheckedChange={setNotify} aria-label="Message patients on WhatsApp" />
            <MessageCircle className={cn('size-3.5', notify ? 'text-emerald-600' : 'text-muted-foreground')} />
            {notify ? 'WhatsApp updates on' : 'WhatsApp updates off'}
          </label>
          <div className="flex">
            <Button variant="outline" size="sm" className="gap-1.5 rounded-r-none" onClick={() => window.open(displayUrl, '_blank', 'noopener')} disabled={!data} title="Open the big-screen view for the waiting-room TV">
              <MonitorPlay className="size-3.5" /> Waiting-room screen
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="icon-sm" className="-ml-px rounded-l-none" aria-label="Screen link options" title="Screen link options" disabled={!data} />}>
                <MoreHorizontal className="size-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem onClick={() => void copyText(displayUrl, 'Screen link copied. Open it on the TV browser.')}><Copy className="size-4" /> Copy screen link</DropdownMenuItem>
                <DropdownMenuItem onClick={() => window.open(data?.display.path, '_blank', 'noopener')}><ExternalLink className="size-4" /> Screen for all doctors</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => setConfirm({ kind: 'reset_link' })}><RotateCcw className="size-4" /> Reset screen link</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Button variant="outline" size="icon-sm" onClick={() => (guide ? hideGuide() : setGuide(true))} aria-label="How it works" title="How it works"><HelpCircle className="size-3.5" /></Button>
          <Button variant="outline" size="icon-sm" onClick={() => void load()} aria-label="Refresh" title="Refresh"><RefreshCw className={cn('size-3.5', loading && 'animate-spin')} /></Button>
        </div>
      </div>

      {/* How it works */}
      <AnimatePresence initial={false}>
        {guide && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
            <div className="relative rounded-2xl border border-primary/20 bg-primary/[0.04] p-4">
              <button type="button" onClick={hideGuide} className="absolute top-2.5 right-2.5 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Hide guide"><X className="size-4" /></button>
              <p className="mb-3 text-sm font-semibold">How the live queue works</p>
              <ol className="grid gap-3 sm:grid-cols-3">
                {[
                  { icon: Megaphone, title: 'Call in', text: 'Press “Call in”. The token shows on the waiting-room screen and the patient’s phone.', tone: 'bg-sky-500/10 text-sky-700 dark:text-sky-300' },
                  { icon: Stethoscope, title: 'With doctor', text: 'The patient is being seen. A timer shows how long they have been in.', tone: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
                  { icon: ArrowRight, title: 'Done & call next', text: 'When they leave, one press closes the visit and calls the next token.', tone: 'bg-violet-500/10 text-violet-700 dark:text-violet-300' },
                ].map((s, i) => (
                  <li key={s.title} className="flex gap-3">
                    <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl', s.tone)}><s.icon className="size-4" /></span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium"><span className="text-muted-foreground">{i + 1}.</span> {s.title}</p>
                      <p className="text-xs leading-relaxed text-muted-foreground">{s.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <p className="mt-3 text-xs text-muted-foreground">Tap any token below to see details, mark a no-show, or copy the patient’s live link. Patients get that link on WhatsApp after booking.</p>
              <div className="mt-3 flex justify-end">
                <Button size="sm" variant="outline" onClick={hideGuide}>Got it</Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Doctor + date */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card p-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          {data && data.doctors.length > 0 && data.doctors.length <= 8 ? (
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="tablist" aria-label="Doctor">
              {data.doctors.map((d) => {
                const on = d.id === data.doctorId;
                return (
                  <button
                    key={d.id}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => chooseDoctor(d.id)}
                    className={cn(
                      'relative flex shrink-0 items-center gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors',
                      on ? 'text-primary-foreground' : 'hover:bg-muted',
                    )}
                  >
                    {on && <motion.span layoutId="lq-doctor" className="absolute inset-0 rounded-xl bg-primary" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
                    <span className={cn('relative flex size-7 items-center justify-center rounded-full text-[11px] font-bold', on ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground')}>{initials(d.name) || 'D'}</span>
                    <span className="relative min-w-0">
                      <span className="block max-w-44 truncate text-sm font-medium leading-tight">{d.name}</span>
                      {d.specialization && <span className={cn('block max-w-44 truncate text-[10px] leading-tight', on ? 'text-primary-foreground/75' : 'text-muted-foreground')}>{d.specialization}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <select
              value={data?.doctorId ?? ''}
              onChange={(e) => chooseDoctor(e.target.value)}
              className="h-9 min-w-56 rounded-lg border border-border/70 bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              aria-label="Doctor"
              disabled={!data?.doctors.length}
            >
              {!data?.doctors.length && <option value="">No doctors yet</option>}
              {data?.doctors.map((d) => (
                <option key={d.id} value={d.id}>{d.name}{d.specialization ? ` · ${d.specialization}` : ''}</option>
              ))}
            </select>
          )}
        </div>
        {data && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg bg-muted p-0.5 text-xs font-medium" role="group" aria-label="Day">
              {[
                { label: 'Yesterday', d: shiftDate(data.today, -1) },
                { label: 'Today', d: data.today },
                { label: 'Tomorrow', d: shiftDate(data.today, 1) },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  onClick={() => chooseDate(o.d)}
                  aria-pressed={data.date === o.d}
                  className={cn('rounded-md px-2.5 py-1 transition-colors', data.date === o.d ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
                >
                  {o.label}
                </button>
              ))}
            </div>
            <div className="flex items-center rounded-lg border border-border/70 bg-background">
              <Button variant="ghost" size="icon-sm" aria-label="Previous day" onClick={() => chooseDate(shiftDate(data.date, -1))}><ChevronLeft className="size-4" /></Button>
              <label className="flex items-center gap-1.5 px-1">
                <CalendarDays className="size-3.5 text-muted-foreground" />
                <input type="date" value={data.date} onChange={(e) => e.target.value && chooseDate(e.target.value)} className="h-7 bg-transparent text-sm tabular-nums outline-none" aria-label="Pick a date" />
              </label>
              <Button variant="ghost" size="icon-sm" aria-label="Next day" onClick={() => chooseDate(shiftDate(data.date, 1))}><ChevronRight className="size-4" /></Button>
            </div>
          </div>
        )}
      </div>

      {error && <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</div>}

      {loading && !data ? (
        <div className="space-y-4" aria-busy>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <div className="h-64 animate-pulse rounded-2xl bg-muted" />
            <div className="h-64 animate-pulse rounded-2xl bg-muted" />
          </div>
          <div className="h-48 animate-pulse rounded-2xl bg-muted" />
        </div>
      ) : !data?.doctors.length ? (
        <div className="rounded-2xl border border-dashed border-border p-10 text-center">
          <Stethoscope className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-3 font-medium">No doctors yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Add a doctor and their working hours in Business Setup, and their day appears here as a queue.</p>
        </div>
      ) : board ? (
        <>
          {/* What's happening + what to do */}
          <div className="flex items-center gap-2 text-sm">
            <span className="font-semibold">{prettyDate(board.date)}</span>
            {board.when !== 'today' && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{board.when === 'past' ? 'Past day' : 'Upcoming'}</span>
            )}
            {board.when !== 'today' && (
              <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => chooseDate(data.today)}>Back to today</button>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            {/* Now serving */}
            <section className="relative flex flex-col overflow-hidden rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 via-card to-card" aria-label="Now serving">
              <div className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.18em] text-emerald-700 uppercase dark:text-emerald-400">Now with the doctor</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{doctor?.name}{doctor?.specialization ? ` · ${doctor.specialization}` : ''}</p>
                  </div>
                  {board.delayMinutes !== null && board.delayMinutes > 5 ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400" title="How far behind the booked slot times the doctor is"><Timer className="size-3" /> ~{board.delayMinutes} min behind</span>
                  ) : isToday && board.counts.booked > 0 ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400"><Clock className="size-3" /> On time</span>
                  ) : null}
                </div>

                <div className="mt-3 flex items-center gap-5">
                  <div className={cn('flex size-28 shrink-0 items-center justify-center rounded-3xl sm:size-32', serving ? 'bg-emerald-500/15 ring-2 ring-emerald-500/30' : 'bg-muted/60')}>
                    <ServingToken token={serving?.token ?? null} className="text-6xl font-black leading-none tracking-tight text-emerald-700 sm:text-7xl dark:text-emerald-300" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div key={serving?.appointment?.id ?? 'none'} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.25 }}>
                        {serving ? (
                          <>
                            <button type="button" className="block max-w-full truncate text-left text-xl font-semibold hover:underline" onClick={() => setSelectedId(serving.appointment!.id)}>
                              {serving.appointment?.patientName || 'Patient'}
                            </button>
                            <p className="mt-0.5 text-xs text-muted-foreground">Token {serving.token} · booked for {to12h(serving.time)}</p>
                            {serving.appointment?.calledAt && (
                              <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-background/70 px-2 py-1 text-sm font-medium tabular-nums ring-1 ring-border/60" title="Time since the patient was called in">
                                <Timer className="size-3.5 text-emerald-600" /> In for {elapsed(serving.appointment.calledAt, now)}
                              </p>
                            )}
                            {board.serving.length > 1 && <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">Token {board.serving.slice(1).map((c) => c.token).join(', ')} already called in, waiting to go in next.</p>}
                          </>
                        ) : (
                          <>
                            <p className="text-lg font-semibold">{next ? 'Room is free' : board.counts.booked ? 'All done' : 'No bookings'}</p>
                            <p className="mt-0.5 text-sm text-muted-foreground">
                              {next ? `Token ${next.token} (${next.appointment?.patientName || 'patient'}) is next.` : board.counts.booked ? 'Everyone booked has been seen.' : board.closedReason ?? 'Nobody is booked with this doctor on this day.'}
                            </p>
                          </>
                        )}
                      </motion.div>
                    </AnimatePresence>
                  </div>
                </div>

                {isToday && (serving || next) && (
                  <div className="mt-5 flex flex-wrap items-center gap-2">
                    {serving ? (
                      <>
                        <Button size="lg" className="gap-2 shadow-sm" disabled={busy !== null} onClick={primary}>
                          {busy === 'call-next' ? <Loader2 className="size-4 animate-spin" /> : <ArrowRight className="size-4" />}
                          {next ? `Done & call token ${next.token}` : 'Done, nobody waiting'}
                          <kbd className="ml-1 hidden rounded border border-primary-foreground/30 px-1 text-[10px] font-medium opacity-80 sm:inline">N</kbd>
                        </Button>
                        <Button size="lg" variant="outline" className="gap-1.5" disabled={busy !== null} onClick={() => onAction(serving, 'done')}><Check className="size-4" /> Just mark done</Button>
                      </>
                    ) : next ? (
                      <Button size="lg" className="gap-2 shadow-sm" disabled={busy !== null} onClick={primary}>
                        {busy === 'call-next' ? <Loader2 className="size-4 animate-spin" /> : <Megaphone className="size-4" />}
                        Call in token {next.token}
                        <kbd className="ml-1 hidden rounded border border-primary-foreground/30 px-1 text-[10px] font-medium opacity-80 sm:inline">N</kbd>
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>

              {hint && (
                <div className="mt-auto flex items-start gap-2 border-t border-emerald-500/15 bg-background/50 px-5 py-2.5 text-xs text-muted-foreground">
                  <HelpCircle className="mt-px size-3.5 shrink-0" />
                  <span>{hint}</span>
                </div>
              )}
            </section>

            {/* Counts + up next */}
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-5 gap-2" role="group" aria-label="Filter tokens">
                {FILTERS.map((f) => {
                  const on = filter === f.id;
                  const value = f.count(board);
                  return (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setFilter(on ? 'all' : f.id)}
                      title={`${f.hint}. Click to highlight these tokens.`}
                      className={cn(
                        'group rounded-xl border bg-card px-2 py-2 text-left transition-all hover:border-primary/40 hover:shadow-sm',
                        on ? 'border-primary ring-2 ring-primary/30' : 'border-border/70',
                      )}
                    >
                      <span className="flex items-center gap-1.5">
                        <span className={cn('size-2 shrink-0 rounded-full', f.dot)} aria-hidden />
                        <span className="truncate text-[10px] font-medium tracking-wider text-muted-foreground uppercase">{f.label}</span>
                      </span>
                      <motion.span key={value} initial={{ y: -6, opacity: 0.3 }} animate={{ y: 0, opacity: 1 }} className={cn('mt-0.5 block text-2xl font-bold tabular-nums', f.text)}>{value}</motion.span>
                    </button>
                  );
                })}
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-muted-foreground">
                  <span><span className="font-semibold text-foreground">{board.counts.done + board.counts.noShow}</span> of {board.counts.booked} patients seen</span>
                  <span>{board.counts.booked} booked · {board.counts.slots} slots</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(board.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Day progress">
                  <motion.div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-sky-500" initial={false} animate={{ width: `${Math.round(board.progress * 100)}%` }} transition={{ type: 'spring', stiffness: 120, damping: 20 }} />
                </div>
              </div>
              <div className="flex-1 rounded-2xl border border-border/70 bg-card p-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-[11px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">Up next</p>
                  {board.line.length > 0 && <p className="text-[11px] text-muted-foreground">{board.line.length} in line</p>}
                </div>
                {board.line.length ? (
                  <ul className="space-y-1">
                    <AnimatePresence initial={false}>
                      {board.line.slice(0, 5).map((c, i) => (
                        <motion.li
                          key={c.appointment!.id}
                          layout
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, x: -24 }}
                          transition={{ duration: 0.25 }}
                          className={cn('group flex items-center gap-3 rounded-xl px-2 py-1.5 transition-colors', i === 0 ? 'bg-sky-500/10' : 'hover:bg-muted/60')}
                        >
                          <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setSelectedId(c.appointment!.id)} title="Open details">
                            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sky-500/10 text-lg font-bold tabular-nums text-sky-700 dark:text-sky-300">{c.token}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium">
                                {c.appointment!.patientName || 'Patient'}
                                {i === 0 && <span className="ml-1.5 rounded bg-sky-500/15 px-1 py-px text-[9px] font-bold tracking-wider text-sky-700 uppercase dark:text-sky-300">Next</span>}
                                {c.appointment!.state === 'serving' && <span className="ml-1.5 rounded bg-amber-500/15 px-1 py-px text-[9px] font-bold tracking-wider text-amber-700 uppercase dark:text-amber-300">Called in</span>}
                              </span>
                              <span className="block text-[11px] text-muted-foreground">
                                Booked {to12h(c.time)}
                                {isToday && expectedAt(c) !== c.time ? ` · likely ~${to12h(expectedAt(c))}` : ''}
                                {c.past ? ' · running late' : ''}
                              </span>
                            </span>
                          </button>
                          {isToday && c.appointment!.state === 'waiting' && (
                            <div className="flex gap-1 opacity-100 transition-opacity sm:opacity-60 sm:group-hover:opacity-100">
                              <Button size="xs" variant={i === 0 && !serving ? 'default' : 'outline'} disabled={busy !== null} onClick={() => onAction(c, 'call')} title="Call this token in now">Call in</Button>
                              <Button size="xs" variant="ghost" disabled={busy !== null} onClick={() => onAction(c, 'no_show')} title="Did not turn up" aria-label={`Token ${c.token} no-show`}><UserX className="size-3" /></Button>
                            </div>
                          )}
                        </motion.li>
                      ))}
                    </AnimatePresence>
                    {board.line.length > 5 && (
                      <li>
                        <button type="button" className="px-2 text-[11px] font-medium text-primary hover:underline" onClick={() => setFilter('waiting')}>+{board.line.length - 5} more in line · show all</button>
                      </li>
                    )}
                  </ul>
                ) : (
                  <div className="flex flex-col items-center justify-center py-6 text-center text-sm text-muted-foreground">
                    <CheckCircle2 className="mb-1.5 size-6 opacity-50" />
                    Nobody is waiting.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Slots */}
          <section className="rounded-2xl border border-border/70 bg-card p-4" aria-label="Tokens">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">All tokens for the day</p>
                <p className="text-[11px] text-muted-foreground">Tap a token for details and actions. Colours match the counts above.</p>
              </div>
              <div className="flex items-center gap-2">
                <AnimatePresence>
                  {(filter !== 'all' || searching) && (
                    <motion.button
                      type="button"
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      onClick={() => {
                        setFilter('all');
                        setQuery('');
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary hover:bg-primary/15"
                    >
                      {visibleCount} shown{filter !== 'all' ? ` · ${FILTERS.find((f) => f.id === filter)?.label}` : ''} <X className="size-3" />
                    </motion.button>
                  )}
                </AnimatePresence>
                <label className="relative flex items-center">
                  <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
                  <input
                    ref={searchRef}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Find token or patient"
                    className="h-8 w-48 rounded-lg border border-border/70 bg-background pr-7 pl-8 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    aria-label="Find a token or patient"
                  />
                  {!searching && <kbd className="pointer-events-none absolute right-2 rounded border border-border px-1 text-[10px] text-muted-foreground">/</kbd>}
                </label>
              </div>
            </div>

            {board.cells.length ? (
              <div className="space-y-4">
                {groups.map((g) => {
                  const booked = g.cells.filter((c) => c.appointment).length;
                  const free = g.cells.filter((c) => !c.appointment && !c.past).length;
                  return (
                    <div key={g.label}>
                      {groups.length > 1 && (
                        <div className="mb-2 flex items-center gap-2 text-[11px] text-muted-foreground">
                          <span className="font-semibold tracking-wider text-foreground/80 uppercase">{g.label}</span>
                          <span>{to12h(g.cells[0].time)} – {to12h(g.cells[g.cells.length - 1].end)}</span>
                          <span className="h-px flex-1 bg-border" />
                          <span>{booked} booked{free ? ` · ${free} free` : ''}</span>
                        </div>
                      )}
                      <motion.div layout className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8">
                        {g.cells.map((c) => {
                          const kind = cellKind(c);
                          const shown = matchesFilter(kind, filter) && matchesSearch(c, query);
                          const current = isToday && toMinutes(c.time) <= nowMin && nowMin < toMinutes(c.end);
                          return (
                            <SlotTile
                              key={`${c.token}-${c.time}`}
                              cell={c}
                              busy={busy === c.appointment?.id}
                              selected={Boolean(c.appointment && c.appointment.id === selectedId)}
                              dimmed={!shown}
                              current={current}
                              onClick={c.appointment ? () => setSelectedId(c.appointment!.id) : undefined}
                            />
                          );
                        })}
                      </motion.div>
                    </div>
                  );
                })}
                {visibleCount === 0 && (filter !== 'all' || searching) && (
                  <p className="text-center text-xs text-muted-foreground">No token matches. <button type="button" className="font-medium text-primary hover:underline" onClick={() => { setFilter('all'); setQuery(''); }}>Show all</button></p>
                )}
              </div>
            ) : (
              <div className="py-8 text-center">
                <CalendarDays className="mx-auto size-7 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">{board.closedReason ?? 'No slots on this day'}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">Pick another day, or check the doctor’s working hours in Business Setup.</p>
              </div>
            )}
          </section>

          <p className="hidden items-center gap-3 text-[11px] text-muted-foreground md:flex">
            <Keyboard className="size-3.5" />
            <span><kbd className="rounded border border-border px-1">N</kbd> call next</span>
            <span><kbd className="rounded border border-border px-1">/</kbd> find a token</span>
            <span><kbd className="rounded border border-border px-1">T</kbd> today</span>
            <span><kbd className="rounded border border-border px-1">Esc</kbd> clear filters</span>
            <span className="ml-auto inline-flex items-center gap-1">{live ? <Wifi className="size-3" /> : <WifiOff className="size-3" />} {live ? 'Updates arrive instantly' : 'Checking for updates every 15 s'}</span>
          </p>
        </>
      ) : null}

      {/* Token details */}
      <Sheet open={selected !== null} onOpenChange={(o) => !o && setSelectedId(null)}>
        <SheetContent side="right" className="w-full gap-0 sm:max-w-md">
          {selected?.appointment && (() => {
            const kind = cellKind(selected);
            const meta = STATE_META[kind];
            const state = selected.appointment.state;
            const actions = allowedActions(state).filter((a) => isToday || a === 'done' || a === 'no_show' || a === 'requeue');
            const link = data?.patientLinks[selected.appointment.id];
            const steps = [
              { label: 'Booked', detail: `Slot ${to12h(selected.time)} – ${to12h(selected.end)}`, on: true },
              {
                label: state === 'no_show' ? 'Did not turn up' : state === 'cancelled' ? 'Cancelled' : 'Called in',
                detail: selected.appointment.calledAt ? new Date(selected.appointment.calledAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : state === 'waiting' ? (isToday ? `Likely around ${to12h(expectedAt(selected))}` : 'Not yet') : '',
                on: state !== 'waiting',
                warn: state === 'no_show' || state === 'cancelled',
              },
              { label: 'Visit done', detail: state === 'serving' ? `In for ${elapsed(selected.appointment.calledAt, now) ?? '—'}` : '', on: state === 'done' },
            ];
            return (
              <>
                <SheetHeader className="border-b border-border/60 pr-12">
                  <div className="flex items-center gap-3">
                    <span className={cn('flex size-14 shrink-0 items-center justify-center rounded-2xl border text-2xl font-black tabular-nums', meta.tile)}>{selected.token}</span>
                    <div className="min-w-0">
                      <SheetTitle className="truncate text-lg font-semibold">{selected.appointment.patientName || 'Patient'}</SheetTitle>
                      <SheetDescription className="flex items-center gap-1.5">
                        <span className={cn('size-2 rounded-full', meta.dot)} /> {meta.label} · {to12h(selected.time)}
                      </SheetDescription>
                    </div>
                  </div>
                </SheetHeader>

                <div className="flex-1 space-y-5 overflow-y-auto p-4">
                  <ol className="space-y-0">
                    {steps.map((s, i) => (
                      <li key={s.label} className="flex gap-3">
                        <div className="flex flex-col items-center">
                          <span className={cn('flex size-6 items-center justify-center rounded-full text-[11px] font-bold', s.on ? (s.warn ? 'bg-amber-500 text-white' : 'bg-emerald-500 text-white') : 'border-2 border-dashed border-border text-muted-foreground')}>
                            {s.on ? (s.warn ? '!' : <Check className="size-3.5" />) : i + 1}
                          </span>
                          {i < steps.length - 1 && <span className={cn('my-0.5 w-px flex-1', s.on ? 'bg-emerald-500/50' : 'bg-border')} style={{ minHeight: 18 }} />}
                        </div>
                        <div className="pb-3">
                          <p className={cn('text-sm font-medium', !s.on && 'text-muted-foreground')}>{s.label}</p>
                          {s.detail && <p className="text-xs text-muted-foreground">{s.detail}</p>}
                        </div>
                      </li>
                    ))}
                  </ol>

                  <div>
                    <p className="mb-2 text-[11px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">What you can do</p>
                    {actions.length ? (
                      <div className="space-y-2">
                        {actions.map((a) => {
                          const Icon = ACTION_ICON[a];
                          const main = a === 'call' || (a === 'done' && state === 'serving');
                          return (
                            <button
                              key={a}
                              type="button"
                              disabled={busy !== null}
                              onClick={() => onAction(selected, a)}
                              className={cn(
                                'flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors disabled:opacity-50',
                                main ? 'border-primary/40 bg-primary/5 hover:bg-primary/10' : a === 'no_show' ? 'border-border hover:border-amber-500/50 hover:bg-amber-500/5' : 'border-border hover:bg-muted/60',
                              )}
                            >
                              <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg', main ? 'bg-primary text-primary-foreground' : a === 'no_show' ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400' : 'bg-muted')}>
                                {busy === selected.appointment!.id ? <Loader2 className="size-4 animate-spin" /> : <Icon className="size-4" />}
                              </span>
                              <span className="min-w-0">
                                <span className="block text-sm font-medium">{ACTION_LABEL[a]}</span>
                                <span className="block text-xs text-muted-foreground">{ACTION_HELP[a]}</span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="rounded-xl bg-muted/50 p-3 text-sm text-muted-foreground">{state === 'done' ? 'This visit is complete. Nothing left to do.' : 'No actions for this token.'}</p>
                    )}
                    {!isToday && state === 'waiting' && <p className="mt-2 text-xs text-muted-foreground">Calling in works on the day of the appointment.</p>}
                    <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <MessageCircle className="size-3.5" />
                      {notify ? 'The patient gets a WhatsApp message for each change (if they agreed to messages).' : 'WhatsApp updates are off. The patient won’t be messaged.'}
                    </p>
                  </div>

                  {state === 'waiting' && board && board.when !== 'past' && (
                    <div className="rounded-xl border border-border/70 p-3">
                      <p className="flex items-center gap-1.5 text-sm font-medium"><ArrowUpDown className="size-4" /> Change place in the queue</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">Move to a free slot or swap with a waiting patient. Their time and token update everywhere and they’re told on WhatsApp.</p>
                      <Button size="sm" variant="outline" className="mt-2 gap-1.5" disabled={busy !== null} onClick={() => setMoving(selected)}><ArrowUpDown className="size-3.5" /> Move token {selected.token}…</Button>
                    </div>
                  )}

                  {link && (
                    <div className="rounded-xl border border-border/70 p-3">
                      <p className="flex items-center gap-1.5 text-sm font-medium"><Link2 className="size-4" /> Patient’s live link</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">Shows the patient their place in line on their phone. Sent automatically on WhatsApp after booking.</p>
                      <div className="mt-2 flex gap-2">
                        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void copyText(`${window.location.origin}${link}`, 'Patient link copied.')}><Copy className="size-3.5" /> Copy link</Button>
                        <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => window.open(link, '_blank', 'noopener')}><ExternalLink className="size-3.5" /> Open</Button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            );
          })()}
        </SheetContent>
      </Sheet>

      {guard.element}
      {moving && board && <MoveTokenDialog board={board} cell={moving} onClose={() => setMoving(null)} onMoved={() => void load()} />}

      <ConfirmationDialog
        isOpen={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        variant={confirm?.kind === 'reset_link' || (confirm?.kind === 'action' && confirm.action === 'no_show') ? 'destructive' : 'default'}
        icon="warning"
        title={
          confirm?.kind === 'done_next'
            ? next
              ? `Finish token ${serving?.token ?? ''} and call token ${next.token}?`
              : `Finish token ${serving?.token ?? ''}?`
            : confirm?.kind === 'reset_link'
              ? 'Reset the waiting-room screen link?'
              : confirm?.kind === 'action'
                ? `${ACTION_LABEL[confirm.action]}: token ${confirm.cell.token}?`
                : ''
        }
        description={
          confirm?.kind === 'done_next'
            ? next
              ? `Token ${serving?.token ?? ''} is marked done and token ${next.token} (${next.appointment?.patientName || 'patient'}) is called in.`
              : `Token ${serving?.token ?? ''} is marked done. Nobody else is waiting.`
            : confirm?.kind === 'reset_link'
              ? 'Every screen showing the current link stops updating. Open the new link on each TV.'
              : confirm?.kind === 'action' && confirm.action === 'no_show'
                ? 'The patient is marked as missed. You can bring them back to the queue later.'
                : 'The visit is closed.'
        }
        notes={
          confirm?.kind === 'done_next' || (confirm?.kind === 'action' && confirm.action === 'done')
            ? ['An open consultation is closed as it is; a draft prescription is not issued. Doctors should finish from the consultation screen to issue one.', ...(notify ? ['Patients who agreed get the WhatsApp message.'] : [])]
            : confirm?.kind === 'action' && notify
              ? ['Patients who agreed get the WhatsApp message.']
              : undefined
        }
        confirmText={confirm?.kind === 'done_next' ? (next ? 'Done & call next' : 'Mark done') : confirm?.kind === 'reset_link' ? 'Reset link' : confirm?.kind === 'action' ? ACTION_LABEL[confirm.action] : 'Confirm'}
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
