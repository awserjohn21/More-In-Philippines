import {
  clientLabel,
  groupRequests,
  roomState,
  shortNpub,
  slotWhen,
  startsIn,
  dateTile,
  type LawyerBooking,
  type RescheduleRequest,
} from '../../components/Admin/dashboardRequests';

const NOW = new Date(2026, 9, 28, 11, 12);
const at = (d: number, h: number, m = 0, month = 9, year = 2026) => new Date(year, month, d, h, m).toISOString();

const booking = (id: number, start: string, end: string): LawyerBooking => ({
  id,
  client_id: id,
  client_npub: `npub1client${id}`,
  start_time: start,
  end_time: end,
  status: 'booked',
  reason: null,
  attorney_confirmed: false,
  created_at: null,
});

const reschedule = (id: number): RescheduleRequest => ({
  id,
  slot_id: id,
  client_id: id,
  client_npub: `npub1resched${id}`,
  current_start_time: at(29, 14),
  current_end_time: at(29, 15),
  requested_start_time: at(30, 10),
  requested_end_time: at(30, 11),
  reason: null,
  created_at: '2026-10-20T00:00:00Z',
});

describe('shortNpub', () => {
  it('shortens a full npub and leaves a name alone', () => {
    const full = 'npub1m7lzt4j4nff4g0hytxx9n4yvzudk9jtvlf0000000000000000000000000';
    expect(shortNpub(full)).toBe(`${full.slice(0, 8)}...${full.slice(-5)}`);
    expect(shortNpub('Client Ana')).toBe('Client Ana');
  });
});

describe('clientLabel', () => {
  it('uses the resolved name, else the short npub, else a generic label', () => {
    expect(clientLabel('Client Ana', 'npub1clienta')).toBe('Client Ana');
    const full = 'npub1m7lzt4j4nff4g0hytxx9n4yvzudk9jtvlf0000000000000000000000000';
    expect(clientLabel(undefined, full)).toBe(shortNpub(full));
    expect(clientLabel(undefined, null)).toBe('Client');
  });

  it('never returns the full npub even when the lookup fell back to it', () => {
    const full = 'npub1m7lzt4j4nff4g0hytxx9n4yvzudk9jtvlf0000000000000000000000000';
    expect(clientLabel(full, full)).toBe(shortNpub(full));
  });
});

describe('slotWhen', () => {
  it('says Today and Tomorrow, with no seconds in the time', () => {
    const today = slotWhen(at(28, 14), at(28, 15), NOW);
    expect(today.day).toBe('Today');
    expect(today.time).toMatch(/^2:00\sPM\s–\s3:00\sPM$/);
    expect(slotWhen(at(29, 9), at(29, 10), NOW).day).toBe('Tomorrow');
    expect(today.time).not.toMatch(/:\d\d:\d\d/);
  });

  it('names the weekday and date for later days, adding the year only when it differs', () => {
    expect(slotWhen(at(5, 9, 0, 10), at(5, 10, 0, 10), NOW).day).toMatch(/^Thu,?\sNov\s5$/);
    expect(slotWhen(at(5, 9, 0, 0, 2027), at(5, 10, 0, 0, 2027), NOW).day).toMatch(/2027/);
  });
});

describe('startsIn', () => {
  const later = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
  const MIN = 60_000;
  const HOUR = 60 * MIN;

  it('counts minutes inside the hour, rounding up so the last seconds never read as zero', () => {
    expect(startsIn(later(45 * MIN), NOW)).toBe('In 45 min');
    expect(startsIn(later(30_000), NOW)).toBe('In 1 min');
  });

  it('counts whole hours inside the day', () => {
    expect(startsIn(later(3 * HOUR), NOW)).toBe('In 3 h');
    expect(startsIn(later(23 * HOUR), NOW)).toBe('In 23 h');
  });

  it('adds the leftover minutes inside the day, and leaves them out when there are none', () => {
    expect(startsIn(later(2 * HOUR + 30 * MIN), NOW)).toBe('In 2 h 30 min');
    expect(startsIn(later(23 * HOUR + 5 * MIN), NOW)).toBe('In 23 h 5 min');
    expect(startsIn(later(3 * HOUR + 30_000), NOW)).toBe('In 3 h 1 min');
  });

  it('counts calendar days beyond that, so 4 PM tomorrow is 1 day even from 11 AM', () => {
    expect(startsIn(at(29, 16), NOW)).toBe('In 1 day');
    expect(startsIn(at(31, 9), NOW)).toBe('In 3 days');
  });

  it('says Starting now once the start has arrived or passed', () => {
    expect(startsIn(NOW.toISOString(), NOW)).toBe('Starting now');
    expect(startsIn(later(-5 * MIN), NOW)).toBe('Starting now');
  });
});

describe('dateTile', () => {
  it('splits the start into an upper-case weekday, a day number and an upper-case month', () => {
    expect(dateTile(at(13, 16, 0, 10))).toEqual({ weekday: 'FRI', day: '13', month: 'NOV' });
  });
});

describe('roomState', () => {
  it('ignores active and goes by the people actually in the room', () => {
    expect(roomState(null, 5)).toBe('none');
    expect(roomState({ user_count: 0, active: true }, 5)).toBe('empty');
    expect(roomState({ user_count: 1, active: true }, 5)).toBe('occupied');
    expect(roomState({ user_count: 5, active: true }, 5)).toBe('full');
  });
});

describe('groupRequests', () => {
  const passed = booking(1, at(26, 8, 0, 6), at(26, 9, 0, 6));
  const today = booking(2, at(28, 17, 30), at(28, 18));
  const later = booking(3, at(5, 9, 0, 10), at(5, 10, 0, 10));
  const sooner = booking(4, at(2, 9, 0, 10), at(2, 10, 0, 10));
  const moved = reschedule(9);

  it('orders groups passed, today, reschedule, upcoming and drops empty ones', () => {
    const { groups } = groupRequests([later, today, passed], [moved], NOW, 'all');
    expect(groups.map((g) => g.key)).toEqual(['passed', 'today', 'reschedule', 'upcoming']);
    const none = groupRequests([later], [], NOW, 'all');
    expect(none.groups.map((g) => g.key)).toEqual(['upcoming']);
  });

  it('sorts a group by start time', () => {
    const { groups } = groupRequests([later, sooner], [], NOW, 'all');
    expect(groups[0].items.map((i) => i.data.id)).toEqual([4, 3]);
  });

  it('counts bookings plus reschedules once, from the unfiltered lists', () => {
    const { counts } = groupRequests([passed, today, later], [moved], NOW, 'bookings');
    expect(counts).toEqual({ all: 4, bookings: 3, reschedules: 1, passed: 1 });
  });

  it('filters', () => {
    const lists = [[passed, today, later], [moved]] as const;
    const keys = (f: Parameters<typeof groupRequests>[3]) =>
      groupRequests([...lists[0]], [...lists[1]], NOW, f).groups.map((g) => g.key);
    expect(keys('bookings')).toEqual(['passed', 'today', 'upcoming']);
    expect(keys('reschedules')).toEqual(['reschedule']);
    expect(keys('passed')).toEqual(['passed']);
  });

  it('treats a booking that ended as passed and one still running as today', () => {
    const running = booking(5, at(28, 10), at(28, 12));
    const { groups } = groupRequests([running], [], NOW, 'all');
    expect(groups[0].key).toBe('today');
  });
});
