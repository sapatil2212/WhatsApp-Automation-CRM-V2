'use client';

/**
 * A patient's own live-queue page, opened from the WhatsApp link sent after
 * booking (/queue/my/<key>). Only their doctor and date; their own queue
 * number highlighted; everyone else as bare numbers. Mobile first.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarDays, CheckCircle2, Clock, Hourglass, RefreshCw, Stethoscope, Users, XCircle } from 'lucide-react';

import { to12h } from '@/components/live-queue/queue-visuals';
import type { QueueState } from '@/lib/healthcare/live-queue';
import { getSocket } from '@/lib/socket';
import { cn } from '@/lib/utils';

interface PatientData {
  clinic: { name: string };
  doctor: { name: string; specialization: string | null } | null;
  patient: { name: string | null };
  today: string;
  timeZone: string;
  room: string;
  date: string;
  when: 'today' | 'past' | 'future';
  you: { token: number | null; time: string; end: string; state: QueueState };
  nowServing: number | null;
  ahead: number;
  position: number | null;
  expectedAt: string | null;
  delayMinutes: number | null;
  tokens: Array<{ token: number; time: string; kind: QueueState | 'vacant' | 'past'; you: boolean }>;
  counts: { waiting: number; done: number; booked: number };
}

// Literal colours: the app's light theme remaps some palette classes globally.
const GREEN = '#059669';
const BLUE = '#0284c7';

const longDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function headline(d: PatientData): { title: string; body: string; tone: 'wait' | 'turn' | 'done' | 'off' | 'soon' } {
  const s = d.you.state;
  if (s === 'cancelled') return { title: 'Appointment cancelled', body: 'This appointment was cancelled. Reply on WhatsApp to book a new time.', tone: 'off' };
  if (s === 'done') return { title: 'Visit completed', body: 'Thank you for visiting. Take care!', tone: 'done' };
  if (s === 'no_show') return { title: 'Marked as missed', body: 'Please speak to the reception if you are at the clinic.', tone: 'off' };
  if (d.when === 'past') return { title: 'This date has passed', body: 'Reply on WhatsApp if you would like to book again.', tone: 'off' };
  if (d.when === 'future') return { title: 'You are booked', body: `The live queue opens on ${longDate(d.date)}. Come back to this page on the day.`, tone: 'soon' };
  if (s === 'serving') return { title: "It's your turn", body: `Please go in to ${d.doctor?.name ?? 'the doctor'} now.`, tone: 'turn' };
  if (d.position === 1) return { title: 'You are next', body: 'Please stay near the consultation room.', tone: 'wait' };
  return { title: 'You are in the queue', body: 'This page updates by itself. Keep it open.', tone: 'wait' };
}

export default function PatientQueuePage() {
  const params = useParams<{ key: string }>();
  const key = params?.key ?? '';
  const [data, setData] = useState<PatientData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [loading, setLoading] = useState(false);
  const [live, setLive] = useState(false);
  const lastState = useRef<QueueState | null>(null);
  const track = useRef<HTMLDivElement | null>(null);

  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!key) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/public/queue/patient/${encodeURIComponent(key)}`, { cache: 'no-store' });
      const body = (await res.json().catch(() => null)) as { data?: PatientData; message?: string; error?: { details?: { hint?: string } } } | null;
      if (mine !== seq.current) return;
      if (!res.ok || !body?.data) {
        setError(body?.error?.details?.hint || body?.message || 'This page could not load your queue.');
        return;
      }
      setError(null);
      setData(body.data);
      setUpdatedAt(new Date());
    } catch {
      /* offline blip: keep the last view */
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [key]);

  useEffect(() => {
    void load();
  }, [load]);

  // A buzz when the patient is called in.
  useEffect(() => {
    const s = data?.you.state ?? null;
    if (s === 'serving' && lastState.current && lastState.current !== 'serving') navigator.vibrate?.([300, 150, 300]);
    lastState.current = s;
  }, [data?.you.state]);

  // Keep the patient's own number in view on the token strip.
  const yourToken = data?.you.token ?? null;
  useEffect(() => {
    // Scroll only the strip (scrollIntoView would also shift the page sideways on phones).
    const strip = track.current;
    const mineEl = strip?.querySelector<HTMLElement>('[data-you="true"]');
    if (strip && mineEl) strip.scrollTo({ left: mineEl.offsetLeft - strip.clientWidth / 2 + mineEl.clientWidth / 2, behavior: 'smooth' });
  }, [yourToken, data?.nowServing]);

  // Live pings for the clinic; re-read every 30 s (10 s while offline) regardless.
  const room = data?.room;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!room) return;
    const socket = getSocket();
    const join = () => {
      socket.emit('join-queue-display', room);
      setLive(true);
    };
    const drop = () => setLive(false);
    const ping = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void load(), 400 + Math.random() * 1200);
    };
    if (!socket.connected) socket.connect();
    else join();
    socket.on('connect', join);
    socket.on('disconnect', drop);
    socket.on('queue:changed', ping);
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      socket.off('connect', join);
      socket.off('disconnect', drop);
      socket.off('queue:changed', ping);
      document.removeEventListener('visibilitychange', onVisible);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [room, load]);
  useEffect(() => {
    if (data && data.when !== 'today') return; // nothing moves on other days
    const id = setInterval(() => void load(), live ? 30_000 : 10_000);
    return () => clearInterval(id);
  }, [live, load, data]);

  const h = data ? headline(data) : null;
  const waitingToday = data?.when === 'today' && data.you.state === 'waiting';

  return (
    <main className="min-h-dvh overflow-x-hidden bg-gradient-to-b from-[#ecfdf5] via-[#f8fafc] to-[#f8fafc] px-4 pb-10 pt-6 text-[#0f172a]">
      <div className="mx-auto w-full max-w-md space-y-4">
        {/* Clinic + doctor */}
        <header className="text-center">
          <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-[#047857]">Live queue</p>
          <h1 className="mt-1 text-xl font-bold leading-tight">{data?.clinic.name ?? ' '}</h1>
          {data?.doctor && (
            <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-[#475569]">
              <Stethoscope className="size-4" /> {data.doctor.name}{data.doctor.specialization ? ` · ${data.doctor.specialization}` : ''}
            </p>
          )}
        </header>

        {error ? (
          <div className="rounded-3xl border border-[#fecaca] bg-[#fff] p-6 text-center shadow-sm">
            <XCircle className="mx-auto size-10 text-[#dc2626]" />
            <p className="mt-3 font-semibold">Link not available</p>
            <p className="mt-1 text-sm text-[#475569]">{error}</p>
          </div>
        ) : !data || !h ? (
          <div className="flex h-72 items-center justify-center"><span className="size-9 animate-spin rounded-full border-4 border-[#d1fae5] border-t-[#059669]" /></div>
        ) : (
          <>
            {/* Ticket */}
            <motion.section layout className="relative overflow-hidden rounded-3xl bg-[#fff] shadow-[0_10px_40px_-12px_rgba(15,23,42,0.25)]">
              <div className="px-6 pb-5 pt-6 text-center" style={{ background: h.tone === 'turn' ? `linear-gradient(135deg, ${GREEN}, #10b981)` : undefined }}>
                <p className={cn('text-xs font-semibold uppercase tracking-[0.2em]', h.tone === 'turn' ? 'text-[#ecfdf5]' : 'text-[#64748b]')}>
                  {data.patient.name ? `${data.patient.name} · ` : ''}Your queue no.
                </p>
                <motion.p
                  key={`${data.you.token}-${data.you.state}`}
                  initial={{ scale: 0.7, opacity: 0 }}
                  animate={h.tone === 'turn' ? { scale: [1, 1.08, 1], opacity: 1 } : { scale: 1, opacity: 1 }}
                  transition={h.tone === 'turn' ? { scale: { duration: 1.2, repeat: Infinity }, opacity: { duration: 0.3 } } : { type: 'spring', stiffness: 220, damping: 18 }}
                  className={cn('mt-1 text-8xl font-black leading-none tabular-nums', h.tone === 'turn' ? 'text-[#fff]' : h.tone === 'off' || h.tone === 'done' ? 'text-[#94a3b8]' : 'text-[#0f172a]')}
                >
                  {data.you.token ?? '–'}
                </motion.p>
                <p className={cn('mt-2 inline-flex items-center gap-1.5 text-sm', h.tone === 'turn' ? 'text-[#ecfdf5]' : 'text-[#475569]')}>
                  <CalendarDays className="size-4" /> {longDate(data.date)} · {to12h(data.you.time)}
                </p>
              </div>
              {/* Perforation */}
              <div className="relative h-0 border-t-2 border-dashed border-[#e2e8f0]">
                <span className="absolute -left-3 -top-3 size-6 rounded-full bg-[#f1f5f9]" />
                <span className="absolute -right-3 -top-3 size-6 rounded-full bg-[#f1f5f9]" />
              </div>
              <AnimatePresence mode="wait">
                <motion.div key={h.title} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="flex items-start gap-3 px-6 py-5">
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full" style={{ background: h.tone === 'turn' || h.tone === 'done' ? '#d1fae5' : h.tone === 'off' ? '#fee2e2' : '#e0f2fe', color: h.tone === 'turn' || h.tone === 'done' ? GREEN : h.tone === 'off' ? '#dc2626' : BLUE }}>
                    {h.tone === 'done' || h.tone === 'turn' ? <CheckCircle2 className="size-5" /> : h.tone === 'off' ? <XCircle className="size-5" /> : <Hourglass className="size-5" />}
                  </span>
                  <div>
                    <p className="text-lg font-bold">{h.title}</p>
                    <p className="text-sm text-[#475569]">{h.body}</p>
                  </div>
                </motion.div>
              </AnimatePresence>
            </motion.section>

            {/* Queue numbers (today) */}
            {data.when === 'today' && data.you.state !== 'cancelled' && (
              <section className="grid grid-cols-3 gap-2">
                <Stat label="Now serving" value={data.nowServing ?? '–'} color={GREEN} pulse={data.nowServing !== null} />
                <Stat label="Ahead of you" value={waitingToday ? data.ahead : '–'} color={BLUE} icon={<Users className="size-3.5" />} />
                <Stat label="Expected" value={waitingToday && data.expectedAt ? to12h(data.expectedAt).replace(' ', ' ') : '–'} color="#0f172a" small icon={<Clock className="size-3.5" />} />
              </section>
            )}
            {waitingToday && data.delayMinutes !== null && data.delayMinutes > 10 && (
              <p className="rounded-2xl bg-[#fef3c7] px-4 py-2.5 text-center text-sm text-[#92400e]">The doctor is running about {data.delayMinutes} minutes late.</p>
            )}

            {/* Token strip */}
            {data.tokens.length > 0 && (
              <section className="rounded-3xl bg-[#fff] p-4 shadow-sm">
                <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-[#64748b]">{data.when === 'today' ? 'Today’s queue' : `Queue · ${longDate(data.date)}`}</p>
                <div ref={track} className="relative -mx-1 flex gap-2 overflow-x-auto px-1 pb-2 [scrollbar-width:none]">
                  {data.tokens.map((t) => (
                    <motion.div
                      key={`${t.token}-${t.time}`}
                      layout
                      data-you={t.you}
                      className={cn(
                        'relative flex w-14 shrink-0 flex-col items-center rounded-2xl border py-2 transition-colors duration-500',
                        t.you ? 'border-transparent text-[#fff] shadow-lg' : t.kind === 'serving' ? 'border-[#6ee7b7] bg-[#ecfdf5] text-[#047857]' : t.kind === 'waiting' ? 'border-[#bae6fd] bg-[#f0f9ff] text-[#0369a1]' : t.kind === 'vacant' ? 'border-dashed border-[#e2e8f0] text-[#cbd5e1]' : 'border-[#f1f5f9] bg-[#f8fafc] text-[#94a3b8]',
                      )}
                      style={t.you ? { background: t.kind === 'serving' ? GREEN : BLUE } : undefined}
                    >
                      {t.kind === 'serving' && !t.you && <span className="absolute -top-1 right-1 size-2.5 animate-ping rounded-full bg-[#10b981]" />}
                      <span className={cn('text-lg font-bold tabular-nums', (t.kind === 'done' || t.kind === 'no_show') && !t.you && 'line-through')}>{t.token}</span>
                      <span className="text-[9px] tabular-nums opacity-80">{to12h(t.time).replace(' ', '')}</span>
                      {t.you && <span className="mt-0.5 text-[9px] font-bold uppercase">You</span>}
                    </motion.div>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#64748b]">
                  <Legend color="#10b981" label="With doctor" />
                  <Legend color="#38bdf8" label="Waiting" />
                  <Legend color="#cbd5e1" label="Done" />
                </div>
              </section>
            )}

            <footer className="flex items-center justify-center gap-2 text-xs text-[#64748b]">
              <span className={cn('size-2 rounded-full', live ? 'bg-[#10b981]' : 'bg-[#f59e0b]')} aria-hidden />
              {live ? 'Updates live' : 'Reconnecting'}
              {updatedAt && ` · ${updatedAt.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}`}
              <button type="button" onClick={() => void load()} className="ml-1 rounded-full p-1 hover:bg-[#e2e8f0]" aria-label="Refresh">
                <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
              </button>
            </footer>
          </>
        )}
      </div>
    </main>
  );
}

function Stat({ label, value, color, pulse, small, icon }: { label: string; value: number | string; color: string; pulse?: boolean; small?: boolean; icon?: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-[#fff] px-2 py-3 text-center shadow-sm">
      <p className="flex items-center justify-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748b]">{icon}{label}</p>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.p key={String(value)} initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -14, opacity: 0 }} className={cn('mt-1 font-black tabular-nums', small ? 'text-xl leading-8' : 'text-3xl')} style={{ color }}>
          {value}
          {pulse && <span className="ml-1 inline-block size-2 animate-pulse rounded-full align-middle" style={{ background: color }} />}
        </motion.p>
      </AnimatePresence>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="size-2 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}
