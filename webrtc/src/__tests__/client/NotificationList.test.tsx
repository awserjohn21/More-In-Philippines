// Tests for the Activity list shown in the client and Host bells. If these fail, a user
// would report missing times, no sign of which updates are new, a "Mark all as read" button
// that does nothing or never goes away, or a link under an update that cannot be clicked.

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material';

import NotificationList from '../../components/Client/NotificationList';
import { NotificationItem } from '../../components/Utils/notificationsApi';
import { lightTheme } from '../../theme';

jest.mock('../../components/Client/useLawyerDisplayName', () => ({
  useLawyerDisplayName: () => null,
}));

const NOW = new Date();
const daysAgo = (d: number) => {
  const t = new Date(NOW);
  t.setDate(t.getDate() - d);
  t.setHours(9, 30, 0, 0);
  return t.toISOString();
};

const ITEMS: NotificationItem[] = [
  { id: 1, notif_type: 'booking_reminder', title: 'Consultation starts within the hour', body: JSON.stringify({}), reference_id: null, created_at: daysAgo(0), read_at: null },
  { id: 2, notif_type: 'probono_rejected', title: 'Pro bono request declined', body: JSON.stringify({}), reference_id: null, created_at: daysAgo(1), read_at: daysAgo(1) },
  { id: 3, notif_type: 'payment_verified', title: 'Payment confirmed', body: JSON.stringify({}), reference_id: null, created_at: daysAgo(5), read_at: daysAgo(5) },
];

const renderList = (props: Partial<React.ComponentProps<typeof NotificationList>> = {}) => {
  const onItemClick = jest.fn();
  const onMarkAllRead = jest.fn();
  render(
    <ThemeProvider theme={lightTheme}>
      <NotificationList
        items={ITEMS}
        width={400}
        onItemClick={onItemClick}
        onMarkAllRead={onMarkAllRead}
        actionLabel={(n) => (n.notif_type === 'probono_rejected' ? null : 'View consultation')}
        {...props}
      />
    </ThemeProvider>,
  );
  return { onItemClick, onMarkAllRead };
};

describe('NotificationList', () => {
  it("shows day headings and each row's time", () => {
    renderList();
    expect(screen.getByText('Today')).toBeInTheDocument();
    expect(screen.getByText('Yesterday')).toBeInTheDocument();
    expect(screen.getByText('Earlier')).toBeInTheDocument();
    expect(screen.getAllByText(/9:30/).length).toBeGreaterThanOrEqual(2);
  });

  it('marks unread rows with an Unread dot and read rows without', () => {
    renderList();
    const rows = screen.getAllByRole('button').filter((b) => b.textContent?.includes('Consultation starts') || b.textContent?.includes('Pro bono request declined'));
    expect(within(rows[0]).getByLabelText('Unread')).toBeInTheDocument();
    expect(within(rows[1]).queryByLabelText('Unread')).not.toBeInTheDocument();
  });

  it('shows Mark all as read only while something is unread and calls onMarkAllRead', async () => {
    const user = userEvent.setup();
    const { onMarkAllRead } = renderList();
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);
  });

  it('hides Mark all as read when everything is read', () => {
    renderList({ items: ITEMS.map((n) => ({ ...n, read_at: daysAgo(0) })) });
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument();
  });

  it('shows the action label as text inside the row, not as its own button', () => {
    renderList();
    // 3 rows + Mark all. A nested button inside a row button is invalid HTML.
    expect(screen.getAllByRole('button')).toHaveLength(4);
    expect(screen.getAllByText('View consultation')).toHaveLength(2);
  });

  it('puts the action link on its own line below the body text', () => {
    renderList();
    // Inline, it ran on straight after the body ("...12:00 PM.View consultation").
    const link = screen.getAllByText('View consultation')[0];
    expect(getComputedStyle(link).display).toBe('flex');
  });

  it('calls onItemClick once when a row is clicked', async () => {
    const user = userEvent.setup();
    const { onItemClick } = renderList();
    await user.click(screen.getByText('Payment confirmed'));
    expect(onItemClick).toHaveBeenCalledTimes(1);
    expect(onItemClick).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }));
  });

  it('shows the empty text when there are no items', () => {
    renderList({ items: [], emptyText: 'No activity yet.' });
    expect(screen.getByText('No activity yet.')).toBeInTheDocument();
  });

  it("tells the lawyer a client asked for their refund, with the amount", () => {
    renderList({
      items: [{
        id: 9, notif_type: 'refund_requested', title: 'Refund requested',
        body: JSON.stringify({ client_npub: 'npub1client', amount_sats: 50000 }),
        reference_id: 42, created_at: daysAgo(0), read_at: null,
      }],
    });
    expect(screen.getByText('A client asked for their refund of 50,000 sats.')).toBeInTheDocument();
  });
});
