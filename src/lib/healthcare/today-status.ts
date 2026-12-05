/**
 * The clinic's opening status for a given day — and, for today, right now —
 * worked out from its weekly timings and date exceptions. The AI is given
 * this as a fact, so "aaj clinic open aahe ka?" gets a straight answer
 * instead of "I can't check live". Pure — unit tested.
 */

export interface TimingRow {
  dayName: string;
  isClosed?: boolean | null;
  openingTime?: string | null;
  closingTime?: string | null;
  lunchBreakStart?: string | null;
  lunchBreakEnd?: string | null;
}

interface DateException {
  date?: string;
  is_closed?: boolean;
  opening_time?: string | null;
  closing_time?: string | null;
  reason?: string | null;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const hhmm = (t?: string | null): string | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t ?? '').trim());
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
};
/** "13:30" → "1:30 PM". */
export function time12(t: string): string {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h >= 12 ? 'PM' : 'AM'}`;
}

/** "Sunday 6 Dec" for a YYYY-MM-DD day. */
function dayName(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/**
 * One line on the clinic's hours for `date`, e.g.
 * "Sunday 6 Dec: open 10 AM – 1 PM. Right now (9:15 AM) it has not opened yet; it opens at 10 AM."
 * `now` (HH:MM, clinic time) is given only when `date` is today.
 */
export function clinicDayStatus(o: { date: string; now?: string; timings: TimingRow[]; exceptions?: unknown }): string {
  const label = dayName(o.date);
  const weekday = WEEKDAYS[new Date(`${o.date}T00:00:00Z`).getUTCDay()];
  const exceptions = Array.isArray(o.exceptions) ? (o.exceptions as DateException[]) : [];
  const ex = exceptions.find((e) => e?.date === o.date);
  const row = o.timings.find((t) => t.dayName?.trim().toLowerCase() === weekday.toLowerCase());

  if (ex?.is_closed) return `${label}: the clinic is CLOSED all day${ex.reason ? ` (${ex.reason})` : ''}.`;
  const open = hhmm(ex?.opening_time) ?? (row && !row.isClosed ? hhmm(row.openingTime) : null);
  const close = hhmm(ex?.closing_time) ?? (row && !row.isClosed ? hhmm(row.closingTime) : null);
  if (!ex && row?.isClosed) return `${label}: the clinic is CLOSED (weekly off).`;
  if (!open || !close) return `${label}: opening hours are not set — say you will confirm with the team.`;

  const breakStart = !ex && row ? hhmm(row.lunchBreakStart) : null;
  const breakEnd = !ex && row ? hhmm(row.lunchBreakEnd) : null;
  const hasBreak = Boolean(breakStart && breakEnd && breakStart < breakEnd);
  let line = `${label}: OPEN ${time12(open)} – ${time12(close)}${hasBreak ? ` (break ${time12(breakStart!)} – ${time12(breakEnd!)})` : ''}${ex ? ` (special timings${ex.reason ? `: ${ex.reason}` : ''})` : ''}.`;

  const now = hhmm(o.now);
  if (now) {
    const at = `Right now (${time12(now)})`;
    if (now < open) line += ` ${at} it has not opened yet; it opens at ${time12(open)}.`;
    else if (now >= close) line += ` ${at} it has closed for the day.`;
    else if (hasBreak && now >= breakStart! && now < breakEnd!) line += ` ${at} it is on a break until ${time12(breakEnd!)}.`;
    else line += ` ${at} it is open, until ${time12(close)}.`;
  }
  return line;
}

/** YYYY-MM-DD plus `n` days. */
export function addDaysIso(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
