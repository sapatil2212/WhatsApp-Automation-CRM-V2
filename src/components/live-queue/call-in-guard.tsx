'use client';

/**
 * One patient with the doctor at a time. Calling a token in while another is
 * still in asks first: finish that visit and call this one, or call anyway
 * (the screens then stay on the earlier token, with this one next in line).
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Megaphone, Stethoscope } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { queueAction } from '@/components/live-queue/use-live-queue';
import type { QueueBoard, QueueCell } from '@/lib/healthcare/live-queue';

export function useCallInGuard({ board, notify = true, currentAppointmentId, call }: {
  board: QueueBoard | null | undefined;
  notify?: boolean;
  /** The visit open on this screen, if any (its draft is mentioned when finishing it). */
  currentAppointmentId?: string;
  call: (cell: QueueCell) => Promise<void> | void;
}) {
  const [pending, setPending] = useState<{ cell: QueueCell; others: QueueCell[] } | null>(null);
  const [busy, setBusy] = useState<'finish' | 'anyway' | null>(null);

  const request = (cell: QueueCell) => {
    const others = (board?.serving ?? []).filter((c) => c.appointment && c.appointment.id !== cell.appointment?.id);
    if (!others.length) return void call(cell);
    setPending({ cell, others });
  };

  const finishAndCall = async () => {
    if (!pending) return;
    setBusy('finish');
    for (const o of pending.others) {
      const res = await queueAction(o, 'done', notify);
      if (!res) {
        setBusy(null);
        return;
      }
    }
    toast.success(`Token ${pending.others.map((o) => o.token).join(', ')} marked done.`);
    const cell = pending.cell;
    setPending(null);
    setBusy(null);
    await call(cell);
  };

  const anyway = async () => {
    if (!pending) return;
    setBusy('anyway');
    const cell = pending.cell;
    setPending(null);
    setBusy(null);
    await call(cell);
  };

  const first = pending?.others[0];
  const onScreen = pending?.others.some((o) => o.appointment?.id === currentAppointmentId);
  const element = (
    <Dialog open={pending !== null} onOpenChange={(o) => !o && !busy && setPending(null)}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogTitle className="flex items-center gap-2 text-base"><Stethoscope className="size-4 text-emerald-600" /> Token {pending?.others.map((o) => o.token).join(', ')} is still with the doctor</DialogTitle>
        <DialogDescription className="text-[13px]">
          {first?.appointment?.patientName || 'The patient'}&apos;s visit isn&apos;t finished yet. The queue stays on token {first?.token} until it is, so finish it before calling token {pending?.cell.token} in.
        </DialogDescription>
        {onScreen && (
          <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            That&apos;s the patient on this screen. Finishing here closes the visit without issuing the prescription; use “Complete &amp; finalize” instead to issue it.
          </p>
        )}
        <div className="mt-1 flex flex-col gap-2">
          <Button className="gap-1.5" disabled={busy !== null} onClick={() => void finishAndCall()}>
            {busy === 'finish' ? <Loader2 className="size-4 animate-spin" /> : <Megaphone className="size-4" />} Finish token {pending?.others.map((o) => o.token).join(', ')} &amp; call {pending?.cell.token}
          </Button>
          <Button variant="outline" disabled={busy !== null} onClick={() => void anyway()}>
            Call token {pending?.cell.token} anyway
          </Button>
          <Button variant="ghost" disabled={busy !== null} onClick={() => setPending(null)}>Cancel</Button>
        </div>
        <p className="text-[11px] text-muted-foreground">Calling anyway keeps token {first?.token} as “Now serving” on the screens, with token {pending?.cell.token} next.</p>
      </DialogContent>
    </Dialog>
  );

  return { request, element };
}
