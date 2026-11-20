// Tests for how the Activity bell sorts notifications into Today, Yesterday and Earlier,
// labels their times, and picks the action link under each row. If these fail, a user
// would report notifications under the wrong day heading, a wrong or missing time, or a
// "Book now" link on something that cannot be booked.

import {
  NOTIFICATION_TONE,
  clientNotificationAction,
  formatNotificationTime,
  groupByDay,
  hostNotificationAction,
} from '../../components/Client/notificationPresentation';
import { NOTIFICATION_TYPES, NotificationItem } from '../../components/Utils/notificationsApi';

const NOW = new Date(2026, 10, 9, 11, 15);

let nextId = 1;
const byCreated = (n: NotificationItem) => n.created_at;

const item = (created: Date | string, over: Partial<NotificationItem> = {}): NotificationItem => ({
  id: nextId++,
  notif_type: 'booking_reminder',
  title: 'Title',
  body: null,
  reference_id: null,
  created_at: typeof created === 'string' ? created : created.toISOString(),
  read_at: null,
  ...over,
});

describe('groupNotificationsByDay', () => {
  it('groups notifications into Today, Yesterday and Earlier by calendar day', () => {
    const groups = groupByDay(
      [
        item(new Date(2026, 10, 9, 11, 2)),
        item(new Date(2026, 10, 8, 16, 12)),
        item(new Date(2026, 10, 3, 9, 0)),
      ],
      byCreated,
      NOW,
    );
    expect(groups.map((g) => g.group)).toEqual(['Today', 'Yesterday', 'Earlier']);
  });

  it('keeps newest-first order inside each group and omits empty groups', () => {
    const a = item(new Date(2026, 10, 9, 10, 40));
    const b = item(new Date(2026, 10, 9, 9, 10));
    const groups = groupByDay([a, b], byCreated, NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0].group).toBe('Today');
    expect(groups[0].items.map((i) => i.id)).toEqual([a.id, b.id]);
  });

  it('puts 11:59 PM the previous day in Yesterday', () => {
    const groups = groupByDay([item(new Date(2026, 10, 8, 23, 59))], byCreated, NOW);
    expect(groups[0].group).toBe('Yesterday');
  });

  it('treats later today as Today and an unparseable date as Earlier', () => {
    const groups = groupByDay(
      [item(new Date(2026, 10, 9, 18, 0)), item('not a date')],
      byCreated,
      NOW,
    );
    expect(groups.map((g) => g.group)).toEqual(['Today', 'Earlier']);
  });
});

describe('groupByDay with other date shapes', () => {
  it('puts a later calendar day under Upcoming, before Today', () => {
    const rows = [
      { id: 'next-week', at: new Date(2026, 10, 16, 14, 0) },
      { id: 'now', at: new Date(2026, 10, 9, 10, 0) },
      { id: 'old', at: new Date(2026, 10, 1, 10, 0) },
    ];
    const groups = groupByDay(rows, (r) => r.at, NOW);
    expect(groups.map((g) => g.group)).toEqual(['Upcoming', 'Today', 'Earlier']);
  });

  it('accepts a Date or null', () => {
    const groups = groupByDay([{ at: new Date(2026, 10, 8, 9, 0) }, { at: null }], (r) => r.at, NOW);
    expect(groups.map((g) => g.group)).toEqual(['Yesterday', 'Earlier']);
  });
});

describe('formatNotificationTime', () => {
  it('formats an Upcoming date as month and day', () => {
    expect(formatNotificationTime(new Date(2026, 10, 16, 14, 0), NOW)).toBe('Nov 16');
  });

  it('returns an empty string for null', () => {
    expect(formatNotificationTime(null, NOW)).toBe('');
  });

  it("formats today's time as a clock time", () => {
    expect(formatNotificationTime(new Date(2026, 10, 9, 11, 2).toISOString(), NOW)).toMatch(/11:02/);
  });

  it('formats an earlier date this year as month and day', () => {
    expect(formatNotificationTime(new Date(2026, 10, 6, 14, 0).toISOString(), NOW)).toBe('Nov 6');
  });

  it('adds the year for a different year', () => {
    expect(formatNotificationTime(new Date(2025, 10, 6, 14, 0).toISOString(), NOW)).toBe('Nov 6, 2025');
  });

  it('returns an empty string for an unparseable date', () => {
    expect(formatNotificationTime('nope', NOW)).toBe('');
  });
});

describe('NOTIFICATION_TONE', () => {
  it('maps every NOTIFICATION_TYPES entry to a tone', () => {
    for (const type of NOTIFICATION_TYPES) {
      expect(['success', 'error', 'warning', 'info']).toContain(NOTIFICATION_TONE[type]);
    }
  });
});

describe('clientNotificationAction', () => {
  it('offers Book now only when the approval names a lawyer', () => {
    expect(
      clientNotificationAction(item(NOW, { notif_type: 'probono_approved', body: JSON.stringify({ lawyer_id: 24 }) })),
    ).toBe('Book now');
    expect(
      clientNotificationAction(item(NOW, { notif_type: 'probono_approved', body: JSON.stringify({}) })),
    ).toBeNull();
  });

  it('offers View consultation for booking types', () => {
    for (const notif_type of ['payment_verified', 'booking_reminder', 'reschedule_declined', 'booking_rescheduled'] as const) {
      expect(clientNotificationAction(item(NOW, { notif_type }))).toBe('View consultation');
    }
  });

  // Refunds left Messages: a refund owed is followed on My Consultations, like the later steps.
  it('offers View consultation for a refund owed, and once sent', () => {
    expect(clientNotificationAction(item(NOW, { notif_type: 'refund_pending' }))).toBe('View consultation');
    expect(clientNotificationAction(item(NOW, { notif_type: 'refund_settled' }))).toBe('View consultation');
  });

  it('offers View consultation for each step of a watched refund', () => {
    for (const notif_type of ['refund_marked_paid', 'refund_seen', 'refund_confirmed'] as const) {
      expect(clientNotificationAction(item(NOW, { notif_type }))).toBe('View consultation');
    }
    expect(NOTIFICATION_TONE.refund_confirmed).toBe('success');
    expect(NOTIFICATION_TONE.refund_seen).toBe('info');
  });

  it('offers nothing for a decline', () => {
    expect(clientNotificationAction(item(NOW, { notif_type: 'probono_rejected' }))).toBeNull();
  });
});

describe('hostNotificationAction', () => {
  it('offers Review report for a lost-key report with a reference', () => {
    expect(hostNotificationAction(item(NOW, { notif_type: 'lost_key_reported', reference_id: 7 }))).toBe('Review report');
    expect(hostNotificationAction(item(NOW, { notif_type: 'lost_key_reported', reference_id: null }))).toBeNull();
    expect(hostNotificationAction(item(NOW, { notif_type: 'probono_approved' }))).toBeNull();
  });
});
