// Tests for how a lawyer's to-do alerts become rows of the Activity menu. If these fail, a
// lawyer would report an alert with the wrong colour or icon, or a link under it ("View
// booking", "Open Counsel") that names a page the click does not open, or a × on a booking
// that cannot be dismissed.

import {
  LAWYER_KIND_ICON,
  LAWYER_KIND_TONE,
  lawyerActivityRow,
  lawyerNotificationAction,
} from '../../components/Admin/lawyerActivity';
import type { LawyerNotification, LawyerNotificationKind } from '../../components/Admin/useLawyerNotifications';

const KINDS: LawyerNotificationKind[] = [
  'booking', 'pro_bono', 'referral', 'reschedule', 'cancellation', 'refund', 'reminder', 'payment', 'room',
];

const notification = (over: Partial<LawyerNotification> = {}): LawyerNotification => ({
  id: 'notification-1',
  kind: 'room',
  title: 'A client is waiting in your room',
  detail: 'John is waiting in your room.',
  at: new Date(2026, 10, 9, 11, 18),
  href: '/admin/dashboard',
  ...over,
});

describe('lawyer activity helpers', () => {
  it('gives every lawyer kind a tone and an icon', () => {
    for (const kind of KINDS) {
      expect(['success', 'error', 'warning', 'info']).toContain(LAWYER_KIND_TONE[kind]);
      expect(LAWYER_KIND_ICON[kind]).toBeTruthy();
    }
  });

  it('labels the link by where the click goes', () => {
    expect(lawyerNotificationAction('/admin/bookings/12')).toBe('View booking');
    expect(lawyerNotificationAction('/lawyer/screening')).toBe('Review request');
    expect(lawyerNotificationAction('/admin/counsel')).toBe('Open Counsel');
    expect(lawyerNotificationAction('/admin/messages')).toBe('Open chat');
    expect(lawyerNotificationAction('/admin/messages?peer=npub1abc')).toBe('Open chat');
    expect(lawyerNotificationAction('/admin/gain')).toBe('Open Gain');
    expect(lawyerNotificationAction('/admin/dashboard')).toBe('Open dashboard');
  });

  it('gives no link for an unknown destination', () => {
    expect(lawyerNotificationAction('/somewhere/else')).toBeNull();
  });

  it('builds rows that are never unread', () => {
    const onClick = jest.fn();
    const row = lawyerActivityRow(notification(), onClick);
    expect(row.unread).toBe(false);
    expect(row.title).toBe('A client is waiting in your room');
    expect(row.body).toBe('John is waiting in your room.');
    expect(row.action).toBe('Open dashboard');
    expect(row.tone).toBe(LAWYER_KIND_TONE.room);
    row.onClick();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('gives a dismiss action only to rows backed by a notification', () => {
    const onDismiss = jest.fn();
    const alert = lawyerActivityRow(notification({ sourceNotificationId: 7 }), jest.fn(), onDismiss);
    alert.onDismiss?.();
    expect(onDismiss).toHaveBeenCalledTimes(1);

    const decision = lawyerActivityRow(notification({ id: 'booking-9', kind: 'booking' }), jest.fn(), onDismiss);
    expect(decision.onDismiss).toBeUndefined();
  });
});
