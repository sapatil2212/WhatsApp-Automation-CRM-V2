'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { format, formatDistanceToNow } from 'date-fns';
import { Laptop, Loader2, LogOut, MonitorSmartphone, RefreshCw, ShieldCheck, Smartphone, Tablet } from 'lucide-react';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { cn } from '@/lib/utils';

interface ActiveSession {
  id: string;
  label: string;
  browser: string;
  os: string;
  device: 'desktop' | 'mobile' | 'tablet' | 'unknown';
  ipAddress: string | null;
  location: string | null;
  createdAt: string;
  lastActiveAt: string;
  isCurrent: boolean;
}

type PendingAction =
  | { kind: 'one'; session: ActiveSession }
  | { kind: 'others'; count: number }
  | { kind: 'current'; session: ActiveSession };

const DEVICE_ICON = { desktop: Laptop, mobile: Smartphone, tablet: Tablet, unknown: MonitorSmartphone } as const;

async function readError(res: Response): Promise<string> {
  const body = await res.json().catch(() => ({}));
  return body?.error?.message || body?.message || `Request failed (${res.status}).`;
}

// A loopback address means the request came from this machine (local
// development) or through a reverse proxy that did not pass the client IP on.
const LOOPBACK = /^(::1|127\.\d+\.\d+\.\d+|localhost)$/;

function whereText(s: ActiveSession): string {
  const ip = s.ipAddress && LOOPBACK.test(s.ipAddress) ? 'Local connection' : s.ipAddress;
  return [ip, s.location].filter(Boolean).join(' · ') || 'Location unknown';
}

function lastActiveText(s: ActiveSession): string {
  if (s.isCurrent) return 'Active now';
  const at = new Date(s.lastActiveAt);
  return Date.now() - at.getTime() < 60_000 ? 'Active just now' : `Active ${formatDistanceToNow(at, { addSuffix: true })}`;
}

function SessionDetails({ session }: { session: ActiveSession }) {
  return (
    <div className="space-y-0.5">
      <p className="font-medium">{session.label}</p>
      <p className="text-[12px] text-muted-foreground">{whereText(session)}</p>
      <p className="text-[12px] text-muted-foreground">Signed in {format(new Date(session.createdAt), 'd MMM yyyy, h:mm a')}</p>
    </div>
  );
}

export function SessionsCard() {
  const { signOut } = useAuth();
  const [sessions, setSessions] = useState<ActiveSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Kept after close so the dialog does not change text while it fades out.
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const ask = (action: PendingAction) => {
    setPending(action);
    setDialogOpen(true);
  };

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/auth/sessions', { cache: 'no-store' });
      if (res.status === 401) {
        // This session was signed out elsewhere.
        window.location.href = '/login';
        return;
      }
      if (!res.ok) throw new Error(await readError(res));
      const body = await res.json();
      setSessions(body.data ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your sessions.');
      setSessions((s) => s ?? []);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const others = (sessions ?? []).filter((s) => !s.isCurrent);

  // Each action throws on failure so the confirmation dialog stays open.
  const confirm = async () => {
    if (!pending) return;
    if (pending.kind === 'current') {
      await signOut();
      return;
    }
    const res =
      pending.kind === 'one'
        ? await fetch(`/api/auth/sessions/${encodeURIComponent(pending.session.id)}`, { method: 'DELETE' })
        : await fetch('/api/auth/sessions', { method: 'DELETE' });
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (!res.ok) {
      const message = await readError(res);
      toast.error(message);
      // Already gone (signed out elsewhere): refresh the list instead of failing.
      if (res.status === 404) {
        void load();
        return;
      }
      throw new Error(message);
    }
    const body = await res.json().catch(() => ({}));
    toast.success(body?.message || 'Signed out.');
    await load();
  };

  return (
    <section className="rounded-xl border border-border/70 bg-card p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <ShieldCheck className="size-3.5 text-primary" /> Active sessions
          </h3>
          <p className="text-xs text-muted-foreground">
            Everywhere your account is signed in. Sign out any device you do not recognise, then change your password.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button type="button" size="icon-sm" variant="ghost" onClick={() => void load()} disabled={refreshing} aria-label="Refresh sessions">
            <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="gap-1.5"
            disabled={others.length === 0}
            onClick={() => ask({ kind: 'others', count: others.length })}
          >
            <LogOut className="size-3.5" /> Sign out of all other sessions
          </Button>
        </div>
      </div>

      {sessions === null ? (
        <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Loading sessions…
        </div>
      ) : (
        <>
          {error && (
            <p className="mb-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{error}</p>
          )}
          {sessions.length === 0 && !error ? (
            <p className="py-4 text-xs text-muted-foreground">No active sessions to show yet. This device appears here after its next sign-in or token refresh.</p>
          ) : (
            <ul className="divide-y divide-border/70 rounded-lg border border-border/70">
              {sessions.map((s) => {
                const Icon = DEVICE_ICON[s.device] ?? MonitorSmartphone;
                return (
                  <li key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 sm:flex-nowrap">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                      <Icon className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
                        <span className="truncate">{s.label}</span>
                        {s.isCurrent && (
                          <span className="rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                            This device
                          </span>
                        )}
                      </p>
                      <p className="truncate text-[12px] text-muted-foreground">{whereText(s)}</p>
                      <p className="text-[11px] text-muted-foreground">
                        Signed in {format(new Date(s.createdAt), 'd MMM yyyy, h:mm a')} · {lastActiveText(s)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={s.isCurrent ? 'outline' : 'destructive'}
                      className="ml-auto shrink-0 gap-1.5"
                      onClick={() => ask(s.isCurrent ? { kind: 'current', session: s } : { kind: 'one', session: s })}
                    >
                      <LogOut className="size-3.5" /> Sign out
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <ConfirmationDialog
        isOpen={dialogOpen}
        onOpenChange={setDialogOpen}
        title={
          pending?.kind === 'others'
            ? 'Sign out of all other sessions?'
            : pending?.kind === 'current'
              ? 'Sign out of this device?'
              : 'Sign out this session?'
        }
        description={
          pending?.kind === 'others'
            ? `${pending.count === 1 ? 'The other device' : `All ${pending.count} other devices`} signed into your account will be signed out. This device stays signed in.`
            : pending?.kind === 'current'
              ? 'You will be signed out here and taken to the login page.'
              : 'That device will be signed out and must log in again to use your account.'
        }
        details={pending && pending.kind !== 'others' ? <SessionDetails session={pending.session} /> : undefined}
        notes={
          pending?.kind === 'current'
            ? ['Your other sessions stay signed in.']
            : ['It stops working on its next request, including live updates.', 'If you did not recognise it, change your password too.']
        }
        confirmText={pending?.kind === 'others' ? 'Sign out others' : 'Sign out'}
        variant="destructive"
        icon="warning"
        onConfirm={confirm}
      />
    </section>
  );
}
