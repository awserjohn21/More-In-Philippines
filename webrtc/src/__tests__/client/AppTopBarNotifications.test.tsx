import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';
import userEvent from '@testing-library/user-event';

import AppTopBar from '../../components/Client/AppTopBar';
import api from '../../components/Utils/apiClient';
import { useRealtimeStore, COALESCE_MS } from '../../components/States/RealtimeStore';
import { lightTheme } from '../../theme';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

const renderTopBar = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <AppTopBar activeTab="home" />
      </MemoryRouter>
    </ThemeProvider>
  );

const NOTIFICATIONS = [
  {
    id: 1,
    notif_type: 'probono_approved',
    title: 'Pro bono request approved',
    body: JSON.stringify({ lawyer_npub: 'npub1notarealnpub', lawyer_id: 3 }),
    reference_id: 10,
    created_at: '2026-08-01T00:00:00Z',
    read_at: null,
  },
  {
    // Legacy prose body, predating the structured-JSON convention. Deliberately not
    // backfilled, so this row also locks in the raw-text fallback.
    id: 2,
    notif_type: 'payment_verified',
    title: 'Payment verified',
    body: 'Your payment has been verified and your consultation is booked.',
    reference_id: 20,
    created_at: '2026-08-02T00:00:00Z',
    read_at: '2026-08-02T01:00:00Z',
  },
  {
    id: 3,
    notif_type: 'manual_rejected',
    title: 'Payment could not be verified',
    body: JSON.stringify({
      lawyer_npub: 'npub1notarealnpub',
      reason: 'Screenshot shows a different amount.',
    }),
    reference_id: 30,
    created_at: '2026-08-03T00:00:00Z',
    read_at: null,
  },
  {
    id: 4,
    notif_type: 'probono_rejected',
    title: 'Pro bono request declined',
    body: JSON.stringify({ lawyer_npub: 'npub1notarealnpub', reason: null }),
    reference_id: 40,
    created_at: '2026-08-04T00:00:00Z',
    read_at: null,
  },
  {
    id: 5,
    notif_type: 'onchain_success',
    title: 'Onchain payment success',
    body: JSON.stringify({
      lawyer_npub: 'npub1notarealnpub',
      amount_sats: 50000,
      txid: 'abc123',
    }),
    reference_id: 50,
    created_at: '2026-08-05T00:00:00Z',
    read_at: null,
  },
];

// Two unread across two conversations -> total unread_count of 2.
const CONVERSATIONS = {
  conversations: [
    { conversationId: 1, unread_count: 1 },
    { conversationId: 2, unread_count: 1 },
  ],
};

const defaultGetImpl = (url: string) => {
  if (url === '/db_api/user') {
    return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
  }
  if (url === '/api/notifications/unread_count') {
    return Promise.resolve({ data: { count: 1 } });
  }
  if (url === '/api/notifications') {
    return Promise.resolve({ data: NOTIFICATIONS });
  }
  if (url === '/api/chat/conversations') {
    return Promise.resolve({ data: CONVERSATIONS });
  }
  return Promise.reject(new Error(`unexpected url: ${url}`));
};

describe('AppTopBar notifications bell', () => {
  beforeEach(() => {
    jest.useFakeTimers({ legacyFakeTimers: false });
    mockNavigate.mockReset();
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.get.mockImplementation(defaultGetImpl);
    mockedApi.post.mockResolvedValue({ data: {} });

  });

  afterEach(() => {
    useRealtimeStore.getState().reset();
    jest.useRealTimers();
  });

  it('shows the unread count badge once the initial poll resolves', async () => {
    renderTopBar();

    await waitFor(() => {
      expect(mockedApi.get).toHaveBeenCalledWith('/api/notifications/unread_count');
    });
    expect(await screen.findByText('1')).toBeInTheDocument();
  });

  it('hides the badge when there are no unread notifications', async () => {
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/api/notifications/unread_count') {
        return Promise.resolve({ data: { count: 0 } });
      }
      return defaultGetImpl(url);
    });

    renderTopBar();

    await waitFor(() => {
      expect(mockedApi.get).toHaveBeenCalledWith('/api/notifications/unread_count');
    });
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('fetches and lists notifications when the bell is opened', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderTopBar();

    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledWith('/api/notifications/unread_count'));

    await user.click(screen.getByLabelText('Notifications'));

    expect(await screen.findByText('Pro bono request approved')).toBeInTheDocument();
    expect(screen.getByText('Payment verified')).toBeInTheDocument();
  });

  it('marks a notification read and decrements the badge on click', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderTopBar();

    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledWith('/api/notifications/unread_count'));
    expect(await screen.findByText('1')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Notifications'));
    const item = await screen.findByText('Pro bono request approved');
    await user.click(item);

    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith('/api/notifications/1/read');
    });
    expect(screen.queryByText('1')).not.toBeInTheDocument();
  });

  it('marks everything read from Mark all as read and clears the badge', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderTopBar();

    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledWith('/api/notifications/unread_count'));
    expect(await screen.findByText('1')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Notifications'));
    await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));

    await waitFor(() => expect(mockedApi.post).toHaveBeenCalledWith('/api/notifications/read_all'));
    expect(screen.queryByText('1')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument();
    // Already read locally, so a later row click must not send a second request.
    mockedApi.post.mockClear();
    await user.click(screen.getByText('Pro bono request approved'));
    expect(mockedApi.post).not.toHaveBeenCalledWith('/api/notifications/1/read');
  });

  it('resyncs the badge and list when mark all fails', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockedApi.post.mockRejectedValue(new Error('boom'));
    renderTopBar();

    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledWith('/api/notifications/unread_count'));
    await user.click(screen.getByLabelText('Notifications'));
    await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));

    const listCalls = () => mockedApi.get.mock.calls.filter(([url]) => url === '/api/notifications').length;
    await waitFor(() => expect(listCalls()).toBeGreaterThanOrEqual(2));
    expect(await screen.findByText('1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeInTheDocument();
    warn.mockRestore();
  });

  it('navigates to consultations when a payment_verified notification is clicked', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderTopBar();

    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledWith('/api/notifications/unread_count'));

    await user.click(screen.getByLabelText('Notifications'));
    const item = await screen.findByText('Payment verified');
    await user.click(item);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/consultations');
    });
  });

  it('opens My Consultations from a sent refund, where its progress is shown', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    mockedApi.get.mockImplementation((url: string) =>
      url === '/api/notifications'
        ? Promise.resolve({
            data: [{
              id: 9, notif_type: 'refund_settled', title: 'Refund sent',
              body: JSON.stringify({ lawyer_npub: 'npub1notarealnpub', amount_sats: 50000 }),
              reference_id: 7, created_at: '2026-08-06T00:00:00Z', read_at: null,
            }],
          })
        : defaultGetImpl(url),
    );
    renderTopBar();

    await user.click(screen.getByLabelText('Notifications'));
    await user.click(await screen.findByText('Refund sent'));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/consultations'));
  });

  it('opens My Consultations from a refund owed, not the lawyer\'s chat', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    mockedApi.get.mockImplementation((url: string) =>
      url === '/api/notifications'
        ? Promise.resolve({
            data: [{
              id: 10, notif_type: 'refund_pending', title: 'Refund pending',
              body: JSON.stringify({ lawyer_npub: 'npub1notarealnpub' }),
              reference_id: 7, created_at: '2026-08-06T00:00:00Z', read_at: null,
            }],
          })
        : defaultGetImpl(url),
    );
    renderTopBar();

    await user.click(screen.getByLabelText('Notifications'));
    await user.click(await screen.findByText('Refund pending'));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/consultations'));
    expect(mockNavigate).not.toHaveBeenCalledWith(expect.stringContaining('/messages'));
  });

  it('renders the pro bono approval with no code and routes the tap to booking', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderTopBar();

    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledWith('/api/notifications/unread_count'));
    await user.click(screen.getByLabelText('Notifications'));

    // No unresolved lawyer name yet (fake npub fails Nostr decode) -> generic copy.
    expect(await screen.findByText('Your pro bono request was approved.')).toBeInTheDocument();
    expect(screen.queryByText('ABC123-XYZ')).not.toBeInTheDocument();

    await user.click(screen.getByText('Pro bono request approved'));
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/book/3', { state: { proBonoApproved: true } });
    });
  });

  it('shows the Messages tab badge from live conversation unread counts', async () => {
    renderTopBar();

    await waitFor(() => {
      expect(mockedApi.get).toHaveBeenCalledWith('/api/chat/conversations');
    });
    expect(await screen.findAllByText('2')).not.toHaveLength(0);
  });

  const callsTo = (url: string) => mockedApi.get.mock.calls.filter((c) => c[0] === url).length;
  const activityChanges = () =>
    act(async () => {
      useRealtimeStore.getState().activityChanged();
      jest.advanceTimersByTime(COALESCE_MS);
    });

  it('refetches the bell count when an alert arrives', async () => {
    renderTopBar();
    await waitFor(() => expect(callsTo('/api/notifications/unread_count')).toBe(1));

    await activityChanges();

    await waitFor(() => expect(callsTo('/api/notifications/unread_count')).toBe(2));
  });

  it('refetches the open list when an alert arrives', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderTopBar();
    await waitFor(() => expect(callsTo('/api/notifications/unread_count')).toBe(1));
    await user.click(screen.getByLabelText('Notifications'));
    await screen.findByText('Pro bono request approved');
    expect(callsTo('/api/notifications')).toBe(1);

    await activityChanges();

    await waitFor(() => expect(callsTo('/api/notifications')).toBe(2));
  });

  it('polls unread messages but not the bell, and stops after unmount', async () => {
    const { unmount } = renderTopBar();

    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledTimes(3));

    await act(async () => {
      jest.advanceTimersByTime(30000);
    });
    await waitFor(() => {
      expect(callsTo('/api/chat/conversations')).toBe(2);
    });
    expect(callsTo('/api/notifications/unread_count')).toBe(1);

    unmount();
    const callsBeforeMore = mockedApi.get.mock.calls.length;
    await act(async () => {
      jest.advanceTimersByTime(60000);
    });
    expect(mockedApi.get.mock.calls.length).toBe(callsBeforeMore);
  });
});
