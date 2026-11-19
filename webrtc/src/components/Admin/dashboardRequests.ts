// Sorting and wording for the lawyer dashboard's "Needs your decision" list: which booking and
// reschedule requests are overdue, due today or later, how many each filter button shows, and how
// a time or a client reads on screen.
//
// This runs when the lawyer's home dashboard draws its requests, room card and agenda. It goes
// wrong as: a request listed under the wrong heading ("Date already passed", "Today", "Reschedule",
// "Coming up"), a filter count that disagrees with the list, "A client is in Room" showing while the
// room is empty, or a client shown as a long unreadable key instead of a short one.

export interface LawyerBooking {
  id: number;
  client_id: number | null;
  client_npub: string | null;
  start_time: string;
  end_time: string;
  status: string;
  reason: string | null;
  attorney_confirmed: boolean;
  created_at: string | null;
}

export interface RescheduleRequest {
  id: number;
  slot_id: number;
  client_id: number | null;
  client_npub: string | null;
  current_start_time: string;
  current_end_time: string;
  requested_start_time: string;
  requested_end_time: string;
  reason: string | null;
  created_at: string;
}

export type RequestItem =
  | { kind: 'booking'; data: LawyerBooking }
  | { kind: 'reschedule'; data: RescheduleRequest };

export type RequestFilter = 'all' | 'bookings' | 'reschedules' | 'passed';
export type RequestGroupKey = 'passed' | 'today' | 'reschedule' | 'upcoming';

export interface RequestGroup {
  key: RequestGroupKey;
  label: string;
  items: RequestItem[];
}

export interface RequestCounts {
  all: number;
  bookings: number;
  reschedules: number;
  passed: number;
}

/*
  An npub is one unbreakable 63-character word. Shown whole as a name, it made the dashboard
  wider than a phone, so the page panned sideways inside MIL - Offline's in-app browser.
  Same shape as Browse attorneys: npub1cmq...poltr.
*/
export function shortNpub(value: string): string {
  return value.startsWith('npub1') && value.length > 20 ? `${value.slice(0, 8)}...${value.slice(-5)}` : value;
}

// The name lookup falls back to the whole npub when a client has no profile name, so a name that
// still looks like an npub is shortened the same way.
export function clientLabel(name: string | undefined, npub: string | null): string {
  if (name) return shortNpub(name);
  return npub ? shortNpub(npub) : 'Client';
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

const fmtTime = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function slotWhen(startIso: string, endIso: string, now: Date): { day: string; time: string } {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return { day: startIso, time: '' };

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);

  let day: string;
  if (sameDay(start, now)) day = 'Today';
  else if (sameDay(start, tomorrow)) day = 'Tomorrow';
  else {
    day = start.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      ...(start.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
    });
  }
  return { day, time: `${fmtTime(start)} – ${fmtTime(end)}` };
}

// Whole days are counted on the calendar, not in 24-hour blocks: at 11 AM a 4 PM session tomorrow
// is 29 hours away, and "In 1 day" is what the lawyer means by it. Rounding the midnight gap keeps
// a daylight-saving change from turning 1 day into 0 or 2.
export function startsIn(startIso: string, now: Date): string {
  const start = new Date(startIso);
  const ms = start.getTime() - now.getTime();
  if (isNaN(ms) || ms <= 0) return 'Starting now';

  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `In ${minutes} min`;
  if (ms < 24 * 3_600_000) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `In ${hours} h ${rest} min` : `In ${hours} h`;
  }

  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(start) - midnight(now)) / 86_400_000);
  return days === 1 ? 'In 1 day' : `In ${days} days`;
}

export function dateTile(startIso: string): { weekday: string; day: string; month: string } {
  const start = new Date(startIso);
  return {
    weekday: start.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase(),
    day: String(start.getDate()),
    month: start.toLocaleDateString(undefined, { month: 'short' }).toUpperCase(),
  };
}

export type RoomState = 'none' | 'empty' | 'occupied' | 'full';

// `active` is deliberately not read: it only says the lawyer is signed in, which is always true on
// this page. Who is in the video room is `user_count`.
export function roomState(room: { user_count: number; active: boolean } | null, max: number): RoomState {
  if (!room) return 'none';
  if (room.user_count >= max) return 'full';
  return room.user_count > 0 ? 'occupied' : 'empty';
}

const GROUP_ORDER: { key: RequestGroupKey; label: string }[] = [
  { key: 'passed', label: 'Date already passed' },
  { key: 'today', label: 'Today' },
  { key: 'reschedule', label: 'Reschedule' },
  { key: 'upcoming', label: 'Coming up' },
];

const startOf = (item: RequestItem) =>
  new Date(item.kind === 'booking' ? item.data.start_time : item.data.current_start_time).getTime();

export function groupRequests(
  bookings: LawyerBooking[],
  reschedules: RescheduleRequest[],
  now: Date,
  filter: RequestFilter,
): { groups: RequestGroup[]; counts: RequestCounts } {
  const isPassed = (b: LawyerBooking) => new Date(b.end_time).getTime() < now.getTime();

  const counts: RequestCounts = {
    all: bookings.length + reschedules.length,
    bookings: bookings.length,
    reschedules: reschedules.length,
    passed: bookings.filter(isPassed).length,
  };

  const buckets: Record<RequestGroupKey, RequestItem[]> = { passed: [], today: [], reschedule: [], upcoming: [] };

  if (filter !== 'reschedules') {
    for (const b of bookings) {
      const passed = isPassed(b);
      if (filter === 'passed' && !passed) continue;
      const key: RequestGroupKey = passed ? 'passed' : sameDay(new Date(b.start_time), now) ? 'today' : 'upcoming';
      buckets[key].push({ kind: 'booking', data: b });
    }
  }
  if (filter === 'all' || filter === 'reschedules') {
    for (const r of reschedules) buckets.reschedule.push({ kind: 'reschedule', data: r });
  }

  const groups = GROUP_ORDER.map(({ key, label }) => ({
    key,
    label,
    items: buckets[key].sort((a, b) => startOf(a) - startOf(b)),
  })).filter((g) => g.items.length > 0);

  return { groups, counts };
}
