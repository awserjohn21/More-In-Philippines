import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';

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

const slot = (id: number, start: Date, minutes = 50) => ({
  id,
  client_id: null,
  start_time: start.toISOString(),
  end_time: new Date(start.getTime() + minutes * 60_000).toISOString(),
  status: 'booked',
  reason: null,
});

function LocationProbe() {
  return <div data-testid="location">{useLocation().pathname}</div>;
}

function mount({
  bookings = [passedBooking, laterBooking],
  slots = [] as Record<string, unknown>[],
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
    if (url === '/db_api/lawyer_unavailable_slots') return Promise.resolve({ data: slots });
    if (url === '/db_api/user') return Promise.resolve({ data: { user: { npub: 'npub1lawyer', role: 'lawyer' } } });
    if (url === '/db_api/user_room') {
      return Promise.resolve({ data: { room_id: 1, room_name: 'npub1lawyer', active: true, user_count: userCount } });
    }
    return Promise.resolve({ data: [] });
  });
  return render(<MemoryRouter><AdminMain /><LocationProbe /></MemoryRouter>);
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

describe('AdminMain next session', () => {
  // Wednesday 9 January 2030, 11:11. Pinned so "Tomorrow" and "In 1 day" mean the same on every run.
  const NOW = new Date(2030, 0, 9, 11, 11);
  const tomorrow4pm = new Date(2030, 0, 10, 16, 0);

  beforeEach(() => {
    mockedGet.mockReset();
    mockedMany.mockReset();
    jest.useFakeTimers({ advanceTimers: true, now: NOW });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const empty = { bookings: [], reschedules: [] };

  it('spotlights the next session when nothing is left today', async () => {
    mount({ ...empty, slots: [slot(41, tomorrow4pm)] });

    const card = await screen.findByTestId('next-session-card');
    expect(within(card).getByText('Next session')).toBeInTheDocument();
    expect(within(card).getByText('Tomorrow')).toBeInTheDocument();
    expect(within(card).getByText('In 1 day')).toBeInTheDocument();
    expect(within(card).getByText(/^4:00\sPM\s–\s4:50\sPM$/)).toBeInTheDocument();
    expect(within(card).getAllByText(/Client consultation/)).toHaveLength(1);
    expect(screen.getByText('No sessions today')).toBeInTheDocument();
  });

  it('opens the booking when Open booking is pressed', async () => {
    mount({ ...empty, slots: [slot(41, tomorrow4pm)] });

    const card = await screen.findByTestId('next-session-card');
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).click(
      within(card).getByRole('button', { name: 'Open booking', hidden: true }),
    );

    expect(screen.getByTestId('location')).toHaveTextContent('/admin/bookings/41');
  });

  it("spotlights a session later today over tomorrow's", async () => {
    mount({ ...empty, slots: [slot(42, new Date(2030, 0, 9, 15, 0)), slot(43, tomorrow4pm)] });

    const card = await screen.findByTestId('next-session-card');
    expect(within(card).getByText('Today')).toBeInTheDocument();
    expect(within(card).getByText('In 3 h 49 min')).toBeInTheDocument();
    expect(within(card).getByText(/^3:00\sPM\s–\s3:50\sPM$/)).toBeInTheDocument();
    expect(screen.getByText(/^Next: 3:00\sPM$/)).toBeInTheDocument();
    expect(screen.queryByText('No sessions today')).not.toBeInTheDocument();
    expect(screen.getByText('Coming up')).toBeInTheDocument();
    expect(screen.getByText('Tomorrow')).toBeInTheDocument();
  });

  it('lists the rest of today under Also today, with ended sessions marked', async () => {
    mount({
      ...empty,
      slots: [
        slot(45, new Date(2030, 0, 9, 9, 0)),
        slot(42, new Date(2030, 0, 9, 15, 0)),
        slot(46, new Date(2030, 0, 9, 17, 30)),
      ],
    });

    const card = await screen.findByTestId('next-session-card');
    expect(within(card).getByText(/^3:00\sPM\s–\s3:50\sPM$/)).toBeInTheDocument();
    expect(within(card).queryByText('Ended')).not.toBeInTheDocument();
    expect(screen.getByText('Also today')).toBeInTheDocument();

    const evening = screen.getByText(/^5:30\sPM\s–\s6:20\sPM$/);
    const morning = screen.getByText(/^9:00\sAM\s–\s9:50\sAM$/);
    expect(evening.compareDocumentPosition(morning) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText('Ended')).toHaveLength(1);
    expect(morning.closest('[data-testid="today-row"]')).toHaveTextContent('Ended');
  });

  it('keeps an in-progress session in the card until it ends', async () => {
    mount({ ...empty, slots: [slot(41, new Date(2030, 0, 9, 11, 0)), slot(42, new Date(2030, 0, 9, 15, 0))] });

    const card = await screen.findByTestId('next-session-card');
    expect(within(card).getByText('In progress')).toBeInTheDocument();
    expect(within(card).getByText(/^11:00\sAM\s–\s11:50\sAM$/)).toBeInTheDocument();
    await userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).click(
      within(card).getByRole('button', { name: 'Open booking', hidden: true }),
    );
    expect(screen.getByTestId('location')).toHaveTextContent('/admin/bookings/41');

    await act(async () => {
      jest.advanceTimersByTime(40 * 60_000);
    });

    const after = await screen.findByTestId('next-session-card');
    expect(within(after).getByText(/^3:00\sPM\s–\s3:50\sPM$/)).toBeInTheDocument();
    const earlier = screen.getByText(/^11:00\sAM\s–\s11:50\sAM$/);
    expect(earlier.closest('[data-testid="today-row"]')).toHaveTextContent('Ended');
  });

  it('lists the rest under Coming up, and no Coming up heading when only one is booked', async () => {
    const { unmount } = mount({ ...empty, slots: [slot(41, tomorrow4pm), slot(44, new Date(2030, 0, 11, 10, 0))] });

    const card = await screen.findByTestId('next-session-card');
    expect(screen.getByText('Coming up')).toBeInTheDocument();
    expect(screen.getByText(/^Fri,?\sJan\s11$/)).toBeInTheDocument();
    expect(within(card).queryByText(/Jan\s11/)).not.toBeInTheDocument();
    unmount();

    mockedGet.mockReset();
    mount({ ...empty, slots: [slot(41, tomorrow4pm)] });
    await screen.findByTestId('next-session-card');
    expect(screen.queryByText('Coming up')).not.toBeInTheDocument();
  });

  it('counts upcoming sessions on the phone Schedule tab', async () => {
    mount({ ...empty, slots: [slot(41, tomorrow4pm)] });

    expect(await screen.findByRole('button', { name: /^Schedule · 1$/ })).toBeInTheDocument();
  });

  it('says when the next session is in the summary card', async () => {
    mount({ ...empty, slots: [slot(41, tomorrow4pm)] });

    expect(await screen.findByText(/^Next: Tomorrow, 4:00\sPM$/)).toBeInTheDocument();
  });

  it('shows the old empty lines when nothing is booked at all', async () => {
    mount(empty);

    expect(await screen.findByText('No sessions today.')).toBeInTheDocument();
    expect(screen.getByText('Nothing booked yet.')).toBeInTheDocument();
    expect(screen.queryByTestId('next-session-card')).not.toBeInTheDocument();
  });
});
