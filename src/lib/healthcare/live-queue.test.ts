import { describe, expect, it } from 'vitest';

import {
  allowedActions,
  buildQueueBoard,
  canPerform,
  maskPatientName,
  moveTargets,
  nextToCall,
  queueStateOf,
  stateAfter,
  toPublicBoard,
  type QueueAppointmentInput,
  type QueueSlotInput,
} from './live-queue';

/** Mon 9:00–12:00, 12:00–16:00, 16:00–17:00 at 30 min = 16 slots. */
const SLOTS: QueueSlotInput[] = Array.from({ length: 16 }, (_, i) => {
  const m = 9 * 60 + i * 30;
  return { time: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, minutes: 30 };
});

let seq = 0;
function appt(time: string, over: Partial<QueueAppointmentInput> = {}): QueueAppointmentInput {
  seq += 1;
  return {
    id: `a${seq}`,
    time,
    status: 'scheduled',
    consultationStatus: null,
    token: null,
    patientName: `Patient ${seq}`,
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, seq)),
    calledAt: null,
    ...over,
  };
}

const today = (minutes: number) => ({ date: '2026-12-07', minutes });

describe('queueStateOf', () => {
  it('maps appointment + consultation status onto the queue', () => {
    expect(queueStateOf({ status: 'scheduled', consultationStatus: null })).toBe('waiting');
    expect(queueStateOf({ status: 'scheduled', consultationStatus: 'in_progress' })).toBe('serving');
    expect(queueStateOf({ status: 'scheduled', consultationStatus: 'completed' })).toBe('done');
    expect(queueStateOf({ status: 'completed', consultationStatus: null })).toBe('done');
    expect(queueStateOf({ status: 'no_show', consultationStatus: null })).toBe('no_show');
    expect(queueStateOf({ status: 'cancelled', consultationStatus: 'in_progress' })).toBe('cancelled');
    // A reinstated appointment whose draft consultation was cancelled is waiting again.
    expect(queueStateOf({ status: 'scheduled', consultationStatus: 'cancelled' })).toBe('waiting');
  });
});

describe('buildQueueBoard', () => {
  it('numbers every slot of the day as a token, booked or vacant', () => {
    const board = buildQueueBoard({ date: '2026-12-07', now: today(8 * 60), slots: SLOTS, appointments: [appt('09:30'), appt('16:30')] });
    expect(board.when).toBe('today');
    expect(board.cells).toHaveLength(16);
    expect(board.cells.map((c) => c.token)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(board.cells[1]).toMatchObject({ token: 2, time: '09:30', end: '10:00', appointment: { state: 'waiting' } });
    expect(board.cells[15]).toMatchObject({ token: 16, time: '16:30', end: '17:00' });
    expect(board.counts).toMatchObject({ slots: 16, booked: 2, waiting: 2, vacant: 14, serving: 0, done: 0 });
  });

  it('marks slots whose time is over as past and stops counting them as vacant', () => {
    const board = buildQueueBoard({ date: '2026-12-07', now: today(10 * 60 + 5), slots: SLOTS, appointments: [] });
    expect(board.cells.slice(0, 2).every((c) => c.past)).toBe(true); // 9:00, 9:30
    expect(board.cells[2].past).toBe(false); // 10:00–10:30 is running
    expect(board.counts.vacant).toBe(14);
  });

  it('treats every slot of an earlier date as past and none of a later one', () => {
    const past = buildQueueBoard({ date: '2026-12-01', now: today(0), slots: SLOTS, appointments: [] });
    expect(past.when).toBe('past');
    expect(past.cells.every((c) => c.past)).toBe(true);
    expect(past.delayMinutes).toBeNull();
    const future = buildQueueBoard({ date: '2026-12-20', now: today(23 * 60), slots: SLOTS, appointments: [] });
    expect(future.when).toBe('future');
    expect(future.cells.some((c) => c.past)).toBe(false);
  });

  it('shows now serving, up next in calling order and the counts', () => {
    const board = buildQueueBoard({
      date: '2026-12-07',
      now: today(10 * 60 + 15),
      slots: SLOTS,
      appointments: [
        appt('09:00', { status: 'completed' }),
        appt('09:30', { status: 'no_show' }),
        appt('10:00', { consultationStatus: 'in_progress', calledAt: new Date() }),
        appt('11:00'),
        appt('10:30'),
        appt('12:00', { status: 'cancelled' }),
      ],
    });
    expect(board.serving.map((c) => c.token)).toEqual([3]);
    expect(board.upNext.map((c) => c.token)).toEqual([4, 5]);
    expect(nextToCall(board)?.time).toBe('10:30');
    expect(board.counts).toMatchObject({ booked: 5, waiting: 2, serving: 1, done: 1, noShow: 1, cancelled: 1 });
    expect(board.progress).toBeCloseTo(2 / 5);
    // Token 3 (10:00) is in at 10:15 and token 4 is due at 10:30: on time.
    expect(board.delayMinutes).toBe(0);
    expect(board.line.map((c) => c.token)).toEqual([4, 5]);
    // A cancelled booking frees its slot.
    expect(board.cells[6]).toMatchObject({ time: '12:00', appointment: null, cancelled: 1 });
  });

  it('prefers the live booking over a cancelled one in the same slot', () => {
    const board = buildQueueBoard({
      date: '2026-12-07',
      now: today(0),
      slots: SLOTS,
      appointments: [appt('09:00', { status: 'cancelled', patientName: 'Old' }), appt('09:00', { patientName: 'New' })],
    });
    expect(board.cells[0].appointment?.patientName).toBe('New');
    expect(board.cells[0].cancelled).toBe(1);
  });

  it('keeps bookings outside the schedule with their recorded token', () => {
    const board = buildQueueBoard({
      date: '2026-12-07',
      now: today(0),
      slots: SLOTS.slice(0, 4),
      appointments: [appt('18:00', { token: 9 }), appt('18:15'), appt('09:15', { token: 2 })],
    });
    const extras = board.cells.filter((c) => c.extra);
    // 09:15 claims token 2, which slot 09:30 already holds, so it gets the next free number.
    expect(extras.map((c) => [c.time, c.token])).toEqual([
      ['09:15', 5],
      ['18:00', 9],
      ['18:15', 6],
    ]);
    // Sorted by time among the scheduled slots.
    expect(board.cells.map((c) => c.time)).toEqual(['09:00', '09:15', '09:30', '10:00', '10:30', '18:00', '18:15']);
    expect(board.counts.vacant).toBe(4);
  });

  it('reports a closed day with no slots', () => {
    const board = buildQueueBoard({ date: '2026-12-07', now: today(0), slots: [], closedReason: 'The clinic is closed on this day.', appointments: [] });
    expect(board.cells).toEqual([]);
    expect(board.closedReason).toMatch(/closed/);
    expect(nextToCall(board)).toBeNull();
    expect(board.progress).toBe(0);
  });

  it('stays on the token still with the doctor, and counts the delay from the next slot', () => {
    // Token 2 (09:30) is still in; token 3 (10:00) was opened at 10:06 meanwhile; it's 10:30.
    const board = buildQueueBoard({
      date: '2026-12-07',
      now: today(10 * 60 + 30),
      slots: SLOTS,
      appointments: [
        appt('09:00', { status: 'completed' }),
        appt('09:30', { consultationStatus: 'in_progress', calledAt: new Date('2026-12-07T04:27:00Z') }),
        appt('10:00', { consultationStatus: 'in_progress', calledAt: new Date('2026-12-07T04:36:00Z') }),
        appt('10:30'),
      ],
    });
    expect(board.serving[0].token).toBe(2);
    // Token 3 is next to go in, ahead of the waiting token 4.
    expect(board.line.map((c) => c.token)).toEqual([3, 4]);
    expect(board.upNext.map((c) => c.token)).toEqual([4]);
    // Token 3 was due at 10:00: 30 minutes late (not 60 from token 2's slot).
    expect(board.delayMinutes).toBe(30);
  });

  it('counts the delay from the end of the current visit when nobody else is in line', () => {
    const board = buildQueueBoard({ date: '2026-12-07', now: today(10 * 60 + 40), slots: SLOTS, appointments: [appt('10:00', { consultationStatus: 'in_progress', calledAt: new Date() })] });
    expect(board.delayMinutes).toBe(10);
  });

  it('puts no delay on a doctor ahead of the clock', () => {
    const board = buildQueueBoard({ date: '2026-12-07', now: today(9 * 60 + 50), slots: SLOTS, appointments: [appt('10:30')] });
    expect(board.delayMinutes).toBe(0);
  });
});

describe('status transitions', () => {
  it('offers only actions the lifecycle allows', () => {
    expect(allowedActions('waiting')).toEqual(['call', 'done', 'no_show']);
    expect(allowedActions('serving')).toEqual(['done']);
    expect(allowedActions('no_show')).toEqual(['call', 'requeue']);
    expect(allowedActions('cancelled')).toEqual(['requeue']);
    expect(allowedActions('done')).toEqual([]);
    expect(canPerform('serving', 'no_show')).toBe(false); // being seen can't be a no-show
    expect(canPerform('done', 'requeue')).toBe(false); // a completed visit is final
  });

  it('moves a token through the queue', () => {
    expect(stateAfter('call')).toBe('serving');
    expect(stateAfter('done')).toBe('done');
    expect(stateAfter('no_show')).toBe('no_show');
    expect(stateAfter('requeue')).toBe('waiting');
  });

  it('calls the next token after the current one is done', () => {
    const appointments = [appt('09:00', { consultationStatus: 'in_progress' }), appt('09:30'), appt('10:00')];
    let board = buildQueueBoard({ date: '2026-12-07', now: today(9 * 60), slots: SLOTS, appointments });
    expect(nextToCall(board)?.token).toBe(2);
    appointments[0] = { ...appointments[0], consultationStatus: 'completed' };
    appointments[1] = { ...appointments[1], consultationStatus: 'in_progress' };
    board = buildQueueBoard({ date: '2026-12-07', now: today(9 * 60 + 30), slots: SLOTS, appointments });
    expect(board.serving.map((c) => c.token)).toEqual([2]);
    expect(nextToCall(board)?.token).toBe(3);
  });
});

describe('public board', () => {
  it('masks names to first name and initial', () => {
    expect(maskPatientName('Rahul Kumar Sharma')).toBe('Rahul S.');
    expect(maskPatientName('  priya ')).toBe('priya');
    expect(maskPatientName('')).toBeNull();
    expect(maskPatientName(null)).toBeNull();
    expect(maskPatientName('<script>x</script> y')).toBe('scriptxscript Y.');
  });

  it('strips ids, full names and cancellations', () => {
    const board = buildQueueBoard({ date: '2026-12-07', now: today(0), slots: SLOTS, appointments: [appt('09:00', { patientName: 'Anita Desai' }), appt('09:30', { status: 'cancelled' })] });
    const pub = toPublicBoard(board);
    expect(pub.cells[0].appointment).toMatchObject({ id: '', patientName: 'Anita D.' });
    expect(pub.upNext[0].appointment?.patientName).toBe('Anita D.');
    expect(pub.cells[1].cancelled).toBe(0);
    expect(pub.counts.cancelled).toBe(0);
    expect(JSON.stringify(pub)).not.toContain('Desai');
  });
});

describe('moving a token by hand', () => {
  it('offers free slots and waiting patients, never someone being seen or done', () => {
    const board = buildQueueBoard({
      date: '2026-12-07',
      now: today(9 * 60 + 40),
      slots: SLOTS.slice(0, 6),
      appointments: [
        appt('09:00', { status: 'completed' }),
        appt('09:30', { consultationStatus: 'in_progress', calledAt: new Date() }),
        appt('10:00'),
        appt('11:00'),
      ],
    });
    const three = board.cells.find((c) => c.token === 3)!;
    // Free 10:30 and 11:30, and token 5 (waiting) to swap with.
    expect(moveTargets(board, three).map((c) => c.token)).toEqual([4, 5, 6]);
    // Only a waiting token can move.
    expect(moveTargets(board, board.cells[1])).toEqual([]);
  });
});

