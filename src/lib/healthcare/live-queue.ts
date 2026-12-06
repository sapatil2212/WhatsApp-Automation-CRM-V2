/**
 * Live queue ("running token") board — pure logic, no I/O, shared by the
 * server (which builds the board) and the dashboard / TV screens (types and
 * the action rules).
 *
 * A doctor's day is the list of slots from their schedule. The token of a
 * slot is its 1-based position in that list, which is exactly how
 * `assignToken` numbers a booking (see AppointmentService.slotNumber), so the
 * number on the patient's confirmation and on the board always agree.
 *
 * Each slot is either booked (with the patient's state in the queue) or
 * vacant, and is past once its time is over. Appointments that don't match
 * any slot of today's schedule (the schedule changed after booking, or the
 * doctor is on leave) are kept as extra cells with their stored token so no
 * patient disappears from the queue.
 *
 * Queue state mirrors the consultation queue (consultation.service statusOf):
 *   waiting    scheduled, not yet called
 *   serving    a consultation is open (called in)
 *   done       consultation or appointment completed
 *   no_show    marked missed
 *   cancelled  cancelled (frees its slot)
 */

export type QueueState = 'waiting' | 'serving' | 'done' | 'no_show' | 'cancelled';

export interface QueueSlotInput {
  /** `HH:mm`. */
  time: string;
  minutes: number;
}

export interface QueueAppointmentInput {
  id: string;
  /** `HH:mm`. */
  time: string;
  status: string;
  consultationStatus: string | null;
  /** Token recorded at booking (Appointment.remindersSent.token), if any. */
  token: number | null;
  patientName: string | null;
  createdAt: Date;
  /** When the patient was called in (consultation start). */
  calledAt: Date | null;
}

export interface QueueCellAppointment {
  id: string;
  state: QueueState;
  patientName: string | null;
  calledAt: string | null;
}

export interface QueueCell {
  token: number;
  time: string;
  end: string;
  /** Not part of today's schedule (booked under an older schedule). */
  extra: boolean;
  past: boolean;
  /** The active (non-cancelled) appointment in this slot. */
  appointment: QueueCellAppointment | null;
  /** Cancelled bookings of this slot, for staff reference. */
  cancelled: number;
}

export interface QueueCounts {
  slots: number;
  booked: number;
  waiting: number;
  serving: number;
  done: number;
  noShow: number;
  cancelled: number;
  /** Free slots still ahead (not past). */
  vacant: number;
}

export interface QueueBoard {
  date: string;
  /** today | past | future, relative to the clinic's local date. */
  when: 'today' | 'past' | 'future';
  closedReason: string | null;
  cells: QueueCell[];
  /**
   * Tokens with an open consultation, earliest called first. The first is
   * "Now serving": the queue stays on it until it is done, even when a later
   * token was opened meanwhile.
   */
  serving: QueueCell[];
  /** Waiting tokens in calling order. */
  upNext: QueueCell[];
  /**
   * Everyone still to go in after "Now serving", in order: tokens already
   * called in while it was still open (`serving` after the first), then the
   * waiting tokens. This is what screens show as "Up next".
   */
  line: QueueCell[];
  counts: QueueCounts;
  /** Share of booked tokens already seen or marked no-show, 0..1. */
  progress: number;
  /**
   * Minutes the doctor is behind schedule (today only), else null: how far
   * the clock is past the slot of the next patient to go in (or past the
   * end of the current visit when nobody else is in line).
   */
  delayMinutes: number | null;
}

export interface BuildQueueInput {
  date: string;
  /** Clinic-local date and minutes since midnight. */
  now: { date: string; minutes: number };
  slots: QueueSlotInput[];
  closedReason?: string | null;
  appointments: QueueAppointmentInput[];
}

export function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function fromMinutes(total: number): string {
  const t = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/** Where an appointment stands in the queue. */
export function queueStateOf(a: { status: string; consultationStatus: string | null }): QueueState {
  if (a.status === 'cancelled') return 'cancelled';
  if (a.consultationStatus === 'completed') return 'done';
  if (a.consultationStatus === 'in_progress') return 'serving';
  if (a.status === 'completed') return 'done';
  if (a.status === 'no_show') return 'no_show';
  return 'waiting';
}

const ACTIVE_RANK: Record<QueueState, number> = { serving: 0, waiting: 1, done: 2, no_show: 3, cancelled: 9 };

export function buildQueueBoard(input: BuildQueueInput): QueueBoard {
  const when: QueueBoard['when'] = input.date === input.now.date ? 'today' : input.date < input.now.date ? 'past' : 'future';
  const isPast = (startMin: number, minutes: number) => when === 'past' || (when === 'today' && startMin + minutes <= input.now.minutes);

  const slots = [...input.slots].sort((a, b) => toMinutes(a.time) - toMinutes(b.time));
  const bySlot = new Map<string, QueueAppointmentInput[]>();
  const loose: QueueAppointmentInput[] = [];
  const slotTimes = new Set(slots.map((s) => s.time));
  for (const a of input.appointments) {
    const t = a.time.slice(0, 5);
    if (slotTimes.has(t)) bySlot.set(t, [...(bySlot.get(t) ?? []), a]);
    else loose.push(a);
  }

  const pick = (list: QueueAppointmentInput[]) =>
    list
      .filter((a) => queueStateOf(a) !== 'cancelled')
      .sort((x, y) => ACTIVE_RANK[queueStateOf(x)] - ACTIVE_RANK[queueStateOf(y)] || x.createdAt.getTime() - y.createdAt.getTime())[0] ?? null;
  const cellAppointment = (a: QueueAppointmentInput): QueueCellAppointment => ({
    id: a.id,
    state: queueStateOf(a),
    patientName: a.patientName,
    calledAt: a.calledAt ? a.calledAt.toISOString() : null,
  });

  const cells: QueueCell[] = slots.map((s, i) => {
    const list = bySlot.get(s.time) ?? [];
    const active = pick(list);
    const start = toMinutes(s.time);
    return {
      token: i + 1,
      time: s.time,
      end: fromMinutes(start + s.minutes),
      extra: false,
      past: isPast(start, s.minutes),
      appointment: active ? cellAppointment(active) : null,
      cancelled: list.filter((a) => queueStateOf(a) === 'cancelled').length,
    };
  });

  // Bookings outside today's schedule keep their recorded token; a second
  // booking in such a time is shown too, numbered after the schedule.
  const defaultMinutes = slots[0]?.minutes ?? 15;
  let overflow = slots.length;
  const used = new Set(cells.map((c) => c.token));
  const extras = loose
    .filter((a) => queueStateOf(a) !== 'cancelled')
    .sort((x, y) => toMinutes(x.time) - toMinutes(y.time) || x.createdAt.getTime() - y.createdAt.getTime());
  for (const a of extras) {
    let token = a.token && a.token > 0 && !used.has(a.token) ? a.token : 0;
    if (!token) {
      do overflow += 1;
      while (used.has(overflow));
      token = overflow;
    }
    used.add(token);
    const start = toMinutes(a.time);
    cells.push({
      token,
      time: a.time.slice(0, 5),
      end: fromMinutes(start + defaultMinutes),
      extra: true,
      past: isPast(start, defaultMinutes),
      appointment: cellAppointment(a),
      cancelled: 0,
    });
  }
  cells.sort((a, b) => toMinutes(a.time) - toMinutes(b.time) || a.token - b.token);

  const booked = cells.filter((c) => c.appointment);
  const inState = (s: QueueState) => booked.filter((c) => c.appointment!.state === s);
  const serving = inState('serving').sort((a, b) => (a.appointment!.calledAt ?? '').localeCompare(b.appointment!.calledAt ?? '') || a.token - b.token);
  const upNext = callingOrder(cells);
  const done = inState('done').length;
  const noShow = inState('no_show').length;

  const cancelled = input.appointments.filter((a) => queueStateOf(a) === 'cancelled').length;

  const line = [...serving.slice(1), ...upNext];

  // How far behind: the next patient in line should have gone in at their
  // slot time. Token 1 still in at 10:15 with token 2 booked for 10:00 is
  // 15 minutes late. With nobody else in line, the current visit's slot end.
  let delayMinutes: number | null = null;
  if (when === 'today') {
    const due = line[0] ? toMinutes(line[0].time) : serving[0] ? toMinutes(serving[0].end) : null;
    if (due !== null) delayMinutes = Math.max(0, input.now.minutes - due);
  }

  return {
    date: input.date,
    when,
    closedReason: input.closedReason ?? null,
    cells,
    serving,
    upNext,
    line,
    counts: {
      slots: slots.length,
      booked: booked.length,
      waiting: upNext.length,
      serving: serving.length,
      done,
      noShow,
      cancelled,
      vacant: cells.filter((c) => !c.extra && !c.appointment && !c.past).length,
    },
    progress: booked.length ? (done + noShow) / booked.length : 0,
    delayMinutes,
  };
}

/** Waiting tokens in the order they are called: by slot time, then token. */
export function callingOrder(cells: QueueCell[]): QueueCell[] {
  return cells
    .filter((c) => c.appointment?.state === 'waiting')
    .sort((a, b) => toMinutes(a.time) - toMinutes(b.time) || a.token - b.token);
}

/** The next token "Call next" brings in, or null when nobody is waiting. */
export function nextToCall(board: Pick<QueueBoard, 'cells'>): QueueCell | null {
  return callingOrder(board.cells)[0] ?? null;
}

// ── staff actions ───────────────────────────────────────────────────

/**
 * Actions on a token, mapped onto the consultation-queue statuses that
 * `setQueueStatus` performs (so the board follows the same lifecycle, the
 * same WhatsApp messages and the same guards as the consultation queue).
 */
export type QueueAction = 'call' | 'done' | 'no_show' | 'requeue';
export const QUEUE_ACTION_STATUS: Record<QueueAction, 'in_progress' | 'completed' | 'no_show' | 'ready'> = {
  call: 'in_progress',
  done: 'completed',
  no_show: 'no_show',
  requeue: 'ready',
};

/** Which actions the board offers for a token in a given state. */
export function allowedActions(state: QueueState): QueueAction[] {
  switch (state) {
    case 'waiting':
      return ['call', 'done', 'no_show'];
    case 'serving':
      return ['done'];
    case 'no_show':
      return ['call', 'requeue'];
    case 'cancelled':
      return ['requeue'];
    case 'done':
      return [];
  }
}

export function canPerform(state: QueueState, action: QueueAction): boolean {
  return allowedActions(state).includes(action);
}

/** The state a token is in after an action succeeds. */
export function stateAfter(action: QueueAction): QueueState {
  return action === 'call' ? 'serving' : action === 'done' ? 'done' : action === 'no_show' ? 'no_show' : 'waiting';
}

/**
 * Where a waiting token can be moved by hand: a free slot of the schedule
 * (moves it), or another waiting patient's slot (swaps the two). A booking
 * outside the schedule can only move into a free slot. The server applies
 * the same rules (moveQueueToken).
 */
export function moveTargets(board: Pick<QueueBoard, 'cells'>, cell: QueueCell): QueueCell[] {
  if (cell.appointment?.state !== 'waiting') return [];
  return board.cells.filter((c) => !c.extra && c !== cell && (!c.appointment || (c.appointment.state === 'waiting' && !cell.extra)));
}

// ── public display ──────────────────────────────────────────────────

/** "Rahul S." — first name and last initial; nothing else leaves the clinic. */
export function maskPatientName(name: string | null | undefined): string | null {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  const first = parts[0].replace(/[^\p{L}\p{M}'-]/gu, '').slice(0, 14);
  if (!first) return null;
  const last = parts.length > 1 ? parts[parts.length - 1].replace(/[^\p{L}]/gu, '').charAt(0).toUpperCase() : '';
  return last ? `${first} ${last}.` : first;
}

/** The same board with patient names masked and ids removed, for screens anyone can see. */
export function toPublicBoard(board: QueueBoard): QueueBoard {
  const strip = (c: QueueCell): QueueCell => ({
    ...c,
    cancelled: 0,
    appointment: c.appointment ? { id: '', state: c.appointment.state, patientName: maskPatientName(c.appointment.patientName), calledAt: c.appointment.calledAt } : null,
  });
  return {
    ...board,
    cells: board.cells.map(strip),
    serving: board.serving.map(strip),
    upNext: board.upNext.map(strip),
    line: board.line.map(strip),
    counts: { ...board.counts, cancelled: 0 },
  };
}

// ── a patient's own view ────────────────────────────────────────────

export interface PatientQueueView {
  date: string;
  when: QueueBoard['when'];
  you: { token: number; time: string; end: string; state: QueueState } | null;
  /** Token with the doctor now. */
  nowServing: number | null;
  /** Waiting tokens called before yours. */
  ahead: number;
  /** Your position among the waiting (1 = next), null when not waiting. */
  position: number | null;
  /** Clinic-local `HH:mm` you are likely to be called, null when not waiting today. */
  expectedAt: string | null;
  delayMinutes: number | null;
  /** Every token of the day without any names, `you` marking the patient's own. */
  tokens: Array<{ token: number; time: string; kind: QueueState | 'vacant' | 'past'; you: boolean }>;
  counts: { waiting: number; done: number; booked: number };
}

/**
 * What one patient sees: their token and its state, the token being seen,
 * how many are ahead and roughly when they'll be called. No other patient's
 * name or id is included.
 */
export function patientView(board: QueueBoard, appointmentId: string, nowMinutes: number): PatientQueueView {
  const mine = board.cells.find((c) => c.appointment?.id === appointmentId) ?? null;
  // Everyone still to go in, including tokens called in while another was open.
  const order = board.line;
  const index = mine ? order.findIndex((c) => c === mine || c.appointment?.id === appointmentId) : -1;
  const waiting = index >= 0;
  const slotStart = mine ? toMinutes(mine.time) : 0;
  let expectedAt: string | null = null;
  if (waiting && board.when === 'today') {
    // Your slot, pushed back by the doctor's current delay, never before now.
    expectedAt = fromMinutes(Math.max(nowMinutes, slotStart + (board.delayMinutes ?? 0)));
  }
  return {
    date: board.date,
    when: board.when,
    you: mine?.appointment ? { token: mine.token, time: mine.time, end: mine.end, state: mine.appointment.state } : null,
    nowServing: board.serving[0]?.token ?? null,
    ahead: waiting ? index : 0,
    position: waiting ? index + 1 : null,
    expectedAt,
    delayMinutes: board.delayMinutes,
    tokens: board.cells.map((c) => ({
      token: c.token,
      time: c.time,
      kind: c.appointment ? c.appointment.state : c.past ? 'past' : 'vacant',
      you: c.appointment?.id === appointmentId,
    })),
    counts: { waiting: board.line.length, done: board.counts.done, booked: board.counts.booked },
  };
}
