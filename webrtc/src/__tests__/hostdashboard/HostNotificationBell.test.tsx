import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import api from '../../components/Utils/apiClient';
import HostNotificationBell from '../../components/SuperAdmin/HostNotificationBell';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

const REPORTED = {
  id: 7,
  notif_type: 'lost_key_reported',
  title: 'Lawyer reported a lost key',
  body: JSON.stringify({
    lawyer_name: 'Atty Lost',
    lawyer_npub: 'npub1notarealnpub',
    role: 'lawyer',
    reported_at: '2026-10-01T10:00:00Z',
  }),
  reference_id: 42,
  created_at: '2026-10-01T10:00:00Z',
  read_at: null,
};

describe('HostNotificationBell', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/api/notifications/unread_count') return Promise.resolve({ data: { count: 3 } });
      if (url === '/api/notifications') return Promise.resolve({ data: [REPORTED] });
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });
    mockedApi.post.mockResolvedValue({ data: {} });
  });

  it('shows the unread count', async () => {
    render(
      <MemoryRouter>
        <HostNotificationBell />
      </MemoryRouter>
    );
    expect(await screen.findByText('3')).toBeInTheDocument();
  });

  it('names the lawyer and opens the report when a lost-key notification is clicked', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <HostNotificationBell />
      </MemoryRouter>
    );
    await screen.findByText('3');
    await user.click(screen.getByLabelText('Notifications'));

    expect(await screen.findByText('Lawyer reported a lost key')).toBeInTheDocument();
    expect(screen.getByText(/Atty Lost \(lawyer\) reported a lost key/)).toBeInTheDocument();

    await user.click(screen.getByText('Lawyer reported a lost key'));
    await waitFor(() => expect(mockedApi.post).toHaveBeenCalledWith('/api/notifications/7/read'));
    expect(mockNavigate).toHaveBeenCalledWith('/host/lawyers/lost-keys/42');
    expect(await screen.findByText('2')).toBeInTheDocument();
  });

  it('shows Review report on a lost-key report', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <HostNotificationBell />
      </MemoryRouter>
    );
    await screen.findByText('3');
    await user.click(screen.getByLabelText('Notifications'));
    expect(await screen.findByText('Review report')).toBeInTheDocument();
  });

  it('marks everything read from Mark all as read', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <HostNotificationBell />
      </MemoryRouter>
    );
    await screen.findByText('3');
    await user.click(screen.getByLabelText('Notifications'));
    await user.click(await screen.findByRole('button', { name: 'Mark all as read' }));

    await waitFor(() => expect(mockedApi.post).toHaveBeenCalledWith('/api/notifications/read_all'));
    expect(screen.queryByText('3')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark all as read' })).not.toBeInTheDocument();
  });
});
