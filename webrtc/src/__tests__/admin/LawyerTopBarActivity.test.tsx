// Tests for the lawyer bell's Activity menu. If these fail, a lawyer would report alerts
// with no times or links, a future booking under the wrong day heading, an alert that opens
// the wrong page, a "Mark all as read" button that makes no sense on a to-do list, or an alert
// that vanishes when opened instead of when dismissed.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';

import LawyerTopBar from '../../components/Admin/LawyerTopBar';
import api from '../../components/Utils/apiClient';
import { useTokenState } from '../../components/States/AuthStates';
import { lightTheme } from '../../theme';
import type { LawyerNotification } from '../../components/Admin/useLawyerNotifications';

jest.mock('../../components/Chat/chatLogoutGuard', () => ({ confirmLogoutClearsChat: jest.fn() }));

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  fetchMetadata: jest.fn().mockResolvedValue({ display_name: 'Lawyer Alice' }),
  convertToHex: jest.fn().mockReturnValue('pubkey-hex'),
}));

const mockDismiss = jest.fn();
const mockDismissAll = jest.fn();
let mockItems: LawyerNotification[] = [];
let mockLoading = false;
jest.mock('../../components/Admin/useLawyerNotifications', () => ({
  useLawyerNotifications: () => ({
    items: mockItems,
    loading: mockLoading,
    total: mockItems.length,
    bookings: 0,
    proBono: 0,
    referrals: 0,
    refresh: jest.fn(),
    dismiss: mockDismiss,
    dismissAll: mockDismissAll,
  }),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

const now = new Date();
const nextWeek = new Date(now);
nextWeek.setDate(nextWeek.getDate() + 7);

const ROOM: LawyerNotification = {
  id: 'notification-1',
  kind: 'room',
  title: 'A client is waiting in your room',
  detail: 'John is waiting in your room.',
  at: now,
  href: '/admin/dashboard',
  sourceNotificationId: 1,
};
const BOOKING: LawyerNotification = {
  id: 'booking-9',
  kind: 'booking',
  title: 'Booking needs verification',
  detail: 'Consultation next week',
  at: nextWeek,
  href: '/admin/bookings/9',
};

const renderTopBar = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <LawyerTopBar activeTab="home" />
      </MemoryRouter>
    </ThemeProvider>,
  );

describe('LawyerTopBar activity menu', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockDismiss.mockReset();
    mockDismissAll.mockReset();
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') return Promise.resolve({ data: { user: { npub: 'npub1lawyerxxxxxxxxxxxx' } } });
      return Promise.resolve({ data: {} });
    });
    mockedApi.post.mockResolvedValue({ data: {} });
    useTokenState.setState({ npub: 'npub1lawyerxxxxxxxxxxxx' });
    mockItems = [BOOKING, ROOM];
    mockLoading = false;
  });

  afterEach(() => {
    useTokenState.setState({ npub: null });
  });

  it("shows Upcoming and Today headings with each item's link", async () => {
    const user = userEvent.setup();
    renderTopBar();
    await user.click(screen.getByLabelText('Notifications'));

    const headings = (await screen.findAllByText(/^(Upcoming|Today)$/)).map((h) => h.textContent);
    expect(headings).toEqual(['Upcoming', 'Today']);
    expect(screen.getByText('View booking')).toBeInTheDocument();
    expect(screen.getByText('Open dashboard')).toBeInTheDocument();
  });

  it('has no Mark all as read and no unread dots', async () => {
    const user = userEvent.setup();
    renderTopBar();
    await user.click(screen.getByLabelText('Notifications'));
    await screen.findByText('A client is waiting in your room');

    expect(screen.queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Unread')).not.toBeInTheDocument();
  });

  it("navigates to the item's page without dismissing it when a row is clicked", async () => {
    const user = userEvent.setup();
    renderTopBar();
    await user.click(screen.getByLabelText('Notifications'));
    await user.click(await screen.findByText('A client is waiting in your room'));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/admin/dashboard'));
    expect(mockDismiss).not.toHaveBeenCalled();
  });

  it('dismisses an update with its × without opening it', async () => {
    const user = userEvent.setup();
    renderTopBar();
    await user.click(screen.getByLabelText('Notifications'));
    await user.click(await screen.findByRole('button', { name: 'Dismiss A client is waiting in your room' }));

    expect(mockDismiss).toHaveBeenCalledWith(expect.objectContaining({ id: 'notification-1' }));
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Dismiss Booking needs verification' })).not.toBeInTheDocument();
  });

  it('clears every dismissable update from Clear updates', async () => {
    const user = userEvent.setup();
    renderTopBar();
    await user.click(screen.getByLabelText('Notifications'));
    await user.click(await screen.findByRole('button', { name: 'Clear updates' }));

    expect(mockDismissAll).toHaveBeenCalledTimes(1);
  });

  it('shows "Nothing needs your decision." when empty', async () => {
    mockItems = [];
    const user = userEvent.setup();
    renderTopBar();
    await user.click(screen.getByLabelText('Notifications'));
    expect(await screen.findByText('Nothing needs your decision.')).toBeInTheDocument();
  });
});
