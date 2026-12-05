'use client';

/**
 * Waiting-room screen for the live queue: read-only, no sign-in, opened from
 * the clinic's unguessable screen link (/queue/<key>, optional ?doctorId=).
 * Shows tokens and first name + initial only. Updates on a socket ping from
 * the clinic's room, with a periodic re-read as a fallback.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { Maximize, Minimize, Volume2, VolumeX } from 'lucide-react';

import { ServingToken, SlotTile, StateLegend, to12h } from '@/components/live-queue/queue-visuals';
import type { QueueBoard } from '@/lib/healthcare/live-queue';
import { getSocket } from '@/lib/socket';
import { cn } from '@/lib/utils';

interface ScreenData {
  clinic: { name: string };
  date: string;
  timeZone: string;
  serverTime: string;
  room: string;
  doctors: Array<{ id: string; name: string; specialization: string | null; board: QueueBoard }>;
}

interface Announcement {
  id: string;
  token: number;
  doctor: string;
}

function useClock(timeZone: string | undefined) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const opts = { timeZone: timeZone || undefined } as const;
  return {
    time: now.toLocaleTimeString('en-IN', { ...opts, hour: 'numeric', minute: '2-digit' }),
    date: now.toLocaleDateString('en-IN', { ...opts, weekday: 'long', day: 'numeric', month: 'long' }),
  };
}

/** A soft two-note chime (Web Audio; needs one tap to enable on most TVs). */
function chime(ctx: AudioContext) {
  const t = ctx.currentTime;
  [880, 660].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t + i * 0.35);
    gain.gain.exponentialRampToValueAtTime(0.3, t + i * 0.35 + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.35 + 0.9);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t + i * 0.35);
    osc.stop(t + i * 0.35 + 1);
  });
}

export default function QueueScreenPage() {
  const params = useParams<{ key: string }>();
  const key = params?.key ?? '';
  const [doctorId, setDoctorId] = useState<string | null | undefined>(undefined);
  const [data, setData] = useState<ScreenData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [sound, setSound] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [controls, setControls] = useState(true);
  const [announce, setAnnounce] = useState<Announcement | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const lastServing = useRef<Map<string, string> | null>(null);
  const clock = useClock(data?.timeZone);

  useEffect(() => {
    setDoctorId(new URLSearchParams(window.location.search).get('doctorId') || null);
  }, []);

  const seq = useRef(0);
  const load = useCallback(async () => {
    if (doctorId === undefined || !key) return;
    const mine = ++seq.current;
    try {
      const res = await fetch(`/api/public/queue/${encodeURIComponent(key)}${doctorId ? `?doctorId=${doctorId}` : ''}`, { cache: 'no-store' });
      const body = (await res.json().catch(() => null)) as { success?: boolean; data?: ScreenData; message?: string; error?: { details?: { hint?: string } } } | null;
      if (mine !== seq.current) return;
      if (!res.ok || !body?.data) {
        setError(body?.error?.details?.hint || body?.message || 'This screen could not load the queue.');
        return;
      }
      setError(null);
      setData(body.data);
    } catch {
      if (mine === seq.current) setError(null); // offline blip: keep showing the last board
    }
  }, [key, doctorId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Announce a newly called token (and chime when sound is on).
  useEffect(() => {
    if (!data) return;
    const current = new Map(data.doctors.map((d) => [d.id, d.board.serving[0]?.time ?? '']));
    const before = lastServing.current;
    lastServing.current = current;
    if (!before) return;
    for (const d of data.doctors) {
      const now = d.board.serving[0];
      if (now && before.get(d.id) !== now.time) {
        setAnnounce({ id: `${d.id}:${now.token}:${Date.now()}`, token: now.token, doctor: d.name });
        if (sound && audio.current) chime(audio.current);
        break;
      }
    }
  }, [data, sound]);
  useEffect(() => {
    if (!announce) return;
    const t = setTimeout(() => setAnnounce(null), 5000);
    return () => clearTimeout(t);
  }, [announce]);

  // Live pings from the clinic's room; re-read every 20 s (8 s while offline) regardless.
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
      timer.current = setTimeout(() => void load(), 300 + Math.random() * 700);
    };
    if (!socket.connected) socket.connect();
    else join();
    socket.on('connect', join);
    socket.on('disconnect', drop);
    socket.on('queue:changed', ping);
    return () => {
      socket.off('connect', join);
      socket.off('disconnect', drop);
      socket.off('queue:changed', ping);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [room, load]);
  useEffect(() => {
    const id = setInterval(() => void load(), live ? 20_000 : 8_000);
    return () => clearInterval(id);
  }, [live, load]);

  // Controls fade out on an idle screen.
  useEffect(() => {
    let t = setTimeout(() => setControls(false), 4000);
    const wake = () => {
      setControls(true);
      clearTimeout(t);
      t = setTimeout(() => setControls(false), 4000);
    };
    window.addEventListener('mousemove', wake);
    window.addEventListener('touchstart', wake);
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousemove', wake);
      window.removeEventListener('touchstart', wake);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, []);

  const toggleSound = () => {
    if (!sound) {
      audio.current ??= new AudioContext();
      void audio.current.resume();
      chime(audio.current);
    }
    setSound((s) => !s);
  };
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  };

  const doctors = data?.doctors ?? [];
  const single = doctors.length === 1 ? doctors[0] : null;

  return (
    <main className={cn('relative min-h-dvh overflow-hidden bg-[#020617] text-[#fff]', !controls && 'cursor-none')}>
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(16,185,129,0.18),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(14,165,233,0.16),transparent_55%)]" aria-hidden />

      <div className="relative flex min-h-dvh flex-col gap-[2vh] p-[3vh_3vw]">
        {/* Header */}
        <header className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="truncate text-[clamp(1.1rem,2.4vw,2.4rem)] font-bold tracking-tight">{data?.clinic.name ?? 'Live queue'}</p>
            <p className="flex items-center gap-2 text-[clamp(0.7rem,1.1vw,1rem)] uppercase tracking-[0.25em] text-white/50">
              <span className={cn('inline-block size-2 rounded-full', live ? 'bg-emerald-400 shadow-[0_0_10px_2px_rgba(52,211,153,0.7)]' : 'bg-amber-400')} aria-hidden />
              Live queue
            </p>
          </div>
          <div className="flex items-center gap-4">
            <motion.div animate={{ opacity: controls ? 1 : 0 }} className="flex gap-2">
              <button type="button" onClick={toggleSound} className="rounded-full bg-white/10 p-2 hover:bg-white/20" aria-label={sound ? 'Turn chime off' : 'Turn chime on'} title={sound ? 'Chime on' : 'Tap to turn the chime on'}>
                {sound ? <Volume2 className="size-5" /> : <VolumeX className="size-5" />}
              </button>
              <button type="button" onClick={toggleFullscreen} className="rounded-full bg-white/10 p-2 hover:bg-white/20" aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}>
                {fullscreen ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
              </button>
            </motion.div>
            <div className="text-right">
              <p className="text-[clamp(1.3rem,3vw,3rem)] font-bold leading-none tabular-nums">{clock.time}</p>
              <p className="text-[clamp(0.7rem,1.1vw,1rem)] text-white/50">{clock.date}</p>
            </div>
          </div>
        </header>

        {error ? (
          <div className="flex flex-1 items-center justify-center text-center">
            <div>
              <p className="text-3xl font-semibold">Queue screen unavailable</p>
              <p className="mt-2 text-white/60">{error}</p>
            </div>
          </div>
        ) : !data ? (
          <div className="flex flex-1 items-center justify-center"><span className="size-10 animate-spin rounded-full border-4 border-white/20 border-t-emerald-400" /></div>
        ) : !doctors.length ? (
          <div className="flex flex-1 items-center justify-center text-2xl text-white/60">No consultations scheduled today.</div>
        ) : single ? (
          <SingleDoctor d={single} />
        ) : (
          <div className={cn('grid flex-1 content-start gap-[2vh]', doctors.length <= 2 ? 'grid-cols-1 lg:grid-cols-2' : doctors.length <= 4 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3')}>
            {doctors.map((d) => (
              <DoctorCard key={d.id} d={d} />
            ))}
          </div>
        )}

        <footer className="flex items-center justify-between text-[clamp(0.65rem,1vw,0.9rem)] text-white/40">
          <StateLegend dark />
          <span>Please wait for your token to be called.</span>
        </footer>
      </div>

      {/* Called-in announcement */}
      <AnimatePresence>
        {announce && (
          <motion.div
            key={announce.id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-20 flex items-center justify-center bg-[#020617]/85 backdrop-blur-sm"
            role="status"
            aria-live="assertive"
          >
            <motion.div initial={{ scale: 0.6, y: 40 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.9, opacity: 0 }} transition={{ type: 'spring', stiffness: 200, damping: 18 }} className="text-center">
              <p className="text-[clamp(1rem,2.5vw,2.5rem)] uppercase tracking-[0.3em] text-emerald-300">Token</p>
              <motion.p
                animate={{ textShadow: ['0 0 0px rgba(52,211,153,0)', '0 0 60px rgba(52,211,153,0.9)', '0 0 20px rgba(52,211,153,0.4)'] }}
                transition={{ duration: 1.6, repeat: 2 }}
                className="text-[clamp(8rem,30vw,28rem)] font-black leading-none tabular-nums text-[#fff]"
              >
                {announce.token}
              </motion.p>
              <p className="mt-2 text-[clamp(1.2rem,3vw,3rem)] font-semibold">Please proceed to {announce.doctor}</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}

function DelayBadge({ board }: { board: QueueBoard }) {
  if (board.delayMinutes === null || board.delayMinutes <= 10) return null;
  return <span className="rounded-full bg-amber-500/20 px-3 py-1 text-[clamp(0.7rem,1.1vw,1rem)] font-medium text-amber-200">Running about {board.delayMinutes} min late</span>;
}

function SingleDoctor({ d }: { d: ScreenData['doctors'][number] }) {
  const { board } = d;
  const serving = board.serving[0] ?? null;
  return (
    <div className="flex flex-1 flex-col gap-[2vh]">
      <div className="grid flex-1 gap-[2vw] lg:grid-cols-[1.4fr_1fr]">
        <section className="relative flex flex-col justify-center overflow-hidden rounded-[2rem] border border-emerald-400/30 bg-emerald-500/10 p-[3vh_3vw]">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[clamp(1rem,1.8vw,1.8rem)] font-semibold uppercase tracking-[0.3em] text-emerald-300">Now serving</p>
              <p className="text-[clamp(1rem,2vw,2rem)] text-white/80">{d.name}{d.specialization ? <span className="text-white/40"> · {d.specialization}</span> : null}</p>
            </div>
            <DelayBadge board={board} />
          </div>
          <ServingToken token={serving?.token ?? null} className="my-[1vh] text-[clamp(8rem,22vw,22rem)] font-black leading-[0.9] tracking-tight text-[#fff] drop-shadow-[0_0_40px_rgba(52,211,153,0.35)]" />
          <AnimatePresence mode="wait" initial={false}>
            <motion.p key={serving?.token ?? 'none'} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="text-[clamp(1.2rem,2.6vw,2.6rem)] font-medium text-white/80">
              {serving ? serving.appointment?.patientName ?? `Slot ${to12h(serving.time)}` : board.upNext.length ? 'The doctor will call the next token shortly' : board.counts.booked ? 'All tokens seen for today' : 'No tokens booked today'}
            </motion.p>
          </AnimatePresence>
        </section>

        <section className="flex flex-col rounded-[2rem] border border-white/10 bg-white/5 p-[3vh_2vw]">
          <p className="text-[clamp(1rem,1.6vw,1.6rem)] font-semibold uppercase tracking-[0.3em] text-sky-300">Up next</p>
          <ul className="mt-[2vh] flex flex-1 flex-col gap-[1.2vh]">
            <AnimatePresence initial={false}>
              {board.upNext.slice(0, 5).map((c, i) => (
                <motion.li
                  key={`${c.token}-${c.time}`}
                  layout
                  initial={{ opacity: 0, x: 40 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -60, scale: 0.9 }}
                  transition={{ type: 'spring', stiffness: 220, damping: 26 }}
                  className={cn('flex items-center gap-[1.5vw] rounded-2xl px-[1.5vw] py-[1vh]', i === 0 ? 'bg-sky-500/20 ring-1 ring-sky-400/40' : 'bg-white/5')}
                >
                  <span className={cn('min-w-[2.5ch] font-black tabular-nums', i === 0 ? 'text-[clamp(2.5rem,5vw,5rem)] text-sky-200' : 'text-[clamp(2rem,3.6vw,3.6rem)] text-white/85')}>{c.token}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[clamp(1rem,1.8vw,1.8rem)] font-medium">{c.appointment?.patientName ?? ''}</span>
                    <span className="block text-[clamp(0.8rem,1.2vw,1.2rem)] text-white/50">{to12h(c.time)}</span>
                  </span>
                </motion.li>
              ))}
            </AnimatePresence>
            {!board.upNext.length && <li className="text-[clamp(1rem,1.6vw,1.6rem)] text-white/50">Nobody waiting</li>}
            {board.upNext.length > 5 && <li className="text-[clamp(0.9rem,1.3vw,1.3rem)] text-white/50">+{board.upNext.length - 5} more waiting</li>}
          </ul>
          <Counts board={board} />
        </section>
      </div>

      {board.cells.length > 0 && (
        <section className="rounded-[1.5rem] border border-white/10 bg-white/5 p-[1.5vh_1.5vw]">
          <motion.div layout className="grid gap-[0.6vw]" style={{ gridTemplateColumns: `repeat(${Math.min(board.cells.length, board.cells.length > 24 ? 16 : 12)}, minmax(0, 1fr))` }}>
            {board.cells.map((c) => (
              <SlotTile key={`${c.token}-${c.time}`} cell={c} compact dark />
            ))}
          </motion.div>
        </section>
      )}
    </div>
  );
}

function Counts({ board }: { board: QueueBoard }) {
  const items = [
    { label: 'Waiting', value: board.counts.waiting, cls: 'text-sky-300' },
    { label: 'Done', value: board.counts.done, cls: 'text-[#fff]' },
    { label: 'Free slots', value: board.counts.vacant, cls: 'text-white/60' },
  ];
  return (
    <div className="mt-[2vh] grid grid-cols-3 gap-2 border-t border-white/10 pt-[1.5vh]">
      {items.map((i) => (
        <div key={i.label}>
          <motion.p key={i.value} initial={{ y: -8, opacity: 0.3 }} animate={{ y: 0, opacity: 1 }} className={cn('text-[clamp(1.4rem,2.6vw,2.6rem)] font-bold tabular-nums', i.cls)}>{i.value}</motion.p>
          <p className="text-[clamp(0.65rem,0.9vw,0.9rem)] uppercase tracking-wider text-white/40">{i.label}</p>
        </div>
      ))}
    </div>
  );
}

function DoctorCard({ d }: { d: ScreenData['doctors'][number] }) {
  const { board } = d;
  const serving = board.serving[0] ?? null;
  return (
    <motion.section layout className="flex flex-col rounded-[1.75rem] border border-white/10 bg-white/5 p-[2.5vh_2vw]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[clamp(1.1rem,1.8vw,1.8rem)] font-semibold">{d.name}</p>
          {d.specialization && <p className="truncate text-[clamp(0.75rem,1vw,1rem)] text-white/50">{d.specialization}</p>}
        </div>
        <DelayBadge board={board} />
      </div>
      <div className="mt-[1.5vh] flex items-end gap-[2vw]">
        <div>
          <p className="text-[clamp(0.7rem,1vw,1rem)] font-semibold uppercase tracking-[0.25em] text-emerald-300">Now serving</p>
          <ServingToken token={serving?.token ?? null} className="text-[clamp(4.5rem,9vw,9rem)] font-black leading-none text-[#fff]" />
        </div>
        <div className="min-w-0 flex-1 pb-[1vh]">
          <p className="text-[clamp(0.7rem,1vw,1rem)] font-semibold uppercase tracking-[0.25em] text-sky-300">Next</p>
          <div className="mt-1 flex flex-wrap gap-2">
            <AnimatePresence initial={false}>
              {board.upNext.slice(0, 4).map((c) => (
                <motion.span key={`${c.token}-${c.time}`} layout initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.7 }} className="rounded-xl bg-sky-500/15 px-3 py-1 text-[clamp(1.4rem,2.4vw,2.4rem)] font-bold tabular-nums text-sky-100">
                  {c.token}
                </motion.span>
              ))}
            </AnimatePresence>
            {!board.upNext.length && <span className="text-[clamp(0.9rem,1.3vw,1.3rem)] text-white/40">—</span>}
          </div>
        </div>
      </div>
      <div className="mt-[1.5vh] flex gap-4 text-[clamp(0.75rem,1vw,1rem)] text-white/50">
        <span><b className="tabular-nums text-sky-200">{board.counts.waiting}</b> waiting</span>
        <span><b className="tabular-nums text-[#fff]">{board.counts.done}</b> done</span>
        <span><b className="tabular-nums text-white/70">{board.counts.vacant}</b> free</span>
      </div>
    </motion.section>
  );
}
