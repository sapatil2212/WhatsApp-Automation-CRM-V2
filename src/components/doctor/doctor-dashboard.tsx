'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDownRight, ArrowUpRight, CalendarCheck, Clock, FileText, MonitorPlay, RefreshCw, Stethoscope, Users } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { AreaChart, Donut } from '@/components/dashboard/charts';
import { useAuth } from '@/hooks/use-auth';
import { getSocket } from '@/lib/socket';

/** Matches GET /api/healthcare/me/overview (src/server/services/doctor-self.service.ts). */
interface Overview {
  doctor: { id: string; name: string; specialization: string | null };
  range: number;
  today: string;
  kpis: {
    appointments: { total: number; trend: number; upcoming: number };
    today: { total: number; waiting: number; withDoctor: number; done: number };
    consultations: number;
    prescriptions: number;
    patients: number;
  };
  series: { days: string[]; appointments: number[]; consultations: number[] };
  byStatus: Array<{ label: string; value: number }>;
  todayQueue: Array<{ id: string; time: string; name: string; token: number | string | null; state: 'waiting' | 'with_doctor' | 'done' | 'no_show'; consultationId: string | null }>;
  upcoming: Array<{ id: string; date: string; time: string; name: string; token: number | string | null }>;
}

const STATUS_COLORS: Record<string, string> = { scheduled: '#3b82f6', confirmed: '#3b82f6', pending: '#f59e0b', completed: '#10b981', cancelled: '#ef4444', no_show: '#64748b' };
const STATE_LABEL: Record<Overview['todayQueue'][number]['state'], { label: string; cls: string }> = {
  waiting: { label: 'Waiting', cls: 'bg-amber-500/10 text-amber-700 dark:text-amber-400' },
  with_doctor: { label: 'With you', cls: 'bg-primary/10 text-primary' },
  done: { label: 'Done', cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' },
  no_show: { label: 'No-show', cls: 'bg-muted text-muted-foreground' },
};
const fmtTime = (t: string) => { const [h, m] = t.split(':').map(Number); return Number.isFinite(h) ? `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}` : t; };

function Card({ title, action, children, className = '' }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-border/70 bg-card p-5 ${className}`}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Kpi({ label, value, sub, trend, icon: Icon, href }: { label: string; value: string; sub?: string; trend?: number; icon: React.ElementType; href?: string }) {
  const body = (
    <div className="h-full rounded-xl border border-border/70 bg-card px-3 py-2.5 transition-colors hover:border-primary/40">
      <div className="flex items-center justify-between">
        <p className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><Icon className="size-3.5" /></span>
      </div>
      <p className="mt-1 text-xl font-bold leading-tight tabular-nums">{value}</p>
      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
        {trend !== undefined && (
          <span className={`inline-flex items-center gap-0.5 font-medium ${trend >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
            {trend >= 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}{Math.abs(trend)}%
          </span>
        )}
        {sub}
      </div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function Skeleton() {
  return (
    <div className="space-y-5">
      <div className="h-10 w-72 animate-pulse rounded-lg bg-muted" />
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-[72px] animate-pulse rounded-xl bg-muted/60" />)}</div>
      <div className="grid gap-5 lg:grid-cols-3"><div className="h-80 animate-pulse rounded-2xl bg-muted/50 lg:col-span-2" /><div className="h-80 animate-pulse rounded-2xl bg-muted/50" /></div>
    </div>
  );
}

/** Dashboard for a doctor's own login: the admin dashboard's layout, with only that doctor's practice. */
export function DoctorDashboard() {
  const { profile } = useAuth();
  const [range, setRange] = useState(30);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refetchTimer = useRef<number | null>(null);
  const tenantId = profile?.tenant_id ?? null;

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/healthcare/me/overview?days=${range}`, { cache: 'no-store' });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.message || 'Failed to load your dashboard');
      setData(body.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load your dashboard');
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 60_000);
    return () => window.clearInterval(t);
  }, [load]);
  // Appointment changes arrive on the doctor's clinical room (server.js).
  useEffect(() => {
    if (!tenantId) return;
    const socket = getSocket();
    const join = () => socket.emit('join-tenant', tenantId);
    const onChange = () => {
      if (refetchTimer.current) window.clearTimeout(refetchTimer.current);
      refetchTimer.current = window.setTimeout(() => void load(), 1500);
    };
    if (!socket.connected) socket.connect();
    else join();
    socket.on('connect', join);
    socket.on('appointments:changed', onChange);
    return () => {
      socket.off('connect', join);
      socket.off('appointments:changed', onChange);
    };
  }, [tenantId, load]);

  if (error && !data) {
    return (
      <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-8 text-center">
        <p className="text-sm">{error}</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={() => void load()}>Retry</Button>
      </div>
    );
  }
  if (!data) return <Skeleton />;

  const k = data.kpis;
  const firstName = data.doctor.name.replace(/^dr\.?\s+/i, '').split(' ')[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{firstName ? `Welcome back, Dr. ${firstName}` : 'Dashboard'}</h1>
          {data.doctor.specialization && <p className="text-sm text-muted-foreground">{data.doctor.specialization}</p>}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-border bg-card p-0.5">
            {[7, 30, 90].map((d) => (
              <button key={d} onClick={() => setRange(d)} aria-pressed={range === d} className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${range === d ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent'}`}>{d}d</button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()} className="gap-1.5"><RefreshCw className="size-3.5" /> Refresh</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <Kpi label="Today's queue" value={k.today.total.toLocaleString()} sub={`${k.today.waiting} waiting · ${k.today.done} done`} icon={MonitorPlay} href="/healthcare/live-queue" />
        <Kpi label="Appointments" value={k.appointments.total.toLocaleString()} trend={k.appointments.trend} sub={`${k.appointments.upcoming} upcoming`} icon={CalendarCheck} href="/healthcare/appointments" />
        <Kpi label="Consultations" value={k.consultations.toLocaleString()} sub="completed" icon={Stethoscope} href="/healthcare/consultations" />
        <Kpi label="Prescriptions" value={k.prescriptions.toLocaleString()} sub="signed" icon={FileText} />
        <Kpi label="Patients seen" value={k.patients.toLocaleString()} sub={`last ${data.range} days`} icon={Users} href="/healthcare/patients" />
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Appointments & consultations" className="lg:col-span-2">
          <AreaChart
            labels={data.series.days}
            series={[
              { name: 'Appointments', values: data.series.appointments, color: '#f59e0b' },
              { name: 'Consultations', values: data.series.consultations, color: '#10b981' },
            ]}
          />
        </Card>
        <Card title="Appointment status">
          <Donut items={data.byStatus.map((s) => ({ ...s, color: STATUS_COLORS[s.label] }))} center="appointments" />
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Today's queue" action={<Link href="/healthcare/live-queue" className="text-xs font-medium text-primary hover:underline">Open live queue</Link>}>
          {data.todayQueue.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">No patients booked with you today.</p>
          ) : (
            <ul className="max-h-80 divide-y divide-border/60 overflow-y-auto">
              {data.todayQueue.map((q) => (
                <li key={q.id} className="flex items-center gap-3 py-2.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-sm font-bold tabular-nums">{q.token ?? '–'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{q.name}</span>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground"><Clock className="size-3" /> {fmtTime(q.time)}</span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${STATE_LABEL[q.state].cls}`}>{STATE_LABEL[q.state].label}</span>
                  {q.consultationId && q.state === 'with_doctor' && (
                    <Link href={`/healthcare/consultations/${q.consultationId}`} className="shrink-0 text-xs font-medium text-primary hover:underline">Open</Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Upcoming appointments" action={<Link href="/healthcare/appointments" className="text-xs font-medium text-primary hover:underline">View all</Link>}>
          {data.upcoming.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">Nothing scheduled after today.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {data.upcoming.map((u) => (
                <li key={u.id} className="flex items-center gap-3 py-2.5">
                  <span className="flex size-9 shrink-0 flex-col items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <span className="text-[9px] font-semibold uppercase leading-none">{new Date(`${u.date}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}</span>
                    <span className="text-sm font-bold leading-tight">{new Date(`${u.date}T00:00:00Z`).getUTCDate()}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{u.name}</span>
                    <span className="flex items-center gap-1 truncate text-xs text-muted-foreground"><Clock className="size-3" /> {fmtTime(u.time)}</span>
                  </span>
                  {u.token !== null && <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-semibold">#{u.token}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
