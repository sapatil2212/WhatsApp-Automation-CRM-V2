'use client';

/**
 * Move a waiting patient to another slot of the doctor's day: into a free
 * slot, or swapping places with another waiting patient. The server changes
 * the appointment time and token everywhere and tells both patients.
 */

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, Loader2, MessageCircle } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cellKind, STATE_META, to12h } from '@/components/live-queue/queue-visuals';
import { moveTargets, type QueueBoard, type QueueCell } from '@/lib/healthcare/live-queue';
import { api } from '@/lib/campaigns/api';
import { cn } from '@/lib/utils';

export function MoveTokenDialog({ board, cell, onClose, onMoved }: { board: QueueBoard; cell: QueueCell; onClose: () => void; onMoved?: () => void }) {
  const targets = useMemo(() => moveTargets(board, cell), [board, cell]);
  const [target, setTarget] = useState<QueueCell | null>(null);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const name = cell.appointment?.patientName || 'Patient';
  const earlier = [...targets].reverse().find((c) => c.time < cell.time) ?? null;
  const later = targets.find((c) => c.time > cell.time) ?? null;
  const other = target?.appointment ?? null;

  const submit = async () => {
    if (!target || !cell.appointment) return;
    setBusy(true);
    try {
      const res = await api<{ moved: Array<{ appointmentId: string; token: number; time: string; messaged: boolean }> }>('/api/healthcare/live-queue/move', {
        method: 'POST',
        json: { appointmentId: cell.appointment.id, toTime: target.time, notify },
      });
      const told = res.data.moved.filter((m) => m.messaged).length;
      toast.success(other ? `Tokens ${cell.token} and ${target.token} swapped.` : `${name} moved to token ${target.token} · ${to12h(target.time)}.`, {
        description: told ? `${told} patient${told === 1 ? '' : 's'} told on WhatsApp.` : notify ? 'Not sent on WhatsApp (no consent or number).' : undefined,
      });
      onMoved?.();
      onClose();
    } catch (e) {
      toast.error((e as Error).message, { duration: 8000 });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-[520px]">
        <div className="px-5 pt-5 pb-4">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold"><ArrowUpDown className="size-4 text-primary" /> Move token {cell.token} · {name}</DialogTitle>
          <DialogDescription className="mt-1 text-[12px]">
            Pick a new place in the queue. A free slot moves the patient there; a waiting patient swaps places. Their time and token change everywhere.
          </DialogDescription>

          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="outline" className="gap-1.5" disabled={!earlier} onClick={() => setTarget(earlier)}><ArrowUp className="size-3.5" /> One earlier{earlier ? ` (${earlier.token})` : ''}</Button>
            <Button size="sm" variant="outline" className="gap-1.5" disabled={!later} onClick={() => setTarget(later)}><ArrowDown className="size-3.5" /> One later{later ? ` (${later.token})` : ''}</Button>
          </div>

          <div className="mt-3 grid max-h-56 grid-cols-4 gap-1.5 overflow-y-auto rounded-xl border border-border/60 bg-muted/20 p-2 sm:grid-cols-6">
            {board.cells.map((c) => {
              const kind = cellKind(c);
              const ok = targets.includes(c);
              const self = c === cell;
              return (
                <button
                  key={`${c.token}-${c.time}`}
                  type="button"
                  disabled={!ok}
                  onClick={() => setTarget(c)}
                  className={cn(
                    'flex flex-col items-start rounded-lg border px-2 py-1 text-left text-[11px] transition-all',
                    STATE_META[kind].tile,
                    ok ? 'hover:ring-2 hover:ring-primary/40' : 'cursor-not-allowed opacity-35',
                    self && 'opacity-100 ring-2 ring-amber-500',
                    target === c && 'ring-2 ring-primary',
                  )}
                  title={self ? 'This patient' : ok ? (c.appointment ? `Swap with ${c.appointment.patientName || 'patient'}` : 'Free slot') : STATE_META[kind].label}
                >
                  <span className="text-sm font-bold tabular-nums">{c.token}</span>
                  <span className="tabular-nums opacity-80">{to12h(c.time)}</span>
                  <span className="w-full truncate text-[10px]">{self ? 'This patient' : c.appointment ? c.appointment.patientName?.split(' ')[0] || 'Patient' : c.past ? 'Free · passed' : 'Free'}</span>
                </button>
              );
            })}
          </div>

          {target ? (
            <div className="mt-3 space-y-1.5 rounded-xl border border-primary/30 bg-primary/5 p-3 text-[13px]">
              <p className="flex flex-wrap items-center gap-1.5">
                <b>{name}</b>: token {cell.token} · {to12h(cell.time)} <ArrowRight className="size-3.5" /> <b>token {target.token} · {to12h(target.time)}</b>
              </p>
              {other && (
                <p className="flex flex-wrap items-center gap-1.5">
                  <b>{other.patientName || 'Patient'}</b>: token {target.token} · {to12h(target.time)} <ArrowRight className="size-3.5" /> <b>token {cell.token} · {to12h(cell.time)}</b>
                </p>
              )}
              {target.past && <p className="text-[11px] text-muted-foreground">That slot’s time has passed, so this patient moves up the line.</p>}
            </div>
          ) : (
            <p className="mt-3 text-[12px] text-muted-foreground">Tap a free slot or a waiting patient above.</p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-5 py-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <Switch checked={notify} onCheckedChange={setNotify} aria-label="Tell the patients on WhatsApp" />
            <MessageCircle className="size-3.5" /> Tell {other ? 'both patients' : 'the patient'} on WhatsApp
          </label>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button size="sm" className="gap-1.5" disabled={!target || busy} onClick={() => void submit()}>
              {busy && <Loader2 className="size-3.5 animate-spin" />} {other ? 'Swap tokens' : 'Move token'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
