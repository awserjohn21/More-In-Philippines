import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { format } from 'date-fns';
import { MemoryRouter } from 'react-router-dom';

import AdminMain from '../../components/Admin/AdminMain';
import api from '../../components/Utils/apiClient';
import { fetchMetadataMany } from '../../components/Utils/NostrUtilsGlobal';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  fetchMetadata: jest.fn().mockResolvedValue({ display_name: 'Lawyer Alice' }),
  fetchMetadataMany: jest.fn(),
  convertToHex: jest.fn((npub: string) => `hex-${npub}`),
}));

jest.mock('../../components/Routes/EmbedSheetView', () => ({
  __esModule: true,
  default: ({ to }: { to: string }) => <div>sheet:{to}</div>,
}));

jest.mock('../../components/Calendar/AppCalendar', () => ({
  __esModule: true,
  default: ({ events }: { events: { title?: string }[] }) => (
    <div data-testid="app-calendar">{events.map((e) => e.title).join('|')}</div>
  ),
}));

const mockedGet = (api as unknown as { get: jest.Mock }).get;

const reschedule = {
  id: 9, slot_id: 2, client_id: 6, client_npub: 'npub1clientb',
  current_start_time: '2030-01-11T02:00:00Z', current_end_time: '2030-01-11T03:00:00Z',
  requested_start_time: '2030-01-12T02:00:00Z', requested_end_time: '2030-01-12T03:00:00Z',
  reason: null, created_at: '2026-10-20T00:00:00Z',
};
const names: Record<string, string> = { 'hex-npub1clientb': 'Ben Cruz' };

function mount(path: string, reschedules = [reschedule]) {
  (fetchMetadataMany as jest.Mock).mockImplementation(async (keys: string[]) =>
    new Map(keys.filter((k) => names[k]).map((k) => [k, { display_name: names[k] }])));
  mockedGet.mockImplementation((url: string) => {
    if (url === '/db_api/lawyer_bookings/reschedule_requests') return Promise.resolve({ data: reschedules });
    if (url === '/db_api/lawyer_unavailable_slots') {
      return Promise.resolve({ data: [
        { id: 50, client_id: null, start_time: '2030-01-09T02:00:00Z', end_time: '2030-01-09T03:00:00Z', status: 'unavailable', reason: null },
        { id: 51, client_id: null, start_time: '2030-01-10T02:00:00Z', end_time: '2030-01-10T03:00:00Z', status: 'booked', reason: null },
      ] });
    }
    if (url === '/db_api/user') return Promise.resolve({ data: { user: { npub: 'npub1lawyer', role: 'lawyer' } } });
    if (url === '/db_api/user_room') return Promise.resolve({ data: { room_id: 1, room_name: 'npub1lawyer', active: true, user_count: 0 } });
    if (url === '/db_api/data') return Promise.resolve({ data: [{ id: 1, ticket_number: 7, name: 'Notice A', description: 'd', docs: null, image: null, lawyer_id: 1, created_at: null }] });
    return Promise.resolve({ data: [] });
  });
  return render(<MemoryRouter initialEntries={[path]}><AdminMain /></MemoryRouter>);
}

beforeEach(() => { mockedGet.mockReset(); });

describe('lawyer dashboard in the embed', () => {
  it('shows one line of counts and a card per reschedule request, with no booking to accept', async () => {
    mount('/app/admin/dashboard');
    const card = (await screen.findByText('Ben Cruz')).closest('[data-testid="request-card"]') as HTMLElement;
    expect(card).not.toBeNull();
    expect(within(card).getByText('Reschedule')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Accept' })).toBeInTheDocument();
    expect(screen.getAllByTestId('request-card')).toHaveLength(1);
    expect(screen.queryByText('Pending')).not.toBeInTheDocument();
    const counts = screen.getByTestId('count-line');
    expect(counts).toHaveTextContent('1 pending');
    await waitFor(() => expect(counts).toHaveTextContent('1 notice'));
    expect(screen.queryByText('Needs your decision')).not.toBeInTheDocument();
  });

  it('swaps Requests for a month calendar that lists the chosen day, and back', async () => {
    mount('/app/admin/dashboard');
    await screen.findByText('Ben Cruz');
    await userEvent.click(await screen.findByRole('button', { name: 'Calendar' }));
    expect(await screen.findByTestId('month-grid')).toBeInTheDocument();
    // Opens on the first day with something on it: the blocked hour.
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: format(new Date('2030-01-10T02:00:00Z'), 'EEE d MMM') }));
    expect(screen.getByText('Booked')).toBeInTheDocument();
    expect(screen.queryByText('Waiting on you')).not.toBeInTheDocument();
    expect(screen.queryByTestId('request-card')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Requests' }));
    expect((await screen.findAllByTestId('request-card')).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('month-grid')).not.toBeInTheDocument();
  });

  it('leaves out the agenda the tiles and calendar already show', async () => {
    mount('/app/admin/dashboard');
    await screen.findByText('Ben Cruz');
    expect(screen.queryByText('Coming up')).not.toBeInTheDocument();
    expect(screen.queryByText('No sessions today.')).not.toBeInTheDocument();
    expect(screen.queryByText(/couldn't be verified automatically/)).not.toBeInTheDocument();
  });

  it('pages the requests five at a time instead of one long list', async () => {
    const many = Array.from({ length: 7 }, (_, n) => ({ ...reschedule, id: 100 + n }));
    mount('/app/admin/dashboard', many);
    await screen.findAllByTestId('request-card');
    expect(screen.getAllByTestId('request-card')).toHaveLength(5);
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getAllByTestId('request-card')).toHaveLength(2);
  });

  it('lists the room and the notices as rows under their headings', async () => {
    mount('/app/admin/dashboard');
    expect(await screen.findByRole('heading', { name: 'Your room' })).toBeInTheDocument();
    expect(await screen.findByText('Room 1 is empty')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Notices' })).toBeInTheDocument();
    expect(screen.getByText('Notice A')).toBeInTheDocument();
  });

  // Inside the app the room opens from the app's Dashboard; this frame has no camera.
  it('sends the lawyer to the Dashboard instead of opening the room in the app', async () => {
    mount('/app/admin/dashboard');
    expect(await screen.findByText('Open your room from your Dashboard.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open room' })).not.toBeInTheDocument();
  });

  it('keeps Open room on the website', async () => {
    mount('/admin/dashboard');
    expect(await screen.findByRole('button', { name: 'Open room' })).toBeInTheDocument();
  });

  it('keeps the desktop dashboard as it was', async () => {
    mount('/admin/dashboard');
    expect(await screen.findByText('Needs your decision')).toBeInTheDocument();
    expect(screen.queryByTestId('count-line')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Calendar' })).not.toBeInTheDocument();
  });
});
