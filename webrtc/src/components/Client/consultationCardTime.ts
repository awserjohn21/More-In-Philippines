// Works out the times a client's card shows: Join unlocking, the countdown, the day, the last day to cancel.
// This runs when the client opens the dashboard or My Consultations. A wrong "Join opens at" time,
// a stuck countdown, "Today" on tomorrow's session, or Cancel greyed out on the wrong day means the
// booking's start time was read wrongly.

/** How long before the start a client may join. useMyConsultations marks a booking "ready"
 *  from this same value, so the card's "Join opens at" never disagrees with the button. */
export const READY_WINDOW_MS = 5 * 60 * 1000;

/** The server refuses a client's cancel of a confirmed booking dated today or tomorrow
 *  (`cancel_booking_as_client`); this only greys the button so the refusal is not a surprise.
 *  Days are Philippine (UTC+8, no daylight saving) for every viewer, matching the server, so a
 *  client abroad never sees Cancel enabled on a day the server refuses it. */
const PH_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
export const CANCEL_CLOSED_TEXT = 'Cancelling closes the day before the consultation.';

const phDay = (ms: number) => Math.floor((ms + PH_OFFSET_MS) / DAY_MS);

export function cancelClosed(startTime: string | undefined, now = Date.now()): boolean {
  const start = startTime ? Date.parse(startTime) : NaN;
  return !Number.isNaN(start) && phDay(start) - phDay(now) <= 1;
}

/** Shown while Cancel still works, so the lock never arrives unannounced: the last Philippine
 *  day to cancel, two days before the session's. `null` once locked or for an unknown start. */
export function cancelDeadlineText(startTime: string | undefined, now = Date.now()): string | null {
  const start = startTime ? Date.parse(startTime) : NaN;
  if (Number.isNaN(start) || cancelClosed(startTime, now)) return null;
  const lastDay = phDay(start) - 2;
  if (lastDay === phDay(now)) return 'Last day to cancel: today.';
  // A Philippine day number times DAY_MS is that date's midnight read as UTC, so formatting in
  // UTC names the Philippine date whatever the viewer's own timezone.
  const label = new Date(lastDay * DAY_MS).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return `Last day to cancel: ${label}.`;
}

const MINUTE = 60_000;

function formatClock(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function formatJoinOpensAt(start: Date): string {
  return `Join opens at ${formatClock(new Date(start.getTime() - READY_WINDOW_MS))}`;
}

/** `null` a day or more ahead: there the date line already says when, and a "Starts in
 *  26 h" would only make the client do sums. */
export function formatStartsIn(start: Date, now: Date): string | null {
  const ms = start.getTime() - now.getTime();
  if (ms <= 0) return 'In progress';
  // Rounded up so the last half-minute reads "in 1 min", never "in 0 min".
  const minutes = Math.ceil(ms / MINUTE);
  if (minutes < 60) return `Starts in ${minutes} min`;
  if (minutes >= 24 * 60) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `Starts in ${h} h` : `Starts in ${h} h ${m} min`;
}

function dayNumber(d: Date): number {
  return Math.round(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 86_400_000);
}

/** A weekday and month name in place of "11/09/2026", which a client can read as either
 *  9 November or 11 September. */
export function formatCardDay(start: Date, now: Date): { relative: string | null; date: string } {
  const diff = dayNumber(start) - dayNumber(now);
  const relative = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : null;
  const date = start.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(start.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
  return { relative, date };
}

export function formatTimeRange(start: Date, durationMinutes: number): string {
  const end = new Date(start.getTime() + durationMinutes * MINUTE);
  const fmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  // formatRange drops a repeated AM/PM ("12:00 – 12:50 PM"); not every engine has it yet.
  const withRange = fmt as Intl.DateTimeFormat & { formatRange?: (a: Date, b: Date) => string };
  return typeof withRange.formatRange === 'function'
    ? withRange.formatRange(start, end)
    : `${fmt.format(start)} – ${fmt.format(end)}`;
}
