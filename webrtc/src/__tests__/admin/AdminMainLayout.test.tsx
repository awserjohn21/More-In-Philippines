import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import AdminMain from '../../components/Admin/AdminMain';
import api from '../../components/Utils/apiClient';
import { fetchMetadataMany } from '../../components/Utils/NostrUtilsGlobal';
import { shortNpub } from '../../components/Admin/dashboardRequests';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  fetchMetadata: jest.fn().mockResolvedValue({ display_name: 'Lawyer Alice' }),
  fetchMetadataMany: jest.fn(),
  convertToHex: jest.fn((npub: string) => `hex-${npub}`),
}));

const mockedGet = (api as unknown as { get: jest.Mock }).get;
const mockedMany = fetchMetadataMany as jest.Mock;

const FULL_NPUB = 'npub1m7lzt4j4nff4g0hytxx9n4yvzudk9jtvlf0000000000000000000000000';

const booking = (over: Record<string, unknown>) => ({
  id: 1,
  client_id: 5,
  client_npub: 'npub1clienta',
  start_time: '2030-01-10T02:00:00Z',
  end_time: '2030-01-10T03:00:00Z',
  status: 'booked',
  reason: null,
  attorney_confirmed: false,
  created_at: null,
  ...over,
});

const passedBooking = booking({
  id: 1,
  start_time: '2020-01-10T02:00:00Z',
  end_time: '2020-01-10T03:00:00Z',
});
const laterBooking = booking({ id: 2, client_id: 7, client_npub: 'npub1clientc' });
const reschedule = {
  id: 9,
  slot_id: 2,
  client_id: 6,
  client_npub: 'npub1clientb',
  current_start_time: '2030-01-11T02:00:00Z',
  current_end_time: '2030-01-11T03:00:00Z',
  requested_start_time: '2030-01-12T02:00:00Z',
  requested_end_time: '2030-01-12T03:00:00Z',
  reason: null,
  created_at: '2026-10-20T00:00:00Z',
};

function mount({
  bookings = [passedBooking, laterBooking],
  reschedules = [reschedule],
  userCount = 0,
  names = { 'hex-npub1clienta': 'Client Ana', 'hex-npub1clientb': 'Client Ben', 'hex-npub1clientc': 'Client Cam' } as Record<string, string>,
} = {}) {
  mockedMany.mockImplementation(async (pubkeys: string[]) => {
    return new Map(pubkeys.filter((p) => names[p]).map((p) => [p, { display_name: names[p] }]));
  });
  mockedGet.mockImplementation((url: string) => {
    if (url === '/db_api/lawyer_bookings') return Promise.resolve({ data: bookings });
    if (url === '/db_api/lawyer_bookings/reschedule_requests') return Promise.resolve({ data: reschedules });
    if (url === '/db_api/lawyer_unavailable_slots') return Promise.resolve({ data: [] });
    if (url === '/db_api/user') return Promise.resolve({ data: { user: { npub: 'npub1lawyer', role: 'lawyer' } } });
    if (url === '/db_api/user_room') {
      return Promise.resolve({ data: { room_id: 1, room_name: 'npub1lawyer', active: true, user_count: userCount } });
    }
    return Promise.resolve({ data: [] });
  });
  return render(<MemoryRouter><AdminMain /></MemoryRouter>);
}

describe('AdminMain decision inbox', () => {
  beforeEach(() => {
    mockedGet.mockReset();
    mockedMany.mockReset();
  });

  it('calls an empty room empty, even though the lawyer is signed in', async () => {
    mount({ userCount: 0 });

    expect(await screen.findByText('Room 1 is empty')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join session' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open room' })).toBeInTheDocument();
  });

  it('offers Join session only once someone is in the room', async () => {
    mount({ userCount: 1 });

    expect(await screen.findByText('A client is in Room 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join session' })).toBeInTheDocument();
  });

  it('draws a reschedule as its current slot and its requested slot', async () => {
    mount();

    await screen.findByText('Client Ben');
    // The slot cards sit in the wide-screen column, which jsdom treats as hidden.
    expect(await screen.findByRole('group', { name: /From Fri, Jan 11.*to Sat, Jan 12/, hidden: true })).toBeInTheDocument();
  });

  it('says the proof-check sentence once, not on every booking', async () => {
    mount();

    await screen.findByText('Client Cam');
    expect(screen.getAllByText(/couldn't be verified automatically/i)).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Verify' })).toHaveLength(2);
  });

  it('shows a short key, never the whole npub, for a client with no profile name', async () => {
    mount({ bookings: [booking({ id: 3, client_id: 8, client_npub: FULL_NPUB })], reschedules: [], names: {} });

    expect(await screen.findByText(shortNpub(FULL_NPUB))).toBeInTheDocument();
    expect(screen.queryByText(FULL_NPUB)).not.toBeInTheDocument();
  });

  it('lists a booking whose date has gone under "Date already passed"', async () => {
    mount();

    const heading = await screen.findByText(/Date already passed/);
    const group = heading.closest('[data-group]') as HTMLElement;
    expect(group).not.toBeNull();
    expect(within(group).getByText('Client Ana')).toBeInTheDocument();
    expect(within(group).queryByText('Client Cam')).not.toBeInTheDocument();
    expect(screen.getByText(/1 has a date that has passed/)).toBeInTheDocument();
  });

  it('counts bookings plus reschedules, and the Reschedules filter hides the bookings', async () => {
    mount();

    await screen.findByText('Client Cam');
    expect(
      screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '3 requests'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^All\s*3$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Bookings\s*2$/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Reschedules\s*1$/ }));

    expect(screen.getByRole('button', { name: /^Reschedules\s*1$/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Client Cam')).not.toBeInTheDocument();
    expect(screen.queryByText('Client Ana')).not.toBeInTheDocument();
    expect(screen.getByText('Client Ben')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument();
  });

  it('switches between Decisions and Schedule on a phone', async () => {
    mount();
    await screen.findByText('Client Cam');

    const decisions = screen.getByRole('button', { name: /^Decisions/ });
    const schedule = screen.getByRole('button', { name: /^Schedule/ });
    const layout = screen.getByTestId('dashboard-body');
    expect(decisions).toHaveAttribute('aria-pressed', 'true');
    expect(layout).toHaveAttribute('data-phone-tab', 'decisions');

    await userEvent.click(schedule);

    await waitFor(() => expect(layout).toHaveAttribute('data-phone-tab', 'schedule'));
    expect(schedule).toHaveAttribute('aria-pressed', 'true');
    expect(decisions).toHaveAttribute('aria-pressed', 'false');
  });

  it('says "You\'re all caught up." when nothing is waiting', async () => {
    mount({ bookings: [], reschedules: [] });

    expect(await screen.findByText("You're all caught up.")).toBeInTheDocument();
  });
});
