'use client';

/**
 * One doctor's live queue for a date, kept current: re-reads on every
 * `appointments:changed` (debounced) and on tab focus, and polls as a
 * fallback (60 s while the socket is up, 15 s while it is down).
 *
 * Shared by the consultations list strip and the consultation workspace
 * rail; the full Live Queue page keeps its own copy of this loop.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';

import type { QueueAction, QueueBoard, QueueCell } from '@/lib/healthcare/live-queue';
import { QUEUE_ACTION_STATUS } from '@/lib/healthcare/live-queue';
import { api } from '@/lib/campaigns/api';
import { getSocket } from '@/lib/socket';
import { useAuth } from '@/hooks/use-auth';

export interface LiveQueueData {
  clinic: { name: string };
  doctors: Array<{ id: string; name: string; specialization: string | null }>;
  doctorId: string | null;
  date: string;
  today: string;
  timeZone: string;
  board: QueueBoard | null;
  display: { path: string };
  /** Appointment id → consultation id. */
  consultations: Record<string, string>;
  patientLinks: Record<string, string>;
}

export function useLiveQueue({ doctorId, date, enabled = true, onMissingDoctor }: {
  doctorId?: string | null;
  date?: string | null;
  enabled?: boolean;
  /** Called when `doctorId` no longer exists (e.g. a remembered choice); pick another. */
  onMissingDoctor?: () => void;
}) {
  const { profile } = useAuth();
  const tenantId = (profile as { tenant_id?: string; tenantId?: string } | null)?.tenant_id ?? (profile as { tenantId?: string } | null)?.tenantId;
  const [data, setData] = useState<LiveQueueData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [live, setLive] = useState(false);

  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!enabled) return null;
    const mine = ++seq.current;
    const qs = new URLSearchParams();
    if (doctorId) qs.set('doctorId', doctorId);
    if (date) qs.set('date', date);
    try {
      const res = await api<LiveQueueData>(`/api/healthcare/live-queue?${qs}`);
      if (mine !== seq.current) return null;
      setData(res.data);
      setError(null);
      return res.data;
    } catch (e) {
      if (mine !== seq.current) return null;
      if (doctorId && onMissingDoctor && /doctor/i.test((e as Error).message)) {
        onMissingDoctor();
        return null;
      }
      setError((e as Error).message);
      return null;
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [doctorId, date, enabled, onMissingDoctor]);

  useEffect(() => {
    void load();
  }, [load]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!tenantId || !enabled) return;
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
  }, [tenantId, load, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const id = setInterval(() => void load(), live ? 60_000 : 15_000);
    return () => clearInterval(id);
  }, [live, load, enabled]);

  return { data, error, loading, live, reload: load };
}

export const QUEUE_ACTION_LABEL: Record<QueueAction, string> = { call: 'Call in', done: 'Mark done', no_show: 'No-show', requeue: 'Back to queue' };

/**
 * Changes one token's status through the consultation queue (same rules and
 * WhatsApp messages as everywhere else). Calling in returns the consultation
 * it opened. Errors are shown as a toast and returned as null.
 */
export async function queueAction(cell: QueueCell, action: QueueAction, notify: boolean): Promise<{ consultationId?: string; messaged: boolean } | null> {
  if (!cell.appointment) return null;
  try {
    const res = await api<{ messaged: boolean; consultationId?: string }>(`/api/healthcare/consultations/queue/${cell.appointment.id}/status`, {
      method: 'POST',
      json: { status: QUEUE_ACTION_STATUS[action], notify },
    });
    return res.data;
  } catch (e) {
    toast.error((e as Error).message, { duration: 8000 });
    return null;
  }
}

/** Minutes since midnight on the clinic's clock. */
export function clinicMinutes(timeZone: string, at = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
    const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    return n('hour') * 60 + n('minute');
  } catch {
    return at.getHours() * 60 + at.getMinutes();
  }
}

/** `4:05` under an hour, `1 h 05 m` after. */
export function elapsedSince(fromIso: string | null, now: number): string | null {
  if (!fromIso) return null;
  const s = Math.max(0, Math.floor((now - Date.parse(fromIso)) / 1000));
  const m = Math.floor(s / 60);
  if (m >= 60) return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} m`;
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** Re-renders every `ms`; returns Date.now(). */
export function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

// ── small browser-state hooks (no setState-in-effect, SSR-safe) ──────

const storageListeners = new Set<() => void>();
const subscribeStorage = (cb: () => void) => {
  storageListeners.add(cb);
  window.addEventListener('storage', cb);
  return () => {
    storageListeners.delete(cb);
    window.removeEventListener('storage', cb);
  };
};

/** A localStorage value as state; `null` on the server and when unset. */
export function useStoredValue(key: string): [string | null, (value: string | null) => void] {
  const value = useSyncExternalStore(
    subscribeStorage,
    () => window.localStorage.getItem(key),
    () => null,
  );
  const set = useCallback(
    (v: string | null) => {
      if (v === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, v);
      storageListeners.forEach((l) => l());
    },
    [key],
  );
  return [value, set];
}

/** Whether a media query matches; `false` on the server. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
