import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';

import ConsultationsPage from '../../components/Client/Consultations';
import api from '../../components/Utils/apiClient';
import { lightTheme } from '../../theme';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

jest.mock('nostr-tools', () => ({
  // Constructed at import time by a module the page pulls in; nothing here subscribes.
  SimplePool: jest.fn().mockImplementation(() => ({ subscribeMany: jest.fn(), close: jest.fn() })),
  nip19: {
    // Every mock npub below decodes to a distinct fake pubkey so resolved names can be
    // matched back to the right booking.
    decode: jest.fn((npub: string) => ({ type: 'npub', data: `pk-${npub}` })),
  },
}));

// Held open by default so a test sees the shortened-npub placeholder; a test that wants a
// real name resolves it through `resolveNames`.
let resolveNames: (found: Map<string, { display_name?: string }>) => void = () => {};
jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  DEFAULT_RELAYS: [],
  fetchMetadataMany: jest.fn(() => new Promise((resolve) => { resolveNames = resolve; })),
}));

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

// config/api.ts reads import.meta.env (Vite-only syntax) at module scope, which
// ts-jest can't transform. Consultations.tsx transitively imports it via
// Home.tsx -> BookingModal (for PAYWALL_SERVER_URL) — mock it so the real file
// (and its import.meta) never loads.
jest.mock('../../config/api', () => ({
  PAYWALL_SERVER_URL: 'http://localhost:8084',
}));

// AppCalendar pulls in @event-calendar/core, a Svelte-based ESM package Jest can't
// parse (same pre-existing issue AppCalendar.test.tsx works around). This page
// doesn't exercise BookingModal's calendar, so a lightweight stub is enough.
jest.mock('../../components/Calendar/AppCalendar', () => ({
  __esModule: true,
  default: () => null,
}));

// JoinSessionPreview transitively imports DeviceSettingsDialog, which pulls in
// @sapphi-red/web-noise-suppressor (references AudioWorkletNode, unavailable in
// jsdom). This page's tests don't exercise the join-preview dialog.
jest.mock('../../components/Video/JoinSessionPreview', () => ({
  __esModule: true,
  default: () => null,
}));

const mockedApi = api as unknown as { get: jest.Mock };

const renderPage = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <ConsultationsPage />
      </MemoryRouter>
    </ThemeProvider>
  );

/** One ready (started 2 min ago, ends in 40), one upcoming (2 days out), one
 *  completed (5 days ago) — computed off the real clock at test time rather than
 *  hardcoded dates, since ConsultationsPage classifies status from Date.now(). */
function makeBookings() {
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  return [
    {
      id: 1, lawyer_id: 1, lawyer_npub: 'npub1sarah00000000000sarah',
      start_time: iso(now - 2 * 60_000), end_time: iso(now + 40 * 60_000),
      status: 'booked', reason: null, attorney_confirmed: true,
    },
    {
      id: 2, lawyer_id: 3, lawyer_npub: 'npub1michelle00000000helle',
      start_time: iso(now + 2 * 86_400_000), end_time: iso(now + 2 * 86_400_000 + 30 * 60_000),
      status: 'booked', reason: null, attorney_confirmed: true,
    },
    {
      id: 3, lawyer_id: 2, lawyer_npub: 'npub1james00000000000james',
      start_time: iso(now - 5 * 86_400_000), end_time: iso(now - 5 * 86_400_000 + 45 * 60_000),
      // Confirmed, so it classifies by clock and reads as completed. An unconfirmed past
      // booking deliberately does not — see the pending_verification case below.
      status: 'booked', reason: null, attorney_confirmed: true,
    },
  ];
}

// Widened past what makeBookings() returns, so an individual test can add a reschedule/refund
// to one booking without every other literal in this file having to carry both fields.
type Booking = ReturnType<typeof makeBookings>[number] & {
  pending_reschedule?: { id: number; requested_start_time: string; requested_end_time: string } | null;
  pending_refund?: { id: number; status: string; amount_sats: number; original_rail: string } | null;
};
type Page = { items: Booking[]; next_cursor: { before_start: string; before_id: number } | null };

/** Routes the page's requests the way the server splits them: the active list, one page of each
 *  history section (or several, keyed by cursor id), and the totals. */
function serve({
  active,
  completed = { items: [], next_cursor: null },
  cancelled = { items: [], next_cursor: null },
  morePages = {},
  summary = { completed: 0, completed_minutes: 0, cancelled: 0 },
  failActive = false,
}: {
  active: Booking[];
  completed?: Page;
  cancelled?: Page;
  morePages?: Record<number, Page>;
  summary?: { completed: number; completed_minutes: number; cancelled: number };
  failActive?: boolean;
}) {
  mockedApi.get.mockImplementation((url: string, config?: { params?: Record<string, unknown> }) => {
    const params = config?.params ?? {};
    if (url === '/db_api/user') {
      return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
    }
    if (url === '/db_api/lawyers') return Promise.resolve({ data: [] });
    if (url === '/db_api/my_client_bookings/summary') return Promise.resolve({ data: summary });
    if (url === '/db_api/my_client_bookings') {
      if (params.scope === 'active') {
        return failActive ? Promise.reject(new Error('network error')) : Promise.resolve({ data: active });
      }
      if (params.before_id != null) return Promise.resolve({ data: morePages[Number(params.before_id)] });
      if (params.scope === 'completed') return Promise.resolve({ data: completed });
      if (params.scope === 'cancelled') return Promise.resolve({ data: cancelled });
    }
    return Promise.reject(new Error(`unexpected url: ${url} ${JSON.stringify(params)}`));
  });
}

/** The default split of makeBookings(): ready and upcoming are active, the past one is history. */
function serveDefault() {
  const [ready, upcoming, past] = makeBookings();
  serve({
    active: [ready, upcoming],
    completed: { items: [past], next_cursor: null },
    summary: { completed: 1, completed_minutes: 45, cancelled: 0 },
  });
}

describe('Consultations (Bookings) page', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    sessionStorage.clear();
    serveDefault();
  });

  it('shows a summary line with real counts, classified by real start/end times', async () => {
    renderPage();

    // 1 ready (in progress) + 1 upcoming -> 2 "upcoming"; neither is unconfirmed;
    // 1 completed (45 min) from the server totals.
    const summary = await screen.findByTestId('summary-line');
    expect(summary).toHaveTextContent('2 upcoming');
    expect(summary).toHaveTextContent('1 completed');
    expect(summary).toHaveTextContent('45m of advice so far');
    expect(summary).not.toHaveTextContent('not confirmed yet');
  });

  it('shows the UpNext card for the in-progress consultation, with a placeholder name before enrichment resolves', async () => {
    renderPage();

    const upNext = await screen.findByTestId('upnext-card');
    expect(within(upNext).getByText('Ready to join')).toBeInTheDocument();
    // No Nostr event has arrived yet — shortened npub placeholder, not a fabricated name.
    expect(within(upNext).getByText('npub1sar…sarah')).toBeInTheDocument();
  });

  it('replaces the placeholder with the real display name once Nostr metadata resolves', async () => {
    renderPage();
    const upNext = await screen.findByTestId('upnext-card');

    resolveNames(new Map([['pk-npub1sarah00000000000sarah', { display_name: 'Sarah Martinez' }]]));

    // The same ready consultation renders in both the UpNext card and the Scheduled
    // list's ConsultationCard, so scope the query to just one to avoid a real
    // ambiguous-match failure (both correctly update — this isn't testing that).
    await waitFor(() => {
      expect(within(upNext).getByText('Sarah Martinez')).toBeInTheDocument();
    });
  });

  it('lists the ready consultation only in the Ready card, and other scheduled ones in Upcoming', async () => {
    renderPage();

    const upNext = await screen.findByTestId('upnext-card');
    expect(within(upNext).getByText('npub1sar…sarah')).toBeInTheDocument();

    const upcomingGroup = screen.getByTestId('agenda-upcoming');
    expect(within(upcomingGroup).getByText('npub1mic…helle')).toBeInTheDocument();
    // The ready one is not duplicated into the Upcoming group.
    expect(within(upcomingGroup).queryByText('npub1sar…sarah')).not.toBeInTheDocument();
    expect(within(upcomingGroup).getByRole('button', { name: 'Reschedule' })).toBeEnabled();
    expect(within(upcomingGroup).getByRole('button', { name: 'Cancel' })).toBeEnabled();

    const pastGroup = screen.getByTestId('agenda-past');
    expect(within(pastGroup).getByText('npub1jam…james')).toBeInTheDocument();
  });

  it('hides the Waiting group when nothing is pending or awaiting a reschedule answer', async () => {
    renderPage();

    await screen.findByTestId('agenda-upcoming');
    expect(screen.queryByTestId('agenda-waiting')).not.toBeInTheDocument();
  });

  it('shows the Not confirmed yet group when a booking\'s payment is still confirming', async () => {
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    serve({ active: [{
      id: 9, lawyer_id: 2, lawyer_npub: 'npub1james00000000000james',
      start_time: iso(now - 5 * 86_400_000), end_time: iso(now - 5 * 86_400_000 + 45 * 60_000),
      status: 'booked', reason: null, attorney_confirmed: false,
    }] });
    renderPage();

    const waiting = await screen.findByTestId('agenda-waiting');
    expect(within(waiting).getByText('Not confirmed yet')).toBeInTheDocument();
    expect(screen.queryByText('Waiting on your lawyer')).not.toBeInTheDocument();
    expect(screen.getByTestId('summary-line')).toHaveTextContent('1 not confirmed yet');
    expect(screen.getByTestId('summary-line')).not.toHaveTextContent(/on your lawyer/);
  });

  it('puts a scheduled booking with a pending reschedule request in Waiting, not Upcoming', async () => {
    const [ready, upcoming] = makeBookings();
    serve({
      active: [ready, {
        ...upcoming,
        pending_reschedule: { id: 55, requested_start_time: upcoming.start_time, requested_end_time: upcoming.end_time },
      }],
    });

    renderPage();

    const waiting = await screen.findByTestId('agenda-waiting');
    expect(within(waiting).getByText('npub1mic…helle')).toBeInTheDocument();
    expect(within(waiting).getByText(/reschedule requested/i)).toBeInTheDocument();
    expect(within(waiting).getByRole('button', { name: 'Reschedule pending' })).toBeDisabled();
    // The only non-ready scheduled booking moved into Waiting, so Upcoming has nothing left.
    expect(screen.queryByTestId('agenda-upcoming')).not.toBeInTheDocument();
  });

  it('keeps a past unconfirmed booking flagged rather than rolling it into Completed', async () => {
    // The payment never confirmed and the slot has come and gone. Classifying by the clock
    // alone would call that "completed" and retire it from view, so the client would never
    // learn it was not honoured; it stays pending_verification instead.
    // The server's active list carries it (unconfirmed counts as active whatever the time), and
    // the page must file it under Waiting rather than Past.
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    serve({ active: [{
      id: 9, lawyer_id: 2, lawyer_npub: 'npub1james00000000000james',
      start_time: iso(now - 5 * 86_400_000), end_time: iso(now - 5 * 86_400_000 + 45 * 60_000),
      status: 'booked', reason: null, attorney_confirmed: false,
    }] });

    renderPage();

    const waiting = await screen.findByTestId('agenda-waiting');
    expect(within(waiting).getByText('npub1jam…james')).toBeInTheDocument();
    expect(within(screen.getByTestId('agenda-past')).queryByText('npub1jam…james')).not.toBeInTheDocument();
  });

  it('takes the summary line\'s completed count and advice time from the server totals, not the loaded page', async () => {
    // Only one past consultation is on screen, but the client has 7 (12 hours) in all.
    const [ready, upcoming, past] = makeBookings();
    serve({
      active: [ready, upcoming],
      completed: { items: [past], next_cursor: { before_start: past.start_time, before_id: past.id } },
      summary: { completed: 7, completed_minutes: 720, cancelled: 0 },
    });

    renderPage();

    const summary = await screen.findByTestId('summary-line');
    expect(summary).toHaveTextContent('7 completed');
    expect(summary).toHaveTextContent('12h of advice so far');
  });

  it('loads older past consultations with Load more, then hides the button at the end', async () => {
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const [ready, upcoming, past] = makeBookings();
    const older = {
      id: 4, lawyer_id: 5, lawyer_npub: 'npub1oscar00000000000oscar',
      start_time: iso(now - 40 * 86_400_000), end_time: iso(now - 40 * 86_400_000 + 30 * 60_000),
      status: 'booked', reason: null, attorney_confirmed: true,
    };
    serve({
      active: [ready, upcoming],
      completed: { items: [past], next_cursor: { before_start: past.start_time, before_id: past.id } },
      morePages: { [past.id]: { items: [older], next_cursor: null } },
      summary: { completed: 2, completed_minutes: 75, cancelled: 0 },
    });

    renderPage();

    const pastSection = await screen.findByTestId('agenda-past');
    await userEvent.click(within(pastSection).getByRole('button', { name: /load more \(1 more\)/i }));

    expect(await within(pastSection).findByText('npub1osc…oscar')).toBeInTheDocument();
    expect(within(pastSection).getByText('npub1jam…james')).toBeInTheDocument();
    expect(mockedApi.get).toHaveBeenCalledWith('/db_api/my_client_bookings', {
      params: { scope: 'completed', limit: 20, before_start: past.start_time, before_id: past.id },
    });
    expect(within(pastSection).queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
  });

  it('shows a Cancelled group with its own Load more, separate from Past', async () => {
    const [ready, upcoming, past] = makeBookings();
    const cancelledBooking = {
      id: 6, lawyer_id: 9, lawyer_npub: 'npub1carla00000000000carla',
      start_time: past.start_time, end_time: past.end_time,
      status: 'cancelled', reason: null, attorney_confirmed: true,
    };
    serve({
      active: [ready, upcoming],
      completed: { items: [past], next_cursor: null },
      cancelled: {
        items: [cancelledBooking],
        next_cursor: { before_start: cancelledBooking.start_time, before_id: cancelledBooking.id },
      },
      summary: { completed: 1, completed_minutes: 45, cancelled: 1 },
    });

    renderPage();

    const cancelledGroup = await screen.findByTestId('agenda-cancelled');
    expect(within(cancelledGroup).getByText('npub1car…carla')).toBeInTheDocument();
    expect(within(cancelledGroup).getByRole('button', { name: /load more/i })).toBeInTheDocument();
    // Cancelled rows don't leak into Past.
    expect(within(screen.getByTestId('agenda-past')).queryByText('npub1car…carla')).not.toBeInTheDocument();
  });

  it('hides the Cancelled group when there are no cancelled consultations', async () => {
    renderPage();

    await screen.findByTestId('agenda-past');
    expect(screen.queryByTestId('agenda-cancelled')).not.toBeInTheDocument();
  });

  it('shows an error and no stale data when the bookings fetch fails', async () => {
    serve({ active: [], failActive: true });

    renderPage();

    expect(await screen.findByText(/could not load your consultations/i)).toBeInTheDocument();
    expect(screen.queryByTestId('upnext-card')).not.toBeInTheDocument();
  });

  it('shows a getting-started empty state with no bookings, and Find a lawyer goes to the dashboard', async () => {
    serve({ active: [] });

    renderPage();

    const empty = await screen.findByTestId('consultations-empty');
    await userEvent.click(within(empty).getByRole('button', { name: /find a lawyer/i }));
    expect(mockNavigate).toHaveBeenCalledWith('/home');
  });
});
